import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDatabase, type Db } from '../src/db/index.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import { executeTool, type ToolExecutionContext, type ToolStores } from '../src/llm/tools.js';
import { handlePrefixCommand, type CommandContext } from '../src/bot/commands.js';
import type { ChatRecord, ParsedMessage, RuntimeSettings } from '../src/types.js';
import type { WaClient } from '../src/wa/client.js';

const CHAT_A = '120363000000000001@g.us';
const CHAT_B = '120363000000000002@g.us';

function makeCtx(overrides: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
  return {
    chatJid: CHAT_A,
    senderJid: '51944444444@s.whatsapp.net',
    senderName: 'Tester',
    timezone: 'America/Lima',
    isGlobalAdmin: false,
    canManageChatData: false,
    canModerateChat: false,
    useGlobalMemories: true,
    ...overrides,
  };
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
  stores: ToolStores,
): Promise<Record<string, unknown>> {
  const raw = await executeTool(name, JSON.stringify(args), ctx, stores);
  return JSON.parse(raw) as Record<string, unknown>;
}

describe('executeTool RBAC', () => {
  let db: Db;
  let stores: ToolStores;

  beforeEach(() => {
    db = openDatabase(':memory:');
    stores = {
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation: new ModerationStore(db),
    };
  });

  afterEach(() => {
    db.close();
  });

  it('returns error JSON for malformed args or unknown tool', async () => {
    const ctx = makeCtx({ isGlobalAdmin: true, canManageChatData: true, canModerateChat: true });
    const badJson = JSON.parse(await executeTool('list_reminders', '{not-json', ctx, stores));
    expect(badJson.error).toMatch(/Invalid JSON/i);

    const unknown = await callTool('nonexistent_tool', {}, ctx, stores);
    expect(unknown.error).toMatch(/Unknown tool/i);
  });

  it('denies mutating tools to regular members while allowing search_memories and list_reminders', async () => {
    const mem = stores.memories.create({ scope: CHAT_A, content: 'WiFi is 123456', tags: 'wifi' });
    const secretGlobalMem = stores.memories.create({
      scope: 'global',
      content: 'Personal secret wifi note',
      tags: 'wifi',
    });
    const rem = stores.reminders.create({
      chatJid: CHAT_A,
      message: 'Standup meeting',
      dueAtMs: Date.now() + 3600_000,
      timezone: 'America/Lima',
    });
    const rule = stores.moderation.createRule({ chatJid: CHAT_A, pattern: 'spam' });

    const memberCtx = makeCtx({
      isGlobalAdmin: false,
      canManageChatData: false,
      canModerateChat: false,
    });

    // Regular members CAN save chat-scoped memories (omitted or explicit 'chat')
    const memberSavedOmitted = await callTool(
      'save_memory',
      { content: 'Alice Example likes herbal tea' },
      memberCtx,
      stores,
    );
    expect(memberSavedOmitted.ok).toBe(true);
    expect((memberSavedOmitted.memory as { scope: string }).scope).toBe(CHAT_A);

    const memberSavedChat = await callTool(
      'save_memory',
      { content: 'Team lunch is Thursday', scope: 'chat' },
      memberCtx,
      stores,
    );
    expect(memberSavedChat.ok).toBe(true);
    expect((memberSavedChat.memory as { scope: string }).scope).toBe(CHAT_A);

    // Denied: saving global memories
    expect(
      (await callTool('save_memory', { content: 'hacked', scope: 'global' }, memberCtx, stores)).error,
    ).toMatch(/Permission denied: only global admins/i);

    // Denied mutating tools
    expect((await callTool('delete_memory', { id: mem.id }, memberCtx, stores)).error).toMatch(/Permission denied/i);
    expect(
      (await callTool('create_reminder', { message: 'nope', iso_datetime: '2026-12-12T09:00' }, memberCtx, stores))
        .error,
    ).toMatch(/Permission denied/i);
    expect((await callTool('cancel_reminder', { id: rem.id }, memberCtx, stores)).error).toMatch(/Permission denied/i);
    expect((await callTool('add_moderation_rule', { pattern: 'bad' }, memberCtx, stores)).error).toMatch(
      /Permission denied/i,
    );
    expect((await callTool('remove_moderation_rule', { id: rule.id }, memberCtx, stores)).error).toMatch(
      /Permission denied/i,
    );

    // Denied: listing all memories for non-admins
    expect((await callTool('list_memories', {}, memberCtx, stores)).error).toMatch(/Permission denied/i);

    // Allowed read tools (chat-scoped only; never returns global memories to non-global-admins)
    const searchRes = await callTool('search_memories', { query: 'wifi' }, memberCtx, stores);
    expect(Array.isArray(searchRes.memories)).toBe(true);
    const searchIds = (searchRes.memories as Array<{ id: number }>).map((m) => m.id);
    expect(searchIds).toEqual([mem.id]);
    expect(searchIds).not.toContain(secretGlobalMem.id);

    const listRemRes = await callTool('list_reminders', {}, memberCtx, stores);
    expect(Array.isArray(listRemRes.reminders)).toBe(true);
    expect((listRemRes.reminders as Array<{ id: number }>)[0]!.id).toBe(rem.id);

    // Nothing was mutated
    expect(stores.memories.get(mem.id)).not.toBeNull();
    expect(stores.reminders.get(rem.id)!.status).toBe('pending');
    expect(stores.moderation.getRule(rule.id)).not.toBeNull();
  });

  it('scopes per-group admin to their own chat and blocks global/cross-chat operations', async () => {
    const otherMem = stores.memories.create({ scope: CHAT_B, content: 'Other chat note' });
    const globalMem = stores.memories.create({ scope: 'global', content: 'Global note' });
    const otherRem = stores.reminders.create({
      chatJid: CHAT_B,
      message: 'Other chat reminder',
      dueAtMs: Date.now() + 3600_000,
      timezone: 'America/Lima',
    });
    const otherRule = stores.moderation.createRule({ chatJid: CHAT_B, pattern: 'other' });
    const sharedRule = stores.moderation.createRule({ chatJids: [CHAT_A, CHAT_B], pattern: 'shared' });
    const globalRule = stores.moderation.createRule({ chatJid: null, pattern: 'glob' });

    const groupAdminCtx = makeCtx({
      chatJid: CHAT_A,
      senderJid: '51922222222@s.whatsapp.net',
      isGlobalAdmin: false,
      canManageChatData: true,
      canModerateChat: true,
    });

    // Allowed: chat-scoped memory, reminder, rule
    const savedMem = await callTool(
      'save_memory',
      { content: 'Chat A note', tags: 'a', scope: 'chat' },
      groupAdminCtx,
      stores,
    );
    expect(savedMem.ok).toBe(true);
    const createdMemId = (savedMem.memory as { id: number; scope: string }).id;
    expect((savedMem.memory as { scope: string }).scope).toBe(CHAT_A);

    const savedRem = await callTool(
      'create_reminder',
      { message: 'Chat A meeting', iso_datetime: '2026-12-12T09:00' },
      groupAdminCtx,
      stores,
    );
    expect(savedRem.ok).toBe(true);
    const createdRemId = (savedRem.reminder as { id: number; dueAtMs: number }).id;
    expect(new Date((savedRem.reminder as { dueAtMs: number }).dueAtMs).toISOString()).toBe(
      '2026-12-12T14:00:00.000Z',
    );

    const savedRule = await callTool(
      'add_moderation_rule',
      { pattern: 'spamlink', mode: 'silent' },
      groupAdminCtx,
      stores,
    );
    expect(savedRule.ok).toBe(true);
    const createdRuleId = (savedRule.rule as { id: number; chatJid: string | null }).id;
    expect((savedRule.rule as { chatJid: string | null }).chatJid).toBe(CHAT_A);

    // Denied: global memory & global rule
    expect(
      (await callTool('save_memory', { content: 'Global attempt', scope: 'global' }, groupAdminCtx, stores)).error,
    ).toMatch(/global admins/i);
    expect(
      (await callTool('add_moderation_rule', { pattern: 'evil', global: true }, groupAdminCtx, stores)).error,
    ).toMatch(/global admins/i);

    // Denied: deleting another chat's memory / global memory
    expect((await callTool('delete_memory', { id: otherMem.id }, groupAdminCtx, stores)).error).toMatch(
      /another chat/i,
    );
    expect((await callTool('delete_memory', { id: globalMem.id }, groupAdminCtx, stores)).error).toMatch(
      /global admins/i,
    );

    // Denied: cancelling another chat's reminder
    expect((await callTool('cancel_reminder', { id: otherRem.id }, groupAdminCtx, stores)).error).toBeDefined();
    expect(stores.reminders.get(otherRem.id)!.status).toBe('pending');

    // Denied: removing another chat's, shared multi-chat, or global rule
    expect((await callTool('remove_moderation_rule', { id: otherRule.id }, groupAdminCtx, stores)).error).toMatch(
      /another chat/i,
    );
    expect((await callTool('remove_moderation_rule', { id: sharedRule.id }, groupAdminCtx, stores)).error).toMatch(
      /multiple chats/i,
    );
    expect((await callTool('remove_moderation_rule', { id: globalRule.id }, groupAdminCtx, stores)).error).toMatch(
      /global admins/i,
    );

    // Allowed: deleting/cancelling/removing own chat items
    expect((await callTool('delete_memory', { id: createdMemId }, groupAdminCtx, stores)).ok).toBe(true);
    expect((await callTool('cancel_reminder', { id: createdRemId }, groupAdminCtx, stores)).ok).toBe(true);
    expect((await callTool('remove_moderation_rule', { id: createdRuleId }, groupAdminCtx, stores)).ok).toBe(true);
  });

  it('allows global admin to perform all operations including global and cross-chat actions', async () => {
    const otherMem = stores.memories.create({ scope: CHAT_B, content: 'Other chat note' });
    const otherRem = stores.reminders.create({
      chatJid: CHAT_B,
      message: 'Other chat reminder',
      dueAtMs: Date.now() + 3600_000,
      timezone: 'America/Lima',
    });
    const otherRule = stores.moderation.createRule({ chatJid: CHAT_B, pattern: 'other' });

    const globalCtx = makeCtx({
      chatJid: CHAT_A,
      senderJid: '51911111111@s.whatsapp.net',
      isGlobalAdmin: true,
      canManageChatData: true,
      canModerateChat: true,
    });

    const gMem = await callTool(
      'save_memory',
      { content: 'Global fact', scope: 'global' },
      globalCtx,
      stores,
    );
    expect(gMem.ok).toBe(true);
    expect((gMem.memory as { scope: string }).scope).toBe('global');

    const gRule = await callTool(
      'add_moderation_rule',
      { pattern: 'global-spam', global: true, mode: 'confirm' },
      globalCtx,
      stores,
    );
    expect(gRule.ok).toBe(true);
    expect((gRule.rule as { chatJid: string | null }).chatJid).toBeNull();

    // Cross-chat operations succeed
    expect((await callTool('delete_memory', { id: otherMem.id }, globalCtx, stores)).ok).toBe(true);
    expect((await callTool('cancel_reminder', { id: otherRem.id }, globalCtx, stores)).ok).toBe(true);
    expect((await callTool('remove_moderation_rule', { id: otherRule.id }, globalCtx, stores)).ok).toBe(true);
    expect((await callTool('remove_moderation_rule', { id: (gRule.rule as { id: number }).id }, globalCtx, stores)).ok).toBe(true);
  });

  it('enforces memory privacy and numeric ID validation in prefix commands', async () => {
    stores.memories.create({ scope: CHAT_A, content: 'Group secret schedule' });
    stores.memories.create({ scope: 'global', content: 'Global secret password' });

    const baseChat: ChatRecord = {
      jid: CHAT_A,
      name: 'Group A',
      chatType: 'group',
      respondMode: 'always',
      moderateEnabled: false,
      moderationMode: null,
      deleteWarningText: null,
      confirmTimeoutMinutes: null,
      adminNumbers: [],
      allowedReplyNumbers: null,
      trustWaGroupAdmins: false,
      systemPromptOverride: null,
      useGlobalMemories: true,
      botIsAdmin: false,
      messageCount: 1,
      lastMessageAtMs: Date.now(),
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    };
    const baseSettings = { bot_prefix: '!', bot_name: 'HomerBOT', default_delete_mode: 'confirm' } as RuntimeSettings;
    const makeCmdCtx = (text: string, overrides: Partial<CommandContext> = {}): CommandContext => ({
      parsed: {
        messageId: 'm1',
        chatJid: CHAT_A,
        chatType: 'group',
        senderJid: '51944444444@s.whatsapp.net',
        senderName: 'Member',
        fromMe: false,
        text,
        mentionedJids: [],
        isBotMentioned: false,
        isReplyToBot: false,
        hasImage: false,
        hasQuotedImage: false,
        timestampMs: Date.now(),
      } as ParsedMessage,
      raw: {} as CommandContext['raw'],
      chat: baseChat,
      settings: baseSettings,
      isGlobalAdmin: false,
      canManageChatData: false,
      canModerateChat: false,
      wa: {} as WaClient,
      memories: stores.memories,
      reminders: stores.reminders,
      moderation: stores.moderation,
      ...overrides,
    });

    // Regular member cannot list memories or delete, and cannot see global memories in search
    expect(await handlePrefixCommand(makeCmdCtx('!mem list'))).toMatch(/Permission denied/i);
    expect(await handlePrefixCommand(makeCmdCtx('!mem del 1'))).toMatch(/Permission denied/i);
    // Regular member CAN add chat-scoped memories via !mem add
    const memberAdd = await handlePrefixCommand(makeCmdCtx('!mem add Alice Example prefers decaf'));
    expect(memberAdd).toMatch(/Saved memory/i);
    expect(memberAdd).not.toMatch(/global/i);
    const memberSearch = await handlePrefixCommand(makeCmdCtx('!mem search secret'));
    expect(memberSearch).toContain('Group secret schedule');
    expect(memberSearch).not.toContain('Global secret password');

    // Per-group admin can list chat memories, still cannot see global memories
    const groupAdminList = await handlePrefixCommand(
      makeCmdCtx('!mem list', { canManageChatData: true }),
    );
    expect(groupAdminList).toContain('Group secret schedule');
    expect(groupAdminList).not.toContain('Global secret password');

    // Global admin sees both
    const globalList = await handlePrefixCommand(
      makeCmdCtx('!mem list', { isGlobalAdmin: true, canManageChatData: true }),
    );
    expect(globalList).toContain('Group secret schedule');
    expect(globalList).toContain('Global secret password');

    // Invalid numeric IDs return usage hints instead of #NaN
    expect(
      await handlePrefixCommand(makeCmdCtx('!mod remove abc', { canModerateChat: true })),
    ).toMatch(/Usage:/);
    expect(
      await handlePrefixCommand(makeCmdCtx('!mem del', { canManageChatData: true })),
    ).toMatch(/Usage:/);
    expect(
      await handlePrefixCommand(makeCmdCtx('!remind cancel -5', { canManageChatData: true })),
    ).toMatch(/Usage:/);
  });
});
