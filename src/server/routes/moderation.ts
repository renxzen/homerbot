import { Hono } from 'hono';
import { z } from 'zod';
import {
  ruleCreateSchema,
  ruleUpdateSchema,
  type ModerationStore,
} from '../../features/moderation.js';
import { evaluateMessageWithSystem1 } from '../../features/moderation-eval.js';
import type { SettingsStore } from '../../features/settings.js';
import type { ModelProfilesStore } from '../../features/model-profiles.js';
import type { OpenRouterClient } from '../../llm/openrouter.js';
import type { PendingDeletionStatus } from '../../types.js';
import type { MessageRouter } from '../../bot/router.js';
import type { AppEnv } from '../middleware.js';
import { parseIntId, parseJsonBody, parseLimitQuery } from '../http.js';

const resolveSchema = z.object({
  decision: z.enum(['approve', 'reject']),
});

const evalTestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  rulePrompt: z.string().trim().min(1).max(2000),
  ruleLabel: z.string().trim().max(200).optional(),
});

const ruleChatAttachSchema = z
  .object({
    chatJid: z.string().trim().min(1).max(120),
  })
  .strict();

export function createModerationRoutes(
  moderation: ModerationStore,
  router: MessageRouter,
  deps?: {
    settings?: SettingsStore;
    openrouter?: OpenRouterClient;
    modelProfiles?: ModelProfilesStore;
  },
) {
  const app = new Hono<AppEnv>();

  app.get('/rules', (c) => {
    const chatJid = c.req.query('chatJid') || undefined;
    const includeGlobal = c.req.query('includeGlobal') !== 'false';
    const rules = moderation.listRules({ chatJid, enabledOnly: false, includeGlobal });
    return c.json({ rules });
  });

  app.post('/rules', async (c) => {
    const parsed = await parseJsonBody(c, ruleCreateSchema, 'Invalid rule payload', {
      merge: (raw) => ({ ...raw, createdBy: c.get('session').username }),
    });
    if (!parsed.ok) return parsed.response;
    const rule = moderation.createRule(parsed.data);
    return c.json({ rule }, 201);
  });

  app.patch('/rules/:id', async (c) => {
    const idRes = parseIntId(c, 'rule ID');
    if (!idRes.ok) return idRes.response;
    const parsed = await parseJsonBody(c, ruleUpdateSchema, 'Invalid update payload');
    if (!parsed.ok) return parsed.response;
    try {
      const updated = moderation.updateRule(idRes.id, parsed.data);
      if (!updated) return c.json({ error: 'Rule not found' }, 404);
      return c.json({ rule: updated });
    } catch (err) {
      if (err instanceof z.ZodError) {
        return c.json({ error: err.issues[0]?.message ?? 'Invalid rule update' }, 400);
      }
      throw err;
    }
  });

  app.delete('/rules/:id', (c) => {
    const idRes = parseIntId(c, 'rule ID');
    if (!idRes.ok) return idRes.response;
    const ok = moderation.deleteRule(idRes.id);
    if (!ok) return c.json({ error: 'Rule not found' }, 404);
    return c.json({ ok: true });
  });

  app.post('/rules/:id/chats', async (c) => {
    const idRes = parseIntId(c, 'rule ID');
    if (!idRes.ok) return idRes.response;
    const parsed = await parseJsonBody(c, ruleChatAttachSchema, 'chatJid is required');
    if (!parsed.ok) return parsed.response;
    const existing = moderation.getRule(idRes.id);
    if (!existing) return c.json({ error: 'Rule not found' }, 404);
    if (existing.isGlobal) {
      return c.json({ error: 'Cannot attach individual chats to a global rule' }, 400);
    }
    const updated = moderation.addChatToRule(idRes.id, parsed.data.chatJid);
    return c.json({ rule: updated });
  });

  app.delete('/rules/:id/chats/:chatJid', (c) => {
    const idRes = parseIntId(c, 'rule ID');
    if (!idRes.ok) return idRes.response;
    const chatJid = decodeURIComponent(c.req.param('chatJid'));
    const existing = moderation.getRule(idRes.id);
    if (!existing) return c.json({ error: 'Rule not found' }, 404);
    if (existing.isGlobal) {
      return c.json(
        { error: 'Cannot remove an individual chat from a global rule; disable global rules for that chat instead' },
        400,
      );
    }
    const updated = moderation.removeChatFromRule(idRes.id, chatJid);
    return c.json({ rule: updated });
  });

  app.post('/eval/test', async (c) => {
    if (!deps?.openrouter || !deps?.settings) {
      return c.json({ error: 'System 1 evaluator is not configured' }, 500);
    }
    const parsed = await parseJsonBody(c, evalTestSchema, 'message and rulePrompt are required');
    if (!parsed.ok) return parsed.response;
    const result = await evaluateMessageWithSystem1({
      openrouter: deps.openrouter,
      modelProfiles: deps.modelProfiles,
      settings: deps.settings.get(),
      messageText: parsed.data.message,
      rulePrompt: parsed.data.rulePrompt,
      ruleLabel: parsed.data.ruleLabel,
    });
    return c.json(result, result.error ? 502 : 200);
  });

  app.get('/pending', (c) => {
    const statusParam = c.req.query('status');
    const status = (
      statusParam && ['pending', 'approved', 'rejected', 'expired', 'failed'].includes(statusParam)
        ? statusParam
        : undefined
    ) as PendingDeletionStatus | undefined;
    const pending = moderation.listPendingDeletions(status, 100);
    return c.json({ pending });
  });

  app.post('/pending/:id/resolve', async (c) => {
    const idRes = parseIntId(c, 'pending ID');
    if (!idRes.ok) return idRes.response;
    const parsed = await parseJsonBody(c, resolveSchema, 'decision must be "approve" or "reject"', {
      fixedError: true,
    });
    if (!parsed.ok) return parsed.response;
    const resolvedBy = `dashboard:${c.get('session').username}`;
    const updated = await router.resolvePending(idRes.id, parsed.data.decision, resolvedBy);
    if (!updated) {
      return c.json({ error: 'Pending deletion not found or already resolved' }, 404);
    }
    return c.json({ pending: updated });
  });

  app.get('/logs', (c) => {
    const chatJid = c.req.query('chatJid') || undefined;
    const logs = moderation.listLogs({
      chatJid,
      limit: parseLimitQuery(c, 100),
    });
    return c.json({ logs });
  });

  return app;
}
