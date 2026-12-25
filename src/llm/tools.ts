import type { FunctionToolDefinition } from './openrouter.js';
import type { MemoryStore } from '../features/memory.js';
import {
  formatInTimezone,
  resolveLocalDateTimeToUtcMs,
  type ReminderStore,
} from '../features/reminders.js';
import type { ModerationStore } from '../features/moderation.js';
import type { ListsStore } from '../features/lists.js';
import type { WebSearchService } from '../features/web-search.js';
import {
  extractLidJid,
  getLocationAgeDays,
  isLocationFresh,
  resolveMemberKey,
  type MemberLocationStore,
} from '../features/locations.js';
import type { PlacesService } from '../features/places.js';
import type { ChatSenderInfo } from '../wa/client.js';
import { normalizeJidBase, normalizeJidToPhone } from '../wa/parser.js';
import type { ListItemRecord, ParsedLocation, Recurrence, RuleMode } from '../types.js';

export interface ToolExecutionContext {
  chatJid: string;
  targetReminderChatJid?: string | null;
  senderJid: string;
  senderAltJid?: string | null;
  senderName: string;
  mentionedJids?: string[];
  quotedParticipant?: string | null;
  attachedLocation?: ParsedLocation | null;
  attachedLocationSource?: 'direct' | 'quoted' | null;
  getRecentSenders?: () => ChatSenderInfo[];
  locationTtlDays?: number;
  timezone: string;
  isGlobalAdmin: boolean;
  canManageChatData: boolean;
  canModerateChat: boolean;
  useGlobalMemories: boolean;
  webSearchMaxResults?: number;
}

export interface ToolStores {
  memories: MemoryStore;
  reminders: ReminderStore;
  moderation: ModerationStore;
  lists?: ListsStore;
  webSearch?: WebSearchService;
  locations?: MemberLocationStore;
  places?: PlacesService;
}

export const WEB_SEARCH_TOOL: FunctionToolDefinition = {
  type: 'function',
  function: {
    name: 'web_search',
    description:
      'Search the web for up-to-date facts, news, weather, prices, scores, or current events.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Concise search query.' },
      },
      required: ['query'],
    },
  },
};

export const BOT_TOOLS: FunctionToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description:
        'Save a durable fact, note, or preference into persistent memory. Any interacting member can save chat-scoped memories (including proactively when they share a useful fact); global scope requires a global admin.',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'The fact or note to remember.' },
          tags: { type: 'string', description: 'Optional comma-separated tags (e.g. "birthday,family").' },
          scope: {
            type: 'string',
            enum: ['chat', 'global'],
            description: 'Store for this chat only ("chat") or everywhere ("global", global admins only).',
          },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_memories',
      description: 'Search saved memories by keyword.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords to search for.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_memories',
      description: 'List recent saved memories visible in this chat.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_memory',
      description: 'Delete a memory by numeric ID. Requires admin permission.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_reminder',
      description:
        'Schedule a reminder in this chat. Provide either iso_datetime (e.g. "2026-12-12T09:00:00" in the user timezone) OR year/month/day/hour/minute fields. Requires admin permission.',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'What to remind about.' },
          iso_datetime: {
            type: 'string',
            description: 'Local date-time string YYYY-MM-DDTHH:MM (or full ISO with offset).',
          },
          year: { type: 'integer' },
          month: { type: 'integer', minimum: 1, maximum: 12 },
          day: { type: 'integer', minimum: 1, maximum: 31 },
          hour: { type: 'integer', minimum: 0, maximum: 23 },
          minute: { type: 'integer', minimum: 0, maximum: 59 },
          recurrence: {
            type: 'string',
            enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'],
          },
          check_context: {
            type: 'boolean',
            description:
              'Set true for follow-up reminders where checking whether someone already responded or completed it in chat before the reminder fires is helpful (e.g. asking someone for an opinion or update). Leave false for fixed events like birthdays or chores.',
          },
          list_id: {
            type: 'integer',
            description:
              'Optional numeric ID of a list to link live to this reminder. When the reminder fires, the bot automatically appends the list\'s current unchecked items.',
          },
          list_name: {
            type: 'string',
            description:
              'Optional name of a list to link live to this reminder (alternative to list_id). When the reminder fires, the bot automatically appends the list\'s current unchecked items.',
          },
        },
        required: ['message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_reminders',
      description: 'List pending reminders for this chat.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_reminder',
      description: 'Cancel a pending reminder in this chat by ID. Requires admin permission.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_moderation_rule',
      description:
        'Add a substring/link moderation blocklist rule. Requires moderation admin permission.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Substring or URL fragment to match.' },
          mode: {
            type: 'string',
            enum: ['inherit', 'log', 'silent', 'notify', 'confirm'],
          },
          notify_text: { type: 'string', description: 'Optional warning reply text for notify mode.' },
          global: { type: 'boolean', description: 'Apply globally (global admins only).' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_moderation_rules',
      description: 'List active moderation rules applying to this chat.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_moderation_rule',
      description: 'Remove a moderation rule by numeric ID. Requires moderation admin permission.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_places',
      description:
        'Search Google Maps (Places API New) for nearby stores, restaurants, pharmacies, cafes, etc. Uses the caller\'s saved WhatsApp GPS location (or optional location_text if the user explicitly named a neighborhood/city). Returns status "location_required" if no pin is saved, "confirmation_required" if the saved pin is stale, or "not_configured" if GOOGLE_MAPS_API_KEY is missing.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'What to search for (e.g. "open pharmacies", "italian restaurants", "hardware store").',
          },
          open_now: {
            type: 'boolean',
            description: 'Set true when the user asks for places currently open.',
          },
          radius_meters: {
            type: 'integer',
            minimum: 100,
            maximum: 50000,
            description: 'Optional search bias radius in meters (default 3000).',
          },
          max_results: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: 'Maximum number of places to return (default 5).',
          },
          location_text: {
            type: 'string',
            description: 'Optional explicit area/city/address when the user specifies one instead of their saved pin.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_my_location',
      description:
        'Save the attached or quoted WhatsApp location pin as the caller\'s persistent location for future Google Maps searches. Only call this when a location pin is attached or quoted in the current message.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'confirm_my_location',
      description:
        'Confirm that the caller is still in the same area as their previously saved location, refreshing it for the configured TTL period. Never reveal saved coordinates before confirmation.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'copy_member_location',
      description:
        'Admin only (global or configured group admin). Copy a saved GPS location from one WhatsApp member (source) to another member (target, defaults to "me"). Never reveals raw coordinates. Pass "me", "quoted", a phone number, a JID, or a display name/mention.',
      parameters: {
        type: 'object',
        properties: {
          source: {
            type: 'string',
            description: 'The member who ALREADY has a saved location (e.g. "me", "quoted", "@51999...", JID, or display name like "Alice").',
          },
          target: {
            type: 'string',
            description: 'The member to copy the location TO (defaults to "me" if omitted; e.g. "me", "quoted", phone number, JID, or display name like "Bob" or "Carol").',
          },
        },
        required: ['source'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_lists',
      description:
        'List named checklists (e.g. shopping, to-do, to-buy) with open/done item counts. Chat lists are visible to everyone in the chat; global lists are only visible to global admins.',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['chat', 'global', 'all'],
            description: 'Which scope to list. Non-global admins can only see chat-scoped lists.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_list',
      description: 'Get a named checklist and its items by list_id or name.',
      parameters: {
        type: 'object',
        properties: {
          list_id: { type: 'integer', description: 'Numeric list ID.' },
          name: { type: 'string', description: 'List name (case-insensitive).' },
          scope: {
            type: 'string',
            enum: ['chat', 'global'],
            description: 'Optional scope disambiguation (global admins only for global).',
          },
          include_done: {
            type: 'boolean',
            description: 'Include completed items (default true).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_list',
      description:
        'Create a new named checklist with optional initial items. Anyone in the chat can create chat-scoped lists; global lists require a global admin.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'List name (e.g. "Groceries", "Weekend To-Do").' },
          description: { type: 'string', description: 'Optional short description.' },
          scope: {
            type: 'string',
            enum: ['chat', 'global'],
            description: 'Store for this chat ("chat") or globally ("global", global admins only).',
          },
          items: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional initial items to add.',
          },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_list_items',
      description:
        'Add one or more items to an existing checklist (or create it if create_if_missing is true).',
      parameters: {
        type: 'object',
        properties: {
          list_id: { type: 'integer', description: 'Numeric list ID.' },
          name: { type: 'string', description: 'List name (case-insensitive).' },
          scope: {
            type: 'string',
            enum: ['chat', 'global'],
            description: 'Optional target scope (global admins only for global).',
          },
          items: {
            type: 'array',
            items: { type: 'string' },
            description: 'Items to add to the list.',
          },
          create_if_missing: {
            type: 'boolean',
            description: 'If true and the named list does not exist, create it automatically.',
          },
        },
        required: ['items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toggle_list_item',
      description:
        'Mark a checklist item as done or undone by item_id or by (list_id/list_name + item_text).',
      parameters: {
        type: 'object',
        properties: {
          item_id: { type: 'integer', description: 'Numeric item ID.' },
          list_id: { type: 'integer', description: 'Numeric list ID (when matching by item_text).' },
          list_name: { type: 'string', description: 'List name (when matching by item_text).' },
          item_text: { type: 'string', description: 'Text (or substring) of the item to update.' },
          done: { type: 'boolean', description: 'true to mark done, false to mark undone.' },
        },
        required: ['done'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_list_item',
      description:
        'Remove a single item from a checklist, or clear all completed items when clear_completed=true.',
      parameters: {
        type: 'object',
        properties: {
          item_id: { type: 'integer', description: 'Numeric item ID to remove.' },
          list_id: { type: 'integer', description: 'Numeric list ID.' },
          list_name: { type: 'string', description: 'List name (case-insensitive).' },
          item_text: { type: 'string', description: 'Text (or substring) of the item to remove.' },
          clear_completed: {
            type: 'boolean',
            description: 'If true, remove all completed (done) items from the specified list.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_list',
      description:
        'Delete an entire checklist and all of its items. Admin only (chat admin for chat lists, global admin for global lists).',
      parameters: {
        type: 'object',
        properties: {
          list_id: { type: 'integer', description: 'Numeric list ID.' },
          name: { type: 'string', description: 'List name (case-insensitive).' },
        },
      },
    },
  },
];

function parseDueAtMs(args: Record<string, unknown>, timezone: string): number {
  const iso = typeof args.iso_datetime === 'string' ? args.iso_datetime.trim() : '';
  if (iso) {
    // If string has explicit Z or ±HH:MM offset, parse directly
    if (/Z$|[+-]\d{2}:?\d{2}$/i.test(iso)) {
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) return ms;
    }
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      return resolveLocalDateTimeToUtcMs(
        {
          year: Number(m[1]),
          month: Number(m[2]),
          day: Number(m[3]),
          hour: m[4] !== undefined ? Number(m[4]) : 9,
          minute: m[5] !== undefined ? Number(m[5]) : 0,
          second: m[6] !== undefined ? Number(m[6]) : 0,
        },
        timezone,
      );
    }
  }

  const year = Number(args.year);
  const month = Number(args.month);
  const day = Number(args.day);
  if (Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)) {
    const hour = Number.isInteger(Number(args.hour)) ? Number(args.hour) : 9;
    const minute = Number.isInteger(Number(args.minute)) ? Number(args.minute) : 0;
    return resolveLocalDateTimeToUtcMs({ year, month, day, hour, minute, second: 0 }, timezone);
  }

  throw new Error('Could not parse reminder date/time. Provide iso_datetime (YYYY-MM-DDTHH:MM) or year/month/day.');
}

export function checkDeleteMemoryPermission(
  scope: string,
  chatJid: string,
  isGlobalAdmin: boolean,
): string | null {
  if (scope === 'global' && !isGlobalAdmin) {
    return 'Permission denied: only global admins can delete global memories.';
  }
  if (scope !== 'global' && scope !== chatJid && !isGlobalAdmin) {
    return 'Permission denied: memory belongs to another chat.';
  }
  return null;
}

export function checkDeleteModerationRulePermission(
  chatJids: string[],
  chatJid: string,
  isGlobalAdmin: boolean,
  isGlobal?: boolean,
): string | null {
  const treatAsGlobal = isGlobal === true || (isGlobal === undefined && chatJids.length === 0);
  if (treatAsGlobal && !isGlobalAdmin) {
    return 'Permission denied: only global admins can remove global rules.';
  }
  if (!treatAsGlobal && chatJids.length === 0 && !isGlobalAdmin) {
    return 'Permission denied: only global admins can remove unassigned rules.';
  }
  if (chatJids.length > 1 && !isGlobalAdmin) {
    return 'Permission denied: rule is shared across multiple chats (global admin required).';
  }
  if (chatJids.length === 1 && chatJids[0] !== chatJid && !isGlobalAdmin) {
    return 'Permission denied: rule belongs to another chat.';
  }
  return null;
}

function checkListScopeAccess(
  listScope: string,
  chatJid: string,
  isGlobalAdmin: boolean,
): string | null {
  if (listScope === 'global' && !isGlobalAdmin) {
    return 'Permission denied: only global admins can access global lists.';
  }
  if (listScope !== 'global' && listScope !== chatJid && !isGlobalAdmin) {
    return 'Permission denied: list belongs to another chat.';
  }
  return null;
}

function resolveListForTool(
  args: { list_id?: unknown; name?: unknown; list_name?: unknown; scope?: unknown },
  ctx: ToolExecutionContext,
  lists: ListsStore,
):
  | { ok: true; list: NonNullable<ReturnType<ListsStore['getList']>> }
  | { ok: false; notFound?: boolean; error: string } {
  const rawId = args.list_id !== undefined && args.list_id !== null ? Number(args.list_id) : NaN;
  if (Number.isInteger(rawId) && rawId > 0) {
    const found = lists.getList(rawId);
    if (!found) return { ok: false, notFound: true, error: `List #${rawId} not found.` };
    const permErr = checkListScopeAccess(found.scope, ctx.chatJid, ctx.isGlobalAdmin);
    if (permErr) return { ok: false, error: permErr };
    return { ok: true, list: found };
  }

  const rawName = String(args.name ?? args.list_name ?? '').trim();
  if (!rawName) {
    return { ok: false, error: 'Provide either list_id or list name.' };
  }

  const requestedScope =
    args.scope === 'global' || args.scope === 'chat' ? (args.scope as 'global' | 'chat') : null;
  if (requestedScope === 'global' && !ctx.isGlobalAdmin) {
    return { ok: false, error: 'Permission denied: only global admins can access global lists.' };
  }

  const searchScope =
    requestedScope === 'global'
      ? 'global'
      : requestedScope === 'chat'
        ? ctx.chatJid
        : ctx.chatJid;
  const includeGlobal = requestedScope === 'chat' ? false : ctx.isGlobalAdmin;

  const found = lists.findByName(rawName, { scope: searchScope, includeGlobal });
  if (!found) {
    return { ok: false, notFound: true, error: `List "${rawName}" not found.` };
  }
  const permErr = checkListScopeAccess(found.scope, ctx.chatJid, ctx.isGlobalAdmin);
  if (permErr) return { ok: false, error: permErr };
  return { ok: true, list: found };
}

interface ResolvedMemberRef {
  memberKey: string;
  lidJid: string | null;
  displayName: string | null;
}

function resolveMemberReference(
  rawRef: string,
  ctx: ToolExecutionContext,
  locations: MemberLocationStore,
): { ok: true; member: ResolvedMemberRef } | { ok: false; error: string } {
  const ref = rawRef.trim();
  if (!ref) {
    return { ok: false, error: 'Member reference is required.' };
  }
  const lower = ref.toLowerCase();

  // 1. Caller aliases
  if (lower === 'me' || lower === 'self' || lower === 'myself' || lower === 'caller') {
    return {
      ok: true,
      member: {
        memberKey: resolveMemberKey(ctx.senderJid, ctx.senderAltJid),
        lidJid: extractLidJid(ctx.senderJid, ctx.senderAltJid),
        displayName: ctx.senderName || null,
      },
    };
  }

  // 2. Quoted message sender
  if (lower === 'quoted' || lower === 'replied') {
    if (!ctx.quotedParticipant) {
      return { ok: false, error: 'No quoted message sender found in this message.' };
    }
    return {
      ok: true,
      member: {
        memberKey: resolveMemberKey(ctx.quotedParticipant),
        lidJid: extractLidJid(ctx.quotedParticipant),
        displayName: null,
      },
    };
  }

  // 3. Explicit JID or phone number (with optional leading @)
  const withoutAt = ref.startsWith('@') ? ref.slice(1).trim() : ref;
  if (withoutAt.includes('@')) {
    const base = normalizeJidBase(withoutAt);
    const existing = locations.getByIdentity(base);
    return {
      ok: true,
      member: {
        memberKey: existing?.memberKey ?? resolveMemberKey(base),
        lidJid: existing?.lidJid ?? extractLidJid(base),
        displayName: existing?.displayName ?? null,
      },
    };
  }

  const digits = withoutAt.replace(/[\s()+-]/g, '');
  if (/^\d{7,20}$/.test(digits)) {
    // WhatsApp @mention text often carries the LID digits or phone digits; check both
    const matchedMention = (ctx.mentionedJids ?? []).find((j) => {
      const base = normalizeJidBase(j);
      return base.startsWith(`${digits}@`) || normalizeJidToPhone(j) === digits;
    });
    const lookupJid = matchedMention ?? `${digits}@s.whatsapp.net`;
    const existing = locations.getByIdentity(lookupJid);
    return {
      ok: true,
      member: {
        memberKey: existing?.memberKey ?? resolveMemberKey(lookupJid),
        lidJid: existing?.lidJid ?? extractLidJid(lookupJid),
        displayName: existing?.displayName ?? null,
      },
    };
  }

  // 4. Match saved member_locations display name
  const savedMatches = locations.findByDisplayName(withoutAt);
  if (savedMatches.length === 1) {
    const m = savedMatches[0]!;
    return {
      ok: true,
      member: {
        memberKey: m.memberKey,
        lidJid: m.lidJid,
        displayName: m.displayName,
      },
    };
  }
  if (savedMatches.length > 1) {
    return {
      ok: false,
      error: `Multiple saved members match "${ref}". Please @mention them or reply to their message.`,
    };
  }

  // 5. Match recent chat senders (lets admins copy TO a member who hasn't saved a pin yet)
  const recentSenders = ctx.getRecentSenders?.() ?? [];
  const exactSenders = recentSenders.filter((s) => s.name.toLowerCase() === lower);
  const partialSenders =
    exactSenders.length > 0
      ? exactSenders
      : recentSenders.filter((s) => s.name.toLowerCase().includes(withoutAt.toLowerCase()));

  if (partialSenders.length === 1) {
    const s = partialSenders[0]!;
    const existing = locations.getByIdentity(s.jid, s.altJid);
    return {
      ok: true,
      member: {
        memberKey: existing?.memberKey ?? resolveMemberKey(s.jid, s.altJid),
        lidJid: existing?.lidJid ?? extractLidJid(s.jid, s.altJid),
        displayName: s.name || existing?.displayName || null,
      },
    };
  }
  if (partialSenders.length > 1) {
    return {
      ok: false,
      error: `Multiple recent members match "${ref}". Please @mention them or reply to their message.`,
    };
  }

  return {
    ok: false,
    error: `Could not find member "${ref}". Ask the admin to @mention them, provide their phone number, or reply to one of their messages.`,
  };
}

async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
  stores: ToolStores,
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'save_memory': {
      const wantGlobal = args.scope === 'global' || ctx.chatJid === 'global';
      if (wantGlobal && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only global admins can save global memories.' };
      }
      const content = String(args.content ?? '').trim();
      if (!content) return { error: 'Memory content is required.' };
      const tags = typeof args.tags === 'string' ? args.tags : '';
      const mem = stores.memories.create({
        scope: wantGlobal ? 'global' : ctx.chatJid,
        content,
        tags,
        createdBy: ctx.senderJid,
      });
      return { ok: true, memory: mem };
    }

    case 'search_memories': {
      const query = String(args.query ?? '').trim();
      const items = stores.memories.list({
        scope: ctx.chatJid,
        includeGlobal: ctx.useGlobalMemories && ctx.isGlobalAdmin,
        query,
        limit: 10,
      });
      return { memories: items };
    }

    case 'list_memories': {
      if (!ctx.canManageChatData && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only admins can list all saved memories.' };
      }
      const limit = Number(args.limit) || 15;
      const items = stores.memories.list({
        scope: ctx.chatJid,
        includeGlobal: ctx.useGlobalMemories && ctx.isGlobalAdmin,
        limit: Math.min(50, Math.max(1, limit)),
      });
      return { memories: items };
    }

    case 'delete_memory': {
      if (!ctx.canManageChatData) {
        return { error: 'Permission denied: only admins can delete memories.' };
      }
      const id = Number(args.id);
      const existing = stores.memories.get(id);
      if (!existing) return { error: `Memory #${id} not found.` };
      const permError = checkDeleteMemoryPermission(existing.scope, ctx.chatJid, ctx.isGlobalAdmin);
      if (permError) return { error: permError };
      stores.memories.delete(id);
      return { ok: true, deletedId: id };
    }

    case 'create_reminder': {
      if (!ctx.canManageChatData) {
        return { error: 'Permission denied: only admins can create reminders.' };
      }
      const message = String(args.message ?? '').trim();
      if (!message) return { error: 'Reminder message is required.' };
      const dueAtMs = parseDueAtMs(args, ctx.timezone);
      const recurrenceRaw = String(args.recurrence ?? 'none');
      const recurrence: Recurrence = (['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(recurrenceRaw)
        ? recurrenceRaw
        : 'none') as Recurrence;
      const targetChatJid = ctx.targetReminderChatJid ?? ctx.chatJid;
      if (!targetChatJid || targetChatJid === 'global' || targetChatJid.startsWith('dashboard:')) {
        return {
          error:
            'No WhatsApp delivery chat selected for reminders. Pick a target chat in the Dashboard Chat header first.',
        };
      }

      let linkedList: { id: number; name: string; openCount: number } | null = null;
      const hasListRef =
        (args.list_id !== undefined && args.list_id !== null) ||
        (typeof args.list_name === 'string' && args.list_name.trim().length > 0);
      if (hasListRef) {
        if (!stores.lists) {
          return { error: 'Lists storage is not available.' };
        }
        const resolvedList = resolveListForTool(
          { list_id: args.list_id, name: args.list_name },
          ctx,
          stores.lists,
        );
        if (!resolvedList.ok) {
          return { error: resolvedList.error };
        }
        if (resolvedList.list.scope !== 'global' && resolvedList.list.scope !== targetChatJid) {
          return {
            error: `List "${resolvedList.list.name}" belongs to a different chat and cannot be linked to a reminder for this chat.`,
          };
        }
        linkedList = {
          id: resolvedList.list.id,
          name: resolvedList.list.name,
          openCount: resolvedList.list.openCount,
        };
      }

      const reminder = stores.reminders.create({
        chatJid: targetChatJid,
        creatorJid: ctx.senderJid,
        message,
        dueAtMs,
        timezone: ctx.timezone,
        recurrence,
        checkContext: Boolean(args.check_context),
        listId: linkedList?.id ?? null,
      });
      return {
        ok: true,
        reminder,
        formattedDue: formatInTimezone(reminder.dueAtMs, reminder.timezone),
        ...(linkedList ? { linkedList } : {}),
      };
    }

    case 'list_reminders': {
      const limit = Number(args.limit) || 20;
      const scopeChatJid =
        ctx.chatJid === 'global'
          ? ctx.targetReminderChatJid || undefined
          : ctx.chatJid;
      const items = stores.reminders.list({
        status: 'pending',
        chatJid: scopeChatJid,
        limit: Math.min(50, Math.max(1, limit)),
      });
      return {
        reminders: items.map((r) => ({
          ...r,
          formattedDue: formatInTimezone(r.dueAtMs, r.timezone),
          ...(r.listId && stores.lists
            ? { linkedListName: stores.lists.getList(r.listId)?.name ?? null }
            : {}),
        })),
      };
    }

    case 'cancel_reminder': {
      if (!ctx.canManageChatData) {
        return { error: 'Permission denied: only admins can cancel reminders.' };
      }
      const id = Number(args.id);
      const cancelled = stores.reminders.cancel(id, ctx.isGlobalAdmin ? undefined : ctx.chatJid);
      if (!cancelled) {
        return { error: `Pending reminder #${id} not found in this chat.` };
      }
      return { ok: true, reminder: cancelled };
    }

    case 'add_moderation_rule': {
      if (!ctx.canModerateChat) {
        return { error: 'Permission denied: only admins/moderators can add moderation rules.' };
      }
      const isGlobal = Boolean(args.global);
      if (isGlobal && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only global admins can add global rules.' };
      }
      const pattern = String(args.pattern ?? '').trim();
      if (!pattern) return { error: 'Pattern is required.' };
      const modeRaw = String(args.mode ?? 'inherit');
      const mode: RuleMode = (['inherit', 'log', 'silent', 'notify', 'confirm'].includes(modeRaw)
        ? modeRaw
        : 'inherit') as RuleMode;
      const notifyText = typeof args.notify_text === 'string' ? args.notify_text : null;
      const rule = stores.moderation.createRule({
        isGlobal: isGlobal || ctx.chatJid === 'global',
        chatJids: isGlobal || ctx.chatJid === 'global' ? [] : [ctx.chatJid],
        pattern,
        isRegex: false,
        mode,
        notifyText,
        skipAdmins: true,
        enabled: true,
        createdBy: ctx.senderJid,
      });
      return { ok: true, rule };
    }

    case 'list_moderation_rules': {
      const rules = stores.moderation.listRules({
        chatJid: ctx.chatJid === 'global' ? undefined : ctx.chatJid,
        enabledOnly: true,
        includeGlobal: true,
      });
      return { rules };
    }

    case 'remove_moderation_rule': {
      if (!ctx.canModerateChat) {
        return { error: 'Permission denied: only admins/moderators can remove moderation rules.' };
      }
      const id = Number(args.id);
      const rule = stores.moderation.getRule(id);
      if (!rule) return { error: `Rule #${id} not found.` };
      const permError = checkDeleteModerationRulePermission(
        rule.chatJids,
        ctx.chatJid,
        ctx.isGlobalAdmin,
        rule.isGlobal,
      );
      if (permError) return { error: permError };
      stores.moderation.deleteRule(id);
      return { ok: true, deletedId: id };
    }

    case 'search_places': {
      if (!stores.places?.isConfigured()) {
        return {
          status: 'not_configured',
          error:
            'Google Maps / Places search is not configured yet (missing GOOGLE_MAPS_API_KEY in .env). Let the user know this feature is supported once configured, but cannot run right now.',
        };
      }
      const query = String(args.query ?? '').trim();
      if (!query) return { error: 'Search query is required.' };
      const openNow = typeof args.open_now === 'boolean' ? args.open_now : undefined;
      const radiusMeters =
        typeof args.radius_meters === 'number' && Number.isFinite(args.radius_meters)
          ? Math.max(100, Math.min(50_000, Math.round(args.radius_meters)))
          : 3_000;
      const maxResults =
        typeof args.max_results === 'number' && Number.isFinite(args.max_results)
          ? Math.max(1, Math.min(10, Math.round(args.max_results)))
          : 5;
      const locationText =
        typeof args.location_text === 'string' ? args.location_text.trim() : '';

      if (locationText) {
        const places = await stores.places.searchText({
          query: `${query} near ${locationText}`,
          openNow,
          maxResults,
        });
        return { ok: true, usedLocation: 'explicit_text', places };
      }

      if (!stores.locations) {
        return {
          status: 'location_required',
          message:
            'Location storage is unavailable. Ask the user to mention a neighborhood/city (e.g. "Downtown").',
        };
      }

      const saved = stores.locations.getByIdentity(ctx.senderJid, ctx.senderAltJid);
      if (!saved) {
        return {
          status: 'location_required',
          message:
            'No saved GPS location found for this member. Ask them to share a WhatsApp location pin (replying to your message or quoting a pin with the bot prefix/mention).',
        };
      }

      const ttlDays = ctx.locationTtlDays ?? 5;
      if (!isLocationFresh(saved, ttlDays)) {
        const ageDays = getLocationAgeDays(saved);
        return {
          status: 'confirmation_required',
          ageDays,
          ttlDays,
          message:
            `The member's saved location is ${ageDays} day(s) old (threshold: ${ttlDays} days). Ask them to confirm if they are still in the same area, or to send a new WhatsApp pin. Do NOT reveal the saved location coordinates or address before they confirm.`,
        };
      }

      const places = await stores.places.searchText({
        query,
        latitude: saved.latitude,
        longitude: saved.longitude,
        radiusMeters,
        openNow,
        maxResults,
      });
      return { ok: true, usedLocation: 'saved_pin', places };
    }

    case 'save_my_location': {
      if (!stores.locations) {
        return { error: 'Location storage is not available.' };
      }
      if (!ctx.attachedLocation) {
        return {
          error:
            'No WhatsApp location pin is attached or quoted in this message. Ask the user to drop a pin or quote one.',
        };
      }
      const memberKey = resolveMemberKey(ctx.senderJid, ctx.senderAltJid);
      const lidJid = extractLidJid(ctx.senderJid, ctx.senderAltJid);
      const label =
        [ctx.attachedLocation.name, ctx.attachedLocation.address]
          .filter(Boolean)
          .join(' — ') || null;

      stores.locations.upsert({
        memberKey,
        lidJid,
        displayName: ctx.senderName || null,
        latitude: ctx.attachedLocation.latitude,
        longitude: ctx.attachedLocation.longitude,
        label,
      });
      const ttlDays = ctx.locationTtlDays ?? 5;
      return {
        ok: true,
        savedFor: ctx.senderName || memberKey,
        ...(ttlDays <= 0 ? { neverExpires: true } : { validForDays: ttlDays }),
      };
    }

    case 'confirm_my_location': {
      if (!stores.locations) {
        return { error: 'Location storage is not available.' };
      }
      const existing = stores.locations.getByIdentity(ctx.senderJid, ctx.senderAltJid);
      if (!existing) {
        return {
          status: 'location_required',
          error: 'No saved location found to confirm. Ask the user to share a WhatsApp location pin.',
        };
      }
      stores.locations.confirm(existing.memberKey);
      const ttlDays = ctx.locationTtlDays ?? 5;
      return {
        ok: true,
        confirmedFor: existing.displayName || ctx.senderName || existing.memberKey,
        ...(ttlDays <= 0 ? { neverExpires: true } : { validForDays: ttlDays }),
      };
    }

    case 'copy_member_location': {
      if (!ctx.canManageChatData && !ctx.isGlobalAdmin) {
        return {
          error:
            'Permission denied: only global admins or configured group admins can copy another member\'s saved location.',
        };
      }
      if (!stores.locations) {
        return { error: 'Location storage is not available.' };
      }
      const sourceArg = String(args.source ?? '').trim();
      const targetArg = String(args.target ?? 'me').trim() || 'me';

      const sourceRef = resolveMemberReference(sourceArg, ctx, stores.locations);
      if (!sourceRef.ok) return { error: sourceRef.error };
      const sourceSaved = stores.locations.getByKey(sourceRef.member.memberKey);
      if (!sourceSaved) {
        return {
          error: `Source member "${sourceRef.member.displayName || sourceArg}" does not have a saved location yet.`,
        };
      }

      const targetRef = resolveMemberReference(targetArg, ctx, stores.locations);
      if (!targetRef.ok) return { error: targetRef.error };

      stores.locations.copyFrom({
        source: sourceSaved,
        targetMemberKey: targetRef.member.memberKey,
        targetLidJid: targetRef.member.lidJid,
        targetDisplayName: targetRef.member.displayName,
      });
      const ttlDays = ctx.locationTtlDays ?? 5;
      return {
        ok: true,
        copiedFrom: sourceSaved.displayName || sourceRef.member.displayName || sourceArg,
        copiedTo: targetRef.member.displayName || targetArg,
        ...(ttlDays <= 0 ? { neverExpires: true } : { validForDays: ttlDays }),
      };
    }

    case 'list_lists': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      const requestedScope =
        args.scope === 'chat' || args.scope === 'global' || args.scope === 'all'
          ? args.scope
          : ctx.chatJid === 'global'
            ? 'global'
            : 'all';
      if (requestedScope === 'global' && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only global admins can view global lists.' };
      }

      const lists =
        ctx.chatJid === 'global'
          ? stores.lists.listLists({
              scope: requestedScope === 'all' ? undefined : 'global',
              withItems: true,
            })
          : stores.lists.listLists({
              scope: requestedScope === 'global' ? 'global' : ctx.chatJid,
              includeGlobal: requestedScope === 'all' && ctx.isGlobalAdmin,
              withItems: true,
            });
      return {
        lists: lists.map(({ items, ...summary }) => {
          const latest = pickLastAddedItem(items);
          return {
            ...summary,
            formattedCreatedAt: formatInTimezone(summary.createdAtMs, ctx.timezone),
            formattedUpdatedAt: formatInTimezone(summary.updatedAtMs, ctx.timezone),
            lastAddedItem: latest ? formatListItemForTool(latest, ctx.timezone) : null,
          };
        }),
      };
    }

    case 'get_list': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      const resolved = resolveListForTool(args, ctx, stores.lists);
      if (!resolved.ok) return { error: resolved.error };
      const full = stores.lists.getListWithItems(resolved.list.id);
      if (!full) return { error: `List #${resolved.list.id} not found.` };
      const includeDone = args.include_done !== false;
      const latest = pickLastAddedItem(full.items);
      const visibleItems = includeDone ? full.items : full.items.filter((i) => !i.done);
      return {
        ok: true,
        list: {
          ...full,
          formattedCreatedAt: formatInTimezone(full.createdAtMs, ctx.timezone),
          formattedUpdatedAt: formatInTimezone(full.updatedAtMs, ctx.timezone),
          lastAddedItem: latest ? formatListItemForTool(latest, ctx.timezone) : null,
          items: visibleItems.map((i) => formatListItemForTool(i, ctx.timezone)),
        },
      };
    }

    case 'create_list': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      const wantGlobal = args.scope === 'global' || ctx.chatJid === 'global';
      if (wantGlobal && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only global admins can create global lists.' };
      }
      const name = String(args.name ?? '').trim();
      if (!name) return { error: 'List name is required.' };
      const description = typeof args.description === 'string' ? args.description : '';
      const rawItems = Array.isArray(args.items) ? args.items : [];
      const items = rawItems.map((i) => String(i ?? '').trim()).filter(Boolean);
      const list = stores.lists.createList({
        scope: wantGlobal ? 'global' : ctx.chatJid,
        name,
        description,
        items,
        createdBy: ctx.senderJid,
        createdByName: ctx.senderName || '',
      });
      return { ok: true, list };
    }

    case 'add_list_items': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      const rawItems = Array.isArray(args.items) ? args.items : [];
      const items = rawItems.map((i) => String(i ?? '').trim()).filter(Boolean);
      if (items.length === 0) {
        return { error: 'Provide at least one item to add.' };
      }
      const resolved = resolveListForTool(args, ctx, stores.lists);
      if (!resolved.ok) {
        if (resolved.notFound && args.create_if_missing) {
          const name = String(args.name ?? '').trim();
          if (!name) return { error: 'List name is required to create a missing list.' };
          const wantGlobal = args.scope === 'global' || ctx.chatJid === 'global';
          if (wantGlobal && !ctx.isGlobalAdmin) {
            return { error: 'Permission denied: only global admins can create global lists.' };
          }
          const created = stores.lists.createList({
            scope: wantGlobal ? 'global' : ctx.chatJid,
            name,
            items,
            createdBy: ctx.senderJid,
            createdByName: ctx.senderName || '',
          });
          return { ok: true, created: true, list: created, added: created.items };
        }
        return { error: resolved.error };
      }
      const added = stores.lists.addItems(
        resolved.list.id,
        items,
        ctx.senderJid,
        ctx.senderName || '',
      );
      return {
        ok: true,
        list: stores.lists.getList(resolved.list.id),
        added,
      };
    }

    case 'toggle_list_item': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      const done = Boolean(args.done);
      const rawItemId =
        args.item_id !== undefined && args.item_id !== null ? Number(args.item_id) : NaN;
      let targetItem =
        Number.isInteger(rawItemId) && rawItemId > 0 ? stores.lists.getItem(rawItemId) : null;

      if (Number.isInteger(rawItemId) && rawItemId > 0 && !targetItem) {
        return { error: `List item #${rawItemId} not found.` };
      }

      if (targetItem) {
        const parent = stores.lists.getList(targetItem.listId);
        if (!parent) return { error: `Parent list #${targetItem.listId} not found.` };
        const permErr = checkListScopeAccess(parent.scope, ctx.chatJid, ctx.isGlobalAdmin);
        if (permErr) return { error: permErr };
      } else {
        const resolved = resolveListForTool(args, ctx, stores.lists);
        if (!resolved.ok) return { error: resolved.error };
        const itemText = String(args.item_text ?? '').trim();
        if (!itemText) return { error: 'Provide item_id or item_text.' };
        targetItem = stores.lists.findItemInListByText(resolved.list.id, itemText);
        if (!targetItem) {
          return { error: `Item matching "${itemText}" not found in "${resolved.list.name}".` };
        }
      }

      const updated = stores.lists.updateItem(targetItem.id, { done });
      return { ok: true, item: updated };
    }

    case 'remove_list_item': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      if (args.clear_completed) {
        const resolved = resolveListForTool(args, ctx, stores.lists);
        if (!resolved.ok) return { error: resolved.error };
        const cleared = stores.lists.clearCompleted(resolved.list.id);
        return { ok: true, listId: resolved.list.id, clearedCount: cleared };
      }

      const rawItemId =
        args.item_id !== undefined && args.item_id !== null ? Number(args.item_id) : NaN;
      let targetItem =
        Number.isInteger(rawItemId) && rawItemId > 0 ? stores.lists.getItem(rawItemId) : null;

      if (Number.isInteger(rawItemId) && rawItemId > 0 && !targetItem) {
        return { error: `List item #${rawItemId} not found.` };
      }

      if (targetItem) {
        const parent = stores.lists.getList(targetItem.listId);
        if (!parent) return { error: `Parent list #${targetItem.listId} not found.` };
        const permErr = checkListScopeAccess(parent.scope, ctx.chatJid, ctx.isGlobalAdmin);
        if (permErr) return { error: permErr };
      } else {
        const resolved = resolveListForTool(args, ctx, stores.lists);
        if (!resolved.ok) return { error: resolved.error };
        const itemText = String(args.item_text ?? '').trim();
        if (!itemText) return { error: 'Provide item_id, item_text, or clear_completed=true.' };
        targetItem = stores.lists.findItemInListByText(resolved.list.id, itemText);
        if (!targetItem) {
          return { error: `Item matching "${itemText}" not found in "${resolved.list.name}".` };
        }
      }

      stores.lists.deleteItem(targetItem.id);
      return { ok: true, deletedItemId: targetItem.id, text: targetItem.text };
    }

    case 'delete_list': {
      if (!stores.lists) {
        return { error: 'Lists storage is not available.' };
      }
      const resolved = resolveListForTool(args, ctx, stores.lists);
      if (!resolved.ok) return { error: resolved.error };
      if (resolved.list.scope === 'global' && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only global admins can delete global lists.' };
      }
      if (resolved.list.scope !== 'global' && !ctx.canManageChatData && !ctx.isGlobalAdmin) {
        return { error: 'Permission denied: only admins can delete lists.' };
      }
      stores.lists.deleteList(resolved.list.id);
      return { ok: true, deletedListId: resolved.list.id, name: resolved.list.name };
    }

    case 'web_search': {
      if (!stores.webSearch?.isSearxngConfigured()) {
        return { error: 'SearXNG is not configured (set SEARXNG_BASE_URL in .env).' };
      }
      const query = String(args.query ?? '').trim();
      if (!query) return { error: 'Search query is required.' };
      const results = await stores.webSearch.searchSearxng(
        query,
        ctx.webSearchMaxResults ?? 5,
      );
      return { results };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

function pickLastAddedItem(items: ListItemRecord[]): ListItemRecord | null {
  let latest: ListItemRecord | null = null;
  for (const item of items) {
    if (
      !latest ||
      item.createdAtMs > latest.createdAtMs ||
      (item.createdAtMs === latest.createdAtMs && item.id > latest.id)
    ) {
      latest = item;
    }
  }
  return latest;
}

function formatListItemForTool(item: ListItemRecord, timezone: string) {
  return {
    ...item,
    formattedCreatedAt: formatInTimezone(item.createdAtMs, timezone),
    formattedCompletedAt: item.completedAtMs
      ? formatInTimezone(item.completedAtMs, timezone)
      : null,
  };
}

export async function executeToolWithResult(
  name: string,
  rawArgs: string,
  ctx: ToolExecutionContext,
  stores: ToolStores,
): Promise<{ content: string; ok: boolean }> {
  let args: Record<string, unknown> = {};
  try {
    args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  } catch {
    return { content: JSON.stringify({ error: 'Invalid JSON arguments' }), ok: false };
  }

  try {
    const result = await dispatchTool(name, args, ctx, stores);
    return { content: JSON.stringify(result), ok: !result.error };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { content: JSON.stringify({ error }), ok: false };
  }
}

export async function executeTool(
  name: string,
  rawArgs: string,
  ctx: ToolExecutionContext,
  stores: ToolStores,
): Promise<string> {
  const { content } = await executeToolWithResult(name, rawArgs, ctx, stores);
  return content;
}
