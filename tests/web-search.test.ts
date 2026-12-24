import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { SettingsStore } from '../src/features/settings.js';
import { ModelProfilesStore } from '../src/features/model-profiles.js';
import { ConversationStore } from '../src/features/conversations.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import {
  buildOpenRouterWebSearchTool,
  createWebSearchService,
  resolveWebSearchBackend,
  searchWithSearxng,
} from '../src/features/web-search.js';
import { executeTool } from '../src/llm/tools.js';
import { BotAgent } from '../src/llm/agent.js';
import { OpenRouterClient, type ToolDefinition } from '../src/llm/openrouter.js';
import type { ChatRecord } from '../src/types.js';

function makeDummyChat(): ChatRecord {
  const now = Date.now();
  return {
    jid: '123@g.us',
    name: 'Test Group',
    chatType: 'group',
    respondMode: 'always',
    moderateEnabled: false,
    moderationMode: null,
    deleteWarningText: null,
    confirmTimeoutMinutes: null,
    adminNumbers: [],
    allowedReplyNumbers: null,
    memoryWriterNumbers: [],
    trustWaGroupAdmins: true,
    systemPromptOverride: null,
    useGlobalMemories: true,
    botIsAdmin: true,
    messageCount: 0,
    lastMessageAtMs: null,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

describe('Web search (openrouter:web_search + SearXNG)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('seeds migration v7 defaults and rejects secret SearXNG keys in runtime settings', () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({
      DATA_DIR: '/tmp/homerbot-ws-test',
      SEARXNG_BASE_URL: 'http://searxng:8080/',
      SEARXNG_API_KEY: 'secret-searx-key',
    });
    const store = new SettingsStore(db, cfg);
    const resp = store.toResponse();

    expect(resp.settings.web_search_enabled).toBe(true);
    expect(resp.settings.web_search_provider).toBe('openrouter');
    expect(resp.settings.web_search_engine).toBe('parallel');
    expect(resp.settings.web_search_max_results).toBe(5);
    expect(resp.env.searxngConfigured).toBe(true);
    expect(resp.env.searxngBaseUrl).toBe('http://searxng:8080');
    expect(JSON.stringify(resp)).not.toContain('secret-searx-key');

    expect(() => store.update({ searxng_api_key: 'override' } as never)).toThrow();
    expect(() => store.update({ searxng_base_url: 'http://evil' } as never)).toThrow();
    db.close();
  });

  it('builds OpenRouter server tool & resolves backend properly', () => {
    expect(
      buildOpenRouterWebSearchTool({ web_search_engine: 'parallel', web_search_max_results: 4 }),
    ).toEqual({
      type: 'openrouter:web_search',
      parameters: { max_results: 4, engine: 'parallel' },
    });

    expect(
      buildOpenRouterWebSearchTool({ web_search_engine: 'auto', web_search_max_results: 5 }),
    ).toEqual({
      type: 'openrouter:web_search',
      parameters: { max_results: 5 },
    });

    expect(
      resolveWebSearchBackend({ web_search_enabled: false, web_search_provider: 'openrouter' }, true),
    ).toBe('disabled');
    expect(
      resolveWebSearchBackend({ web_search_enabled: true, web_search_provider: 'openrouter' }, false),
    ).toBe('openrouter');
    expect(
      resolveWebSearchBackend({ web_search_enabled: true, web_search_provider: 'searxng' }, false),
    ).toBe('disabled');
    expect(
      resolveWebSearchBackend({ web_search_enabled: true, web_search_provider: 'searxng' }, true),
    ).toBe('searxng');
  });

  it('searchWithSearxng queries /search?format=json with optional Bearer token and normalizes results', async () => {
    let capturedUrl = '';
    let capturedAuth: string | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedAuth = (init?.headers as Record<string, string>)?.Authorization;
        return new Response(
          JSON.stringify({
            results: [
              { title: 'Result 1', url: 'https://example.com/1', content: 'Snippet   one' },
              { title: 'No URL', content: 'Should skip' },
              { title: 'Result 2', url: 'https://example.com/2', content: 'Snippet two' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const results = await searchWithSearxng({
      baseUrl: 'http://searxng:8080/',
      apiKey: 'my-token',
      query: 'lima weather',
      maxResults: 2,
    });
    expect(capturedUrl).toBe('http://searxng:8080/search?q=lima+weather&format=json');
    expect(capturedAuth).toBe('Bearer my-token');
    expect(results).toEqual([
      { title: 'Result 1', url: 'https://example.com/1', content: 'Snippet one' },
      { title: 'Result 2', url: 'https://example.com/2', content: 'Snippet two' },
    ]);
  });

  it('BotAgent attaches openrouter:web_search vs SearXNG function tool and records citations', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({
      DATA_DIR: '/tmp/homerbot-ws-agent',
      OPENROUTER_API_KEY: 'sk-test',
      SEARXNG_BASE_URL: 'http://searxng:8080',
    });
    const settings = new SettingsStore(db, cfg);
    const modelProfiles = new ModelProfilesStore(db);
    const conversations = new ConversationStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const webSearch = createWebSearchService({
      searxngBaseUrl: cfg.searxngBaseUrl,
      searxngApiKey: '',
    });

    const capturedTools: ToolDefinition[][] = [];
    const openrouterStub = {
      isConfigured: () => true,
      chatCompletion: async (params: { tools?: ToolDefinition[] }) => {
        capturedTools.push(params.tools ?? []);
        return {
          content: '1 USD is 3.47 PEN.',
          toolCalls: [],
          citations: [{ title: 'Rates', url: 'https://example.com/rates' }],
          finishReason: 'stop',
          model: 'deepseek/deepseek-v4.1-flash-1214',
        };
      },
    } as unknown as OpenRouterClient;

    const agent = new BotAgent(
      openrouterStub,
      conversations,
      { memories, reminders, moderation, webSearch },
      createLogger('silent'),
      modelProfiles,
    );

    const baseCtx = {
      chatJid: '123@g.us',
      senderJid: '51911111111@s.whatsapp.net',
      senderName: 'User',
      timezone: 'America/Lima',
      isGlobalAdmin: false,
      canManageChatData: false,
      canModerateChat: false,
      useGlobalMemories: true,
    };

    // 1. OpenRouter server tool mode
    const resOr = await agent.runDetailed({
      chat: makeDummyChat(),
      settings: settings.get(),
      userText: 'usd to pen?',
      senderName: 'User',
      toolCtx: baseCtx,
    });
    expect(capturedTools[0].some((t) => t.type === 'openrouter:web_search')).toBe(true);
    expect(resOr.toolsUsed).toEqual([{ name: 'openrouter:web_search', ok: true }]);

    // 2. SearXNG mode uses client-side function tool
    settings.update({ web_search_provider: 'searxng' });
    await agent.runDetailed({
      chat: makeDummyChat(),
      settings: settings.get(),
      userText: 'usd to pen?',
      senderName: 'User',
      toolCtx: baseCtx,
    });
    expect(capturedTools[1].some((t) => t.type === 'openrouter:web_search')).toBe(false);
    expect(
      capturedTools[1].some((t) => t.type === 'function' && t.function.name === 'web_search'),
    ).toBe(true);

    // 3. Disabled mode attaches neither
    settings.update({ web_search_enabled: false });
    await agent.runDetailed({
      chat: makeDummyChat(),
      settings: settings.get(),
      userText: 'hi',
      senderName: 'User',
      toolCtx: baseCtx,
    });
    expect(capturedTools[2].some((t) => t.type === 'openrouter:web_search')).toBe(false);
    expect(
      capturedTools[2].some((t) => t.type === 'function' && t.function.name === 'web_search'),
    ).toBe(false);

    // 4. executeTool('web_search') reports error when unconfigured
    const unconfiguredRes = JSON.parse(
      await executeTool('web_search', JSON.stringify({ query: 'news' }), baseCtx, {
        memories,
        reminders,
        moderation,
      }),
    ) as { error?: string };
    expect(unconfiguredRes.error).toMatch(/SEARXNG_BASE_URL/i);

    db.close();
  });

  it('OpenRouterClient.chatCompletion extracts url_citation annotations', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            model: 'deepseek/deepseek-v4.1-flash-1214',
            choices: [
              {
                message: {
                  content: 'Updated rate.',
                  annotations: [
                    { type: 'url_citation', url_citation: { url: 'https://example.com/a', title: 'A' } },
                    { type: 'url_citation', url_citation: { url: 'https://example.com/a', title: 'A dup' } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    const client = new OpenRouterClient({
      apiKey: 'sk-test',
      baseUrl: 'https://openrouter.ai/api/v1',
    });
    const res = await client.chatCompletion({
      model: 'deepseek/deepseek-v4.1-flash-1214',
      messages: [{ role: 'user', content: 'rate?' }],
      tools: [{ type: 'openrouter:web_search', parameters: { engine: 'parallel', max_results: 3 } }],
    });
    expect(res.citations).toEqual([{ title: 'A', url: 'https://example.com/a' }]);
  });
});
