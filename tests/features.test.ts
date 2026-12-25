import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDatabase, type Db } from '../src/db/index.js';
import { MemoryStore, sanitizeFtsQuery } from '../src/features/memory.js';
import {
  ReminderStore,
  resolveLocalDateTimeToUtcMs,
  computeNextDueMs,
  formatInTimezone,
} from '../src/features/reminders.js';
import {
  ModerationStore,
  resolveEffectiveMode,
  matchesRule,
  parseConfirmationReply,
} from '../src/features/moderation.js';

describe('MemoryStore', () => {
  let db: Db;
  let memories: MemoryStore;

  beforeEach(() => {
    db = openDatabase(':memory:');
    memories = new MemoryStore(db);
  });

  afterEach(() => {
    db.close();
  });

  it('supports CRUD operations and count()', () => {
    expect(memories.count()).toBe(0);

    const created = memories.create({
      scope: 'chatA@g.us',
      content: 'Family dinner is at 8pm on Sundays',
      tags: 'family,dinner',
      createdBy: 'admin',
    });
    expect(created.id).toBeGreaterThan(0);
    expect(created.scope).toBe('chatA@g.us');
    expect(created.content).toBe('Family dinner is at 8pm on Sundays');
    expect(memories.count()).toBe(1);

    expect(memories.get(created.id)).toEqual(created);

    const updated = memories.update(created.id, {
      content: 'Family dinner moved to 7pm',
      tags: 'family,schedule',
    });
    expect(updated).not.toBeNull();
    expect(updated!.content).toBe('Family dinner moved to 7pm');
    expect(updated!.tags).toBe('family,schedule');

    expect(memories.delete(created.id)).toBe(true);
    expect(memories.delete(created.id)).toBe(false);
    expect(memories.get(created.id)).toBeNull();
    expect(memories.count()).toBe(0);
  });

  it('sanitizes punctuation and FTS5 operators safely', () => {
    const sanitized = sanitizeFtsQuery("uncle tom's (bday)?");
    expect(sanitized).toBe('"uncle"* OR "tom"* OR "s"* OR "bday"*');
    expect(sanitizeFtsQuery('??? !!! ()')).toBe('');

    memories.create({
      scope: 'global',
      content: "Uncle Tom's birthday is March 14",
      tags: 'bday,family',
    });
    memories.create({
      scope: 'global',
      content: 'WiFi code is alpha-42',
      tags: 'home',
    });

    const results = memories.list({ query: "uncle tom's (bday)?" });
    expect(results.length).toBe(1);
    expect(results[0]!.content).toContain("Uncle Tom's birthday");

    // Should not throw on raw FTS5 syntax or punctuation-only queries
    expect(() => memories.list({ query: 'AND OR NOT "unclosed*' })).not.toThrow();
    expect(() => memories.list({ query: '???' })).not.toThrow();
  });

  it('isolates memories by scope and respects includeGlobal', () => {
    memories.create({ scope: 'global', content: 'Global home address is Av. Pardo 123', tags: 'global' });
    memories.create({ scope: 'chatA@g.us', content: 'Chat A secret plan: pizza', tags: 'plan' });
    memories.create({ scope: 'chatB@g.us', content: 'Chat B secret plan: sushi', tags: 'plan' });

    const onlyA = memories.list({ scope: 'chatA@g.us', includeGlobal: false });
    expect(onlyA.map((m) => m.scope)).toEqual(['chatA@g.us']);

    const aWithGlobal = memories.list({ scope: 'chatA@g.us', includeGlobal: true });
    expect(aWithGlobal.map((m) => m.scope).sort()).toEqual(['chatA@g.us', 'global']);

    const searchAOnly = memories.retrieveRelevant('chatA@g.us', 'plan', { includeGlobal: false });
    expect(searchAOnly).toHaveLength(1);
    expect(searchAOnly[0]!.content).toContain('pizza');

    const searchAWithGlobal = memories.retrieveRelevant('chatA@g.us', 'address', { includeGlobal: true });
    expect(searchAWithGlobal).toHaveLength(1);
    expect(searchAWithGlobal[0]!.scope).toBe('global');

    const searchAWithoutGlobal = memories.retrieveRelevant('chatA@g.us', 'address', { includeGlobal: false });
    expect(searchAWithoutGlobal).toHaveLength(0);
  });
});

describe('ReminderStore & timezone helpers', () => {
  let db: Db;
  let reminders: ReminderStore;

  beforeEach(() => {
    db = openDatabase(':memory:');
    reminders = new ReminderStore(db);
  });

  afterEach(() => {
    db.close();
  });

  it('resolves Dec 12 09:00 America/Lima to 14:00Z and formats in America/Lima', () => {
    const utcMs = resolveLocalDateTimeToUtcMs(
      { year: 2026, month: 12, day: 12, hour: 9, minute: 0, second: 0 },
      'America/Lima',
    );
    expect(new Date(utcMs).toISOString()).toBe('2026-12-12T14:00:00.000Z');

    const formatted = formatInTimezone(utcMs, 'America/Lima');
    expect(formatted).toContain('Dec 12, 2026');
    expect(formatted).toContain('09:00 AM');
  });

  it('computes next due timestamps for daily, weekly, monthly (clamping Jan 31), and yearly (clamping Feb 29)', () => {
    const tz = 'America/Lima';

    // daily
    const base = resolveLocalDateTimeToUtcMs({ year: 2026, month: 5, day: 10, hour: 8, minute: 30 }, tz);
    expect(new Date(computeNextDueMs(base, 'daily', tz)).toISOString()).toBe('2026-05-11T13:30:00.000Z');

    // weekly
    expect(new Date(computeNextDueMs(base, 'weekly', tz)).toISOString()).toBe('2026-05-17T13:30:00.000Z');

    // monthly: Jan 31 2026 (non-leap) -> Feb 28 2026
    const jan31NonLeap = resolveLocalDateTimeToUtcMs(
      { year: 2026, month: 1, day: 31, hour: 9, minute: 0 },
      tz,
    );
    expect(new Date(computeNextDueMs(jan31NonLeap, 'monthly', tz)).toISOString()).toBe(
      '2026-02-28T14:00:00.000Z',
    );

    // monthly: Jan 31 2024 (leap) -> Feb 29 2024
    const jan31Leap = resolveLocalDateTimeToUtcMs(
      { year: 2024, month: 1, day: 31, hour: 9, minute: 0 },
      tz,
    );
    expect(new Date(computeNextDueMs(jan31Leap, 'monthly', tz)).toISOString()).toBe(
      '2024-02-29T14:00:00.000Z',
    );

    // yearly: Feb 29 2024 -> Feb 28 2025
    const feb29 = resolveLocalDateTimeToUtcMs({ year: 2024, month: 2, day: 29, hour: 10, minute: 0 }, tz);
    expect(new Date(computeNextDueMs(feb29, 'yearly', tz)).toISOString()).toBe(
      '2025-02-28T15:00:00.000Z',
    );
  });

  it('atomically marks one-shot reminders sent and advances recurring reminders keeping them pending', () => {
    const dueMs = resolveLocalDateTimeToUtcMs(
      { year: 2026, month: 12, day: 12, hour: 9, minute: 0 },
      'America/Lima',
    );
    const oneShot = reminders.create({
      chatJid: 'chatA@g.us',
      message: 'Call dentist',
      dueAtMs: dueMs,
      timezone: 'America/Lima',
      recurrence: 'none',
    });
    const recurring = reminders.create({
      chatJid: 'chatA@g.us',
      message: 'Take vitamins',
      dueAtMs: dueMs,
      timezone: 'America/Lima',
      recurrence: 'daily',
    });

    expect(reminders.findDue(dueMs)).toHaveLength(2);
    expect(reminders.countPending()).toBe(2);

    const sentAt = dueMs + 5000;
    const markedOneShot = reminders.markSent(oneShot.id, sentAt);
    expect(markedOneShot).not.toBeNull();
    expect(markedOneShot!.status).toBe('sent');
    expect(markedOneShot!.sentAtMs).toBe(sentAt);
    // Atomic: calling markSent again returns null
    expect(reminders.markSent(oneShot.id, sentAt + 1000)).toBeNull();

    const markedRecurring = reminders.markSent(recurring.id, sentAt);
    expect(markedRecurring).not.toBeNull();
    expect(markedRecurring!.status).toBe('pending');
    expect(markedRecurring!.sentAtMs).toBe(sentAt);
    expect(new Date(markedRecurring!.dueAtMs).toISOString()).toBe('2026-12-13T14:00:00.000Z');

    expect(reminders.countPending()).toBe(1);
    expect(reminders.findDue(dueMs)).toHaveLength(0);
  });

  it('cancels reminders respecting chat scoping', () => {
    const r = reminders.create({
      chatJid: 'chatA@g.us',
      message: 'Pay rent',
      dueAtMs: Date.now() + 60_000,
      timezone: 'America/Lima',
    });

    // Wrong chat cannot cancel
    expect(reminders.cancel(r.id, 'chatB@g.us')).toBeNull();
    expect(reminders.get(r.id)!.status).toBe('pending');

    // Correct chat cancels
    const cancelled = reminders.cancel(r.id, 'chatA@g.us');
    expect(cancelled).not.toBeNull();
    expect(cancelled!.status).toBe('cancelled');

    // Cannot cancel twice
    expect(reminders.cancel(r.id, 'chatA@g.us')).toBeNull();
  });

  it('rejects invalid IANA timezones', () => {
    expect(() =>
      reminders.create({
        chatJid: 'chatA@g.us',
        message: 'Bad tz',
        dueAtMs: Date.now() + 60_000,
        timezone: 'Mars/Olympus_Mons',
      }),
    ).toThrow();
  });
});

describe('ModerationStore & helpers', () => {
  let db: Db;
  let moderation: ModerationStore;

  beforeEach(() => {
    db = openDatabase(':memory:');
    moderation = new ModerationStore(db);
  });

  afterEach(() => {
    db.close();
  });

  it('resolves effective moderation mode with proper inheritance', () => {
    expect(resolveEffectiveMode('log', 'silent', 'confirm')).toBe('log');
    expect(resolveEffectiveMode('notify', 'silent', 'confirm')).toBe('notify');
    expect(resolveEffectiveMode('inherit', 'notify', 'confirm')).toBe('notify');
    expect(resolveEffectiveMode('inherit', null, 'confirm')).toBe('confirm');
  });

  it('matches case-insensitive substrings and safe regexes, and rejects invalid regexes', () => {
    expect(matchesRule('Check out FREE Crypto now', { pattern: 'free crypto', isRegex: false })).toBe(true);
    expect(matchesRule('Hello family', { pattern: 'free crypto', isRegex: false })).toBe(false);

    expect(matchesRule('Join https://t.me/spamgroup', { pattern: 't\\.me\\/[a-z]+', isRegex: true })).toBe(true);
    expect(matchesRule('Nice photo!', { pattern: 't\\.me\\/[a-z]+', isRegex: true })).toBe(false);
    expect(matchesRule('anything', { pattern: '[unclosed', isRegex: true })).toBe(false);

    expect(() =>
      moderation.createRule({ pattern: '[unclosed(', isRegex: true, mode: 'silent' }),
    ).toThrow();

    const valid = moderation.createRule({ pattern: 'spam', isRegex: false, mode: 'silent' });
    expect(() =>
      moderation.updateRule(valid.id, { pattern: '(invalid[', isRegex: true }),
    ).toThrow();
  });

  it('parses confirmation replies and ignores normal sentences', () => {
    expect(parseConfirmationReply('yes')).toBe('approve');
    expect(parseConfirmationReply('Sí!')).toBe('approve');
    expect(parseConfirmationReply('  OK. ')).toBe('approve');
    expect(parseConfirmationReply('no')).toBe('reject');
    expect(parseConfirmationReply('cancel')).toBe('reject');
    expect(parseConfirmationReply('Yes, I think we should eat tacos tomorrow')).toBeNull();
    expect(parseConfirmationReply('No worries at all!')).toBeNull();
    expect(parseConfirmationReply('')).toBeNull();
  });

  it('prioritizes chat-specific rules over global rules', () => {
    moderation.createRule({
      chatJid: null,
      pattern: 'promo',
      isRegex: false,
      mode: 'log',
    });
    const chatRule = moderation.createRule({
      chatJid: 'chatA@g.us',
      pattern: 'promo',
      isRegex: false,
      mode: 'silent',
    });

    const matchA = moderation.findMatchingRule('chatA@g.us', 'big promo today');
    expect(matchA).not.toBeNull();
    expect(matchA!.id).toBe(chatRule.id);
    expect(matchA!.mode).toBe('silent');

    const matchB = moderation.findMatchingRule('chatB@g.us', 'big promo today');
    expect(matchB).not.toBeNull();
    expect(matchB!.chatJid).toBeNull();
    expect(matchB!.mode).toBe('log');
  });

  it('supports multi-chat rule scoping, explicit isGlobal, add/remove chat helpers, and global-only filtering', () => {
    const multiRule = moderation.createRule({
      chatJids: ['chatA@g.us', 'chatB@g.us', 'chatA@g.us'],
      pattern: 'tiktok.com',
      isRegex: false,
      mode: 'notify',
    });

    expect(multiRule.isGlobal).toBe(false);
    expect(multiRule.chatJid).toBeNull();
    expect(multiRule.chatJids).toEqual(['chatA@g.us', 'chatB@g.us']);

    expect(moderation.findMatchingRule('chatA@g.us', 'check tiktok.com/x')?.id).toBe(multiRule.id);
    expect(moderation.findMatchingRule('chatB@g.us', 'check tiktok.com/y')?.id).toBe(multiRule.id);
    expect(moderation.findMatchingRule('chatC@g.us', 'check tiktok.com/z')).toBeNull();
    expect(moderation.listRules({ chatJid: null })).toHaveLength(0);

    const updated = moderation.updateRule(multiRule.id, { chatJids: ['chatB@g.us'] });
    expect(updated?.isGlobal).toBe(false);
    expect(updated?.chatJid).toBe('chatB@g.us');
    expect(updated?.chatJids).toEqual(['chatB@g.us']);
    expect(moderation.findMatchingRule('chatA@g.us', 'check tiktok.com/x')).toBeNull();
    expect(moderation.findMatchingRule('chatB@g.us', 'check tiktok.com/y')?.id).toBe(multiRule.id);

    // Clearing chatJids keeps isGlobal=false (unassigned, NOT global)
    const unassigned = moderation.updateRule(multiRule.id, { chatJids: [] });
    expect(unassigned?.isGlobal).toBe(false);
    expect(unassigned?.chatJid).toBeNull();
    expect(unassigned?.chatJids).toEqual([]);
    expect(moderation.listRules({ chatJid: null })).toHaveLength(0);
    expect(moderation.findMatchingRule('chatC@g.us', 'check tiktok.com/z')).toBeNull();

    // addChatToRule / removeChatFromRule manage assignments and never turn a rule global
    const attached = moderation.addChatToRule(multiRule.id, 'chatA@g.us');
    expect(attached?.isGlobal).toBe(false);
    expect(attached?.chatJid).toBe('chatA@g.us');
    expect(attached?.chatJids).toEqual(['chatA@g.us']);
    expect(moderation.findMatchingRule('chatA@g.us', 'check tiktok.com/x')?.id).toBe(multiRule.id);

    const detached = moderation.removeChatFromRule(multiRule.id, 'chatA@g.us');
    expect(detached?.isGlobal).toBe(false);
    expect(detached?.chatJid).toBeNull();
    expect(detached?.chatJids).toEqual([]);
    expect(moderation.listRules({ chatJid: null })).toHaveLength(0);
    expect(moderation.findMatchingRule('chatA@g.us', 'check tiktok.com/x')).toBeNull();

    // Explicitly passing isGlobal: true makes the rule global
    const madeGlobal = moderation.updateRule(multiRule.id, { isGlobal: true, chatJids: [] });
    expect(madeGlobal?.isGlobal).toBe(true);
    expect(madeGlobal?.chatJid).toBeNull();
    expect(madeGlobal?.chatJids).toEqual([]);
    expect(moderation.listRules({ chatJid: null })).toHaveLength(1);
    expect(moderation.findMatchingRule('chatC@g.us', 'check tiktok.com/z')?.id).toBe(multiRule.id);
  });

  it('handles full pending deletion lifecycle and atomic resolution / expiry', () => {
    const now = Date.now();
    const pending1 = moderation.createPendingDeletion({
      chatJid: 'chatA@g.us',
      matchedPattern: 'badword',
      targetMessageId: 'TGT1',
      targetSenderJid: '51944444444@s.whatsapp.net',
      targetSnippet: 'badword here',
      expiresAtMs: now + 60_000,
    });
    expect(pending1.status).toBe('pending');
    expect(pending1.promptMessageId).toBeNull();
    expect(moderation.countPendingDeletions()).toBe(1);

    moderation.setPendingPromptMessageId(pending1.id, 'PROMPT_MSG_1');
    const found = moderation.findPendingByPrompt('chatA@g.us', 'PROMPT_MSG_1');
    expect(found).not.toBeNull();
    expect(found!.id).toBe(pending1.id);
    expect(moderation.findPendingByPrompt('chatB@g.us', 'PROMPT_MSG_1')).toBeNull();

    const resolved = moderation.resolvePendingDeletion(pending1.id, 'approved', '51911111111@s.whatsapp.net');
    expect(resolved).not.toBeNull();
    expect(resolved!.status).toBe('approved');
    expect(resolved!.resolvedBy).toBe('51911111111@s.whatsapp.net');
    expect(resolved!.resolvedAtMs).not.toBeNull();

    // Atomic: cannot resolve twice
    expect(moderation.resolvePendingDeletion(pending1.id, 'rejected', 'other')).toBeNull();
    expect(moderation.findPendingByPrompt('chatA@g.us', 'PROMPT_MSG_1')).toBeNull();

    const pending2 = moderation.createPendingDeletion({
      chatJid: 'chatA@g.us',
      matchedPattern: 'spam',
      targetMessageId: 'TGT2',
      targetSenderJid: '51944444444@s.whatsapp.net',
      expiresAtMs: now + 10_000,
    });
    const pending3 = moderation.createPendingDeletion({
      chatJid: 'chatA@g.us',
      matchedPattern: 'spam',
      targetMessageId: 'TGT3',
      targetSenderJid: '51944444444@s.whatsapp.net',
      expiresAtMs: now + 120_000,
    });

    expect(moderation.expireDue(now + 20_000)).toBe(1);
    expect(moderation.getPendingDeletion(pending2.id)!.status).toBe('expired');
    expect(moderation.getPendingDeletion(pending3.id)!.status).toBe('pending');
    expect(moderation.countPendingDeletions()).toBe(1);
  });
});
