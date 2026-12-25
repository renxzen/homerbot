import type { Logger } from '../logger.js';
import type { ActivityStore } from './activity.js';
import { formatInTimezone, type ReminderStore } from './reminders.js';
import { checkReminderContext } from './reminder-context.js';
import type { ModerationStore } from './moderation.js';
import type { ListsStore } from './lists.js';
import type { SettingsStore } from './settings.js';
import type { ModelProfilesStore } from './model-profiles.js';
import type { OpenRouterClient } from '../llm/openrouter.js';
import type { AuthService } from '../server/auth.js';
import type { WaClient } from '../wa/client.js';

const TICK_INTERVAL_MS = 15_000;
const OVERDUE_GRACE_MS = 24 * 60 * 60 * 1000; // 24h catch-up note threshold
const PRUNE_EVERY_TICKS = 240; // ~1 hour
const CONTEXT_CHECK_MAX_MESSAGES = 40;
const REMINDER_LIST_MAX_ITEMS = 50;

export interface SchedulerContextDeps {
  openrouter?: OpenRouterClient;
  settings?: SettingsStore;
  modelProfiles?: ModelProfilesStore;
  auth?: AuthService;
  lists?: ListsStore;
}

export class BotScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private tickCount = 0;

  constructor(
    private readonly reminders: ReminderStore,
    private readonly moderation: ModerationStore,
    private readonly activity: ActivityStore,
    private readonly wa: WaClient,
    private readonly logger: Logger,
    private readonly contextDeps?: SchedulerContextDeps,
  ) {}

  start(): void {
    if (this.timer) return;
    // Run an immediate tick shortly after startup (allows WA to connect first)
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
    this.logger.info({ intervalMs: TICK_INTERVAL_MS }, 'Bot scheduler started');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.logger.info('Bot scheduler stopped');
  }

  async tick(nowMs: number = Date.now()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      this.tickCount += 1;

      // 1. Expire stale pending moderation confirmations
      const expiredCount = this.moderation.expireDue(nowMs);
      if (expiredCount > 0) {
        this.logger.info({ expiredCount }, 'Expired pending moderation deletion confirmations');
        this.activity.log({
          level: 'info',
          category: 'moderation',
          summary: `${expiredCount} pending deletion confirmation(s) expired`,
        });
      }

      // 2. Deliver due reminders when WhatsApp is open
      if (this.wa.getStatus().state === 'open') {
        const due = this.reminders.findDue(nowMs, 20);
        for (const rem of due) {
          const isGroup = rem.chatJid.endsWith('@g.us');
          const delayMs = nowMs - rem.dueAtMs;
          const isOverdue = delayMs > 5 * 60 * 1000 && delayMs <= OVERDUE_GRACE_MS;
          const isVeryOld = delayMs > OVERDUE_GRACE_MS;

          const creatorDigits =
            rem.creatorJid.endsWith('@s.whatsapp.net') || rem.creatorJid.endsWith('@c.us')
              ? rem.creatorJid.split('@')[0].split(':')[0]
              : null;

          const mentionPrefix = isGroup && creatorDigits ? `@${creatorDigits} ` : '';
          const delayNote = isOverdue || isVeryOld
            ? `\n_(Scheduled for ${formatInTimezone(rem.dueAtMs, rem.timezone)})_`
            : '';

          let contextNote = '';
          if (rem.checkContext && this.contextDeps?.openrouter && this.contextDeps?.settings) {
            try {
              const sinceMs = rem.sentAtMs ?? rem.createdAtMs;
              const recent = this.wa.getRecentMessages(
                rem.chatJid,
                sinceMs,
                nowMs,
                CONTEXT_CHECK_MAX_MESSAGES,
              );
              if (recent.length > 0) {
                const evalRes = await checkReminderContext({
                  openrouter: this.contextDeps.openrouter,
                  modelProfiles: this.contextDeps.modelProfiles,
                  settings: this.contextDeps.settings.get(),
                  reminderMessage: rem.message,
                  messages: recent,
                  timezone: rem.timezone,
                });
                if (evalRes.error) {
                  this.logger.warn(
                    { reminderId: rem.id, err: evalRes.error, model: evalRes.model },
                    'Reminder context check failed — sending normal reminder',
                  );
                } else if (evalRes.addressed) {
                  contextNote =
                    '\n_(Note: recent chat messages suggest this may have already been addressed.)_';
                }
              }
            } catch (err) {
              this.logger.warn(
                { reminderId: rem.id, err },
                'Reminder context check error — sending normal reminder',
              );
            }
          }

          let listBlock = '';
          if (rem.listId !== null && this.contextDeps?.lists) {
            const linked = this.contextDeps.lists.getListWithItems(rem.listId);
            if (linked && (linked.scope === rem.chatJid || linked.scope === 'global')) {
              const openItems = linked.items.filter((i) => !i.done);
              if (openItems.length === 0) {
                listBlock = `\n\n📋 *${linked.name}*: _(all items completed / empty)_`;
              } else {
                const shown = openItems.slice(0, REMINDER_LIST_MAX_ITEMS);
                const extra = openItems.length - shown.length;
                const lines = shown.map((i) => `• ${i.text}`);
                if (extra > 0) {
                  lines.push(`_…and ${extra} more item${extra === 1 ? '' : 's'}_`);
                }
                listBlock = `\n\n📋 *${linked.name}* (${openItems.length} open):\n${lines.join('\n')}`;
              }
            }
          }

          const text = `⏰ *Reminder:* ${mentionPrefix}${rem.message}${listBlock}${delayNote}${contextNote}`;

          try {
            await this.wa.sendText(rem.chatJid, text, {
              mentions: isGroup && creatorDigits ? [rem.creatorJid] : undefined,
            });
            this.reminders.markSent(rem.id, nowMs);
            this.activity.log({
              level: 'info',
              category: 'reminder',
              chatJid: rem.chatJid,
              summary: `Sent reminder #${rem.id}${contextNote ? ' (context: likely addressed)' : ''}: ${rem.message.slice(0, 80)}`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.error({ err, reminderId: rem.id }, 'Failed to send reminder');
            this.reminders.markError(rem.id, msg);
            this.activity.log({
              level: 'error',
              category: 'reminder',
              chatJid: rem.chatJid,
              summary: `Failed to send reminder #${rem.id}: ${msg}`,
            });
          }
        }
      }

      // 3. Periodic cleanup
      if (this.tickCount % PRUNE_EVERY_TICKS === 0) {
        this.wa.pruneMessageCache(5000);
        this.activity.prune(2000);
        this.contextDeps?.auth?.pruneExpiredSessions(nowMs);
      }
    } finally {
      this.running = false;
    }
  }
}
