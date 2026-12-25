# AGENTS.md — `HomerBOT`

Guidance for coding agents working in this repository (`homerbot`).

## Overview

`HomerBOT` is a self-hosted, single-container (port `3000`), Dokploy-ready **WhatsApp bot + secure Admin Control Panel**.

- **Backend:** TypeScript (ESM, `NodeNext`, `.js` extensions on relative imports), Node 22+ (`node:22-slim` in Docker; Node 26 compatible via `better-sqlite3@^13.2.0`), `@whiskeysockets/baileys` v6, `better-sqlite3` (WAL + FTS5), `hono`, `zod`, `pino`.
- **Frontend:** `web/` — React 19, Vite 6, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`. Built to `web/dist`, copied to `dist/web` in Docker, served statically by Hono.
- **LLM / Vision / Web Search:** Native-`fetch` OpenRouter client (`src/llm/openrouter.ts`) with SQLite-backed `model_profiles` (reasoning efforts, toggle support, safe `body_overrides`), optional/nullable `temperature`, OpenAI-compatible tool calling, OpenRouter **Decisions API** (`POST /api/v1/decisions`) for System 1 moderation & reminder context checks, and pluggable web search (`openrouter:web_search` server tool default, or self-hosted **SearXNG** via `SEARXNG_BASE_URL`/`SEARXNG_API_KEY`).
- **Default Timezone:** `America/Lima` (UTC-5).

## Repository Map

```text
src/
├── index.ts                  # Bootstrap, seed admin/settings, scheduler, graceful shutdown
├── config.ts                 # Zod-validated env config (bootstrap & secrets)
├── logger.ts                 # Pino logger
├── types.ts                  # Shared backend domain types (mirror changes in web/src/types.ts)
├── db/
│   ├── index.ts              # openDatabase() (WAL, foreign_keys, busy_timeout)
│   └── migrations.ts         # Versioned idempotent SQLite migrations (currently v1–v16)
├── wa/
│   ├── client.ts             # Baileys socket, QR/pairing, invite lookup/join, botSentIds, caches
│   ├── parser.ts             # unwrapMessage, normalizeJidBase/Phone, mentions/quoted/image parsing
│   └── permissions.ts        # Global admin, per-group admin, WA group admin, exemptions, whitelists
├── llm/
│   ├── openrouter.ts         # requestJson<T>(), chatCompletion(), decision(), cached model lists, testModel()
│   ├── tools.ts              # BOT_TOOLS schemas, plain-object dispatchTool(), executeToolWithResult(), shared RBAC helpers
│   └── agent.ts              # BotAgent (buildSystemPrompt, buildInitialMessages, bounded 5-step tool loop)
├── features/
│   ├── validation.ts         # Shared Zod schemas: reasoningEffortEnum, phoneNumberSchema, timezoneSchema
│   ├── settings.ts           # Non-secret SQLite settings store + sync cache (SETTING_KEYS derived from schema)
│   ├── model-profiles.ts     # ModelProfilesStore + sanitizeBodyOverrides + resolveRequestOptions
│   ├── chats.ts              # Auto-discovery, count/countEnabled, per-group config overrides
│   ├── conversations.ts      # Rolling chat history
│   ├── memory.ts             # FTS5 BM25 memory store + retrieveRelevant()
│   ├── memory-maintenance.ts # LLM-assisted memory optimize preview/apply (per-scope diff)
│   ├── reminders.ts          # Timezone-aware recurrence math + atomic markSent()
│   ├── reminder-context.ts   # System 1 check for whether a due reminder was already addressed in chat
│   ├── moderation.ts         # Rule matching, confirm reply parser, pending_deletions, audit logs
│   ├── moderation-eval.ts    # Shared runSystem1BinaryEval() (Decisions API + chat fallback) & Vision eval
│   ├── web-search.ts         # openrouter:web_search builder + SearXNG JSON client
│   ├── locations.ts          # SQLite member_locations store + TTL/freshness + LID/PN resolution
│   ├── places.ts             # Google Places API (New) Text Search client (openNow, distance)
│   ├── lists.ts              # SQLite lists + list_items store (per-chat & global checklists)
│   ├── scheduler.ts          # 15s ticker: expire pending deletions, deliver due reminders, hourly prune (messages/activity/sessions)
│   ├── vision.ts             # downloadMediaMessage -> base64 data URL (5 MB, jpeg/png/webp; reuses parser.unwrapMessage)
│   └── activity.ts           # Dashboard activity log store
├── bot/
│   ├── router.ts             # Incoming message pipeline (runModeration, applyModerationAction, runAgentReply, resolvePending)
│   └── commands.ts           # Deterministic !commands (!ping, !id, !help, !delete, !mod, !mem, !remind)
└── server/
    ├── auth.ts               # scrypt password hashing, SHA-256 DB sessions, pruneExpiredSessions(), LoginRateLimiter
    ├── http.ts               # Shared route helpers: parseJsonBody(), parseIntId(), parseLimitQuery()
    ├── middleware.ts         # requireAuth, CSRF Origin check, client IP helper
    ├── app.ts                # Hono app, /health, /api/*, static SPA fallback
    └── routes/               # auth, wa, chat, chats, memories, lists, reminders, moderation, settings, activity
web/
├── src/types.ts              # Self-contained mirror of src/types.ts (Docker web-build only copies web/)
├── src/lib/
│   ├── api.ts                # Typed fetch wrapper (withQuery, post/put/patch/del, getErrorMessage, shared input types)
│   ├── format.ts             # Timezone/date/JID/price formatters + getTimezoneOptions()
│   ├── theme.ts              # Dark/light theme hook
│   └── useChats.ts           # Shared hook returning { chats, chatMap, chatName, reload }
├── src/components/           # Layout, Modal (portal!), ModalFormFooter, Toast (memoized), Toggle, ChipInput, PhoneChipInput, EmptyState, Badges
└── src/pages/
    ├── LoginPage.tsx, OverviewPage.tsx, ChatPage.tsx, ListsPage.tsx, RemindersPage.tsx
    ├── ChatsPage.tsx         # + chats/{AddChatModal,InviteLinkModal,ConfigureChatModal}
    ├── MemoriesPage.tsx      # + memories/OptimizeMemoriesModal
    ├── ModerationPage.tsx    # + moderation/{ModerationRuleModal,PendingDeletionsTab,ModerationLogsTab}
    └── SettingsPage.tsx      # + settings/{GeneralTab,AccessTab,ModerationTab,ModelsTab,SecurityTab,ModelProfileModal,shared}
tests/                        # Vitest unit & Hono integration tests
```

## Critical Invariants & Gotchas

1. **Secrets & internal hosts are strictly `.env`-only.**
   - `OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL`, `SEARXNG_BASE_URL`, `SEARXNG_API_KEY`, `GOOGLE_MAPS_API_KEY`, `DASHBOARD_USERNAME`, and `DASHBOARD_PASSWORD` MUST NEVER be stored in SQLite, returned in plaintext by any API endpoint, or editable from the dashboard.
   - `runtimeSettingsUpdateSchema` uses `.strict()` so unknown keys (like `openrouter_api_key` or `searxng_api_key`) return HTTP `400`.
2. **Docker `web-build` isolation.**
   - The `Dockerfile` `web-build` stage only copies `web/`. Keep `web/src/types.ts` mirrored manually with `src/types.ts` — do NOT import from `../src/` inside `web/`.
   - The `server-build` stage runs `npm ci`, compiles TypeScript, and runs `npm prune --omit=dev`; `runtime` copies the prebuilt `node_modules` and `dist/` directly without installing a C++ build toolchain.
3. **Modal portal & Toast memoization rules.**
   - `Modal` (`web/src/components/Modal.tsx`) renders via `createPortal(..., document.body)`. Avoid leaving CSS `transform` (`animation-fill-mode: both` with `translateY(0)`) on ancestors of `position: fixed` overlays.
   - `ToastProvider` (`web/src/components/Toast.tsx`) memoizes its context value with `useMemo` because page `useCallback`/`useEffect` hooks depend on `toast`. Never pass an unmemoized object literal to `ToastContext.Provider`.
4. **Baileys `fromMe` & loop prevention.**
   - `WaClient` records every ID sent by the bot process in `botSentIds` (`wasSentByBot(id)`).
   - `MessageRouter` ALWAYS ignores messages where `wasSentByBot(id)` is true (and `fromMe` messages starting with `reply_prefix_text` when `reply_prefix_enabled` is on, catching replayed bot messages after a restart).
   - Any non-bot message starting with `bot_prefix` (`!`) or replying to a bot message (tracked ID, `reply_prefix_text` prefix, or `isReplyToBot` when `reply_prefix_enabled` is off) triggers the bot regardless of `fromMe` (subject to chat `respond_mode` and reply whitelist). `allow_self_chat` gates unprefixed self-chat DM auto-replies, and normal unprefixed outgoing `fromMe` DMs to other people are skipped so they don't clutter `chats`.
5. **WhatsApp LID vs PN JIDs.**
   - WhatsApp multi-device sends `@lid` alongside `@s.whatsapp.net`. Always use helpers in `src/wa/parser.ts` (`normalizeJidBase`, `normalizeJidToPhone`, `unwrapMessage`) and `src/wa/permissions.ts` (`participantAlt` / `remoteJidAlt`) rather than assuming JIDs contain phone digits or comparing raw JID strings.
6. **Per-chat safety defaults.**
   - Auto-discovered chats default to `respond_mode = 'disabled'` and `moderate_enabled = 0` unless `ALLOW_ALL_CHATS=true`.
7. **Moderation modes & permission hierarchy.**
   - Rule scoping: `moderation_rule_chats` join table (v10) backs `ModerationRuleRecord.chatJids`, with an explicit `isGlobal` boolean (v14). Clearing `chatJids` or removing the last chat via `removeChatFromRule()` keeps `isGlobal: false` (unassigned, never silently promoted to global). Non-global admins can only remove single-chat rules belonging to their own chat.
   - Auto-activation of chat-assigned rules: `MessageRouter` runs chat-assigned moderation rules on a group even when `chat.moderateEnabled === false`, while `chat.moderateEnabled` gates **global** rules (`isGlobal: true`) only. `chats.countEnabled()` also counts chats with active chat-assigned rules. Manage rule attachments via `POST /api/moderation/rules/:id/chats` and `DELETE /api/moderation/rules/:id/chats/:chatJid` (both reject global rules with HTTP `400`).
   - Vision moderation (v11): per-rule `inspectImages` requires `evalPrompt` and runs a text → image waterfall in `router.ts` (text/System 1 short-circuits first; only if false and `parsed.hasImage` does it lazily call `extractImageDataUrl(raw, false)` and `evaluateImageWithVision()` on `settings.openrouter_vision_model` with `maxTokens: 1024`, failing open and never inspecting quoted images or storing base64). `parseModerationDecision()` tolerates truncated JSON objects when the boolean field is already present.
   - System 1 binary classifiers: both `evaluateMessageWithSystem1()` (`src/features/moderation-eval.ts`) and `checkReminderContext()` (`src/features/reminder-context.ts`) share `runSystem1BinaryEval()` for Decisions API + chat completion fallback.
   - Moderation self-awareness: for groups, `BotAgent` injects `moderateEnabled`, `botIsAdmin` (`botCanDelete`), active rule summaries, and the last `settings.moderation_context_limit` (default `10`, `0–50`) non-error moderation actions performed in that chat into the system prompt so the bot accurately knows its moderator role and recent deletions.
   - Rule resolution: `rule.mode !== 'inherit' ? rule.mode : chat.moderationMode ?? settings.default_delete_mode`.
   - Modes: `log` (audit only), `silent` (delete, no reply), `notify` (delete + warning text), `confirm` (quote & tag admins, store in `pending_deletions`, resolve via reply or dashboard).
   - Permission hierarchy:
     1. **Global Bot Admin** (`settings.admin_numbers` or `fromMe`): full access across all chats and global scopes.
     2. **Per-Group Configured Admin** (`chats.adminNumbers`): moderation + chat-scoped memories/reminders for *their* group only.
     3. **WhatsApp Group Admin** (when `chat.trustWaGroupAdmins === true`): moderation (`!mod`, `!delete`, confirm approvals) in that group.
     4. **Regular Member**: read/chat according to `respondMode`; cannot mutate state even via prompt injection.
   - Memory & rule RBAC parity: `memory_writer_numbers` / `canWriteChatMemory` have been removed (rejected by `.strict()` schemas). Any interacting member allowed to talk to the bot can save **chat-scoped** memories (`save_memory` / `!mem add`), and `BotAgent` includes proactive memory-saving instructions in its system prompt. `list_memories` / `!mem list` are restricted to `canManageChatData || isGlobalAdmin`; `save_memory` with `scope: 'global'` and `delete_memory` stay restricted; `search_memories` / `!mem search` and `BotAgent` system-prompt injection (`retrieveRelevant`) gate `includeGlobal` on `isGlobalAdmin`. `previewMemoryOptimization` instructs merging multiple memories about the same person/entity. Both `src/llm/tools.ts` and `src/bot/commands.ts` share `checkDeleteMemoryPermission()` and `checkDeleteModerationRulePermission()`.
   - Lists scope & RBAC model (v15) + live list-linked reminders (v16): `lists` and `list_items` (cascade delete) support per-chat and `global` scopes with case-insensitive unique names per scope (`findByName` prefers chat scope over global). Regular members can create/view/add/toggle/remove items on chat lists only; `delete_list` / `!list del` requires `canManageChatData || isGlobalAdmin`; global lists require `isGlobalAdmin`. `list_lists` and `get_list` include timezone-formatted timestamps and `lastAddedItem` metadata. Reminders support an optional `list_id` (`ON DELETE SET NULL`) so `BotScheduler` appends the linked list's live unchecked items at delivery time.
8. **Reasoning models & temperature.**
   - Never hardcode a `temperature` in `OpenRouterClient`. Pass `temperature: settings.openrouter_temperature` and omit the field from the request body when `null` or `undefined`.
   - Always resolve `{ reasoning, bodyOverrides }` through `ModelProfilesStore.resolveRequestOptions(model, effort)` so `off` respects `reasoningToggle`, unsupported efforts clamp safely, and unsafe keys are stripped by `sanitizeBodyOverrides()`.
   - When adding a model test or lightweight call, use enough `maxTokens` (≥ 128) so thinking tokens don't truncate the output.
9. **Database migrations & read/write hygiene.**
   - Never modify an already-applied migration (`v1`–`v16`). Append a new `{ version: N, name: '...', up(db) { ... } }` entry to `migrations` in `src/db/migrations.ts`. All migrations run transactionally on startup.
   - Keep read paths write-free (e.g., `AuthService.validateSession()` only reads; `BotScheduler` handles hourly pruning of expired sessions, cached messages, and activity logs).
10. **Web search pluggability.**
    - `resolveWebSearchBackend(settings, searxngConfigured)` switches cleanly between `'openrouter'` (server tool `{ type: 'openrouter:web_search', parameters }`) and `'searxng'` (client-side `WEB_SEARCH_TOOL` calling `SEARXNG_BASE_URL/search?format=json` with optional `SEARXNG_API_KEY` bearer token). Never leak `SEARXNG_API_KEY` in `SettingsResponse`.
11. **Baileys v6 reliability guards.**
    - `WaClient` keeps an instance-level TTL `msgRetryCounterCache` (`maxMsgRetryCount: 2`) and `src/index.ts` guards against uncaught fire-and-forget `assertSessions` / `libsignal` rejections from `messages-recv.js`.
    - `WaClient.setOutgoingFormatter(...)` applies `reply_prefix_text` (`HOMERBOT:`) when `reply_prefix_enabled` is true; `ack_mode` (`none` | `reaction` | `placeholder_edit`, default `reaction`) runs in `MessageRouter.runAgentReply()` via `wa.react()` / `wa.editText()`.
    - Dashboard Chat (`/api/chat`) reuses `BotAgent.runDetailed()` with isolated history keys (`dashboard:global` or `dashboard:<chatJid>`).
12. **Synthetic test data only (no real PII).**
    - Never use real phone numbers, names, LIDs, or JIDs in tests, comments, tool descriptions, or docs. Always use clearly synthetic placeholders (e.g. `51900000000@s.whatsapp.net`, `10000000000001@lid`, `120363000000000001@g.us`, `Alice Example`, `Test Group`).

## Message Pipeline (`src/bot/router.ts`)

1. Parse & unwrap message (`parseIncomingMessage`). Drop `status@broadcast` and `wa.wasSentByBot(id)`.
2. Skip normal unprefixed outgoing `fromMe` DMs to other people (unless `isSelfChat`, prefixed, or replying to a bot message).
3. Fetch cached group metadata (60s TTL) & auto-register/update chat in `chats`.
4. Check if message is an authorized admin reply to a `pending_deletions` prompt (`parseConfirmationReply`).
5. If group and either chat-assigned rules exist or `chat.moderateEnabled` is true (which enables global rules), run `runModeration()` → `applyModerationAction()` (`log` / `silent` / `notify` / `confirm`).
6. Stop if `chat.respondMode === 'disabled'`, blocked by reply whitelist, or not triggered (`startsWithPrefix`, `isSelfChat`, `always`, `isBotMentioned`, `isReplyToBot`).
7. Run deterministic prefix command (`handlePrefixCommand`). Stop if handled or if `commands_only`.
8. Run `runAgentReply()`: optional `extractImageDataUrl()`, typing/ack lifecycle, `BotAgent.run()` (injects Lima time, system prompt override, group moderation context, FTS5 memories, rolling history, optional `image_url`, and bounded 5-iteration tool loop), and reply quoting the triggering message.

## Adding New Features

### Adding a New LLM Tool (including Visual / Image Tools)
1. **Define the tool schema** in `BOT_TOOLS` in `src/llm/tools.ts` with clear JSON Schema parameter descriptions.
2. **Implement in `dispatchTool()`** returning a plain object (`{ ok: true, ... }` or `{ error: '...' }`); `executeToolWithResult()` handles JSON serialization and `ok` status for `BotAgent`. Enforce RBAC via `ctx.isGlobalAdmin`, `ctx.canManageChatData`, or `ctx.canModerateChat`.
3. **If the tool needs the raw image or media buffer** (e.g., OCR post-processing, receipt parsing, saving attachments, forwarding/annotating images, QR decoding, reverse lookup):
   - Extend `ToolExecutionContext` in `src/llm/tools.ts` with optional visual context (prefer a lazy getter or existing `dataUrl` so non-vision tools pay zero overhead).
   - Pass it from `src/bot/router.ts` → `BotAgent.run()` → `toolCtx`.
   - Reuse `src/features/vision.ts` (which uses `parser.unwrapMessage()`, handles quoted images, validates JPEG/PNG/WebP, and enforces `MAX_IMAGE_BYTES` 5 MB).
   - Keep vision calls on `settings.openrouter_vision_model` with `modelProfiles.resolveRequestOptions(...)`, store extracted metadata in SQLite via a new migration, and NEVER store large base64 strings in `conversations` or `activity_logs`.
4. **If adding a new backing store**, pass it through `ToolStores` in `src/llm/tools.ts` and wire it in `src/index.ts`.
5. **Add RBAC + unit tests** in `tests/tools-rbac.test.ts` (verify regular member, per-group admin, cross-chat isolation, and global admin).

### Adding a New Prefix Command
1. Add a `case` (and subcommand handler using `splitHead()` / `parsePositiveIntId()`) in `src/bot/commands.ts`. Share RBAC helpers with `src/llm/tools.ts` so prefix commands and LLM tools stay aligned.
2. Update the `!help` output in `src/bot/commands.ts` and the **WhatsApp Commands** table in `README.md`.

### Adding a New API Endpoint / Dashboard Page
1. Add/update types in both `src/types.ts` and `web/src/types.ts`.
2. Reuse shared Zod primitives from `src/features/validation.ts` (`phoneNumberSchema`, `timezoneSchema`, `reasoningEffortEnum`) and route helpers from `src/server/http.ts` (`parseJsonBody`, `parseIntId`, `parseLimitQuery`). Mount under the authenticated `api` Hono router in `src/server/app.ts` (only `/health`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` are public).
3. Add typed client methods in `web/src/lib/api.ts` using `withQuery()` and `post`/`put`/`patch`/`del`.
4. Build the page/UI in `web/src/pages/` — keep large pages split into feature subdirectories (`pages/<feature>/`), reuse `useChats()`, `PhoneChipInput`, `EmptyState`, `Modal` + `ModalFormFooter`, `ConfirmDialog`, and `getErrorMessage()`, and wire route/nav item in `web/src/App.tsx` and `web/src/components/Layout.tsx`.
5. Add Hono `app.request()` integration tests in `tests/api-auth.test.ts` (or a dedicated test file).

## Commands

```bash
npm run typecheck    # Backend tsc --noEmit
npm run build        # Build dist/ (server) and web/dist/ (SPA)
npm test             # Run Vitest test suites
just app-start       # Docker compose up --build --force-recreate --detach
just app-stop        # Docker compose down
just app-clean       # Docker compose down --volumes --remove-orphans (WIPES /data!)
```

### Quick Live Container Inspection
```bash
docker logs --tail 60 homerbot
docker exec homerbot node -e "
import('better-sqlite3').then(({ default: Database }) => {
  const db = new Database('/data/bot.db', { readonly: true });
  console.log(db.prepare('SELECT jid, name, respond_mode, moderate_enabled, bot_is_admin FROM chats').all());
  db.close();
});
"
```
