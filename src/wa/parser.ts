import type { WAMessage, proto } from '@whiskeysockets/baileys';
import type { ChatType, ParsedLocation, ParsedMessage } from '../types.js';

export function normalizeJidBase(jid: string): string {
  const trimmed = jid.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx === -1) {
    return trimmed.split(':')[0] ?? trimmed;
  }
  const user = trimmed.slice(0, atIdx).split(':')[0] ?? '';
  const server = trimmed.slice(atIdx + 1);
  return `${user}@${server}`;
}

export function unwrapMessage(message: proto.IMessage | null | undefined): proto.IMessage | null {
  let current: proto.IMessage | null | undefined = message;
  for (let depth = 0; depth < 10 && current; depth++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
      continue;
    }
    if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
      continue;
    }
    if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    if (current.editedMessage?.message) {
      current = current.editedMessage.message;
      continue;
    }
    if (current.protocolMessage?.editedMessage) {
      current = current.protocolMessage.editedMessage;
      continue;
    }
    break;
  }
  return current ?? null;
}

export function extractText(message: proto.IMessage | null | undefined): string {
  const msg = unwrapMessage(message);
  if (!msg) return '';
  return (
    msg.conversation ??
    msg.extendedTextMessage?.text ??
    msg.imageMessage?.caption ??
    msg.videoMessage?.caption ??
    msg.documentMessage?.caption ??
    msg.locationMessage?.comment ??
    msg.liveLocationMessage?.caption ??
    ''
  );
}

export function extractLocation(message: proto.IMessage | null | undefined): ParsedLocation | null {
  const msg = unwrapMessage(message);
  if (!msg) return null;

  const loc = msg.locationMessage;
  if (
    loc &&
    typeof loc.degreesLatitude === 'number' &&
    Number.isFinite(loc.degreesLatitude) &&
    typeof loc.degreesLongitude === 'number' &&
    Number.isFinite(loc.degreesLongitude)
  ) {
    return {
      latitude: loc.degreesLatitude,
      longitude: loc.degreesLongitude,
      name: loc.name?.trim() || null,
      address: loc.address?.trim() || null,
      isLive: Boolean(loc.isLive),
    };
  }

  const live = msg.liveLocationMessage;
  if (
    live &&
    typeof live.degreesLatitude === 'number' &&
    Number.isFinite(live.degreesLatitude) &&
    typeof live.degreesLongitude === 'number' &&
    Number.isFinite(live.degreesLongitude)
  ) {
    return {
      latitude: live.degreesLatitude,
      longitude: live.degreesLongitude,
      name: null,
      address: null,
      isLive: true,
    };
  }

  return null;
}

export function normalizeJidToPhone(jid: string | null | undefined): string | null {
  if (!jid) return null;
  const trimmed = jid.trim().toLowerCase();
  if (!trimmed) return null;

  const atIdx = trimmed.indexOf('@');
  if (atIdx !== -1) {
    const server = trimmed.slice(atIdx + 1);
    if (server !== 's.whatsapp.net' && server !== 'c.us') {
      return null;
    }
    const local = trimmed.slice(0, atIdx).split(':')[0] ?? '';
    const digits = local.replace(/[^\d]/g, '');
    return digits.length > 0 ? digits : null;
  }

  const local = trimmed.split(':')[0] ?? '';
  const digits = local.replace(/[^\d]/g, '');
  return digits.length > 0 ? digits : null;
}

export function jidMatchesIdentity(jid: string | null | undefined, identities: Set<string>): boolean {
  if (!jid || identities.size === 0) return false;
  const base = normalizeJidBase(jid);
  const phone = normalizeJidToPhone(jid);

  if (identities.has(base)) return true;
  if (phone && identities.has(phone)) return true;

  for (const identity of identities) {
    if (!identity) continue;
    if (normalizeJidBase(identity) === base) return true;
    if (phone && normalizeJidToPhone(identity) === phone) return true;
  }

  return false;
}

function buildIdentitySet(botIdentities: { jid?: string | null; lid?: string | null }): Set<string> {
  const identities = new Set<string>();
  for (const raw of [botIdentities.jid, botIdentities.lid]) {
    if (!raw) continue;
    identities.add(normalizeJidBase(raw));
    const phone = normalizeJidToPhone(raw);
    if (phone) identities.add(phone);
  }
  return identities;
}

function toTimestampMs(ts: WAMessage['messageTimestamp']): number {
  let num = 0;
  if (typeof ts === 'number') {
    num = ts;
  } else if (typeof ts === 'bigint') {
    num = Number(ts);
  } else if (typeof ts === 'string') {
    num = Number(ts);
  } else if (ts && typeof ts === 'object' && 'toNumber' in ts && typeof ts.toNumber === 'function') {
    num = ts.toNumber();
  }
  if (!Number.isFinite(num) || num <= 0) {
    return Date.now();
  }
  return num < 1e12 ? num * 1000 : num;
}

export function parseIncomingMessage(
  raw: WAMessage,
  botIdentities: { jid?: string | null; lid?: string | null },
): ParsedMessage | null {
  const chatJid = raw?.key?.remoteJid;
  const messageId = raw?.key?.id;
  if (!chatJid || !messageId) return null;

  const isStatusBroadcast = chatJid === 'status@broadcast';
  const chatType: ChatType = chatJid.endsWith('@g.us') ? 'group' : 'dm';
  const fromMe = Boolean(raw.key.fromMe);

  const keyWithAlt = raw.key as { participantAlt?: string | null; remoteJidAlt?: string | null };

  let senderJid: string;
  let senderAltJid: string | null;
  if (fromMe) {
    // Always attribute outgoing messages to the bot owner's phone JID + LID.
    // Never use remoteJidAlt in fromMe DMs because that belongs to the recipient.
    senderJid = botIdentities.jid || raw.key.participant || botIdentities.lid || chatJid;
    const altCandidate =
      botIdentities.lid || (chatType === 'group' ? keyWithAlt.participantAlt : null) || null;
    senderAltJid =
      altCandidate && normalizeJidBase(altCandidate) !== normalizeJidBase(senderJid)
        ? altCandidate
        : null;
  } else if (chatType === 'group') {
    senderJid = raw.key.participant || chatJid;
    senderAltJid = keyWithAlt.participantAlt || null;
  } else {
    senderJid = raw.key.participant || chatJid;
    senderAltJid = keyWithAlt.remoteJidAlt || keyWithAlt.participantAlt || null;
  }

  const senderName =
    raw.pushName?.trim() ||
    normalizeJidToPhone(senderJid) ||
    normalizeJidToPhone(senderAltJid) ||
    senderJid;

  const msg = unwrapMessage(raw.message);
  const text = extractText(msg);

  const contextInfo =
    msg?.extendedTextMessage?.contextInfo ??
    msg?.imageMessage?.contextInfo ??
    msg?.videoMessage?.contextInfo ??
    msg?.documentMessage?.contextInfo ??
    msg?.audioMessage?.contextInfo ??
    msg?.stickerMessage?.contextInfo ??
    msg?.locationMessage?.contextInfo ??
    msg?.liveLocationMessage?.contextInfo ??
    null;

  const mentionedJids = Array.isArray(contextInfo?.mentionedJid)
    ? contextInfo.mentionedJid.filter((j): j is string => typeof j === 'string' && j.length > 0)
    : [];

  const identities = buildIdentitySet(botIdentities);
  const isBotMentioned = mentionedJids.some((jid) => jidMatchesIdentity(jid, identities));

  const quotedMessageId = contextInfo?.stanzaId || null;
  const quotedParticipant = contextInfo?.participant || null;
  const quotedMsg = unwrapMessage(contextInfo?.quotedMessage);
  const quotedTextExtracted = quotedMsg ? extractText(quotedMsg) : '';
  const quotedText = quotedTextExtracted || null;
  const isReplyToBot = Boolean(quotedParticipant && jidMatchesIdentity(quotedParticipant, identities));

  const hasImage = Boolean(msg?.imageMessage);
  const imageMimeType = msg?.imageMessage?.mimetype || null;
  const hasQuotedImage = Boolean(quotedMsg?.imageMessage);
  const quotedImageMimeType = quotedMsg?.imageMessage?.mimetype || null;
  const location = extractLocation(msg);
  const quotedLocation = extractLocation(quotedMsg);

  return {
    chatJid,
    chatType,
    messageId,
    fromMe,
    senderJid,
    senderAltJid,
    senderName,
    text,
    mentionedJids,
    isBotMentioned,
    quotedMessageId,
    quotedParticipant,
    quotedText,
    isReplyToBot,
    hasImage,
    imageMimeType,
    hasQuotedImage,
    quotedImageMimeType,
    location,
    quotedLocation,
    timestampMs: toTimestampMs(raw.messageTimestamp),
    isStatusBroadcast,
  };
}
