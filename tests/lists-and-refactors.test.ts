import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import { openDatabase, type Db } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { AuthService, LoginRateLimiter } from '../src/server/auth.js';
import { SettingsStore } from '../src/features/settings.js';
import { ChatsStore } from '../src/features/chats.js';
import { ConversationStore } from '../src/features/conversations.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import { ListsStore } from '../src/features/lists.js';
import { BotScheduler } from '../src/features/scheduler.js';
import { ActivityStore } from '../src/features/activity.js';
import {
  applyMemoryOptimization,
  previewMemoryOptimization,
} from '../src/features/memory-maintenance.js';
import { BotAgent } from '../src/llm/agent.js';
import { executeTool, type ToolExecutionContext, type ToolStores } from '../src/llm/tools.js';
import { handlePrefixCommand, type CommandContext } from '../src/bot/commands.js';
import { MessageRouter } from '../src/bot/router.js';
import { createApp } from '../src/server/app.js';
import type { ChatRecord, ParsedMessage } from '../src/types.js';
import type { WaClient } from '../src/wa/client.js';
import type { OpenRouterClient } from '../src/llm/openrouter.js';

const CHAT_A = '120363000000000001@g.us';
const CHAT_B = '120363000000000002@g.us';
const MEMBER_JID = '51900000044@s.whatsapp.net';
const GROUP_ADMIN_JID = '51900000022@s.whatsapp.net';
const GLOBAL_ADMIN_JID = '51900000001@s.whatsapp.net';
const ADMIN_USER = 'admin';
const ADMIN_PASS = 'correct-horse-battery';
const DASHBOARD_ORIGIN = 'http://localhost:3000';

function makeGroupMsg(chatJid: string, senderJid: string, id: string, text: string): WAMessage {
  return {
    key: { remoteJid: chatJid, id, fromMe: false, participant: senderJid },
    pushName: 'Alice Example',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: text },
  } as WAMessage;
}

function extractSessionCookie(setCookieHeader: string | null): string {
  expect(setCookieHeader).toBeTruthy();
  const match = setCookieHeader!.match(/homerbot_session=[^;]+/);
  expect(match).not.toBeNull();
  return match![0];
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

describe('Moderation auto-activation & per-chat rule removal', () => {
  let db: Db;
  let chats: ChatsStore;
  let moderation: ModerationStore;
  let settings: SettingsStore;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: '/tmp/homerbot-lists-mod-test',
      TZ: 'America/Lima',
      DASHBOARD_USERNAME: ADMIN_USER,
      DASHBOARD_PASSWORD: ADMIN_PASS,
      DASHBOARD_SECURE_COOKIE: 'false',
      DASHBOARD_ORIGIN,
    });
    const auth = new AuthService(db);
    await auth.ensureAdminUser(ADMIN_USER, ADMIN_PASS);
    settings = new SettingsStore(db, config);
    chats = new ChatsStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    moderation = new ModerationStore(db);
    const lists = new ListsStore(db);
    const activity = new ActivityStore(db);

    app = createApp({
      config,
      logger: createLogger('silent', false),
      auth,
      rateLimiter: new LoginRateLimiter(5, 15 * 60 * 1000),
      wa: {
        getStatus: () => ({
          state: 'open',
          connectedPhone: '51900000099',
          connectedName: 'HomerBOT',
          connectedLid: null,
          lastDisconnectReason: null,
          hasQr: false,
          updatedAtMs: Date.now(),
        }),
      } as unknown as WaClient,
      settings,
      chats,
      memories,
      reminders,
      moderation,
      lists,
      activity,
      openrouter: {} as OpenRouterClient,
      router: {} as MessageRouter,
      staticDir: '/tmp/homerbot-nonexistent-static',
    });
  });

  afterEach(() => {
    db.close();
  });

  async function loginCookie(): Promise<string> {
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: DASHBOARD_ORIGIN,
      },
      body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
    });
    expect(res.status).toBe(200);
    return extractSessionCookie(res.headers.get('set-cookie'));
  }

  it('runs chat-assigned rules when moderateEnabled is false, and gates global rules on moderateEnabled', async () => {
    chats.create({
      jid: CHAT_A,
      name: 'Test Group',
      chatType: 'group',
      respondMode: 'disabled',
      moderateEnabled: false,
    });
    moderation.createRule({ chatJid: CHAT_A, pattern: 'localspam', mode: 'silent' });
    moderation.createRule({ isGlobal: true, chatJids: [], pattern: 'globalspam', mode: 'silent' });

    const deleted: string[] = [];
    const waStub = {
      getBotIdentities: () => ({ jid: '51900000099@s.whatsapp.net', lid: null }),
      wasSentByBot: () => false,
      getGroupInfo: async () => ({ name: 'Test Group', botIsAdmin: true, adminJids: [], adminPhones: [] }),
      isWaGroupAdmin: async () => false,
      sendText: async () => undefined,
      deleteMessage: async (_j: string, key: { id: string }) => {
        deleted.push(key.id);
      },
      setTyping: async () => undefined,
    };

    const router = new MessageRouter({
      wa: waStub as never,
      settings,
      chats,
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation,
      activity: new ActivityStore(db),
      agent: {} as never,
      logger: createLogger('silent'),
    });

    // Chat-assigned rule fires even though moderateEnabled === false
    await router.handleIncoming(makeGroupMsg(CHAT_A, MEMBER_JID, 'm-local-1', 'check localspam'));
    expect(deleted).toEqual(['m-local-1']);

    // Global rule does NOT fire when moderateEnabled === false
    await router.handleIncoming(makeGroupMsg(CHAT_A, MEMBER_JID, 'm-global-1', 'check globalspam'));
    expect(deleted).toEqual(['m-local-1']);

    // Global rule DOES fire when moderateEnabled === true
    chats.update(CHAT_A, { moderateEnabled: true });
    await router.handleIncoming(makeGroupMsg(CHAT_A, MEMBER_JID, 'm-global-2', 'check globalspam'));
    expect(deleted).toEqual(['m-local-1', 'm-global-2']);
  });

  it('attaches and removes chats via moderation API and rejects global rules', async () => {
    const cookie = await loginCookie();
    const chatRule = moderation.createRule({
      chatJids: [CHAT_A],
      pattern: 'promo',
      mode: 'silent',
    });
    const globalRule = moderation.createRule({
      isGlobal: true,
      chatJids: [],
      pattern: 'scam',
      mode: 'silent',
    });

    // Remove the last chat -> keeps isGlobal === false
    const delRes = await app.request(
      `/api/moderation/rules/${chatRule.id}/chats/${encodeURIComponent(CHAT_A)}`,
      {
        method: 'DELETE',
        headers: { cookie, origin: DASHBOARD_ORIGIN },
      },
    );
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { rule: { isGlobal: boolean; chatJids: string[] } };
    expect(delJson.rule.isGlobal).toBe(false);
    expect(delJson.rule.chatJids).toEqual([]);

    // Re-attach chat via POST
    const attachRes = await app.request(`/api/moderation/rules/${chatRule.id}/chats`, {
      method: 'POST',
      headers: {
        cookie,
        origin: DASHBOARD_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ chatJid: CHAT_B }),
    });
    expect(attachRes.status).toBe(200);
    const attachJson = (await attachRes.json()) as { rule: { isGlobal: boolean; chatJids: string[] } };
    expect(attachJson.rule.isGlobal).toBe(false);
    expect(attachJson.rule.chatJids).toEqual([CHAT_B]);

    // Both endpoints return 400 on a global rule
    const gAttach = await app.request(`/api/moderation/rules/${globalRule.id}/chats`, {
      method: 'POST',
      headers: {
        cookie,
        origin: DASHBOARD_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ chatJid: CHAT_A }),
    });
    expect(gAttach.status).toBe(400);

    const gDetach = await app.request(
      `/api/moderation/rules/${globalRule.id}/chats/${encodeURIComponent(CHAT_A)}`,
      {
        method: 'DELETE',
        headers: { cookie, origin: DASHBOARD_ORIGIN },
      },
    );
    expect(gDetach.status).toBe(400);
  });

  it('counts chats with active chat-assigned rules in chats.countEnabled()', () => {
    chats.create({
      jid: CHAT_A,
      name: 'Rule Only Group',
      chatType: 'group',
      respondMode: 'disabled',
      moderateEnabled: false,
    });
    chats.create({
      jid: CHAT_B,
      name: 'Inactive Group',
      chatType: 'group',
      respondMode: 'disabled',
      moderateEnabled: false,
    });

    expect(chats.countEnabled()).toBe(0);
    const rule = moderation.createRule({ chatJid: CHAT_A, pattern: 'badlink', mode: 'silent' });
    expect(chats.countEnabled()).toBe(1);

    moderation.removeChatFromRule(rule.id, CHAT_A);
    expect(chats.countEnabled()).toBe(0);
  });
});

describe('Proactive memory & entity-merge optimization', () => {
  it('BotAgent includes proactive memory-saving instructions in the system prompt', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-proactive-mem-test' });
    const settings = new SettingsStore(db, cfg).get();
    const chats = new ChatsStore(db);
    const chat = chats.create({ jid: CHAT_A, name: 'Test Group', chatType: 'group', respondMode: 'always' });

    let capturedSystem = '';
    const openrouterStub = {
      isConfigured: () => true,
      chatCompletion: vi.fn(async (req: { messages: Array<{ role: string; content: string }> }) => {
        capturedSystem = req.messages.find((m) => m.role === 'system')?.content ?? '';
        return { content: 'Got it!', model: 'test-model', toolCalls: [] };
      }),
    } as unknown as OpenRouterClient;

    const agent = new BotAgent(
      openrouterStub,
      new ConversationStore(db),
      {
        memories: new MemoryStore(db),
        reminders: new ReminderStore(db),
        moderation: new ModerationStore(db),
      },
      createLogger('silent'),
    );

    const reply = await agent.run({
      chat,
      settings,
      userText: 'Alice Example prefers oat milk',
      senderName: 'Alice Example',
      toolCtx: {
        chatJid: CHAT_A,
        senderJid: MEMBER_JID,
        senderName: 'Alice Example',
        timezone: 'America/Lima',
        isGlobalAdmin: false,
        canManageChatData: false,
        canModerateChat: false,
        useGlobalMemories: true,
      },
    });

    expect(reply).toBe('Got it!');
    expect(capturedSystem).toMatch(/proactively/i);
    expect(capturedSystem).toMatch(/save_memory/);
    db.close();
  });

  it('previewMemoryOptimization prompts for entity merging and applyMemoryOptimization merges cleanly', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-merge-mem-test' });
    const settings = new SettingsStore(db, cfg).get();
    const memories = new MemoryStore(db);
    const activity = new ActivityStore(db);

    const m1 = memories.create({ scope: CHAT_A, content: 'Alice Example birthday is May 4', tags: 'alice, birthday' });
    const m2 = memories.create({ scope: CHAT_A, content: 'Alice Example prefers coffee without sugar', tags: 'alice, coffee' });

    let capturedSystem = '';
    const openrouterStub = {
      isConfigured: () => true,
      chatCompletion: vi.fn(async (req: { messages: Array<{ role: string; content: string }> }) => {
        capturedSystem = req.messages.find((m) => m.role === 'system')?.content ?? '';
        return {
          model: 'test-model',
          content: JSON.stringify({
            summary: 'Merged two memories about Alice Example.',
            actions: [
              {
                type: 'merge',
                targetIds: [m1.id, m2.id],
                content: 'Alice Example: birthday is May 4; prefers coffee without sugar.',
                tags: 'alice example, birthday, coffee',
                reason: 'Same person',
              },
            ],
          }),
        };
      }),
    } as unknown as OpenRouterClient;

    const preview = await previewMemoryOptimization({
      memories,
      openrouter: openrouterStub,
      settings,
      scope: CHAT_A,
    });

    expect(capturedSystem).toMatch(/SAME person, entity, place, project, or topic/i);
    expect(preview.actions).toHaveLength(1);
    expect(preview.actions[0]!.type).toBe('merge');

    const applied = applyMemoryOptimization({
      memories,
      activity,
      scope: CHAT_A,
      actions: preview.actions.map((a) => ({
        id: a.id,
        type: a.type,
        scope: a.scope,
        targetIds: a.targetIds,
        proposedContent: a.proposedContent,
        proposedTags: a.proposedTags,
        reason: a.reason,
      })),
      actor: 'admin',
    });

    expect(applied.merged).toBe(1);
    expect(applied.applied).toBe(1);
    const remaining = memories.list({ scope: CHAT_A, includeGlobal: false });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.id).toBe(m1.id);
    expect(remaining[0]!.content).toContain('May 4');
    expect(remaining[0]!.content).toContain('coffee without sugar');
    expect(memories.get(m2.id)).toBeNull();
    db.close();
  });
});

describe('Lists feature (store, tools RBAC, commands, and HTTP API)', () => {
  let db: Db;
  let lists: ListsStore;
  let stores: ToolStores;

  beforeEach(() => {
    db = openDatabase(':memory:');
    lists = new ListsStore(db);
    stores = {
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation: new ModerationStore(db),
      lists,
    };
  });

  afterEach(() => {
    db.close();
  });

  it('ListsStore handles creation, scope uniqueness, CRUD, clearCompleted, cascade delete, and findByName preference', () => {
    const chatList = lists.createList({
      scope: CHAT_A,
      name: 'Groceries',
      items: ['Milk', 'Eggs'],
      createdBy: MEMBER_JID,
      createdByName: 'Alice Example',
    });
    expect(chatList.itemCount).toBe(2);
    expect(chatList.openCount).toBe(2);
    expect(chatList.doneCount).toBe(0);

    // Case-insensitive duplicate rejected in same scope
    expect(() => lists.createList({ scope: CHAT_A, name: 'groceries' })).toThrow(/already exists/i);

    // Same name allowed in different scope
    const globalList = lists.createList({ scope: 'global', name: 'Groceries', items: ['Global item'] });
    expect(globalList.scope).toBe('global');

    // findByName prefers chat scope over global
    expect(lists.findByName('GROCERIES', { scope: CHAT_A, includeGlobal: true })?.id).toBe(chatList.id);
    expect(lists.findByName('groceries', { scope: CHAT_B, includeGlobal: true })?.id).toBe(globalList.id);
    expect(lists.findByName('groceries', { scope: CHAT_B, includeGlobal: false })).toBeNull();

    const added = lists.addItems(chatList.id, ['Bread'], MEMBER_JID, 'Alice Example');
    expect(added).toHaveLength(1);
    const breadId = added[0]!.id;

    const toggled = lists.updateItem(breadId, { done: true, text: 'Sourdough Bread' });
    expect(toggled?.done).toBe(true);
    expect(toggled?.text).toBe('Sourdough Bread');
    expect(toggled?.completedAtMs).not.toBeNull();

    expect(lists.getList(chatList.id)?.doneCount).toBe(1);
    expect(lists.clearCompleted(chatList.id)).toBe(1);
    expect(lists.getItem(breadId)).toBeNull();
    expect(lists.getList(chatList.id)?.itemCount).toBe(2);

    const milkId = chatList.items[0]!.id;
    expect(lists.deleteItem(milkId)).toBe(true);
    expect(lists.getList(chatList.id)?.itemCount).toBe(1);

    // Deleting list cascades to remaining items
    const eggId = chatList.items[1]!.id;
    expect(lists.deleteList(chatList.id)).toBe(true);
    expect(lists.getList(chatList.id)).toBeNull();
    expect(lists.getItem(eggId)).toBeNull();
  });

  it('enforces RBAC across LLM list tools', async () => {
    const globalList = lists.createList({ scope: 'global', name: 'Global Errands', items: ['Renew passport'] });
    const otherChatList = lists.createList({ scope: CHAT_B, name: 'Other Tasks', items: ['Other item'] });

    const memberCtx: ToolExecutionContext = {
      chatJid: CHAT_A,
      senderJid: MEMBER_JID,
      senderName: 'Alice Example',
      timezone: 'America/Lima',
      isGlobalAdmin: false,
      canManageChatData: false,
      canModerateChat: false,
      useGlobalMemories: true,
    };

    const groupAdminCtx: ToolExecutionContext = {
      ...memberCtx,
      senderJid: GROUP_ADMIN_JID,
      canManageChatData: true,
    };

    const globalAdminCtx: ToolExecutionContext = {
      ...memberCtx,
      senderJid: GLOBAL_ADMIN_JID,
      isGlobalAdmin: true,
      canManageChatData: true,
      canModerateChat: true,
    };

    // Member can create chat list and add/toggle/remove items
    const created = await callTool('create_list', { name: 'Trip Packing', items: ['Hat'] }, memberCtx, stores);
    expect(created.ok).toBe(true);
    const tripId = (created.list as { id: number }).id;

    const added = await callTool(
      'add_list_items',
      { name: 'Camping', items: ['Tent'], create_if_missing: true },
      memberCtx,
      stores,
    );
    expect(added.ok).toBe(true);
    const campingId = (added.list as { id: number }).id;

    // Member list_lists excludes global and other chat
    const memberListed = await callTool('list_lists', {}, memberCtx, stores);
    const memberListIds = (memberListed.lists as Array<{ id: number }>).map((l) => l.id);
    expect(memberListIds).toContain(tripId);
    expect(memberListIds).toContain(campingId);
    expect(memberListIds).not.toContain(globalList.id);
    expect(memberListIds).not.toContain(otherChatList.id);

    // Member toggle by text and by ID
    const toggleText = await callTool(
      'toggle_list_item',
      { list_id: tripId, item_text: 'hat', done: true },
      memberCtx,
      stores,
    );
    expect(toggleText.ok).toBe(true);
    const hatItemId = (toggleText.item as { id: number; done: boolean }).id;
    expect((toggleText.item as { done: boolean }).done).toBe(true);

    const toggleId = await callTool(
      'toggle_list_item',
      { item_id: hatItemId, done: false },
      memberCtx,
      stores,
    );
    expect(toggleId.ok).toBe(true);
    expect((toggleId.item as { done: boolean }).done).toBe(false);

    // Toggle back to done and clear_completed
    await callTool('toggle_list_item', { item_id: hatItemId, done: true }, memberCtx, stores);
    const cleared = await callTool(
      'remove_list_item',
      { list_id: tripId, clear_completed: true },
      memberCtx,
      stores,
    );
    expect(cleared.ok).toBe(true);
    expect(cleared.clearedCount).toBe(1);

    // Add another item and remove single item
    const reAdded = await callTool('add_list_items', { list_id: tripId, items: ['Map'] }, memberCtx, stores);
    const mapItemId = (reAdded.added as Array<{ id: number }>)[0]!.id;
    const removedOne = await callTool('remove_list_item', { item_id: mapItemId }, memberCtx, stores);
    expect(removedOne.ok).toBe(true);

    // Member cannot access/create/modify global lists or delete an entire list
    expect((await callTool('get_list', { list_id: globalList.id }, memberCtx, stores)).error).toMatch(/Permission denied/i);
    expect((await callTool('create_list', { name: 'Bad Global', scope: 'global' }, memberCtx, stores)).error).toMatch(
      /global admins/i,
    );
    expect((await callTool('add_list_items', { list_id: globalList.id, items: ['Nope'] }, memberCtx, stores)).error).toMatch(
      /Permission denied/i,
    );
    expect((await callTool('delete_list', { list_id: tripId }, memberCtx, stores)).error).toMatch(/Permission denied/i);

    // Per-group admin CAN delete chat list, CANNOT access/delete global or other-chat list
    expect((await callTool('get_list', { list_id: globalList.id }, groupAdminCtx, stores)).error).toMatch(/Permission denied/i);
    expect((await callTool('delete_list', { list_id: otherChatList.id }, groupAdminCtx, stores)).error).toMatch(
      /another chat/i,
    );
    expect((await callTool('delete_list', { list_id: globalList.id }, groupAdminCtx, stores)).error).toMatch(
      /global admins/i,
    );
    expect((await callTool('delete_list', { list_id: tripId }, groupAdminCtx, stores)).ok).toBe(true);

    // Global admin can access/manage/delete both global and other-chat lists
    const gListed = await callTool('list_lists', {}, globalAdminCtx, stores);
    const gIds = (gListed.lists as Array<{ id: number }>).map((l) => l.id);
    expect(gIds).toContain(globalList.id);
    expect((await callTool('delete_list', { list_id: otherChatList.id }, globalAdminCtx, stores)).ok).toBe(true);
    expect((await callTool('delete_list', { list_id: globalList.id }, globalAdminCtx, stores)).ok).toBe(true);
  });

  it('handles WhatsApp !list / !lists prefix commands with RBAC', async () => {
    const baseChat: ChatRecord = {
      jid: CHAT_A,
      name: 'Test Group',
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
    const settings = { bot_prefix: '!', bot_name: 'HomerBOT', default_delete_mode: 'confirm' } as never;

    const makeCmdCtx = (text: string, overrides: Partial<CommandContext> = {}): CommandContext => ({
      parsed: {
        messageId: 'cmd1',
        chatJid: CHAT_A,
        chatType: 'group',
        senderJid: MEMBER_JID,
        senderName: 'Alice Example',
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
      settings,
      isGlobalAdmin: false,
      canManageChatData: false,
      canModerateChat: false,
      wa: {} as WaClient,
      memories: stores.memories,
      reminders: stores.reminders,
      moderation: stores.moderation,
      lists,
      ...overrides,
    });

    // Global create denied to non-global admin, allowed to global admin
    expect(await handlePrefixCommand(makeCmdCtx('!list create Shared --global'))).toMatch(/Permission denied/i);
    expect(
      await handlePrefixCommand(makeCmdCtx('!lists create Shared --global', { isGlobalAdmin: true, canManageChatData: true })),
    ).toMatch(/Created list/i);

    // Regular member creates chat list
    const createdMsg = await handlePrefixCommand(makeCmdCtx('!list create Market'));
    expect(createdMsg).toMatch(/Created list/i);
    const market = lists.findByName('Market', { scope: CHAT_A })!;

    // List command shows Market (not global Shared for regular member)
    const listedMsg = await handlePrefixCommand(makeCmdCtx('!list'));
    expect(listedMsg).toContain('Market');
    expect(listedMsg).not.toContain('Shared');

    // Add via colon and via numeric ID
    expect(await handlePrefixCommand(makeCmdCtx('!list add Market: Apples'))).toMatch(/Added/i);
    expect(await handlePrefixCommand(makeCmdCtx(`!list add ${market.id} Oranges`))).toMatch(/Added/i);

    const shown = await handlePrefixCommand(makeCmdCtx('!list show Market'));
    expect(shown).toContain('Apples');
    expect(shown).toContain('Oranges');

    const [apples, oranges] = lists.getItems(market.id);

    // Done / undo / clear / rm
    expect(await handlePrefixCommand(makeCmdCtx(`!list done ${apples!.id}`))).toMatch(/Checked off/i);
    expect(lists.getItem(apples!.id)?.done).toBe(true);
    expect(await handlePrefixCommand(makeCmdCtx(`!list undo ${apples!.id}`))).toMatch(/Reopened/i);
    expect(lists.getItem(apples!.id)?.done).toBe(false);
    expect(await handlePrefixCommand(makeCmdCtx(`!list done ${apples!.id}`))).toMatch(/Checked off/i);
    expect(await handlePrefixCommand(makeCmdCtx('!list clear Market'))).toMatch(/Cleared 1/i);
    expect(lists.getItem(apples!.id)).toBeNull();
    expect(await handlePrefixCommand(makeCmdCtx(`!list rm ${oranges!.id}`))).toMatch(/Removed/i);
    expect(lists.getItem(oranges!.id)).toBeNull();

    // Del is admin-only
    expect(await handlePrefixCommand(makeCmdCtx(`!list del ${market.id}`))).toMatch(/Permission denied/i);
    expect(
      await handlePrefixCommand(makeCmdCtx(`!list del ${market.id}`, { canManageChatData: true })),
    ).toMatch(/Deleted list/i);
    expect(lists.getList(market.id)).toBeNull();
  });

  it('supports authenticated HTTP API CRUD on /api/lists', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: '/tmp/homerbot-lists-api-test',
      TZ: 'America/Lima',
      DASHBOARD_USERNAME: ADMIN_USER,
      DASHBOARD_PASSWORD: ADMIN_PASS,
      DASHBOARD_SECURE_COOKIE: 'false',
      DASHBOARD_ORIGIN,
    });
    const auth = new AuthService(db);
    await auth.ensureAdminUser(ADMIN_USER, ADMIN_PASS);
    const app = createApp({
      config,
      logger: createLogger('silent', false),
      auth,
      rateLimiter: new LoginRateLimiter(5, 15 * 60 * 1000),
      wa: {
        getStatus: () => ({
          state: 'open',
          connectedPhone: '51900000099',
          connectedName: 'HomerBOT',
          connectedLid: null,
          lastDisconnectReason: null,
          hasQr: false,
          updatedAtMs: Date.now(),
        }),
      } as unknown as WaClient,
      settings: new SettingsStore(db, config),
      chats: new ChatsStore(db),
      memories: stores.memories,
      reminders: stores.reminders,
      moderation: stores.moderation,
      lists,
      activity: new ActivityStore(db),
      openrouter: {} as OpenRouterClient,
      router: {} as MessageRouter,
      staticDir: '/tmp/homerbot-nonexistent-static',
    });

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: DASHBOARD_ORIGIN },
      body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
    });
    const cookie = extractSessionCookie(loginRes.headers.get('set-cookie'));
    const headers = { cookie, origin: DASHBOARD_ORIGIN, 'content-type': 'application/json' };

    // POST /api/lists
    const createRes = await app.request('/api/lists', {
      method: 'POST',
      headers,
      body: JSON.stringify({ scope: CHAT_A, name: 'Weekend Chores', items: ['Mow lawn'] }),
    });
    expect(createRes.status).toBe(201);
    const { list: created } = (await createRes.json()) as { list: { id: number; items: Array<{ id: number }> } };

    // GET /api/lists
    const getRes = await app.request(`/api/lists?scope=${encodeURIComponent(CHAT_A)}`, {
      headers: { cookie },
    });
    expect(getRes.status).toBe(200);
    const { lists: fetched } = (await getRes.json()) as { lists: Array<{ id: number; name: string }> };
    expect(fetched.some((l) => l.id === created.id && l.name === 'Weekend Chores')).toBe(true);

    // POST /api/lists/:id/items
    const addRes = await app.request(`/api/lists/${created.id}/items`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ items: ['Wash car', 'Buy soap'] }),
    });
    expect(addRes.status).toBe(201);
    const addJson = (await addRes.json()) as { items: Array<{ id: number; text: string }> };
    expect(addJson.items).toHaveLength(2);
    const washId = addJson.items[0]!.id;
    const soapId = addJson.items[1]!.id;

    // PATCH /api/lists/:id/items/:itemId
    const patchRes = await app.request(`/api/lists/${created.id}/items/${washId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ done: true }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { item: { done: boolean } };
    expect(patchJson.item.done).toBe(true);

    // POST /api/lists/:id/clear-completed
    const clearRes = await app.request(`/api/lists/${created.id}/clear-completed`, {
      method: 'POST',
      headers: { cookie, origin: DASHBOARD_ORIGIN },
    });
    expect(clearRes.status).toBe(200);
    const clearJson = (await clearRes.json()) as { removed: number };
    expect(clearJson.removed).toBe(1);

    // DELETE /api/lists/:id/items/:itemId
    const delItemRes = await app.request(`/api/lists/${created.id}/items/${soapId}`, {
      method: 'DELETE',
      headers: { cookie, origin: DASHBOARD_ORIGIN },
    });
    expect(delItemRes.status).toBe(200);

    // DELETE /api/lists/:id
    const delListRes = await app.request(`/api/lists/${created.id}`, {
      method: 'DELETE',
      headers: { cookie, origin: DASHBOARD_ORIGIN },
    });
    expect(delListRes.status).toBe(200);
    expect(lists.getList(created.id)).toBeNull();
  });

  it('returns timezone-formatted timestamps and lastAddedItem in list_lists and get_list tools', async () => {
    const shopping = lists.createList({
      scope: CHAT_A,
      name: 'Weekly Shopping',
      items: ['Milk'],
      createdBy: MEMBER_JID,
      createdByName: 'Alice Example',
    });
    const added = lists.addItems(shopping.id, ['Coffee beans'], GROUP_ADMIN_JID, 'Bob Example');
    const coffeeId = added[0]!.id;
    lists.updateItem(coffeeId, { done: true });

    const ctx: ToolExecutionContext = {
      chatJid: CHAT_A,
      senderJid: MEMBER_JID,
      senderName: 'Alice Example',
      timezone: 'America/Lima',
      isGlobalAdmin: false,
      canManageChatData: false,
      canModerateChat: false,
      useGlobalMemories: true,
    };

    const listed = await callTool('list_lists', {}, ctx, stores);
    const summary = (listed.lists as Array<Record<string, unknown>>).find(
      (l) => l.id === shopping.id,
    )!;
    expect(typeof summary.formattedCreatedAt).toBe('string');
    expect(typeof summary.formattedUpdatedAt).toBe('string');
    const summaryLast = summary.lastAddedItem as Record<string, unknown>;
    expect(summaryLast.text).toBe('Coffee beans');
    expect(summaryLast.createdByName).toBe('Bob Example');
    expect(typeof summaryLast.formattedCreatedAt).toBe('string');
    expect(typeof summaryLast.formattedCompletedAt).toBe('string');

    // Even when include_done is false, lastAddedItem still identifies the latest added item
    const detailed = await callTool(
      'get_list',
      { name: 'Weekly Shopping', include_done: false },
      ctx,
      stores,
    );
    expect(detailed.ok).toBe(true);
    const listObj = detailed.list as Record<string, unknown>;
    expect(typeof listObj.formattedCreatedAt).toBe('string');
    expect(typeof listObj.formattedUpdatedAt).toBe('string');
    const detailLast = listObj.lastAddedItem as Record<string, unknown>;
    expect(detailLast.text).toBe('Coffee beans');
    expect(detailLast.createdByName).toBe('Bob Example');
    const visibleItems = listObj.items as Array<Record<string, unknown>>;
    expect(visibleItems).toHaveLength(1);
    expect(visibleItems[0]!.text).toBe('Milk');
    expect(typeof visibleItems[0]!.formattedCreatedAt).toBe('string');
    expect(visibleItems[0]!.formattedCompletedAt).toBeNull();
  });

  it('links reminders to live lists via create_reminder, scheduler delivery, and /api/reminders', async () => {
    const shopping = lists.createList({
      scope: CHAT_A,
      name: "This Week's Shopping",
      items: ['Milk', 'Eggs'],
      createdBy: MEMBER_JID,
      createdByName: 'Alice Example',
    });
    const globalList = lists.createList({
      scope: 'global',
      name: 'Private Global List',
      items: ['Secret task'],
    });

    const groupAdminCtx: ToolExecutionContext = {
      chatJid: CHAT_A,
      senderJid: GROUP_ADMIN_JID,
      senderName: 'Bob Example',
      timezone: 'America/Lima',
      isGlobalAdmin: false,
      canManageChatData: true,
      canModerateChat: true,
      useGlobalMemories: true,
    };

    // Per-group admin cannot link a global list
    const deniedGlobal = await callTool(
      'create_reminder',
      {
        message: 'Check global list',
        iso_datetime: '2026-12-25T10:00',
        list_id: globalList.id,
      },
      groupAdminCtx,
      stores,
    );
    expect(deniedGlobal.error).toMatch(/global admins/i);

    // Link by list_name
    const createdRem = await callTool(
      'create_reminder',
      {
        message: 'Time to go shopping!',
        iso_datetime: '2026-12-25T10:00',
        list_name: "This Week's Shopping",
      },
      groupAdminCtx,
      stores,
    );
    expect(createdRem.ok).toBe(true);
    const remObj = createdRem.reminder as { id: number; listId: number | null; dueAtMs: number };
    expect(remObj.listId).toBe(shopping.id);
    expect((createdRem.linkedList as { name: string }).name).toBe("This Week's Shopping");

    // list_reminders includes linkedListName
    const listedRems = await callTool('list_reminders', {}, groupAdminCtx, stores);
    const firstRem = (listedRems.reminders as Array<Record<string, unknown>>)[0]!;
    expect(firstRem.linkedListName).toBe("This Week's Shopping");

    // Mutate the list AFTER creating the reminder: mark Milk done and add Avocados
    lists.updateItem(shopping.items[0]!.id, { done: true });
    lists.addItems(shopping.id, ['Avocados'], MEMBER_JID, 'Alice Example');

    // Deliver via BotScheduler.tick() and confirm live unchecked items are sent
    const sentMessages: string[] = [];
    const waStub = {
      getStatus: () => ({
        state: 'open',
        connectedPhone: '51900000099',
        connectedName: 'HomerBOT',
        connectedLid: null,
        lastDisconnectReason: null,
        hasQr: false,
        updatedAtMs: Date.now(),
      }),
      sendText: async (_jid: string, text: string) => {
        sentMessages.push(text);
        return undefined;
      },
      pruneMessageCache: () => {},
    } as unknown as WaClient;

    const scheduler = new BotScheduler(
      stores.reminders,
      stores.moderation,
      new ActivityStore(db),
      waStub,
      createLogger('silent'),
      { lists },
    );

    await scheduler.tick(remObj.dueAtMs + 1000);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('Time to go shopping!');
    expect(sentMessages[0]).toContain("This Week's Shopping");
    expect(sentMessages[0]).toContain('• Eggs');
    expect(sentMessages[0]).toContain('• Avocados');
    expect(sentMessages[0]).not.toContain('• Milk');

    // Deleting a linked list sets list_id to NULL cleanly (ON DELETE SET NULL)
    const rem2 = stores.reminders.create({
      chatJid: CHAT_A,
      message: 'Another reminder',
      dueAtMs: Date.now() + 60_000,
      timezone: 'America/Lima',
      listId: shopping.id,
    });
    expect(rem2.listId).toBe(shopping.id);
    lists.deleteList(shopping.id);
    expect(stores.reminders.get(rem2.id)?.listId).toBeNull();

    // REST API /api/reminders validates listId
    const config = loadConfig({
      DATA_DIR: '/tmp/homerbot-rem-list-api',
      DASHBOARD_ORIGIN,
      DASHBOARD_SECURE_COOKIE: 'false',
    });
    const auth = new AuthService(db);
    await auth.ensureAdminUser(ADMIN_USER, ADMIN_PASS);
    const app = createApp({
      config,
      logger: createLogger('silent'),
      auth,
      rateLimiter: new LoginRateLimiter(),
      wa: waStub,
      settings: new SettingsStore(db, config),
      chats: new ChatsStore(db),
      memories: stores.memories,
      reminders: stores.reminders,
      moderation: stores.moderation,
      lists,
      activity: new ActivityStore(db),
      openrouter: {} as OpenRouterClient,
      router: {} as MessageRouter,
      staticDir: '/tmp/homerbot-nonexistent-static',
    });

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: DASHBOARD_ORIGIN },
      body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
    });
    const cookie = extractSessionCookie(loginRes.headers.get('set-cookie'));
    const headers = { cookie, origin: DASHBOARD_ORIGIN, 'content-type': 'application/json' };

    const badRes = await app.request('/api/reminders', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        chatJid: CHAT_A,
        message: 'Invalid list ref',
        dueAtMs: Date.now() + 120_000,
        listId: 999999,
      }),
    });
    expect(badRes.status).toBe(400);

    const okRes = await app.request('/api/reminders', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        chatJid: CHAT_A,
        message: 'Linked via API',
        dueAtMs: Date.now() + 120_000,
        listId: globalList.id,
      }),
    });
    expect(okRes.status).toBe(201);
    const okJson = (await okRes.json()) as { reminder: { listId: number | null } };
    expect(okJson.reminder.listId).toBe(globalList.id);
  });
});
