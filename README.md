# HomerBOT: WhatsApp Bot & Control Panel

Self-hosted, Dockerized WhatsApp bot with an integrated **Admin Control Panel** designed for **Dokploy** deployment on a single container and single port (`3000`).

<img width="1918" height="1078" alt="image" src="https://github.com/user-attachments/assets/625a2985-62b4-4b01-8d7e-4fcba5f803b4" />

## Features

- **WhatsApp Multi-Device (`@whiskeysockets/baileys`):** QR code and 8-digit pairing code setup directly from the Dashboard (and container logs), resilient reconnect backoff, LID/PN JID normalization, and message caching.
- **Secure Admin Control Panel (`React 19 + Vite + Tailwind v4` served by `Hono`):**
  - Scrypt password hashing, SHA-256 hashed SQLite sessions (`HttpOnly`, `SameSite=Lax`, `Secure` cookie), login rate limiting, and CSRF origin guard.
  - Manage **WhatsApp Pairing**, **Per-Chat Permissions**, **Memories**, **Reminders**, **Moderation Rules & Pending Confirmations**, **Audit Log**, **Activity Feed**, and **Live OpenRouter Settings**.
- **Strict Per-Chat Controls & Per-Group Admins:** Newly discovered chats default to `disabled` (`ALLOW_ALL_CHATS=false`). Configure per-group `respondMode`, global rules toggle (`moderateEnabled`), `moderationMode`, warning message, confirmation timeout, **per-group admin numbers**, `trustWaGroupAdmins`, `systemPromptOverride`, and `useGlobalMemories`.
- **Three-Mode Group Moderation:**
  - Assigning a chat to a rule automatically activates it for that chat (no separate toggle required); manage active rules right from **Chat Settings**, with an optional toggle for applying **global rules** (`isGlobal`).
  - `silent`: deletes matching messages immediately without replying.
  - `notify`: deletes immediately and sends a warning message.
  - `confirm`: quotes the flagged message, tags configured admins, and deletes only when an admin replies `yes`/`sí` (or approves in the Dashboard **Pending Confirmations** tab).
  - Also supports rule-level audit-only `log` mode and manual `!delete` reply command.
- **Internal Memory System (SQLite + FTS5):** Scoped to `global` or a specific chat, searchable via BM25, manageable from the Dashboard, `!mem` commands, or natural-language LLM tool calls. The bot proactively saves chat-scoped facts shared by interacting members, and **Memory Optimize** consolidates & merges multiple memories about the same person or entity.
- **Lists (Per-Chat & Global Checklists):** Create and manage shared checklists per chat or globally via the Dashboard (**Lists** page), `!list` commands, or natural-language LLM tools.
- **Persistent Timezone-Aware Reminders:** Defaults to `America/Lima` (UTC-5). Supports `none`, `daily`, `weekly`, `monthly`, and `yearly` recurrences with month-end/leap-year clamping, optional System 1 chat-context checks, optional **live list linking** (automatically appends a list's current unchecked items when due), and overdue catch-up across restarts.
- **OpenRouter LLM, Vision & Web Search:** Model selection editable live in Settings (with `model_profiles` reasoning efforts & routing hints, live `/models` lookup with Vision/Tools badges, and **Test Model** button). Image recognition works on attached or quoted images. Model-controlled web search uses OpenRouter's `openrouter:web_search` server tool by default (configurable engine & max results), with pluggable support for self-hosted **SearXNG** via `.env`.
- **Dashboard Chat (`/chat`):** Talk directly to HomerBOT from the admin UI with isolated history, context-scope selector, reminder delivery target picker, image upload/paste, and tool-call / citation badges.
- **Instant Feedback (`ack_mode`) & `HOMERBOT:` Prefix:** Configurable acknowledgement (`reaction` with `⏳` default, `placeholder_edit`, or `none`) and toggleable outgoing prefix for shared personal WhatsApp numbers.
- **Access Control & Whitelists:** Global and per-group reply whitelists (`allowed_reply_numbers`). Any interacting member allowed to talk to the bot can save chat-scoped memories and collaborate on chat lists; global memories/lists and deletions stay restricted.
- **Strict `.env`-Only Secrets:** `OPENROUTER_API_KEY`, `SEARXNG_BASE_URL`, `SEARXNG_API_KEY`, and dashboard auth env vars are read strictly from `.env` / Dokploy environment variables and cannot be overridden or viewed from the UI.

## Quick Start (Dokploy)

1. Create a new **Application** (Dockerfile) or **Compose** service in Dokploy pointing to this repository.
2. Add a **Persistent Volume** mounted at `/data` (stores `bot.db` and `/data/auth/`).
3. Configure environment variables (see [.env.example](.env.example)):
   - `DASHBOARD_USERNAME=admin`
   - `DASHBOARD_PASSWORD=<strong-password>`
   - `DASHBOARD_SECURE_COOKIE=true` (when served over HTTPS via Traefik)
   - `DASHBOARD_ORIGIN=https://your-bot-domain.com` (recommended)
   - `OPENROUTER_API_KEY=sk-or-...`
   - `TZ=America/Lima`
   - `ADMIN_NUMBERS=51999999999` (comma-separated international digits, no `+`)
4. Expose container port `3000` (healthcheck endpoint: `GET /health`).
5. Open your domain, log in, and scan the live QR code (or request an 8-digit pairing code) on **Overview**.
6. Send a message in your target group/DM -> enable it under **Chats** (and promote the bot's WhatsApp account to **Group Admin** for message deletion).

## Local Development

Running the dockerized app via Docker Compose and the `justfile` is the preferred local workflow:

```bash
cp .env.example .env
# Set DASHBOARD_PASSWORD, DASHBOARD_SECURE_COOKIE=false, and OPENROUTER_API_KEY

just app-start   # Build and start the container in the background
just app-stop    # Stop and remove the container
just app-clean   # Stop and wipe volumes (resets SQLite DB and WhatsApp session)
```

If you prefer running Node/Vite directly without Docker:

```bash
npm install
npm --prefix web install

# Run backend & frontend
npm run dev
npm run dev:web
```

## Web Search (OpenRouter & Optional SearXNG)

Web search is **enabled by default** as a model-controlled tool (the bot only searches when it needs live facts like news, weather, exchange rates, or scores):

- **Default (`openrouter`):** Uses OpenRouter's `openrouter:web_search` server tool with your existing `OPENROUTER_API_KEY`. Configure toggle, engine (`parallel` ~$0.001/search, `auto`, `exa`, `perplexity`), and `max_results` under **Settings → AI Models → Web Search**.
- **Self-hosted SearXNG (`searxng`, optional):** When you're ready to host SearXNG on your VPS/network:
  1. Ensure `json` is enabled under `search.formats` in SearXNG's `settings.yml`.
  2. Set these env vars in `.env` / Dokploy and restart:
     ```env
     SEARXNG_BASE_URL=http://searxng:8080   # or your private/public SearXNG URL
     SEARXNG_API_KEY=                       # optional bearer token if behind auth
     ```
  3. Switch **Search Provider** to **Self-hosted SearXNG (.env)** under **Settings → AI Models → Web Search**.

## WhatsApp Commands

Default prefix is `!` (configurable in **Settings**). Send `!help` in any enabled chat to view this list in WhatsApp.

### General

| Command | Description                                                      |
| ------- | ---------------------------------------------------------------- |
| `!ping` | Health check (`pong`)                                            |
| `!id`   | Show chat JID, type, respond mode, moderation mode, and your JID |
| `!help` | Show available commands                                          |

### Moderation _(Global admins, per-group admins, or trusted WA group admins)_

| Command                                                                                | Description                                             |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `!delete` _(alias: `!del`)_                                                            | Reply to a message to delete it for everyone            |
| `!mod list`                                                                            | List moderation rules applying to this chat             |
| `!mod add <substring> [--mode silent\|notify\|confirm\|log] [--warn "msg"] [--global]` | Add a blocklist rule (`--global` requires global admin) |
| `!mod remove <id>` _(aliases: `rm`, `del`)_                                            | Remove a moderation rule                                |

### Memories

| Command                                     | Description                                             |
| ------------------------------------------- | ------------------------------------------------------- |
| `!mem list` _(alias: `!memory`)_            | List memories visible in this chat                      |
| `!mem search <query>`                       | Search saved memories (FTS5)                            |
| `!mem add <text>`                           | Save a chat-scoped memory _(any interacting member)_    |
| `!mem del <id>` _(aliases: `delete`, `rm`)_ | Delete a memory _(global / per-group admins)_           |

### Lists

| Command                                                     | Description                                               |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| `!list` _(aliases: `!lists`, `!list list`)_                 | List checklists visible in this chat                      |
| `!list show <id\|name>` _(alias: `view`)_                   | Show all items in a list                                  |
| `!list create <name> [--global]` _(alias: `new`)_           | Create a chat list (`--global` requires global admin)     |
| `!list add <id\|name>: <item>`                              | Add an item to a list                                     |
| `!list done <itemId>` _(alias: `check`)_                    | Mark an item as done                                      |
| `!list undo <itemId>` _(alias: `uncheck`)_                  | Reopen a completed item                                   |
| `!list rm <itemId>` _(alias: `remove`)_                     | Remove an item from a list                                |
| `!list clear <id\|name>`                                    | Remove all completed items from a list                    |
| `!list del <id\|name>` _(alias: `delete`)_                  | Delete an entire list _(global / per-group admins)_       |

### Reminders

| Command                                | Description                                             |
| -------------------------------------- | ------------------------------------------------------- |
| `!remind list` _(alias: `!reminders`)_ | List pending reminders for this chat                    |
| `!remind cancel <id>` _(alias: `del`)_ | Cancel a pending reminder _(global / per-group admins)_ |

### Natural Language (LLM & Vision)

When a chat's respond mode allows it (`mention_only` or `always`), mention or reply to the bot (or use the `!` prefix with any natural phrase) to:

- Answer questions and analyze attached or quoted images
- Save, search, or delete memories (e.g. _"remember that Uncle Tom's birthday is Dec 12"_)
- Create and manage checklists (e.g. _"add milk and eggs to the groceries list"_)
- Schedule reminders (e.g. _"remind me on Dec 12th at 9am about Uncle Tom's birthday"_)
- Manage moderation rules (same permission checks apply)

### Moderation Confirmation Replies (`confirm` mode)

When the bot quotes a flagged message and tags an admin, reply to that prompt with:

- **Delete:** `yes`, `y`, `si`, `sí`, `yep`, `ok`, `delete`, `borrar`, `eliminar`, `confirm`, `confirmar`, `dale`
- **Keep:** `no`, `n`, `nope`, `keep`, `cancel`, `cancelar`, `mantener`, `dejar`

## Build & Tests

```bash
npm run build   # Builds dist/ (server) and dist/web/ (dashboard)
npm test        # Runs Vitest unit & API integration tests
```
