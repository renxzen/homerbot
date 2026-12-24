import type { Db } from '../db/index.js';
import type { ConversationMessage } from '../types.js';

interface ConversationRow {
  id: number;
  chat_jid: string;
  role: 'user' | 'assistant';
  sender_name: string;
  content: string;
  created_at_ms: number;
}

function mapRow(row: ConversationRow): ConversationMessage {
  return {
    id: row.id,
    chatJid: row.chat_jid,
    role: row.role,
    senderName: row.sender_name,
    content: row.content,
    createdAtMs: row.created_at_ms,
  };
}

export class ConversationStore {
  constructor(private readonly db: Db) {}

  append(chatJid: string, role: 'user' | 'assistant', senderName: string, content: string): void {
    this.db
      .prepare(
        `INSERT INTO conversations (chat_jid, role, sender_name, content, created_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(chatJid, role, senderName, content, Date.now());
  }

  getRecent(chatJid: string, limit = 16): ConversationMessage[] {
    const safeLimit = Math.floor(limit);
    if (safeLimit <= 0) return [];

    const rows = this.db
      .prepare(
        `SELECT id, chat_jid, role, sender_name, content, created_at_ms
         FROM conversations
         WHERE chat_jid = ?
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(chatJid, safeLimit) as ConversationRow[];

    return rows.reverse().map(mapRow);
  }

  prune(chatJid: string, keepLast = 40): void {
    const safeKeep = Math.max(0, Math.floor(keepLast));
    this.db
      .prepare(
        `DELETE FROM conversations
         WHERE chat_jid = ?
           AND id NOT IN (
             SELECT id FROM conversations
             WHERE chat_jid = ?
             ORDER BY id DESC
             LIMIT ?
           )`,
      )
      .run(chatJid, chatJid, safeKeep);
  }

  clear(chatJid: string): void {
    this.db.prepare('DELETE FROM conversations WHERE chat_jid = ?').run(chatJid);
  }
}
