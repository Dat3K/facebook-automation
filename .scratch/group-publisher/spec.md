# Facebook Group Publisher — Spec

Local single-user tool that publishes one Canonical Content to many Facebook Groups through browser automation using the user's own logged-in Facebook session.

Domain vocabulary: see root `GLOSSARY.md`. Key decisions: `docs/adr/0001-browser-automation-for-group-posting.md`, `docs/adr/0002-single-file-bun-puppeteer-stack.md`.

## Why

- Meta removed the Groups API (`publish_to_groups`) in Graph API v19 / removed from all versions on 22 April 2024.
- Meta Business Suite and API schedulers cannot post into joined Groups.
- The user accepts the ToS / account-restriction risk of browser automation, mitigated by guardrails.

## Scope (V1)

In:
- Facebook **Groups** only; one personal Facebook account (member of all target Groups); one local user.
- Content: text + 1..n images + optional link appended to the end of the post text (never first comment).
- Canonical Content + 1..n Variants. A single Variant posts identical content to every Group.
- Clusters (cụm): named collections of Groups; select whole Clusters and/or individual Groups when choosing Campaign targets.
- CSV import/export of the Group list, including Clusters and memberships.
- Manual Campaign start; manual Group list; no auto-crawl.
- Full-auto posting via headed Chrome/Edge with a dedicated tool profile, running offscreen/background so the window never covers the user's desktop; visible only for manual login (`FB_BROWSER_VISIBLE=1` restores a visible window). Optional `FB_BROWSER_HEADLESS=1` runs headless for automation and automatically switches to a headful window when manual login/2FA is needed, then keeps that window offscreen.
- Guardrails: delay, sequential single tab, pause/cancel, stop rules, soft-limit warnings, no auto-retry.
- SQLite history, failure screenshots.
- Vietnamese web UI served on localhost.

Out of scope for V1:
- Video, reels, stories, polls, events.
- AI rephrasing / spintax.
- Scheduling / background 24/7 runner.
- Auto-crawling joined Groups.
- Multiple accounts, multi-user, auth, cloud sync.

## User flows

### Groups
- Add one or many Group URLs at once (newline-separated).
- Store: URL (normalized `https://www.facebook.com/groups/<id-or-slug>/`), display name, enabled flag, notes.
- Edit name/notes/enabled; delete Group.
- Export CSV: downloads `groups-YYYY-MM-DD.csv` (UTF-8 BOM, `;` delimiter, CRLF, RFC 4180 quoting, columns `url;name;notes;enabled;clusters`, rows ordered by id ascending). Includes disabled Groups; a Group's Clusters are joined by `|` with `\|` and `\\` escaping. `enabled` is written as `1`/`0`; the button is disabled when there are no Groups.
- Import CSV: reads a file (max 5,000 data rows), shows a preview modal (Groups added/updated/unchanged, new Clusters/member additions, skipped/error rows) and applies only after confirmation. Header row is required and must contain `url`; unknown columns are ignored; omitted columns keep existing values for existing Groups (new Groups default to blank name/notes and enabled); empty `name`/`notes` cells clear them; empty `enabled` keeps the existing value (new Groups default to enabled); `enabled` accepts `1/0`, `true/false`, `bật/tắt`, `có/không`; import auto-detects `,`, `;` or tab. Merge by normalized URL: add new Groups, update provided fields of existing Groups, never delete absent Groups. Duplicate URLs in one file: the later row wins and the earlier row is reported as skipped. Clusters merge by Unicode case-insensitive name: new Clusters are created, existing Clusters keep their name and union membership (never remove members). Invalid URL/enabled/cluster-name rows are skipped with reasons.

### Clusters
- Create, rename, delete Clusters; assign any Groups (including disabled) to a Cluster.
- A Group may belong to multiple Clusters; deleting a Group removes it from Clusters; deleting a Cluster keeps its Groups.
- Clusters have no member limit; selecting a Cluster for a Campaign includes only its enabled Groups, and the 30 Groups/Campaign limit still applies.

### Compose
- Compose Canonical Content: body text, optional link, upload 1..n images (stored in `data/images/`).
- Reuse old content from Compose: pick any existing Campaign and load its Canonical Content (body, link, images) and Variants into the form for editing before saving.
- Image library: list images already stored in `data/images/` and pick previously uploaded ones to attach without re-uploading.
- Variants: default one Variant derived from canonical body (+ link appended on its own line if present); user can add/edit/remove multiple Variants (each Variant has text and optional link).
- Save draft Campaign (`status = 'draft'`) then continue to Run.

### Run
- Select a draft Campaign.
- Select target Groups by Clusters (only enabled member Groups included) and/or individual Groups (checkboxes; enabled Groups only; 1..30 Groups per Campaign).
- Preview: assign Variants to Groups (shuffled; adjacent Groups differ when there is more than one Variant), show per-Group variant preview, and soft-limit warnings:
  - `30 Group Posts/day/account` (calendar day, local time)
  - `1 Group Post/Group/24h` (last 24h)
  - Warnings only, never block; logged on Campaign.
-- Session controls: open Chrome/Edge at Facebook for manual login; show logged-in status. No credentials stored. After login the window is parked offscreen again; starting a Campaign never brings it to front.
- Start Campaign.
- Live progress: current Group, countdown until next Group, per-Group Post status; Pause / Resume / Cancel.

### History
- Campaign list with status, timestamps, stop reason, warnings; Campaign detail with each Group Post (Group, Variant, status, error, screenshot link).
- Retry failed Group Posts: creates a new Campaign (same Canonical Content, Variants, images) targeting only the failed Groups.
- Reuse old content: creates a new draft Campaign copying the Canonical Content, Variants, link, and images of an existing Campaign (any status), then opens it in Compose for editing or re-posting.

## Guardrails

- Random delay between Groups: 30–60 seconds (default). Delay applies between Group Posts, not before the first one.
- Sequential, one tab, one Group at a time.
- Pause/Cancel take effect after the current Group Post finishes (Cancel may also abort an in-progress delay).
- Stop campaign immediately on account checkpoint/block detection.
- Stop campaign after 2 consecutive failed Group Posts.
- No auto-retry; retry is manual.
- Soft limits are warnings only (UI + campaign log), never blocks.
- Headed browser; user resolves login/2FA/checkpoint manually.

## Group Post statuses

`queued`, `live`, `pending` (admin approval), `failed`, `skipped` (not attempted because Campaign stopped/cancelled).

Campaign statuses: `draft`, `running`, `paused`, `completed`, `stopped`, `cancelled`.

## Data model (SQLite in `data/app.db`)

- `groups`: id, url UNIQUE, name, notes, enabled (0/1), created_at.
- `clusters`: id, name UNIQUE (case-insensitive), created_at.
- `cluster_groups`: cluster_id, group_id (both ON DELETE CASCADE).
- `campaigns`: id, canonical_body, link, images_json (array of stored filenames), status, warnings_json, stop_reason, created_at, started_at, finished_at.
- `variants`: id, campaign_id, position, text, link.
- `group_posts`: id, campaign_id, group_id, group_url, group_name, variant_id, position, status, error, screenshot_path, started_at, finished_at.
- Delays / stop counters are runtime state; soft-limit counts derive from `group_posts` joined to `campaigns`.

## API (localhost only, JSON)

- `GET /api/groups`, `POST /api/groups`, `PATCH /api/groups/:id`, `DELETE /api/groups/:id`
- `GET /api/groups/export` → CSV file download (`Content-Disposition: attachment; filename="groups-YYYY-MM-DD.csv"`)
- `POST /api/groups/import/preview` `{ csv }` → import preview diff + skipped-row issues
- `POST /api/groups/import` `{ csv }` → apply merge import and return counts + skipped-row issues
- `GET /api/clusters`, `POST /api/clusters`, `PATCH /api/clusters/:id`, `DELETE /api/clusters/:id`
- `POST /api/uploads` (multipart images) → `{ filename }`; `GET /api/images` (library list); `GET /api/images/:filename`
- `POST /api/campaigns` (create draft), `GET /api/campaigns`, `GET /api/campaigns/:id`
- `POST /api/campaigns/:id/preview` `{ groupIds }` → assignments + soft-limit warnings
- `POST /api/campaigns/:id/start` `{ groupIds }` → validates session login, creates queued Group Posts, starts Campaign
- `POST /api/campaigns/:id/pause`, `/resume`, `/cancel`
- `POST /api/campaigns/:id/retry-failed`
- `POST /api/campaigns/:id/reuse` (creates a new draft with the same content, variants, link, images)
- `GET /api/session/status`, `POST /api/session/open`
- `GET /api/ui-socket` (WebSocket upgrade; UI tab presence)
- `POST /api/shutdown`
- `GET /api/health` → `{ ok, app, version }`
- `GET /api/update` → update state (+ `campaignBusy`); `POST /api/update/check`; `POST /api/update/download`; `POST /api/update/install` `{ confirmed: true }` (returns 409 if a Campaign is running or paused; otherwise starts apply helper and shuts down ~300 ms later)

## Browser automation

- Launch installed Chrome or Edge (Chromium) via Puppeteer-core:
  - dedicated persistent profile at `data/chrome-profile/`
  - headed, single tab, no credentials in app
  - login state = `c_user` cookie present on facebook.com
- Post a Group (per Group Post):
  1. Navigate to Group URL; detect account checkpoint/block (stop Campaign) vs Group-level posting restriction (failure).
  2. Open composer ("Write something...", "Create post", Vietnamese equivalents).
  3. Insert Variant text (clipboard paste preferred; fallback CDP insertText) and append link on its own line.
  4. Upload images via file input / photo-video button + file chooser; wait for previews.
  5. Click Post/Đăng; wait for dialog to close; classify `pending` if approval text appears, else `live`.
  6. On failure: screenshot to `data/screenshots/`, record error; throw typed error (`AccountBlockedError` stops Campaign; other errors count toward consecutive-failure stop).
- Selector strategy: text/aria-label/role based, supports English + Vietnamese UI, multiple fallbacks; tested against a local mock composer page.

## Packaging & runtime

- Stack: TypeScript, Bun (`Bun.serve`, `bun:sqlite`), Puppeteer-core, React + Vite UI embedded in the executable.
- Build: `bun build --compile` → `dist/facebook-group-publisher.exe` (Windows x64; `--windows-hide-console`), single file runs the app.
- Data directory: `data/` next to the executable (`app.db`, `images/`, `screenshots/`, `chrome-profile/`), auto-created. In dev, data dir = project cwd `data/`.
- On start: server binds 127.0.0.1 on a free port, opens default browser at the UI URL.
- UI has a "Thoát" button (`POST /api/shutdown`) to close browser and exit.
- Closing all UI tabs triggers automatic shutdown: the UI holds a WebSocket presence connection; when the last one closes, the server waits a short grace (so reload/reconnect does not stop it) then performs graceful shutdown and exits.
- Machine needs Chrome or Edge installed only.
- Self-update: on startup checks signed `latest.json` (Ed25519, baked `facebookGroupPublisher.updateUrl/updatePublicKey`); UI shows version + "Kiểm tra cập nhật" on topbar and an update banner on all tabs; download uses delta patch (`FGPATCH1` in `data/updates/`) when manifest `patches` matches current version + exe SHA-256, else falls back to full exe; both verified by SHA-256; install is blocked while a Campaign is running/paused; PowerShell helper (`apply-update.ps1` launched by `cmd /c start`), swaps exe with `.old` backup, restarts with same `FB_PORT` and `FB_NO_OPEN=1`, rolls back if new exe exits immediately, logs to `data/updates/apply-update.log`; existing UI tab polls `/api/health` and reloads when the new version responds.

## Acceptance criteria

- `pnpm test` (or `bun test`) covers: variant assignment, soft-limit warnings, URL normalization, status transitions/stop rules, API CRUD, campaign run with injected mock poster, image upload, Group CSV import/export, delta patch round-trip/tamper, signed manifest + patch list, patch download/fallback, install blocked during active Campaign, apply-helper rollback.
- Browser automation passes a mock Facebook composer flow (open composer, fill text, upload images, click Post, classify live/pending, detect checkpoint).
- UI verified in a real browser: 4 areas work end-to-end with mock/dry-run mode or injected driver.
- Spike confirms Bun compiled exe runs Puppeteer-core + system Chrome/Edge and serves embedded UI.
- `bun run build` produces the single Windows x64 executable; smoke-test it starts server and serves UI; real smoke verifies delta patch update on a copied exe via a local signed feed (PID replaced, data preserved) and rollback when the new exe exits.
- Real Facebook posting requires the user's logged-in account; documented manual smoke steps included (cannot be executed by assistant without credentials).
