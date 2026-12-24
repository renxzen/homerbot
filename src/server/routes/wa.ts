import { Hono } from 'hono';
import { z } from 'zod';
import type { WaClient } from '../../wa/client.js';
import type { ChatsStore } from '../../features/chats.js';
import type { ActivityStore } from '../../features/activity.js';
import type { AppEnv } from '../middleware.js';
import { parseJsonBody } from '../http.js';

const pairSchema = z.object({
  phoneNumber: z.string().trim().min(7).max(20),
});

const inviteInfoSchema = z.object({
  inviteLink: z.string().trim().min(5).max(300),
});

const inviteJoinSchema = z.object({
  inviteLink: z.string().trim().min(5).max(300),
  respondMode: z.enum(['disabled', 'commands_only', 'mention_only', 'always']).optional(),
  moderateEnabled: z.boolean().optional(),
});

export function createWaRoutes(wa: WaClient, chats: ChatsStore, activity: ActivityStore) {
  const app = new Hono<AppEnv>();

  app.get('/qr', async (c) => {
    const status = wa.getStatus();
    const qrDataUrl = await wa.getQrDataUrl();
    return c.json({
      state: status.state,
      qrDataUrl,
      lastDisconnectReason: status.lastDisconnectReason,
    });
  });

  app.post('/pair', async (c) => {
    const parsed = await parseJsonBody(
      c,
      pairSchema,
      'Valid phone number is required (international digits, no +)',
      { fixedError: true },
    );
    if (!parsed.ok) return parsed.response;
    try {
      const pairingCode = await wa.requestPairingCode(parsed.data.phoneNumber);
      return c.json({ pairingCode });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to request pairing code' },
        400,
      );
    }
  });

  app.post('/logout', async (c) => {
    try {
      await wa.logoutAndReset();
      return c.json({ ok: true });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to reset WhatsApp session' },
        500,
      );
    }
  });

  app.post('/invite/info', async (c) => {
    const parsed = await parseJsonBody(c, inviteInfoSchema, 'Invite link or code is required', {
      fixedError: true,
    });
    if (!parsed.ok) return parsed.response;
    try {
      const info = await wa.getGroupInviteInfo(parsed.data.inviteLink);
      return c.json({
        invite: {
          ...info,
          alreadyAdded: Boolean(chats.get(info.jid)),
        },
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Could not resolve group invite link' },
        400,
      );
    }
  });

  app.post('/invite/join', async (c) => {
    const parsed = await parseJsonBody(c, inviteJoinSchema, 'Invite link or code is required', {
      fixedError: true,
    });
    if (!parsed.ok) return parsed.response;
    try {
      const joined = await wa.joinGroupByInvite(parsed.data.inviteLink);
      const existing = chats.get(joined.jid);
      let chat = existing
        ? chats.update(joined.jid, {
            name: joined.name,
            ...(parsed.data.respondMode !== undefined
              ? { respondMode: parsed.data.respondMode }
              : {}),
            ...(parsed.data.moderateEnabled !== undefined
              ? { moderateEnabled: parsed.data.moderateEnabled }
              : {}),
          })!
        : chats.create({
            jid: joined.jid,
            name: joined.name,
            chatType: 'group',
            respondMode: parsed.data.respondMode ?? 'disabled',
            moderateEnabled: parsed.data.moderateEnabled ?? false,
          });

      activity.log({
        level: 'info',
        category: 'whatsapp',
        chatJid: joined.jid,
        summary: `Joined group via invite link: ${joined.name}`,
      });

      return c.json({ joined: true, jid: joined.jid, chat });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Could not join group via invite link' },
        400,
      );
    }
  });

  return app;
}
