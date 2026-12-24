import type { WAMessage } from '@whiskeysockets/baileys';
import type { Logger } from '../logger.js';
import type { SettingsStore } from '../features/settings.js';
import type { ChatsStore } from '../features/chats.js';
import type { ActivityStore } from '../features/activity.js';
import type { MemoryStore } from '../features/memory.js';
import type { ReminderStore } from '../features/reminders.js';
import {
  matchesRule,
  parseConfirmationReply,
  resolveEffectiveMode,
  type ModerationStore,
} from '../features/moderation.js';
import {
  evaluateImageWithVision,
  evaluateMessageWithSystem1,
} from '../features/moderation-eval.js';
import type { ModelProfilesStore } from '../features/model-profiles.js';
import type { OpenRouterClient } from '../llm/openrouter.js';
import { extractImageDataUrl } from '../features/vision.js';
import type { WaClient } from '../wa/client.js';
import { normalizeJidBase, parseIncomingMessage } from '../wa/parser.js';
import {
  canManageChatData,
  canModerateChat,
  canWriteChatMemory,
  isAllowedToReply,
  isExemptFromModeration,
  isGlobalBotAdmin,
  type GroupAdminLookup,
  type PermissionContext,
} from '../wa/permissions.js';
import type { BotAgent } from '../llm/agent.js';
import type {
  ChatRecord,
  ModerationLogRecord,
  ModerationRuleRecord,
  ParsedMessage,
  RuntimeSettings,
} from '../types.js';
import { handlePrefixCommand } from './commands.js';

export interface RouterDeps {
  wa: WaClient;
  settings: SettingsStore;
  chats: ChatsStore;
  memories: MemoryStore;
  reminders: ReminderStore;
  moderation: ModerationStore;
  activity: ActivityStore;
  agent: BotAgent;
  openrouter?: OpenRouterClient;
  modelProfiles?: ModelProfilesStore;
  logger: Logger;
}

export class MessageRouter {
  constructor(private readonly deps: RouterDeps) {}

  private logRuleAction(
    parsed: ParsedMessage,
    rule: Pick<ModerationRuleRecord, 'id' | 'pattern'>,
    action: ModerationLogRecord['action'],
    snippet: string,
    extra?: { error?: string; resolvedBy?: string },
  ): void {
    this.deps.moderation.logAction({
      ruleId: rule.id,
      chatJid: parsed.chatJid,
      senderJid: parsed.senderJid,
      senderName: parsed.senderName,
      messageId: parsed.messageId,
      matchedPattern: rule.pattern,
      action,
      snippet,
      error: extra?.error,
      resolvedBy: extra?.resolvedBy,
    });
  }

  async handleIncoming(raw: WAMessage): Promise<void> {
    const { wa, settings: settingsStore, chats, moderation, activity, logger } = this.deps;
    const settings = settingsStore.get();
    const botIds = wa.getBotIdentities();
    const parsed = parseIncomingMessage(raw, botIds);
    if (!parsed || parsed.isStatusBroadcast) return;

    const replyPrefix = settings.reply_prefix_enabled
      ? settings.reply_prefix_text.trim()
      : '';

    // 0. Loop prevention: never respond to messages sent by the bot process itself.
    //    Also ignore older bot-prefixed messages replayed after a restart.
    if (wa.wasSentByBot(parsed.messageId)) {
      return;
    }
    if (
      parsed.fromMe &&
      replyPrefix.length > 0 &&
      parsed.text.trimStart().startsWith(replyPrefix)
    ) {
      return;
    }

    // Ignore non-content events (e.g. protocolMessage syncs, reactions, senderKeyDistribution)
    // so they don't pollute chat discovery or counters.
    if (
      !parsed.text &&
      !parsed.hasImage &&
      !parsed.hasQuotedImage &&
      !parsed.location &&
      !parsed.quotedLocation
    ) {
      return;
    }

    const chatJidBase = normalizeJidBase(parsed.chatJid);
    const isSelfChat = Boolean(
      settings.allow_self_chat &&
        (botIds.jid || botIds.lid) &&
        parsed.chatType === 'dm' &&
        ((botIds.jid && chatJidBase === normalizeJidBase(botIds.jid)) ||
          (botIds.lid && chatJidBase === normalizeJidBase(botIds.lid))),
    );
    const startsWithPrefix = parsed.text.startsWith(settings.bot_prefix);
    const isReplyToBotMessage = Boolean(
      wa.wasSentByBot(parsed.quotedMessageId) ||
        (replyPrefix.length > 0 &&
          parsed.quotedText?.trimStart().startsWith(replyPrefix)) ||
        (replyPrefix.length === 0 && parsed.isReplyToBot),
    );

    // Avoid cluttering the Chats list with normal outgoing DMs to other people.
    if (
      parsed.fromMe &&
      parsed.chatType === 'dm' &&
      !isSelfChat &&
      !startsWithPrefix &&
      !isReplyToBotMessage
    ) {
      return;
    }

    // Fetch group info when applicable (cached 60s)
    let groupName: string | undefined;
    let botIsAdmin: boolean | undefined;
    if (parsed.chatType === 'group') {
      const info = await wa.getGroupInfo(parsed.chatJid);
      if (info) {
        groupName = info.name;
        botIsAdmin = info.botIsAdmin;
      }
    }

    // Auto-discover chat in SQLite (strictly disabled by default unless allow_all_chats=true)
    const { chat, isNew } = chats.recordActivity({
      jid: parsed.chatJid,
      name: groupName ?? (parsed.chatType === 'dm' ? parsed.senderName : undefined),
      chatType: parsed.chatType,
      botIsAdmin,
      defaultRespondMode: settings.allow_all_chats ? 'mention_only' : 'disabled',
      timestampMs: parsed.timestampMs,
    });

    if (isNew) {
      logger.info(
        { chatJid: chat.jid, name: chat.name, type: chat.chatType, respondMode: chat.respondMode },
        'Discovered new WhatsApp chat',
      );
      activity.log({
        level: 'info',
        category: 'chat',
        chatJid: chat.jid,
        summary: `Discovered new ${chat.chatType}: ${chat.name}`,
      });
    }

    const permCtx: PermissionContext = {
      globalAdminNumbers: settings.admin_numbers,
      chat,
      senderJid: parsed.senderJid,
      senderAltJid: parsed.senderAltJid,
      fromMe: parsed.fromMe,
    };

    const groupLookup: GroupAdminLookup = {
      isWaGroupAdmin: (chatJid: string, candidates: string[]) =>
        wa.isWaGroupAdmin(chatJid, candidates),
    };

    // 1. Handle admin reply to a pending moderation confirmation prompt
    if (parsed.chatType === 'group' && parsed.quotedMessageId) {
      const decision = parseConfirmationReply(parsed.text);
      if (decision) {
        const pending = moderation.findPendingByPrompt(parsed.chatJid, parsed.quotedMessageId);
        if (pending) {
          const allowed = await canModerateChat(permCtx, groupLookup);
          if (!allowed) return;
          await this.resolvePending(pending.id, decision, parsed.senderJid, raw);
          return;
        }
      }
    }

    // 2. Run moderation rules on groups with moderate_enabled = true
    if (parsed.chatType === 'group' && chat.moderateEnabled && (parsed.text || parsed.hasImage)) {
      const stopped = await this.runModeration(parsed, raw, chat, settings, permCtx, groupLookup);
      if (stopped) return;
    }

    // 3. Enforce per-chat respond_mode & reply whitelist
    if (chat.respondMode === 'disabled') return;

    const replyAllowed = isAllowedToReply({
      ...permCtx,
      globalAllowedReplyNumbers: settings.allowed_reply_numbers,
    });
    if (!replyAllowed) return;

    const shouldRespond =
      isSelfChat ||
      startsWithPrefix ||
      isReplyToBotMessage ||
      parsed.isBotMentioned ||
      (!parsed.fromMe && chat.respondMode === 'always');

    if (!startsWithPrefix && (chat.respondMode === 'commands_only' || !shouldRespond)) {
      return;
    }

    const isGlobalAdmin = isGlobalBotAdmin(permCtx);
    const hasChatManagePerm = canManageChatData(permCtx);
    const hasMemoryWritePerm = canWriteChatMemory({
      ...permCtx,
      globalMemoryWriterNumbers: settings.memory_writer_numbers,
    });
    const hasModPerm = await canModerateChat(permCtx, groupLookup);

    // 4. Deterministic prefix commands
    const commandReply = await handlePrefixCommand({
      parsed,
      raw,
      chat,
      settings,
      isGlobalAdmin,
      canManageChatData: hasChatManagePerm,
      canWriteChatMemory: hasMemoryWritePerm,
      canModerateChat: hasModPerm,
      wa,
      memories: this.deps.memories,
      reminders: this.deps.reminders,
      moderation,
    });

    if (commandReply !== null) {
      await wa.sendText(parsed.chatJid, commandReply, { quoted: raw });
      return;
    }

    if (chat.respondMode === 'commands_only' || !shouldRespond) return;

    const userText = startsWithPrefix
      ? parsed.text.slice(settings.bot_prefix.length).trim()
      : parsed.text.trim();

    if (
      !userText &&
      !parsed.hasImage &&
      !parsed.hasQuotedImage &&
      !parsed.location &&
      !parsed.quotedLocation
    ) {
      return;
    }

    // 5. Vision extraction + OpenRouter agent reply
    await this.runAgentReply({
      parsed,
      raw,
      chat,
      settings,
      userText,
      isGlobalAdmin,
      hasChatManagePerm,
      hasMemoryWritePerm,
      hasModPerm,
    });
  }

  private async runModeration(
    parsed: ParsedMessage,
    raw: WAMessage,
    chat: ChatRecord,
    settings: RuntimeSettings,
    permCtx: PermissionContext,
    groupLookup: GroupAdminLookup,
  ): Promise<boolean> {
    const { moderation, logger } = this.deps;
    const enabledRules = moderation.listRules({
      chatJid: parsed.chatJid,
      enabledOnly: true,
      includeGlobal: true,
    });
    if (enabledRules.length === 0) return false;

    let senderIsAdmin: boolean | null = null;
    let cachedImageDataUrl: string | null | undefined;
    let imageDownloadError: string | null = null;
    const snippet = parsed.hasImage
      ? (parsed.text ? `[Image] ${parsed.text}`.slice(0, 200) : '[Image]')
      : parsed.text.slice(0, 200);

    const loadImageForModeration = async (): Promise<string | null> => {
      if (cachedImageDataUrl !== undefined) return cachedImageDataUrl;
      try {
        const extracted = await extractImageDataUrl(raw, false);
        cachedImageDataUrl = extracted.dataUrl;
      } catch (err) {
        imageDownloadError = err instanceof Error ? err.message : String(err);
        cachedImageDataUrl = null;
      }
      return cachedImageDataUrl;
    };

    for (const candidateRule of enabledRules) {
      const textMatches = Boolean(parsed.text) && matchesRule(parsed.text, candidateRule);
      const canCheckImage = parsed.hasImage && candidateRule.inspectImages;
      if (!textMatches && !canCheckImage) continue;

      if (candidateRule.skipAdmins) {
        if (senderIsAdmin === null) {
          senderIsAdmin = await isExemptFromModeration(permCtx, groupLookup);
        }
        if (senderIsAdmin) continue;
      }

      let matched = false;
      let matchedReason: string | null = null;
      let matchedViaVision = false;

      // Step A: Evaluate text first (short-circuits before image inspection)
      if (textMatches) {
        if (candidateRule.evalEnabled || candidateRule.matchType === 'system1') {
          if (!this.deps.openrouter) {
            logger.warn(
              { ruleId: candidateRule.id },
              'System 1 moderation rule skipped: OpenRouter client not wired',
            );
          } else {
            const evalRes = await evaluateMessageWithSystem1({
              openrouter: this.deps.openrouter,
              modelProfiles: this.deps.modelProfiles,
              settings,
              messageText: parsed.text,
              rulePrompt: candidateRule.evalPrompt || candidateRule.pattern,
              ruleLabel: candidateRule.pattern,
            });
            if (evalRes.error) {
              logger.warn(
                { ruleId: candidateRule.id, model: evalRes.model, err: evalRes.error },
                'System 1 moderation evaluation error (fail-open)',
              );
              this.logRuleAction(parsed, candidateRule, 'eval_error', snippet, {
                error: evalRes.error,
              });
              continue;
            }
            if (evalRes.violates) {
              matched = true;
              matchedReason = evalRes.reason;
            } else if (candidateRule.matchType !== 'system1') {
              // Only log cleared evaluations for pre-filtered (contains/regex + System 1) rules
              // so pure system1 rules don't flood the audit log on every benign message.
              this.logRuleAction(
                parsed,
                candidateRule,
                'eval_cleared',
                evalRes.reason ? `${snippet} — [S1: ${evalRes.reason}]`.slice(0, 300) : snippet,
              );
            }
          }
        } else {
          matched = true;
        }
      }

      // Step B: If text did not match/violate and this rule inspects images, evaluate the photo
      if (!matched && canCheckImage) {
        if (!this.deps.openrouter) {
          logger.warn(
            { ruleId: candidateRule.id },
            'Vision moderation rule skipped: OpenRouter client not wired',
          );
          continue;
        }
        const imageDataUrl = await loadImageForModeration();
        if (!imageDataUrl) {
          if (imageDownloadError) {
            logger.warn(
              { ruleId: candidateRule.id, err: imageDownloadError },
              'Vision moderation image download failed (fail-open)',
            );
            this.logRuleAction(parsed, candidateRule, 'eval_error', snippet, {
              error: imageDownloadError,
            });
          }
          continue;
        }
        const visionRes = await evaluateImageWithVision({
          openrouter: this.deps.openrouter,
          modelProfiles: this.deps.modelProfiles,
          settings,
          imageDataUrl,
          captionText: parsed.text || undefined,
          rulePrompt: candidateRule.evalPrompt || candidateRule.pattern,
          ruleLabel: candidateRule.pattern,
        });
        if (visionRes.error) {
          logger.warn(
            { ruleId: candidateRule.id, model: visionRes.model, err: visionRes.error },
            'Vision moderation evaluation error (fail-open)',
          );
          this.logRuleAction(parsed, candidateRule, 'eval_error', snippet, {
            error: visionRes.error,
          });
          continue;
        }
        if (visionRes.violates) {
          matched = true;
          matchedReason = visionRes.reason;
          matchedViaVision = true;
        }
      }

      if (!matched) continue;

      const stopped = await this.applyModerationAction({
        parsed,
        raw,
        chat,
        settings,
        rule: candidateRule,
        snippet,
        matchedReason,
        matchedViaVision,
      });
      if (stopped) return true;
    }

    return false;
  }

  private async applyModerationAction(params: {
    parsed: ParsedMessage;
    raw: WAMessage;
    chat: ChatRecord;
    settings: RuntimeSettings;
    rule: ModerationRuleRecord;
    snippet: string;
    matchedReason: string | null;
    matchedViaVision: boolean;
  }): Promise<boolean> {
    const { wa, moderation, activity, logger } = this.deps;
    const { parsed, raw, chat, settings, rule, snippet, matchedReason, matchedViaVision } = params;

    const loggedSnippet = matchedReason
      ? `${snippet} — [${matchedViaVision ? 'Vision' : 'S1'}: ${matchedReason}]`.slice(0, 300)
      : snippet;
    const effectiveMode = resolveEffectiveMode(
      rule.mode,
      chat.moderationMode,
      settings.default_delete_mode,
    );

    if (effectiveMode === 'log') {
      this.logRuleAction(parsed, rule, 'logged', loggedSnippet);
      return false;
    }

    if (effectiveMode === 'silent' || effectiveMode === 'notify') {
      try {
        await wa.deleteMessage(parsed.chatJid, {
          id: parsed.messageId,
          participant: raw.key.participant ?? parsed.senderJid,
          fromMe: parsed.fromMe,
        });
        this.logRuleAction(
          parsed,
          rule,
          effectiveMode === 'notify' ? 'deleted_notify' : 'deleted_silent',
          loggedSnippet,
        );
        activity.log({
          level: 'info',
          category: 'moderation',
          chatJid: parsed.chatJid,
          summary: `Deleted message matching "${rule.pattern}" (${effectiveMode}${matchedViaVision ? ', Vision' : matchedReason ? ', System 1' : ''})`,
        });
        if (effectiveMode === 'notify') {
          const warning =
            rule.notifyText ?? chat.deleteWarningText ?? settings.default_delete_warning;
          if (warning) {
            await wa.sendText(parsed.chatJid, warning);
          }
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error({ err, chatJid: parsed.chatJid }, 'Moderation delete failed');
        this.logRuleAction(parsed, rule, 'delete_failed', loggedSnippet, { error: msg });
        activity.log({
          level: 'error',
          category: 'moderation',
          chatJid: parsed.chatJid,
          summary: `Failed to delete flagged message: ${msg}`,
        });
        return false;
      }
    }

    // confirm mode
    const timeoutMin = chat.confirmTimeoutMinutes ?? settings.default_confirm_timeout_minutes;
    const expiresAtMs = Date.now() + timeoutMin * 60_000;

    const adminNumbers =
      chat.adminNumbers.length > 0 ? chat.adminNumbers : settings.admin_numbers;
    const mentionJids = adminNumbers.map((num) => `${num}@s.whatsapp.net`);
    const mentionText =
      adminNumbers.length > 0 ? adminNumbers.map((n) => `@${n}`).join(' ') : 'admins';

    const pending = moderation.createPendingDeletion({
      chatJid: parsed.chatJid,
      ruleId: rule.id,
      matchedPattern: rule.pattern,
      targetMessageId: parsed.messageId,
      targetSenderJid: parsed.senderJid,
      targetParticipant: raw.key.participant ?? parsed.senderJid,
      targetFromMe: parsed.fromMe,
      targetSnippet: loggedSnippet,
      expiresAtMs,
    });

    const promptText =
      `⚠️ ${mentionText} — this message matched rule \`${rule.pattern}\`.\n` +
      (matchedReason ? `_Reason:_ ${matchedReason}\n` : '') +
      `Reply *yes* to delete or *no* to keep (pending #${pending.id}, expires in ${timeoutMin}m).`;

    try {
      const sentPrompt = await wa.sendText(parsed.chatJid, promptText, {
        quoted: raw,
        mentions: mentionJids,
      });
      if (sentPrompt?.key?.id) {
        moderation.setPendingPromptMessageId(pending.id, sentPrompt.key.id);
      }
      this.logRuleAction(parsed, rule, 'confirm_requested', loggedSnippet);
      activity.log({
        level: 'info',
        category: 'moderation',
        chatJid: parsed.chatJid,
        summary: `Requested admin confirmation (#${pending.id}) for "${rule.pattern}"`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error({ err, chatJid: parsed.chatJid }, 'Failed to send moderation confirm prompt');
      moderation.resolvePendingDeletion(pending.id, 'failed', null, msg);
    }
    return true;
  }

  private async runAgentReply(params: {
    parsed: ParsedMessage;
    raw: WAMessage;
    chat: ChatRecord;
    settings: RuntimeSettings;
    userText: string;
    isGlobalAdmin: boolean;
    hasChatManagePerm: boolean;
    hasMemoryWritePerm: boolean;
    hasModPerm: boolean;
  }): Promise<void> {
    const { wa, activity, logger } = this.deps;
    const {
      parsed,
      raw,
      chat,
      settings,
      userText,
      isGlobalAdmin,
      hasChatManagePerm,
      hasMemoryWritePerm,
      hasModPerm,
    } = params;

    let imageDataUrl: string | null = null;
    if (parsed.hasImage || parsed.hasQuotedImage) {
      try {
        const img = await extractImageDataUrl(raw, !parsed.hasImage && parsed.hasQuotedImage);
        imageDataUrl = img.dataUrl;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn({ err, chatJid: parsed.chatJid }, 'Image extraction failed');
        if (!userText) {
          await wa.sendText(parsed.chatJid, `Could not read image: ${msg}`, { quoted: raw });
          return;
        }
      }
    }

    const ackMode = settings.ack_mode ?? 'reaction';
    let placeholderMsg: WAMessage | undefined;

    await wa.setTyping(parsed.chatJid, true);
    if (ackMode === 'reaction') {
      await wa.react(parsed.chatJid, raw.key, '⏳');
    } else if (ackMode === 'placeholder_edit') {
      try {
        placeholderMsg = await wa.sendText(parsed.chatJid, '⏳ Thinking...', { quoted: raw });
      } catch (err) {
        logger.debug({ err, chatJid: parsed.chatJid }, 'Failed to send placeholder message');
      }
    }

    const deliverFinalReply = async (text: string) => {
      if (ackMode === 'placeholder_edit' && placeholderMsg?.key) {
        try {
          await wa.editText(parsed.chatJid, placeholderMsg.key, text);
          return;
        } catch (err) {
          logger.warn(
            { err, chatJid: parsed.chatJid },
            'Failed to edit placeholder message; falling back to normal reply',
          );
        }
      }
      await wa.sendText(parsed.chatJid, text, { quoted: raw });
    };

    const effectiveUserText =
      userText ||
      (parsed.location
        ? '[Shared a WhatsApp location pin]'
        : parsed.quotedLocation
          ? '[Quoted a WhatsApp location pin]'
          : userText);

    try {
      const reply = await this.deps.agent.run({
        chat,
        settings,
        userText: effectiveUserText,
        senderName: parsed.senderName,
        quotedText: parsed.quotedText,
        imageDataUrl,
        toolCtx: {
          chatJid: parsed.chatJid,
          senderJid: parsed.senderJid,
          senderAltJid: parsed.senderAltJid,
          senderName: parsed.senderName,
          mentionedJids: parsed.mentionedJids,
          quotedParticipant: parsed.quotedParticipant,
          attachedLocation: parsed.location ?? parsed.quotedLocation ?? null,
          attachedLocationSource: parsed.location
            ? 'direct'
            : parsed.quotedLocation
              ? 'quoted'
              : null,
          getRecentSenders:
            parsed.chatType === 'group' && typeof wa.getRecentSenders === 'function'
              ? () => wa.getRecentSenders(parsed.chatJid)
              : undefined,
          locationTtlDays: settings.location_ttl_days,
          timezone: settings.timezone,
          isGlobalAdmin,
          canManageChatData: hasChatManagePerm,
          canWriteChatMemory: hasMemoryWritePerm,
          canModerateChat: hasModPerm,
          useGlobalMemories: chat.useGlobalMemories,
        },
      });
      await deliverFinalReply(reply);
      if (ackMode === 'reaction') {
        await wa.react(parsed.chatJid, raw.key, '');
      }
      activity.log({
        level: 'info',
        category: 'llm',
        chatJid: parsed.chatJid,
        summary: `Replied in ${chat.name}${imageDataUrl ? ' (vision)' : ''}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error({ err, chatJid: parsed.chatJid }, 'Agent failed to reply');
      activity.log({
        level: 'error',
        category: 'llm',
        chatJid: parsed.chatJid,
        summary: `LLM error: ${msg}`,
      });
      await deliverFinalReply(`Sorry, I hit an error: ${msg.slice(0, 200)}`);
      if (ackMode === 'reaction') {
        await wa.react(parsed.chatJid, raw.key, '❌');
      }
    } finally {
      await wa.setTyping(parsed.chatJid, false);
    }
  }

  async resolvePending(
    pendingId: number,
    decision: 'approve' | 'reject',
    resolvedBy: string,
    replyToRaw?: WAMessage,
  ) {
    const { moderation, wa, activity } = this.deps;
    const pending = moderation.getPendingDeletion(pendingId);
    if (!pending || pending.status !== 'pending') {
      return null;
    }

    const logPendingAction = (action: ModerationLogRecord['action'], error?: string) => {
      moderation.logAction({
        ruleId: pending.ruleId,
        chatJid: pending.chatJid,
        senderJid: pending.targetSenderJid,
        senderName: '',
        messageId: pending.targetMessageId,
        matchedPattern: pending.matchedPattern,
        action,
        resolvedBy,
        snippet: pending.targetSnippet,
        error,
      });
    };

    if (decision === 'reject') {
      const updated = moderation.resolvePendingDeletion(pendingId, 'rejected', resolvedBy);
      if (!updated) return null;
      logPendingAction('confirm_rejected');
      activity.log({
        level: 'info',
        category: 'moderation',
        chatJid: pending.chatJid,
        summary: `Moderation deletion #${pendingId} rejected (kept)`,
      });
      if (replyToRaw) {
        await wa.sendText(pending.chatJid, `Kept message (confirmation #${pendingId} rejected).`, {
          quoted: replyToRaw,
        });
      }
      return updated;
    }

    // Approve -> delete message
    try {
      await wa.deleteMessage(pending.chatJid, {
        id: pending.targetMessageId,
        participant: pending.targetParticipant,
        fromMe: pending.targetFromMe,
      });
      const updated = moderation.resolvePendingDeletion(pendingId, 'approved', resolvedBy);
      logPendingAction('confirm_approved_deleted');
      activity.log({
        level: 'info',
        category: 'moderation',
        chatJid: pending.chatJid,
        summary: `Moderation deletion #${pendingId} approved & deleted`,
      });
      if (replyToRaw) {
        await wa.sendText(pending.chatJid, `Message deleted (confirmation #${pendingId}).`, {
          quoted: replyToRaw,
        });
      }
      return updated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const updated = moderation.resolvePendingDeletion(pendingId, 'failed', resolvedBy, msg);
      logPendingAction('delete_failed', msg);
      if (replyToRaw) {
        await wa.sendText(pending.chatJid, `Failed to delete message: ${msg}`, {
          quoted: replyToRaw,
        });
      }
      return updated;
    }
  }
}
