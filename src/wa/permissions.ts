import type { ChatRecord } from '../types.js';
import { normalizeJidToPhone } from './parser.js';

export interface GroupAdminLookup {
  isWaGroupAdmin(chatJid: string, candidateJids: string[]): Promise<boolean>;
}

export interface PermissionContext {
  globalAdminNumbers: string[];
  chat: ChatRecord | null;
  senderJid: string;
  senderAltJid?: string | null;
  fromMe?: boolean;
}

function normalizePhoneDigits(value: string): string {
  return value.replace(/[^\d]/g, '');
}

function matchesNumberList(
  list: string[],
  senderJid: string,
  senderAltJid?: string | null,
): boolean {
  if (list.length === 0) return false;
  const normalizedList = new Set(list.map(normalizePhoneDigits).filter(Boolean));
  if (normalizedList.size === 0) return false;

  const primaryPhone = normalizeJidToPhone(senderJid);
  if (primaryPhone && normalizedList.has(primaryPhone)) return true;

  const altPhone = normalizeJidToPhone(senderAltJid);
  if (altPhone && normalizedList.has(altPhone)) return true;

  return false;
}

export function extractSenderPhone(
  senderJid: string,
  senderAltJid?: string | null,
): string | null {
  return normalizeJidToPhone(senderJid) ?? normalizeJidToPhone(senderAltJid) ?? null;
}

export function isGlobalBotAdmin(
  ctx: Pick<PermissionContext, 'globalAdminNumbers' | 'senderJid' | 'senderAltJid' | 'fromMe'>,
): boolean {
  if (ctx.fromMe) return true;
  return matchesNumberList(ctx.globalAdminNumbers, ctx.senderJid, ctx.senderAltJid);
}

export function isConfiguredGroupAdmin(
  chat: ChatRecord | null,
  senderJid: string,
  senderAltJid?: string | null,
): boolean {
  if (!chat || chat.adminNumbers.length === 0) return false;
  return matchesNumberList(chat.adminNumbers, senderJid, senderAltJid);
}

export async function canModerateChat(
  ctx: PermissionContext,
  lookup?: GroupAdminLookup,
): Promise<boolean> {
  if (isGlobalBotAdmin(ctx)) return true;
  if (isConfiguredGroupAdmin(ctx.chat, ctx.senderJid, ctx.senderAltJid)) return true;

  if (
    ctx.chat &&
    ctx.chat.chatType === 'group' &&
    ctx.chat.trustWaGroupAdmins !== false &&
    lookup
  ) {
    const candidates = Array.from(
      new Set(
        [ctx.senderJid, ctx.senderAltJid].filter(
          (j): j is string => typeof j === 'string' && j.length > 0,
        ),
      ),
    );
    if (candidates.length > 0) {
      return lookup.isWaGroupAdmin(ctx.chat.jid, candidates);
    }
  }

  return false;
}

export function canManageChatData(ctx: PermissionContext): boolean {
  return (
    isGlobalBotAdmin(ctx) ||
    isConfiguredGroupAdmin(ctx.chat, ctx.senderJid, ctx.senderAltJid)
  );
}

/**
 * Check whether the sender is allowed to trigger bot commands or LLM replies.
 * Admins (global & per-group) and `fromMe` messages are always allowed.
 * When the effective whitelist (per-chat override if set, else global) is empty, everyone is allowed.
 */
export function isAllowedToReply(
  ctx: PermissionContext & { globalAllowedReplyNumbers?: string[] },
): boolean {
  if (isGlobalBotAdmin(ctx)) return true;
  if (isConfiguredGroupAdmin(ctx.chat, ctx.senderJid, ctx.senderAltJid)) return true;

  const chatList = ctx.chat?.allowedReplyNumbers ?? null;
  const effectiveList =
    chatList && chatList.length > 0
      ? chatList
      : (ctx.globalAllowedReplyNumbers ?? []);

  if (effectiveList.length === 0) return true;
  return matchesNumberList(effectiveList, ctx.senderJid, ctx.senderAltJid);
}

/**
 * Check whether the sender is allowed to add chat-scoped memories.
 * Allowed for admins (global & per-group) plus global/per-chat memory writer whitelists.
 * Global memories remain strictly restricted to global bot admins.
 */
export function canWriteChatMemory(
  ctx: PermissionContext & { globalMemoryWriterNumbers?: string[] },
): boolean {
  if (canManageChatData(ctx)) return true;
  if (
    ctx.globalMemoryWriterNumbers &&
    matchesNumberList(ctx.globalMemoryWriterNumbers, ctx.senderJid, ctx.senderAltJid)
  ) {
    return true;
  }
  if (
    ctx.chat &&
    ctx.chat.memoryWriterNumbers.length > 0 &&
    matchesNumberList(ctx.chat.memoryWriterNumbers, ctx.senderJid, ctx.senderAltJid)
  ) {
    return true;
  }
  return false;
}

export async function isExemptFromModeration(
  ctx: PermissionContext,
  lookup?: GroupAdminLookup,
): Promise<boolean> {
  return canModerateChat(ctx, lookup);
}
