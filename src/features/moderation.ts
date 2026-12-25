import { z } from 'zod';
import type { Db } from '../db/index.js';
import type {
  DeleteMode,
  ModerationLogRecord,
  ModerationRuleRecord,
  PendingDeletionRecord,
  PendingDeletionStatus,
  RuleMatchType,
  RuleMode,
} from '../types.js';

const MAX_PATTERN_LENGTH = 200;
const MAX_EVAL_PROMPT_LENGTH = 2000;
const MAX_MATCH_INPUT_LENGTH = 10_000;

interface RuleRow {
  id: number;
  chat_jid: string | null;
  is_global: number;
  pattern: string;
  is_regex: number;
  match_type: RuleMatchType;
  eval_enabled: number;
  eval_prompt: string | null;
  inspect_images: number;
  mode: RuleMode;
  notify_text: string | null;
  skip_admins: number;
  enabled: number;
  created_by: string;
  created_at_ms: number;
}

interface PendingDeletionRow {
  id: number;
  chat_jid: string;
  rule_id: number | null;
  matched_pattern: string;
  target_message_id: string;
  target_sender_jid: string;
  target_participant: string | null;
  target_from_me: number;
  target_snippet: string;
  prompt_message_id: string | null;
  status: PendingDeletionStatus;
  resolved_by: string | null;
  error: string | null;
  expires_at_ms: number;
  created_at_ms: number;
  resolved_at_ms: number | null;
}

interface ModerationLogRow {
  id: number;
  rule_id: number | null;
  chat_jid: string;
  sender_jid: string;
  sender_name: string;
  message_id: string;
  matched_pattern: string;
  action: string;
  resolved_by: string | null;
  snippet: string;
  error: string | null;
  created_at_ms: number;
}

function normalizeChatJids(input: { chatJids?: string[]; chatJid?: string | null }): string[] {
  if (input.chatJids !== undefined) {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of input.chatJids) {
      const trimmed = raw.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
    return result;
  }
  const single = input.chatJid?.trim();
  return single ? [single] : [];
}

function mapRuleRow(row: RuleRow, chatJids: string[]): ModerationRuleRecord {
  const matchType: RuleMatchType =
    row.match_type ?? (row.is_regex ? 'regex' : 'contains');
  const isGlobal = Boolean(row.is_global);
  return {
    id: row.id,
    chatJid: !isGlobal && chatJids.length === 1 ? chatJids[0]! : null,
    chatJids: isGlobal ? [] : chatJids,
    isGlobal,
    pattern: row.pattern,
    isRegex: matchType === 'regex',
    matchType,
    evalEnabled: Boolean(row.eval_enabled) || matchType === 'system1',
    evalPrompt: row.eval_prompt ?? null,
    inspectImages: Boolean(row.inspect_images),
    mode: row.mode,
    notifyText: row.notify_text,
    skipAdmins: Boolean(row.skip_admins),
    enabled: Boolean(row.enabled),
    createdBy: row.created_by,
    createdAtMs: row.created_at_ms,
  };
}

function mapPendingRow(row: PendingDeletionRow): PendingDeletionRecord {
  return {
    id: row.id,
    chatJid: row.chat_jid,
    ruleId: row.rule_id,
    matchedPattern: row.matched_pattern,
    targetMessageId: row.target_message_id,
    targetSenderJid: row.target_sender_jid,
    targetParticipant: row.target_participant,
    targetFromMe: Boolean(row.target_from_me),
    targetSnippet: row.target_snippet,
    promptMessageId: row.prompt_message_id,
    status: row.status,
    resolvedBy: row.resolved_by,
    error: row.error,
    expiresAtMs: row.expires_at_ms,
    createdAtMs: row.created_at_ms,
    resolvedAtMs: row.resolved_at_ms,
  };
}

function mapLogRow(row: ModerationLogRow): ModerationLogRecord {
  return {
    id: row.id,
    ruleId: row.rule_id,
    chatJid: row.chat_jid,
    senderJid: row.sender_jid,
    senderName: row.sender_name,
    messageId: row.message_id,
    matchedPattern: row.matched_pattern,
    action: row.action,
    resolvedBy: row.resolved_by,
    snippet: row.snippet,
    error: row.error,
    createdAtMs: row.created_at_ms,
  };
}

function isValidRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_PATTERN_LENGTH) return false;
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

function getRuleInvariantIssue(params: {
  pattern: string;
  matchType: RuleMatchType;
  evalEnabled: boolean;
  evalPrompt: string | null | undefined;
  inspectImages: boolean;
}): { path: string[]; message: string } | null {
  if (params.matchType === 'regex' && !isValidRegexPattern(params.pattern)) {
    return { path: ['pattern'], message: 'Invalid regular expression pattern' };
  }
  if ((params.evalEnabled || params.inspectImages) && (!params.evalPrompt || !params.evalPrompt.trim())) {
    return {
      path: ['evalPrompt'],
      message: 'Rule description is required when System 1 or image inspection is enabled',
    };
  }
  return null;
}

export const ruleCreateSchema = z
  .object({
    chatJid: z.string().trim().min(1).max(120).nullable().optional().default(null),
    chatJids: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
    isGlobal: z.boolean().optional(),
    pattern: z.string().trim().min(1).max(MAX_PATTERN_LENGTH),
    isRegex: z.boolean().optional(),
    matchType: z.enum(['contains', 'regex', 'system1']).optional(),
    evalEnabled: z.boolean().optional(),
    evalPrompt: z.string().trim().max(MAX_EVAL_PROMPT_LENGTH).nullable().optional().default(null),
    inspectImages: z.boolean().optional().default(false),
    mode: z.enum(['log', 'inherit', 'silent', 'notify', 'confirm']).optional().default('inherit'),
    notifyText: z.string().max(500).nullable().optional().default(null),
    skipAdmins: z.boolean().optional().default(true),
    enabled: z.boolean().optional().default(true),
    createdBy: z.string().trim().min(1).max(120).optional().default('admin'),
  })
  .strict()
  .superRefine((data, ctx) => {
    const resolvedMatchType: RuleMatchType =
      data.matchType ?? (data.isRegex ? 'regex' : 'contains');
    const resolvedEvalEnabled =
      resolvedMatchType === 'system1' ? true : Boolean(data.evalEnabled);

    const issue = getRuleInvariantIssue({
      pattern: data.pattern,
      matchType: resolvedMatchType,
      evalEnabled: resolvedEvalEnabled,
      evalPrompt: data.evalPrompt,
      inspectImages: data.inspectImages,
    });
    if (issue) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue });
    }
  });

export const ruleUpdateSchema = z
  .object({
    chatJid: z.string().trim().min(1).max(120).nullable().optional(),
    chatJids: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
    isGlobal: z.boolean().optional(),
    pattern: z.string().trim().min(1).max(MAX_PATTERN_LENGTH).optional(),
    isRegex: z.boolean().optional(),
    matchType: z.enum(['contains', 'regex', 'system1']).optional(),
    evalEnabled: z.boolean().optional(),
    evalPrompt: z.string().trim().max(MAX_EVAL_PROMPT_LENGTH).nullable().optional(),
    inspectImages: z.boolean().optional(),
    mode: z.enum(['log', 'inherit', 'silent', 'notify', 'confirm']).optional(),
    notifyText: z.string().max(500).nullable().optional(),
    skipAdmins: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

export function resolveEffectiveMode(
  ruleMode: RuleMode,
  chatMode: DeleteMode | null,
  defaultMode: DeleteMode,
): 'log' | DeleteMode {
  if (ruleMode === 'inherit') {
    return chatMode ?? defaultMode;
  }
  return ruleMode;
}

export function matchesRule(
  text: string,
  rule: Pick<ModerationRuleRecord, 'pattern' | 'isRegex'> & { matchType?: RuleMatchType },
): boolean {
  if (!text) return false;
  if (rule.matchType === 'system1') return true;
  if (!rule.pattern) return false;
  if (rule.pattern.length > MAX_PATTERN_LENGTH) return false;

  const sample = text.length > MAX_MATCH_INPUT_LENGTH ? text.slice(0, MAX_MATCH_INPUT_LENGTH) : text;
  const useRegex = rule.matchType === 'regex' || (rule.matchType === undefined && rule.isRegex);

  if (useRegex) {
    try {
      const regex = new RegExp(rule.pattern, 'i');
      return regex.test(sample);
    } catch {
      return false;
    }
  }

  return sample.toLowerCase().includes(rule.pattern.toLowerCase());
}

const APPROVE_REPLIES = new Set([
  'yes',
  'y',
  'si',
  'sí',
  'yep',
  'ok',
  'delete',
  'borrar',
  'eliminar',
  'confirm',
  'confirmar',
  'dale',
]);

const REJECT_REPLIES = new Set([
  'no',
  'n',
  'nope',
  'keep',
  'cancel',
  'cancelar',
  'mantener',
  'dejar',
]);

export function parseConfirmationReply(text: string): 'approve' | 'reject' | null {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/^[\s.,!?;:'"()[\]{}\-–—]+|[\s.,!?;:'"()[\]{}\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;
  if (APPROVE_REPLIES.has(cleaned)) return 'approve';
  if (REJECT_REPLIES.has(cleaned)) return 'reject';
  return null;
}

export class ModerationStore {
  constructor(private readonly db: Db) {}

  // --- Rules ---

  private loadRuleChatJids(ruleIds: number[]): Map<number, string[]> {
    const map = new Map<number, string[]>();
    if (ruleIds.length === 0) return map;
    const placeholders = ruleIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT rule_id, chat_jid
         FROM moderation_rule_chats
         WHERE rule_id IN (${placeholders})
         ORDER BY chat_jid ASC`,
      )
      .all(...ruleIds) as Array<{ rule_id: number; chat_jid: string }>;

    for (const row of rows) {
      const list = map.get(row.rule_id);
      if (list) list.push(row.chat_jid);
      else map.set(row.rule_id, [row.chat_jid]);
    }
    return map;
  }

  private replaceRuleChatJids(ruleId: number, chatJids: string[]): void {
    this.db.prepare('DELETE FROM moderation_rule_chats WHERE rule_id = ?').run(ruleId);
    if (chatJids.length === 0) return;
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO moderation_rule_chats (rule_id, chat_jid) VALUES (?, ?)',
    );
    for (const jid of chatJids) {
      insert.run(ruleId, jid);
    }
  }

  createRule(input: z.input<typeof ruleCreateSchema>): ModerationRuleRecord {
    const parsed = ruleCreateSchema.parse(input);
    const matchType: RuleMatchType =
      parsed.matchType ?? (parsed.isRegex ? 'regex' : 'contains');
    const isRegex = matchType === 'regex';
    const evalEnabled = matchType === 'system1' ? true : Boolean(parsed.evalEnabled);
    const evalPrompt = parsed.evalPrompt?.trim() || null;
    const rawChatJids = normalizeChatJids({ chatJids: parsed.chatJids, chatJid: parsed.chatJid });
    const isGlobal =
      parsed.isGlobal !== undefined ? parsed.isGlobal : rawChatJids.length === 0;
    const chatJids = isGlobal ? [] : rawChatJids;
    const legacyChatJid = !isGlobal && chatJids.length === 1 ? chatJids[0]! : null;
    const now = Date.now();

    const ruleId = this.db.transaction(() => {
      const info = this.db
        .prepare(
          `INSERT INTO moderation_rules (
            chat_jid, is_global, pattern, is_regex, match_type, eval_enabled, eval_prompt,
            inspect_images, mode, notify_text, skip_admins, enabled, created_by, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          legacyChatJid,
          isGlobal ? 1 : 0,
          parsed.pattern,
          isRegex ? 1 : 0,
          matchType,
          evalEnabled ? 1 : 0,
          evalPrompt,
          parsed.inspectImages ? 1 : 0,
          parsed.mode,
          parsed.notifyText,
          parsed.skipAdmins ? 1 : 0,
          parsed.enabled ? 1 : 0,
          parsed.createdBy,
          now,
        );
      const id = Number(info.lastInsertRowid);
      this.replaceRuleChatJids(id, chatJids);
      return id;
    })();

    return this.getRule(ruleId)!;
  }

  getRule(id: number): ModerationRuleRecord | null {
    const row = this.db.prepare('SELECT * FROM moderation_rules WHERE id = ?').get(id) as
      | RuleRow
      | undefined;
    if (!row) return null;
    const chatJids = this.loadRuleChatJids([row.id]).get(row.id) ?? [];
    return mapRuleRow(row, chatJids);
  }

  updateRule(id: number, patch: z.input<typeof ruleUpdateSchema>): ModerationRuleRecord | null {
    const existing = this.getRule(id);
    if (!existing) return null;
    const validated = ruleUpdateSchema.parse(patch);

    const nextPattern = validated.pattern ?? existing.pattern;
    const nextMatchType: RuleMatchType =
      validated.matchType !== undefined
        ? validated.matchType
        : validated.isRegex !== undefined
          ? validated.isRegex
            ? 'regex'
            : 'contains'
          : existing.matchType;
    const nextIsRegex = nextMatchType === 'regex';
    const nextEvalEnabled =
      nextMatchType === 'system1'
        ? true
        : validated.evalEnabled !== undefined
          ? validated.evalEnabled
          : existing.evalEnabled;
    const nextEvalPrompt =
      validated.evalPrompt !== undefined
        ? validated.evalPrompt?.trim() || null
        : existing.evalPrompt;
    const nextInspectImages = validated.inspectImages ?? existing.inspectImages;

    const issue = getRuleInvariantIssue({
      pattern: nextPattern,
      matchType: nextMatchType,
      evalEnabled: nextEvalEnabled,
      evalPrompt: nextEvalPrompt,
      inspectImages: nextInspectImages,
    });
    if (issue) {
      throw new z.ZodError([{ code: z.ZodIssueCode.custom, ...issue }]);
    }

    const scopeChanged =
      validated.isGlobal !== undefined ||
      validated.chatJids !== undefined ||
      validated.chatJid !== undefined;
    const rawNextChatJids =
      validated.chatJids !== undefined || validated.chatJid !== undefined
        ? normalizeChatJids({ chatJids: validated.chatJids, chatJid: validated.chatJid })
        : existing.chatJids;
    const nextIsGlobal =
      validated.isGlobal !== undefined
        ? validated.isGlobal
        : rawNextChatJids.length > 0
          ? false
          : existing.isGlobal;
    const nextChatJids = nextIsGlobal ? [] : rawNextChatJids;
    const nextChatJid = !nextIsGlobal && nextChatJids.length === 1 ? nextChatJids[0]! : null;
    const nextMode = validated.mode ?? existing.mode;
    const nextNotifyText =
      validated.notifyText !== undefined ? validated.notifyText : existing.notifyText;
    const nextSkipAdmins = validated.skipAdmins ?? existing.skipAdmins;
    const nextEnabled = validated.enabled ?? existing.enabled;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE moderation_rules
           SET chat_jid = ?, is_global = ?, pattern = ?, is_regex = ?, match_type = ?,
               eval_enabled = ?, eval_prompt = ?, inspect_images = ?, mode = ?, notify_text = ?,
               skip_admins = ?, enabled = ?
           WHERE id = ?`,
        )
        .run(
          nextChatJid,
          nextIsGlobal ? 1 : 0,
          nextPattern,
          nextIsRegex ? 1 : 0,
          nextMatchType,
          nextEvalEnabled ? 1 : 0,
          nextEvalPrompt,
          nextInspectImages ? 1 : 0,
          nextMode,
          nextNotifyText,
          nextSkipAdmins ? 1 : 0,
          nextEnabled ? 1 : 0,
          id,
        );
      if (scopeChanged) {
        this.replaceRuleChatJids(id, nextChatJids);
      }
    })();

    return this.getRule(id);
  }

  addChatToRule(ruleId: number, chatJid: string): ModerationRuleRecord | null {
    const existing = this.getRule(ruleId);
    if (!existing) return null;
    const trimmed = chatJid.trim();
    if (!trimmed || existing.isGlobal) return existing;
    if (existing.chatJids.includes(trimmed)) return existing;
    return this.updateRule(ruleId, {
      isGlobal: false,
      chatJids: [...existing.chatJids, trimmed],
    });
  }

  removeChatFromRule(ruleId: number, chatJid: string): ModerationRuleRecord | null {
    const existing = this.getRule(ruleId);
    if (!existing) return null;
    const trimmed = chatJid.trim();
    if (!trimmed || existing.isGlobal) return existing;
    const remaining = existing.chatJids.filter((j) => j !== trimmed);
    return this.updateRule(ruleId, {
      isGlobal: false,
      chatJids: remaining,
    });
  }

  deleteRule(id: number): boolean {
    const info = this.db.prepare('DELETE FROM moderation_rules WHERE id = ?').run(id);
    return info.changes > 0;
  }

  listRules(options?: {
    chatJid?: string | null;
    enabledOnly?: boolean;
    includeGlobal?: boolean;
  }): ModerationRuleRecord[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options?.chatJid === null) {
      conditions.push('r.is_global = 1');
    } else if (typeof options?.chatJid === 'string') {
      if (options.includeGlobal) {
        conditions.push(
          `(EXISTS (SELECT 1 FROM moderation_rule_chats rc WHERE rc.rule_id = r.id AND rc.chat_jid = ?)
            OR r.is_global = 1)`,
        );
        params.push(options.chatJid);
      } else {
        conditions.push(
          'EXISTS (SELECT 1 FROM moderation_rule_chats rc WHERE rc.rule_id = r.id AND rc.chat_jid = ?)',
        );
        params.push(options.chatJid);
      }
    }

    if (options?.enabledOnly) {
      conditions.push('r.enabled = 1');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT r.* FROM moderation_rules r
         ${whereClause}
         ORDER BY CASE WHEN r.is_global = 0 THEN 0 ELSE 1 END, r.id ASC`,
      )
      .all(...params) as RuleRow[];

    const chatJidsByRule = this.loadRuleChatJids(rows.map((r) => r.id));
    return rows.map((row) => mapRuleRow(row, chatJidsByRule.get(row.id) ?? []));
  }

  findCandidateRules(chatJid: string, text: string): ModerationRuleRecord[] {
    if (!text) return [];
    // listRules orders chat-specific rules before global rules.
    const rules = this.listRules({ chatJid, enabledOnly: true, includeGlobal: true });
    return rules.filter((rule) => matchesRule(text, rule));
  }

  findMatchingRule(chatJid: string, text: string): ModerationRuleRecord | null {
    return this.findCandidateRules(chatJid, text)[0] ?? null;
  }

  // --- Pending deletions ---

  createPendingDeletion(input: {
    chatJid: string;
    ruleId?: number | null;
    matchedPattern: string;
    targetMessageId: string;
    targetSenderJid: string;
    targetParticipant?: string | null;
    targetFromMe?: boolean;
    targetSnippet?: string;
    promptMessageId?: string | null;
    expiresAtMs: number;
  }): PendingDeletionRecord {
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT INTO pending_deletions (
          chat_jid, rule_id, matched_pattern, target_message_id, target_sender_jid,
          target_participant, target_from_me, target_snippet, prompt_message_id,
          status, resolved_by, error, expires_at_ms, created_at_ms, resolved_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, ?, NULL)`,
      )
      .run(
        input.chatJid,
        input.ruleId ?? null,
        input.matchedPattern,
        input.targetMessageId,
        input.targetSenderJid,
        input.targetParticipant ?? null,
        input.targetFromMe ? 1 : 0,
        (input.targetSnippet ?? '').slice(0, 300),
        input.promptMessageId ?? null,
        input.expiresAtMs,
        now,
      );

    return this.getPendingDeletion(Number(info.lastInsertRowid))!;
  }

  getPendingDeletion(id: number): PendingDeletionRecord | null {
    const row = this.db.prepare('SELECT * FROM pending_deletions WHERE id = ?').get(id) as
      | PendingDeletionRow
      | undefined;
    return row ? mapPendingRow(row) : null;
  }

  setPendingPromptMessageId(id: number, promptMessageId: string): void {
    this.db
      .prepare('UPDATE pending_deletions SET prompt_message_id = ? WHERE id = ?')
      .run(promptMessageId, id);
  }

  findPendingByPrompt(chatJid: string, promptMessageId: string): PendingDeletionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM pending_deletions
         WHERE chat_jid = ? AND prompt_message_id = ? AND status = 'pending'
         ORDER BY id DESC
         LIMIT 1`,
      )
      .get(chatJid, promptMessageId) as PendingDeletionRow | undefined;
    return row ? mapPendingRow(row) : null;
  }

  listPendingDeletions(
    status?: PendingDeletionStatus,
    limit: number = 100,
  ): PendingDeletionRecord[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const where = status ? 'WHERE status = ?' : '';
    const params = status ? [status, safeLimit] : [safeLimit];
    const rows = this.db
      .prepare(
        `SELECT * FROM pending_deletions
         ${where}
         ORDER BY created_at_ms DESC, id DESC
         LIMIT ?`,
      )
      .all(...params) as PendingDeletionRow[];
    return rows.map(mapPendingRow);
  }

  resolvePendingDeletion(
    id: number,
    status: 'approved' | 'rejected' | 'expired' | 'failed',
    resolvedBy: string | null,
    error: string | null = null,
  ): PendingDeletionRecord | null {
    const now = Date.now();
    const info = this.db
      .prepare(
        `UPDATE pending_deletions
         SET status = ?, resolved_by = ?, error = ?, resolved_at_ms = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, resolvedBy, error ? error.slice(0, 500) : null, now, id);

    if (info.changes === 0) return null;
    return this.getPendingDeletion(id);
  }

  expireDue(nowMs: number = Date.now()): number {
    const info = this.db
      .prepare(
        `UPDATE pending_deletions
         SET status = 'expired', resolved_at_ms = ?
         WHERE status = 'pending' AND expires_at_ms <= ?`,
      )
      .run(nowMs, nowMs);
    return info.changes;
  }

  countPendingDeletions(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM pending_deletions WHERE status = 'pending'")
      .get() as { count: number };
    return row.count;
  }

  // --- Audit logs ---

  logAction(input: {
    ruleId?: number | null;
    chatJid: string;
    senderJid: string;
    senderName?: string;
    messageId: string;
    matchedPattern: string;
    action: string;
    resolvedBy?: string | null;
    snippet?: string;
    error?: string | null;
  }): ModerationLogRecord {
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT INTO moderation_logs (
          rule_id, chat_jid, sender_jid, sender_name, message_id, matched_pattern,
          action, resolved_by, snippet, error, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.ruleId ?? null,
        input.chatJid,
        input.senderJid,
        input.senderName ?? '',
        input.messageId,
        input.matchedPattern,
        input.action,
        input.resolvedBy ?? null,
        (input.snippet ?? '').slice(0, 300),
        input.error ? input.error.slice(0, 500) : null,
        now,
      );

    const row = this.db
      .prepare('SELECT * FROM moderation_logs WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as ModerationLogRow;
    return mapLogRow(row);
  }

  listLogs(options?: { chatJid?: string; limit?: number }): ModerationLogRecord[] {
    const safeLimit = Math.max(1, Math.min(500, options?.limit ?? 100));
    const where = options?.chatJid ? 'WHERE chat_jid = ?' : '';
    const params = options?.chatJid ? [options.chatJid, safeLimit] : [safeLimit];
    const rows = this.db
      .prepare(
        `SELECT * FROM moderation_logs
         ${where}
         ORDER BY created_at_ms DESC, id DESC
         LIMIT ?`,
      )
      .all(...params) as ModerationLogRow[];
    return rows.map(mapLogRow);
  }

  countHitsSince(sinceMs: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM moderation_logs WHERE created_at_ms >= ?')
      .get(sinceMs) as { count: number };
    return row.count;
  }
}
