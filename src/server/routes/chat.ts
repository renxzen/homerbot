import { Hono } from 'hono';
import { z } from 'zod';
import type { BotAgent } from '../../llm/agent.js';
import type { ConversationStore } from '../../features/conversations.js';
import type { SettingsStore } from '../../features/settings.js';
import type { ChatsStore } from '../../features/chats.js';
import type { ActivityStore } from '../../features/activity.js';
import type { WaClient } from '../../wa/client.js';
import type { ChatRecord } from '../../types.js';
import type { AppEnv } from '../middleware.js';
import { parseJsonBody, parseLimitQuery } from '../http.js';

const MAX_IMAGE_DATA_URL_LEN = 7_500_000; // ~5 MB binary in base64
const ALLOWED_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

const sendChatSchema = z
  .object({
    message: z.string().max(8000).optional().default(''),
    scope: z.string().trim().min(1).max(120).optional().default('global'),
    targetChatJid: z.string().trim().min(1).max(120).nullable().optional().default(null),
    imageDataUrl: z.string().max(MAX_IMAGE_DATA_URL_LEN).nullable().optional().default(null),
  })
  .strict();

function resolveScope(scopeRaw: string | undefined, chats: ChatsStore): {
  scope: string;
  historyKey: string;
  chat: ChatRecord;
} {
  const scope = (scopeRaw || 'global').trim() || 'global';
  if (scope === 'global') {
    const now = Date.now();
    return {
      scope: 'global',
      historyKey: 'dashboard:global',
      chat: {
        jid: 'global',
        name: 'Dashboard (Global)',
        chatType: 'dm',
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
      },
    };
  }

  const found = chats.get(scope);
  if (!found) {
    throw new Error(`Chat scope "${scope}" not found`);
  }

  return {
    scope: found.jid,
    historyKey: `dashboard:${found.jid}`,
    chat: found,
  };
}

export function createDashboardChatRoutes(deps: {
  agent?: BotAgent;
  conversations?: ConversationStore;
  settings: SettingsStore;
  chats: ChatsStore;
  activity: ActivityStore;
  wa: WaClient;
}) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    if (!deps.conversations) {
      return c.json({ historyKey: 'dashboard:global', messages: [] });
    }
    const scopeParam = c.req.query('scope') || 'global';
    const limit = parseLimitQuery(c, 50, 100);
    try {
      const { historyKey } = resolveScope(scopeParam, deps.chats);
      const messages = deps.conversations.getRecent(historyKey, limit);
      return c.json({ historyKey, messages });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Invalid scope' }, 404);
    }
  });

  app.delete('/', (c) => {
    if (!deps.conversations) {
      return c.json({ ok: true });
    }
    const scopeParam = c.req.query('scope') || 'global';
    try {
      const { historyKey } = resolveScope(scopeParam, deps.chats);
      deps.conversations.clear(historyKey);
      return c.json({ ok: true, historyKey });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Invalid scope' }, 404);
    }
  });

  app.post('/', async (c) => {
    if (!deps.agent) {
      return c.json({ error: 'Chat agent is not configured' }, 500);
    }
    const parsed = await parseJsonBody(c, sendChatSchema, 'Invalid chat payload');
    if (!parsed.ok) return parsed.response;

    const userText = parsed.data.message.trim();
    const imageDataUrl = parsed.data.imageDataUrl || null;
    if (!userText && !imageDataUrl) {
      return c.json({ error: 'Message text or an image is required' }, 400);
    }
    if (imageDataUrl && !ALLOWED_IMAGE_DATA_URL_RE.test(imageDataUrl)) {
      return c.json(
        { error: 'Image must be a base64 data URL (JPEG, PNG, or WebP) under 5 MB' },
        400,
      );
    }

    let resolved;
    try {
      resolved = resolveScope(parsed.data.scope, deps.chats);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Invalid scope' }, 404);
    }

    const settings = deps.settings.get();
    const session = c.get('session');
    const botIds = deps.wa.getBotIdentities?.() ?? { jid: null, lid: null };
    const targetReminderChatJid =
      parsed.data.targetChatJid ||
      (resolved.scope !== 'global' ? resolved.scope : botIds.jid ?? null);

    try {
      const result = await deps.agent.runDetailed({
        chat: resolved.chat,
        historyKey: resolved.historyKey,
        settings,
        userText: userText || 'Please describe and analyze this image.',
        senderName: session.username,
        imageDataUrl,
        toolCtx: {
          chatJid: resolved.chat.jid,
          targetReminderChatJid,
          senderJid: `dashboard:${session.username}`,
          senderName: session.username,
          timezone: settings.timezone,
          isGlobalAdmin: true,
          canManageChatData: true,
          canWriteChatMemory: true,
          canModerateChat: true,
          useGlobalMemories: resolved.chat.useGlobalMemories,
        },
      });

      deps.activity.log({
        level: 'info',
        category: 'dashboard-chat',
        chatJid: resolved.scope === 'global' ? null : resolved.scope,
        summary: `Dashboard chat reply (${resolved.chat.name}${imageDataUrl ? ', vision' : ''})`,
      });

      return c.json({
        ...result,
        historyKey: resolved.historyKey,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      deps.activity.log({
        level: 'error',
        category: 'dashboard-chat',
        chatJid: resolved.scope === 'global' ? null : resolved.scope,
        summary: `Dashboard chat error: ${msg}`,
      });
      return c.json({ error: msg }, 502);
    }
  });

  return app;
}
