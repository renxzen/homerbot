import { downloadMediaMessage, type WAMessage, type proto } from '@whiskeysockets/baileys';
import { unwrapMessage } from '../wa/parser.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function getContextInfo(message: proto.IMessage | null): proto.IContextInfo | null {
  if (!message) return null;
  return (
    message.extendedTextMessage?.contextInfo ??
    message.imageMessage?.contextInfo ??
    message.videoMessage?.contextInfo ??
    message.documentMessage?.contextInfo ??
    message.audioMessage?.contextInfo ??
    message.stickerMessage?.contextInfo ??
    message.buttonsResponseMessage?.contextInfo ??
    message.listResponseMessage?.contextInfo ??
    message.templateButtonReplyMessage?.contextInfo ??
    null
  );
}

function parseDeclaredFileLength(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (value && typeof (value as { toNumber?: () => number }).toNumber === 'function') {
    return (value as { toNumber: () => number }).toNumber();
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export async function extractImageDataUrl(
  rawMessage: WAMessage,
  useQuoted: boolean = false,
): Promise<{ dataUrl: string; mimeType: string; sizeBytes: number }> {
  const outerInner = unwrapMessage(rawMessage.message);
  let targetMessage: WAMessage;
  let inner: proto.IMessage | null;

  if (useQuoted) {
    const contextInfo = getContextInfo(outerInner);
    const quoted = contextInfo?.quotedMessage;
    if (!quoted) {
      throw new Error('No quoted message found to extract image from.');
    }
    inner = unwrapMessage(quoted);
    if (!inner) {
      throw new Error('Quoted message is empty.');
    }
    targetMessage = {
      key: {
        remoteJid: rawMessage.key.remoteJid,
        id: contextInfo?.stanzaId ?? rawMessage.key.id,
        fromMe: false,
        participant: contextInfo?.participant ?? undefined,
      },
      message: inner,
    };
  } else {
    inner = outerInner;
    targetMessage = inner ? { ...rawMessage, message: inner } : rawMessage;
  }

  const imageMessage = inner?.imageMessage;
  if (!imageMessage) {
    throw new Error(
      useQuoted ? 'Quoted message does not contain an image.' : 'Message does not contain an image.',
    );
  }

  const mimeType = (imageMessage.mimetype ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error(
      `Unsupported image MIME type "${mimeType || 'unknown'}". Allowed: ${[...ALLOWED_IMAGE_MIMES].join(', ')}.`,
    );
  }

  const declaredBytes = parseDeclaredFileLength(imageMessage.fileLength);
  if (Number.isFinite(declaredBytes) && declaredBytes > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image exceeds maximum allowed size (${declaredBytes} > ${MAX_IMAGE_BYTES} bytes).`,
    );
  }

  const buffer = (await downloadMediaMessage(targetMessage, 'buffer', {})) as Buffer;

  if (buffer.length === 0) {
    throw new Error('Downloaded image buffer is empty.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error(
      `Downloaded image exceeds maximum allowed size (${buffer.length} > ${MAX_IMAGE_BYTES} bytes).`,
    );
  }

  return {
    dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
    mimeType,
    sizeBytes: buffer.length,
  };
}
