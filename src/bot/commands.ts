import type { WAMessage } from '@whiskeysockets/baileys';
import type { ChatRecord, ParsedMessage, RuleMode, RuntimeSettings } from '../types.js';
import type { MemoryStore } from '../features/memory.js';
import { formatInTimezone, type ReminderStore } from '../features/reminders.js';
import type { ModerationStore } from '../features/moderation.js';
import type { WaClient } from '../wa/client.js';
import {
  checkDeleteMemoryPermission,
  checkDeleteModerationRulePermission,
} from '../llm/tools.js';

export interface CommandContext {
  parsed: ParsedMessage;
  raw: WAMessage;
  chat: ChatRecord;
  settings: RuntimeSettings;
  isGlobalAdmin: boolean;
  canManageChatData: boolean;
  canWriteChatMemory?: boolean;
  canModerateChat: boolean;
  wa: WaClient;
  memories: MemoryStore;
  reminders: ReminderStore;
  moderation: ModerationStore;
}

function splitHead(input: string): { head: string; rest: string } {
  const trimmed = input.trim();
  if (!trimmed) return { head: '', rest: '' };
  const match = trimmed.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return {
    head: (match?.[1] ?? '').toLowerCase(),
    rest: (match?.[2] ?? '').trim(),
  };
}

function parsePositiveIntId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseModAddArgs(input: string): {
  pattern: string;
  global: boolean;
  mode: RuleMode;
  notifyText: string | null;
} {
  let rest = input.trim();
  let global = false;
  let mode: RuleMode = 'inherit';
  let notifyText: string | null = null;

  const warnMatch = rest.match(/--warn\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (warnMatch) {
    notifyText = warnMatch[1] ?? warnMatch[2] ?? warnMatch[3] ?? null;
    rest = rest.replace(warnMatch[0], '').trim();
  }

  const modeMatch = rest.match(/--mode\s+(inherit|log|silent|notify|confirm)\b/i);
  if (modeMatch) {
    mode = modeMatch[1].toLowerCase() as RuleMode;
    rest = rest.replace(modeMatch[0], '').trim();
  }

  if (/\s--global\b|^--global\b/.test(rest)) {
    global = true;
    rest = rest.replace(/--global\b/, '').trim();
  }

  return { pattern: rest.trim(), global, mode, notifyText };
}

function handleModCommand(ctx: CommandContext, argStr: string): string {
  const { parsed, settings, isGlobalAdmin, canModerateChat } = ctx;
  const prefix = settings.bot_prefix;
  const { head: sub, rest } = splitHead(argStr);

  if (sub === 'list' || !sub) {
    const rules = ctx.moderation.listRules({
      chatJid: parsed.chatJid,
      enabledOnly: false,
      includeGlobal: true,
    });
    if (rules.length === 0) return 'No moderation rules configured for this chat.';
    return (
      '*Moderation Rules*\n' +
      rules
        .map((r) => {
          const scopeLabel =
            r.chatJids.length === 0
              ? 'global'
              : r.chatJids.length === 1
                ? 'chat'
                : `${r.chatJids.length} chats`;
          return `• *#${r.id}* \`${r.pattern}\` [${scopeLabel} | ${r.mode}${r.enabled ? '' : ' | disabled'}]`;
        })
        .join('\n')
    );
  }

  if (sub === 'add') {
    if (!canModerateChat) {
      return 'Permission denied: only admins/moderators can add rules.';
    }
    const parsedArgs = parseModAddArgs(rest);
    if (!parsedArgs.pattern) {
      return `Usage: \`${prefix}mod add <substring> [--mode silent|notify|confirm|log] [--warn "text"] [--global]\``;
    }
    if (parsedArgs.global && !isGlobalAdmin) {
      return 'Permission denied: only global admins can add global moderation rules.';
    }
    const rule = ctx.moderation.createRule({
      chatJid: parsedArgs.global ? null : parsed.chatJid,
      pattern: parsedArgs.pattern,
      isRegex: false,
      mode: parsedArgs.mode,
      notifyText: parsedArgs.notifyText,
      skipAdmins: true,
      enabled: true,
      createdBy: parsed.senderJid,
    });
    return `Added rule *#${rule.id}*: \`${rule.pattern}\` (${rule.chatJid ? 'this chat' : 'global'}, mode: ${rule.mode}).`;
  }

  if (sub === 'remove' || sub === 'rm' || sub === 'del') {
    if (!canModerateChat) {
      return 'Permission denied: only admins/moderators can remove rules.';
    }
    const id = parsePositiveIntId(rest);
    if (id === null) {
      return `Usage: \`${prefix}mod remove <id>\``;
    }
    const existing = ctx.moderation.getRule(id);
    if (!existing) return `Rule #${id} not found.`;
    const permError = checkDeleteModerationRulePermission(
      existing.chatJids,
      parsed.chatJid,
      isGlobalAdmin,
    );
    if (permError) return permError;
    ctx.moderation.deleteRule(id);
    return `Removed moderation rule *#${id}*.`;
  }

  return `Unknown mod subcommand. Try \`${prefix}mod list\`, \`add\`, or \`remove\`.`;
}

function handleMemCommand(ctx: CommandContext, argStr: string): string {
  const { parsed, settings, chat, isGlobalAdmin, canManageChatData } = ctx;
  const prefix = settings.bot_prefix;
  const { head: sub, rest } = splitHead(argStr);

  if (sub === 'list' || !sub) {
    if (!canManageChatData && !isGlobalAdmin) {
      return 'Permission denied: only admins can list all memories.';
    }
    const items = ctx.memories.list({
      scope: parsed.chatJid,
      includeGlobal: chat.useGlobalMemories && isGlobalAdmin,
      limit: 15,
    });
    if (items.length === 0) return 'No memories saved for this chat yet.';
    return (
      '*Memories*\n' +
      items
        .map((m) => `• *#${m.id}* [${m.scope === 'global' ? 'global' : 'chat'}] ${m.content}`)
        .join('\n')
    );
  }

  if (sub === 'search') {
    if (!rest) return `Usage: \`${prefix}mem search <query>\``;
    const items = ctx.memories.list({
      scope: parsed.chatJid,
      includeGlobal: chat.useGlobalMemories && isGlobalAdmin,
      query: rest,
      limit: 10,
    });
    if (items.length === 0) return `No memories matching "${rest}".`;
    return (
      `*Memory search: "${rest}"*\n` +
      items.map((m) => `• *#${m.id}* ${m.content}`).join('\n')
    );
  }

  if (sub === 'add') {
    if (!(canManageChatData || ctx.canWriteChatMemory)) {
      return 'Permission denied: you are not allowed to add memories.';
    }
    if (!rest) return `Usage: \`${prefix}mem add <text>\``;
    const mem = ctx.memories.create({
      scope: parsed.chatJid,
      content: rest,
      tags: '',
      createdBy: parsed.senderJid,
    });
    return `Saved memory *#${mem.id}*.`;
  }

  if (sub === 'del' || sub === 'delete' || sub === 'rm') {
    if (!canManageChatData) {
      return 'Permission denied: only admins can delete memories.';
    }
    const id = parsePositiveIntId(rest);
    if (id === null) {
      return `Usage: \`${prefix}mem del <id>\``;
    }
    const existing = ctx.memories.get(id);
    if (!existing) return `Memory #${id} not found.`;
    const permError = checkDeleteMemoryPermission(existing.scope, parsed.chatJid, isGlobalAdmin);
    if (permError) return permError;
    ctx.memories.delete(id);
    return `Deleted memory *#${id}*.`;
  }

  return `Unknown mem subcommand. Try \`list\`, \`search\`, \`add\`, or \`del\`.`;
}

function handleRemindCommand(ctx: CommandContext, argStr: string): string {
  const { parsed, settings, isGlobalAdmin, canManageChatData } = ctx;
  const prefix = settings.bot_prefix;
  const { head: sub, rest } = splitHead(argStr);

  if (sub === 'list' || !sub) {
    const items = ctx.reminders.list({
      status: 'pending',
      chatJid: parsed.chatJid,
      limit: 20,
    });
    if (items.length === 0) return 'No pending reminders for this chat.';
    return (
      '*Pending Reminders*\n' +
      items
        .map(
          (r) =>
            `• *#${r.id}* ${formatInTimezone(r.dueAtMs, r.timezone)}${r.recurrence !== 'none' ? ` (${r.recurrence})` : ''} — ${r.message}`,
        )
        .join('\n')
    );
  }

  if (sub === 'cancel' || sub === 'del') {
    if (!canManageChatData) {
      return 'Permission denied: only admins can cancel reminders.';
    }
    const id = parsePositiveIntId(rest);
    if (id === null) {
      return `Usage: \`${prefix}remind cancel <id>\``;
    }
    const cancelled = ctx.reminders.cancel(id, isGlobalAdmin ? undefined : parsed.chatJid);
    if (!cancelled) return `Pending reminder #${id} not found in this chat.`;
    return `Cancelled reminder *#${id}*.`;
  }

  return `To create a reminder, just ask naturally (e.g. "remind me on Dec 12 at 9am that it's Uncle Tom's birthday"). Commands: \`${prefix}remind list\`, \`${prefix}remind cancel <id>\`.`;
}

export async function handlePrefixCommand(ctx: CommandContext): Promise<string | null> {
  const { parsed, settings, chat, canModerateChat } = ctx;
  const prefix = settings.bot_prefix;
  if (!parsed.text.startsWith(prefix)) return null;

  const { head: cmd, rest: argStr } = splitHead(parsed.text.slice(prefix.length));
  if (!cmd) return null;

  switch (cmd) {
    case 'ping':
      return `pong (${settings.bot_name})`;

    case 'id':
      return [
        `*Chat JID:* \`${parsed.chatJid}\``,
        `*Type:* ${parsed.chatType}`,
        `*Respond Mode:* ${chat.respondMode}`,
        `*Moderation:* ${chat.moderateEnabled ? (chat.moderationMode ?? settings.default_delete_mode) : 'off'}`,
        `*Your JID:* \`${parsed.senderJid}\``,
      ].join('\n');

    case 'help':
      return [
        `*${settings.bot_name} Commands* (prefix \`${prefix}\`)`,
        `• \`${prefix}ping\` — health check`,
        `• \`${prefix}id\` — show chat & sender JIDs`,
        `• \`${prefix}delete\` — reply to a message to delete it (admins/mods)`,
        `• \`${prefix}mod list\` — list active moderation rules`,
        `• \`${prefix}mod add <text> [--mode silent|notify|confirm|log] [--warn "msg"] [--global]\``,
        `• \`${prefix}mod remove <id>\``,
        `• \`${prefix}mem list | search <q> | add <text> | del <id>\``,
        `• \`${prefix}remind list | cancel <id>\``,
        `_Or mention/reply to me in natural language to chat, analyze images, annotate memories, or schedule reminders!_`,
      ].join('\n');

    case 'delete':
    case 'del': {
      if (!canModerateChat) {
        return 'Permission denied: only admins/moderators can delete messages.';
      }
      if (!parsed.quotedMessageId) {
        return `Reply to the message you want to delete with \`${prefix}delete\`.`;
      }
      try {
        await ctx.wa.deleteMessage(parsed.chatJid, {
          id: parsed.quotedMessageId,
          participant: parsed.quotedParticipant,
          fromMe: false,
        });
        ctx.moderation.logAction({
          chatJid: parsed.chatJid,
          senderJid: parsed.quotedParticipant ?? 'unknown',
          senderName: '',
          messageId: parsed.quotedMessageId,
          matchedPattern: `${prefix}delete`,
          action: 'manual_delete',
          resolvedBy: parsed.senderJid,
          snippet: parsed.quotedText?.slice(0, 200) ?? '',
        });
        return 'Deleted.';
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return `Could not delete message (is the bot a group admin?): ${msg}`;
      }
    }

    case 'mod':
      return handleModCommand(ctx, argStr);

    case 'mem':
    case 'memory':
      return handleMemCommand(ctx, argStr);

    case 'remind':
    case 'reminders':
      return handleRemindCommand(ctx, argStr);

    default:
      // Unknown prefix word — let LLM decide if it's meant as a prompt
      return null;
  }
}
