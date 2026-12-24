import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import { openDatabase, type Db } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { SettingsStore } from '../src/features/settings.js';
import { ChatsStore } from '../src/features/chats.js';
import { ActivityStore } from '../src/features/activity.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import {
  evaluateImageWithVision,
  parseModerationDecision,
} from '../src/features/moderation-eval.js';
import { MessageRouter } from '../src/bot/router.js';
import type { OpenRouterClient } from '../src/llm/openrouter.js';
import type { WaClient } from '../src/wa/client.js';
import { createLogger } from '../src/logger.js';

const mockExtractImageDataUrl = vi.fn();
vi.mock('../src/features/vision.js', () => ({
  extractImageDataUrl: (...args: unknown[]) => mockExtractImageDataUrl(...args),
}));

function makeFakeWa() {
  const deleted: Array<{ chatJid: string; id: string }> = [];
  const wa = {
    wasSentByBot: () => false,
    getBotIdentities: () => ({
      phoneJid: '51900000001@s.whatsapp.net',
      lidJid: null,
      phone: '51900000001',
    }),
    getGroupInfo: async () => ({
      name: 'Test Group',
      botIsAdmin: true,
      participants: [],
    }),
    isBotAdminInGroup: async () => true,
    isWaGroupAdmin: async () => false,
    deleteMessage: async (chatJid: string, key: { id: string }) => {
      deleted.push({ chatJid, id: key.id });
    },
    sendText: async () => ({ key: { id: 'OUT1' } }),
    react: async () => {},
    editText: async () => {},
  } as unknown as WaClient;
  return { wa, deleted };
}

function makeGroupMsg(opts: {
  chatJid: string;
  id: string;
  text?: string;
  hasImage?: boolean;
  sender?: string;
}): WAMessage {
  const sender = opts.sender ?? '51999999999@s.whatsapp.net';
  return {
    key: {
      remoteJid: opts.chatJid,
      participant: sender,
      id: opts.id,
      fromMe: false,
    },
    pushName: 'Alice',
    message: opts.hasImage
      ? {
          imageMessage: {
            mimetype: 'image/jpeg',
            caption: opts.text ?? '',
          },
        }
      : {
          conversation: opts.text ?? '',
        },
  } as unknown as WAMessage;
}

describe('Vision moderation (per-rule inspectImages)', () => {
  let db: Db;
  let settings: SettingsStore;
  let chats: ChatsStore;
  let moderation: ModerationStore;
  const chatJid = '120363000000000001@g.us';

  beforeEach(() => {
    vi.clearAllMocks();
    db = openDatabase(':memory:');
    const config = loadConfig({
      DATA_DIR: ':memory:',
      DASHBOARD_USERNAME: 'admin',
      DASHBOARD_PASSWORD: 'test-password-123',
      OPENROUTER_API_KEY: 'test-key',
    });
    settings = new SettingsStore(db, config);
    chats = new ChatsStore(db);
    moderation = new ModerationStore(db);
    chats.recordActivity({
      jid: chatJid,
      chatType: 'group',
      name: 'Test Group',
      defaultRespondMode: 'disabled',
    });
    chats.update(chatJid, { moderateEnabled: true, respondMode: 'disabled' });
    mockExtractImageDataUrl.mockResolvedValue({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      mimeType: 'image/jpeg',
      sizeBytes: 3,
    });
  });

  afterEach(() => {
    db.close();
  });

  it('requires evalPrompt when inspectImages is true and persists the flag', () => {
    expect(() =>
      moderation.createRule({
        chatJid,
        pattern: 'no-scam-photos',
        matchType: 'contains',
        inspectImages: true,
        mode: 'silent',
      }),
    ).toThrow(/description/i);

    const rule = moderation.createRule({
      chatJid,
      pattern: 'tiktok',
      matchType: 'contains',
      inspectImages: true,
      evalPrompt: 'Screenshot of a TikTok link or video',
      mode: 'silent',
    });
    expect(rule.inspectImages).toBe(true);
    expect(moderation.getRule(rule.id)?.inspectImages).toBe(true);

    const updated = moderation.updateRule(rule.id, { inspectImages: false });
    expect(updated?.inspectImages).toBe(false);
  });

  it('evaluateImageWithVision sends image_url and parses JSON decision', async () => {
    const chatCompletion = vi.fn().mockResolvedValue({
      content: '{"violates": true, "reason": "Contains QR code scam"}',
      model: 'google/gemini-2.5-flash',
    });
    const openrouter = {
      isConfigured: () => true,
      chatCompletion,
    } as unknown as OpenRouterClient;

    const res = await evaluateImageWithVision({
      openrouter,
      settings: {
        ...settings.get(),
        openrouter_vision_model: 'google/gemini-2.5-flash',
        openrouter_temperature: null,
      },
      imageDataUrl: 'data:image/jpeg;base64,AAAA',
      captionText: 'check this out',
      rulePrompt: 'No QR code scams',
      ruleLabel: 'qr-scam',
    });

    expect(res.violates).toBe(true);
    expect(res.reason).toBe('Contains QR code scam');
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    const callArg = chatCompletion.mock.calls[0]![0];
    expect(callArg.model).toBe('google/gemini-2.5-flash');
    expect(callArg.temperature).toBeNull();
    expect(callArg.maxTokens).toBeGreaterThanOrEqual(1024);
    expect(callArg.messages[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'image_url',
          image_url: { url: 'data:image/jpeg;base64,AAAA' },
        }),
      ]),
    );
  });

  it('follows text -> image waterfall in MessageRouter', async () => {
    const { wa, deleted } = makeFakeWa();
    const chatCompletion = vi.fn().mockResolvedValue({
      content: '{"violates": true, "reason": "TikTok screenshot"}',
      model: 'google/gemini-2.5-flash',
    });
    const openrouter = {
      isConfigured: () => true,
      chatCompletion,
    } as unknown as OpenRouterClient;

    settings.update({
      openrouter_vision_model: 'google/gemini-2.5-flash',
    });

    moderation.createRule({
      chatJid,
      pattern: 'vt.tiktok.com',
      matchType: 'contains',
      inspectImages: true,
      evalPrompt: 'Contains a TikTok link or screenshot',
      mode: 'silent',
    });

    const router = new MessageRouter({
      wa,
      settings,
      chats,
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation,
      activity: new ActivityStore(db),
      agent: {} as never,
      openrouter,
      logger: createLogger('silent'),
      allowAllChats: false,
    });

    // 1. Text-only matching rule -> deletes without touching vision
    await router.handleIncoming(
      makeGroupMsg({ chatJid, id: 'M1', text: 'look https://vt.tiktok.com/abc' }),
    );
    expect(deleted.map((d) => d.id)).toEqual(['M1']);
    expect(mockExtractImageDataUrl).not.toHaveBeenCalled();
    expect(chatCompletion).not.toHaveBeenCalled();

    // 2. Text + image where text matches -> short-circuits before vision
    await router.handleIncoming(
      makeGroupMsg({
        chatJid,
        id: 'M2',
        hasImage: true,
        text: 'https://vt.tiktok.com/xyz',
      }),
    );
    expect(deleted.map((d) => d.id)).toEqual(['M1', 'M2']);
    expect(mockExtractImageDataUrl).not.toHaveBeenCalled();
    expect(chatCompletion).not.toHaveBeenCalled();

    // 3. Text + image where text is false -> falls through to vision and deletes
    await router.handleIncoming(
      makeGroupMsg({
        chatJid,
        id: 'M3',
        hasImage: true,
        text: 'miren esto',
      }),
    );
    expect(deleted.map((d) => d.id)).toEqual(['M1', 'M2', 'M3']);
    expect(mockExtractImageDataUrl).toHaveBeenCalledTimes(1);
    expect(chatCompletion).toHaveBeenCalledTimes(1);

    // 4. Image-only (no caption) -> evaluates image and deletes
    await router.handleIncoming(
      makeGroupMsg({
        chatJid,
        id: 'M4',
        hasImage: true,
      }),
    );
    expect(deleted.map((d) => d.id)).toEqual(['M1', 'M2', 'M3', 'M4']);
    expect(mockExtractImageDataUrl).toHaveBeenCalledTimes(2);
    expect(chatCompletion).toHaveBeenCalledTimes(2);
  });

  it('skips image-only messages when inspectImages is false', async () => {
    const { wa, deleted } = makeFakeWa();
    const chatCompletion = vi.fn();
    const openrouter = {
      isConfigured: () => true,
      chatCompletion,
    } as unknown as OpenRouterClient;

    moderation.createRule({
      chatJid,
      pattern: 'scam',
      matchType: 'system1',
      inspectImages: false,
      evalPrompt: 'Any scam',
      mode: 'silent',
    });

    const router = new MessageRouter({
      wa,
      settings,
      chats,
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation,
      activity: new ActivityStore(db),
      agent: {} as never,
      openrouter,
      logger: createLogger('silent'),
      allowAllChats: false,
    });

    await router.handleIncoming(
      makeGroupMsg({ chatJid, id: 'M5', hasImage: true }),
    );
    expect(deleted).toHaveLength(0);
    expect(mockExtractImageDataUrl).not.toHaveBeenCalled();
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  it('parseModerationDecision tolerates truncated JSON when boolean is present', () => {
    const truncated =
      '{"violates": false, "reason": "Entirely secular chat conversation with no religious imagery or messaging of any kind';
    expect(parseModerationDecision(truncated)).toEqual({
      violates: false,
      reason: null,
    });
    expect(parseModerationDecision('{"violates": true, "reason": "shows a').violates).toBe(true);
  });
});
