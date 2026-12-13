# bins — living plan

Standalone offline-first inventory tracker (QR sticker per box → bin page →
snap/note/locate). Fully self-contained — no code imports from other repos,
ever — and **publishable**: tracked files carry zero operator/tenant
specifics. Those live in untracked `plans/local.md` (read it too if present).

Companion plan: `plans/multi-instance.md` — running a SECOND deployment of
the same `master` with a different trust model (open-access mode, matrix
deploy, generic label printing, itemized contents, voice memos).
Companion plan: `plans/ai-assist.md` — the LLM backend shared by the
"where does this go / where would I find this" assistant and (next) vision
captioning: provider abstraction, the snapshot+diff prompt layering that
makes caching work, and the geometry descriptor.
Companion plan: `plans/mobile-ux-and-suggestions.md` — field reports from a
live deployment: the touch revamp of the category picker + sheets, the
landing's new way in, and the (unbuilt) member-suggests / admin-approves
edit flow.
Companion plan: `plans/wide-screens-and-direct-edits.md` — the wide-screen
card layout for Settings/Admin, and the hover-to-edit affordances that put
a shelf's editor on the shelf instead of in a settings page.
Companion plan: `plans/floor-plan.md` — the top-down map of a space: many
walls, loose bays and zones positioned in an arbitrarily shaped room, with
landmarks, fullness/category shading, and "where is this box" highlighting.
Companion plan: `plans/report-and-autofix.md` — shake or tap to report a
problem from inside the app, a watcher that turns reports into shipped fixes,
and reloading onto them without losing anything in progress.

## Goal

Fast scan → snap → next-box flow for group storage. Group-agnostic core that
anyone can self-host on their own domain + database (first-tenant details:
`plans/local.md`). Installed PWA with a full local replica so it works in
dead zones (storage units, remote sites), merging back to the server later.

## Environment / context

- Repo: `C:\Users\camer\git\Personal Projects\bins` (git, master).
- Deploy shape: Bun on a unix socket behind any TLS reverse proxy, GH Actions
  release-tree deploy (`.github/workflows/deploy.yml`, runner label `bins`).
  QR/sticker URLs always derive from the serving origin — self-hosters get
  their own sticker format for free. This operator's target host/domain and
  pending ops-side work: `plans/local.md`.
- Dev on Windows: `bun run dev` = Vite web :3000 + Bun API :3001 (proxied
  `/api`). Prod unix-socket path is Linux-only; never test `server.ts` locally
  on Windows.

## Decisions already made (don't re-ask)

- **Name**: `bins`. **Access**: no accounts; joining mints a long-lived device
  bearer token (localStorage/Dexie, not cookies). Two ways to join (both →
  the same token): (a) scan a sticker — see "Per-bin secret codes" below —
  proof of physical access, prompts for name only; (b) the shared group access
  code — kept as the bootstrap path. Its form lives only at `/join`, but that
  route is no longer unlinked: **superseded 2026-08-04** (see
  `plans/mobile-ux-and-suggestions.md`), the landing now offers "I have an
  access code" and hands `/join` the page to return to, because a bare
  `/{id}` was a silent dead end for anyone without the sticker in hand.
  Signed-out visitors on non-sticker URLs see a branded LANDING page (title/
  subtitle served by `/api/landing`; defaults "{group} Inventory Management
  System" / "Scan a Box to Start"; repo stays tenant-agnostic).
- **First-boot setup + admin (user decisions 2026-07-06)**: fresh db → any
  visit lands on `/setup` (group name, landing branding, access code w/
  generate, admin password, display name) which creates the group AND joins
  the operator as first member; locked once a group exists (extra groups via
  scripts/create-group.ts, which now takes an optional admin password).
  BOOTSTRAP_* envs removed. **Admin model: per-group admin password**
  (hashed on group row; stateless — password rides every /api/admin/*
  request with the member token). Remembered per device (user decision
  2026-07-06): the verified password is cached in the Dexie replica
  (`lib/admin.ts`, `useAdminPassword`) — same device-local trust boundary as
  the member token — so admins unlock once; auto-unlock on load, a "Lock"
  button forgets it, a rotated password re-locks on the next failed verify.
  **Passkeys (2026-09-20)**: a device can instead unlock with a WebAuthn
  passkey (`api/passkeys.ts`, `/admin/passkey` to enrol); the server marks
  the device admin for 90 days (`device.admin_until`) and the client stores
  the `ADMIN_VIA_PASSKEY` sentinel where the password would go — see
  `plans/warehouse-features.md`.
  `admin`/`print`/`bins` share the store (the old /print nav-state hand-off is
  gone). Admin page
  (`/admin`, linked from Settings): group name + landing branding,
  access-code/admin-password rotation, paste-import of pre-printed stickers
  (`id,code` lines → server-authored bin.allocate ops; global-id collisions
  skipped per row), device list + revoke (group-scoped), and sticker-sheet
  allocation.
- **Sticker sheets are admin-only (user decision 2026-07-06)**: allocation
  hands out the GLOBAL bin-ID sequence, so it's a provisioning action, not a
  per-member one. The scanner nav no longer has a print button; the `/print`
  page is reached from the admin page's "Sticker sheets" entry (passes the
  already-verified admin password via router nav state) or by direct load
  (prompts for it, like `/admin`). Allocation moved from the member endpoint
  `/api/bins/allocate` to `/api/admin/bins/allocate` behind `requireAdmin`.
- **Box making can be opened to every member (user request 2026-12-13)**:
  Admin → "Who can make boxes" = Admins only / Everyone today / Everyone.
  Covers the studio's endpoints only (allocate count 1, label preview/print,
  art); sticker sheets stay admin-only. See `plans/open-box-making.md`.
- **Invite links (user decision 2026-07-06)**: Settings has an "Invite a
  device" section that produces a copyable `{origin}/join#<code>` link; `/join`
  reads the access code from the URL fragment (never sent to the server, like
  sticker secrets) and pre-fills it, so the invitee only types a name. NO
  server/schema change: the plaintext code is cached client-side in Dexie meta
  (`lib/invite.ts`, `ACCESS_CODE_KEY`) on the devices that already know it —
  setup, code-join, sign-back-in, admin rotation. Sticker-joined devices never
  learn the code; they can type it once in Settings. Tradeoff: a code rotated
  on another device leaves this device's cached copy stale (re-enter it); chose
  this over storing the code plaintext server-side to avoid a migration in the
  currently-churning shared tree.
- **All-boxes list + roles (user decisions 2026-07-06)**: `/bins` (route
  `routes/bins.tsx`, reached from the scanner nav where print used to be) lets
  EVERYONE browse every active box and bulk-select → **move** (relocate many
  at once via `bin.setLocation`). Unlocking with the admin password (inline
  modal, or nav-state from elsewhere) additionally shows RETIRED boxes and adds
  per-box **edit** (name/location/label) + **retire/restore**. Retire is now
  ADMIN-ONLY and server-enforced: `bin.retire` moved from the client push
  schema to server-authored, joined by a new `bin.restore`; both are authored
  by `/api/admin/bins/{retire,restore}` behind `requireAdmin` (mirrors
  allocate) and reach replicas via normal pull. The old member-facing "Retire
  bin" menu on the bin page is gone. Status stays LWW on the `status` clock, so
  claim/retire/restore just compete like any field (reducer.test extended).
- **URL format (2026-07-06, implemented)**: QR encodes `/{number}#{CODE}`
  (e.g. `/1#7HX6`) — the raw URL FRAGMENT is a short per-bin secret. Fragment,
  not query string (user decision 2026-07-06): fragments never reach the
  server, so codes can't accumulate in reverse-proxy access logs. The parser
  tolerates `?CODE` and `code=` forms for hand-typed input. Typing a bare
  `/123` without a token gets you nothing. Deliberately low security: seeing
  one sticker lets you in; the append-only op log means vandalism is
  recoverable (rebuild/inspect the log). See the spec section below.
- **Sync**: custom append-only op log; NO Replicache/PowerSync/ElectricSQL.
  LWW per scalar field via `(effectiveTime, opId)` clocks; entries append-only;
  primary photo DERIVED (latest non-deleted contents_photo) — never settable.
  HLCs were considered and dropped: uuidv7 opIds + server clock-clamp
  (`effectiveTime = min(clientTime, serverNow + 60s)`) cover the same needs.
- **SPA mode** (`ssr: false`): offline boot from cached assets; all content
  auth-gated. server.ts serves static + `/api/*` + SPA fallback.
- **Short IDs**: one global integer sequence (starts at 10 — 2-digit IDs are
  fine, user decision 2026-07-06; only single digits reserved) across groups —
  the URL can't carry a group; the token is the authorization. Stickers are
  batch-allocated per group as server-authored `bin.allocate` ops so fresh
  stickers are claimable offline.
- **Multi-group single deploy**: `group_id` on every tenant table.
- **Voice notes**: keyboard-dictation-first (works offline/on-device on both
  platforms); Android-only SpeechRecognition mic as enhancement. No custom
  iOS mic feature — unreliable in installed PWAs.
- Mantine **8**, dark default, bottom-center toasts.
- **Publishable / tenant-agnostic (2026-07-06)**: the repo will be published
  for anyone to self-host. No tenant, domain, host, or sibling-project names
  in tracked files — operator specifics go in untracked `plans/local.md`.
  Master history was rewritten to a fresh clean root on 2026-07-06; publish
  by pushing master only (checklist in `plans/local.md`).

## Architecture map

- `shared/` — the protocol core (isomorphic): `ops.ts` (zod wire schema),
  `reducer.ts` (the ONE reducer both sides run), `memory-store.ts` (tests).
- `db/` — Drizzle SQLite. Authoritative: group, device, op, photo_blob.
  Materialized (rebuildable via `scripts/rebuild-materialized.ts`): bin,
  bin_entry, location, label. `store.server.ts` = Drizzle StateStore adapter.
  (Bin label MEMBERSHIP is not its own table — it lives on `bin.label_ids`,
  LWW per label; only the label *definitions* get a table.)
- `api/` — hand-rolled router. join/join-by-bin/me/devices, landing + setup
  (unauth), admin (member token + per-request admin password), sync
  push/pull, blobs (content-addressed PUT/GET/HEAD), allocate (admin). Writes
  serialize through
  `serializedTransaction` (bun:sqlite is one sync connection; awaits
  interleave, so multi-statement writes need the queue + BEGIN IMMEDIATE).
- `app/` — SPA. `lib/db.ts` Dexie replica + outboxes; `lib/sync.ts` engine
  (push → pull → blob upload → devices map; triggers: enqueue/online/
  visibility/60s); `lib/store.client.ts` Dexie StateStore adapter;
  `lib/camera.ts` shared MediaStream singleton (never re-negotiate between
  scans); `lib/actions.ts` = the only place ops are built. Routes: scanner
  (`/`, AUTO-SCAN mode — see below), bin (`/:binId`, claim-in-place for
  unclaimed), bins (all-boxes list), search, settings, print, admin, plus
  unauthenticated join
  (unlinked) + setup (first boot). Shell gate order for signed-out visitors:
  sticker URL → FirstRun join card; /join, /setup → their routes; anything
  else → Landing (branding via /api/landing, offline fallback text).

## Spec: per-bin secret codes (IMPLEMENTED 2026-07-06)

User decision 2026-07-06. QR stickers encode `/{binId}?{CODE}`; a valid
(id, code) pair seen once = "login" (mints the normal device token). Bare
`/123` typed by hand grants nothing. Codes are per-bin, short, printed on the
sticker; after joining, edits never need a bin's code again.

As-built deviations from the touchpoint list below:

- `bin.secret_code` is NULLABLE, not NOT NULL: `BinState.secretCode` must be
  `string | null` anyway (a claim can outrun its allocate on a replica,
  leaving a code-less stub), and one shared shape across both store adapters
  beats a server-only constraint. Server rows always get a code in practice
  (push rejects ops on unknown bins). Migration 0001 (additive), not a
  regenerated 0000.
- Allocate response changed shape: `{ binIds }` → `{ bins: [{ id, code }] }`.
- The print page reads codes from the Dexie replica (they ride the allocate
  ops), rendering "waiting for sync…" placeholders until the pull lands — it
  never prints a code-less QR.
- Code helpers (`SECRET_CODE_ALPHABET`, `normalizeSecretCode`,
  `secretCodeSchema`) live in `shared/ops.ts`; generation in `api/allocate.ts`
  keeps the trivial modulo bias (low-security by design).
- User decision (2026-07-06, supersedes touchpoint 6's "keep the code in the
  URL"): the code does NOT stay in the URL after use. In-app scans navigate
  straight to `/{id}` (the session is already authenticated), and FirstRun
  redirects to `/{id}` after a successful sticker join — the canonical URL is
  what belongs in history/share sheets.
- User decision (2026-07-06, supersedes touchpoints 6/8's query string): the
  code rides the URL FRAGMENT (`/{id}#{CODE}`), keeping it out of server logs.
  `binIdFromScan` checks the fragment first and still tolerates `?CODE` /
  `code=` forms; unit-tested in `app/lib/format.test.ts`.

Original implementation touchpoints (in dependency order):

1. **Code format**: 4 chars, generated server-side with
   `crypto.getRandomValues`. Stored plaintext (low security by design; needed
   to re-render sheets). **Alphabet (user decision 2026-07-06)**: the 32-char
   set `0123456789ABCDEFGHJKMNPRSTUVWXYZ` (0-9 A-Z minus I L O Q), matching the
   operator's own hand-generated codes; 32 | 256 so generation is unbiased.
   `normalizeSecretCode` compares case-insensitively AND folds the dropped
   look-alikes to their kept twin (O/Q→0, I/L→1) so a misread code still
   matches (both sides normalized at api/auth.ts join-by-bin). **Own-format
   export only (user decision 2026-07-06)**: `/print` ("Sticker codes") emits
   copyable TSV rows (zero-padded id — width selectable, never truncated;
   code; upper-cased URL for tighter QR). The app does NOT render stickers —
   the built-in QR grid was removed (operator has a precise sticker layout of
   their own; `uqr` dependency dropped with it).
2. **Schema**: `bin.secretCode` text NOT NULL (fresh migration; db has no real
   data yet — regenerating migration 0000 is also fine). Also add to
   `BinState` in `shared/reducer.ts` + both store adapters + `db/schema/bin.ts`.
3. **shared/ops.ts**: `bin.allocate` payload becomes `{ code: string }` so the
   code reaches every member replica through normal sync (print page re-render
   + sharing sticker URLs from the app). Reducer: `bin.allocate` sets
   `secretCode` from payload. Extend `shared/reducer.test.ts`.
4. **api/allocate.ts**: generate the code per bin, put it in the op payload.
5. **New endpoint** `POST /api/auth/join-by-bin`
   `{ binId, code, displayName, deviceId }` → look up bin (any status incl.
   unclaimed), case-insensitive code match → mint device token for the bin's
   group (same response shape as /api/auth/join). Wrong pair → 403. Keep
   /api/auth/join (access code) working.
6. **app/lib/format.ts**: `binIdFromScan` → return `{ binId, code? }`; the
   code is the RAW query string (`/1?7HX6`), but tolerate `?code=7HX6` too.
   Scanner navigates to `/{id}?{code}` (keep the code in the URL so an
   unauthenticated helper can be handed the phone mid-scan).
7. **FirstRun / shell gate**: when unauthenticated AND the current location
   matches `/{id}?{code}`, show a name-only join card (join-by-bin, then
   continue straight to that bin page); otherwise the existing access-code
   form. This is the primary onboarding path once stickers exist.
8. **print.tsx**: QR value + caption URL become `origin/{id}?{CODE}`; print
   the code as text under the bin number (human fallback for manual login).
9. **Tests**: api.test.ts — allocate returns/embeds codes; join-by-bin happy
   path, wrong code 403, unclaimed bin OK; bare-number join impossible.

Non-goals: rotating codes, rate limiting beyond the trivial, revoking a
leaked sticker (retire the bin instead).

## Spec: integration tokens + public API (PROPOSED 2026-07-06)

User request 2026-07-06: "APIs and access tokens for other apps we control to
read (and maybe write) data and embed the info into other apps." Scope calls
locked by the user (2026-07-06):

- **Consumers**: BOTH server-side (secret held privately) and browser/client
  (token exposed) — distinguished by scope, so a read-only token is safe to
  embed in a front-end while read+write is reserved for trusted backends.
- **Access**: read AND write. Writes MUST be ops through `shared/reducer.ts`
  (the load-bearing invariant) — an integration authors ops exactly like a
  device, never touching materialized tables.
- **API shape**: BOTH — a simple versioned query/embed REST surface over
  materialized state, AND op-log sync access (pull/push) for apps that want a
  live local mirror.

### The pivot: how does an integration author ops?

**DECIDED 2026-07-06: model (A).** `op.deviceId` (author) has a hard FK to
`device` (`db/schema/op.ts:28`). Two ways to give an integration a valid
author identity were considered:

- **(A, CHOSEN) An integration IS a `device` row** with `kind =
  "integration"`, a `scope`, and optional CORS `allowedOrigins`. Everything
  reuses existing machinery for free: `authenticate()` resolves it, op
  authorship + the `/api/devices` name cache attribute it, revoke = delete
  row. Migration only ADDS columns to `device` (kind/scope/allowedOrigins/
  tokenPrefix); no `op` table rebuild. Cost: overloads the "device = phone/
  install" concept — the human device list must filter out `kind =
  "integration"`, and the admin integrations list filters the opposite way.
- **(B) A separate `integration` table.** Semantically cleaner, but `op`
  authorship then can't FK to it; storing an integration id in `op.deviceId`
  needs the FK relaxed to a plain column, which on SQLite means a full `op`
  table rebuild migration, plus reducer/attribution changes to treat author
  as device|integration|null. More churn against a load-bearing table.

### Token model

- Format `bins_<prefix>_<secret>` (prefix stored plaintext for identification
  in the admin UI; only `sha256(full token)` stored, reusing `device.
  tokenHash`). Shown ONCE at creation. `scope ∈ {read, write}` (write implies
  read). `lastSeenAt` touched hourly like devices. Revoke = delete row.
- Read tokens: safe for client embedding. Write tokens: documented
  server-side-only.

### Read surface — versioned REST over materialized state

Prefix `/api/v1/` (a public contract deserves versioning; the sync protocol
stays internal-shaped). Group derived from the token, never a param:

- `GET /api/v1/bins` (+ `?location=`) — list w/ name, primary-photo blob sha,
  location, updatedAt.
- `GET /api/v1/bins/:id` — one bin + entries.
- `GET /api/v1/locations` — list.
- Photos: existing `/api/blobs/:sha` already gates on the bearer — read tokens
  pass. Primary photo stays DERIVED.

### Write surface (write scope only)

- Reuse `POST /api/sync/push` — an integration pushes ops like a device; the
  handler already stamps `ctx.deviceId` as author (= the integration under A).
  This is the op-shape write path for free.
- OPTIONAL later sugar: `POST /api/v1/bins/:id/notes` etc. that build the op
  server-side via the `lib/actions.ts` equivalents. Defer unless needed.

### Sync access (both scopes read via pull; push needs write)

- `GET /api/sync/pull` open to read+write tokens (build a replica).
- `POST /api/sync/push` gated on `scope === "write"`.

### CORS (for browser consumers)

- Per-integration `allowedOrigins` (JSON array). Echo
  `Access-Control-Allow-Origin` only on a matching request Origin; handle
  OPTIONS preflight. Applies to `/api/v1/*`, `/api/blobs/*`, `/api/sync/pull`.
  Wildcard `*` permitted only for `read` scope, and only if explicitly set.

### Admin surface + UI

- `POST /api/admin/integrations` (list), `.../integrations/create`
  `{ label, scope, allowedOrigins? }` → returns token ONCE,
  `.../integrations/revoke` `{ integrationId }`. All behind existing
  `requireAdmin` (member token + admin password).
- Admin page gains an "Integrations / API tokens" section: create (label,
  scope, origins), list (prefix + scope + lastSeen + revoke), one-time reveal
  with copy. Human device list filters out `kind = "integration"`.

Non-goals (match project posture): rate limiting beyond trivial, OAuth flows,
per-bin/per-field ACLs (scope is group-wide read or write), token expiry
(revoke instead). Tenant-agnostic: all generic, nothing operator-specific.

## Progress log

- [x] Phase 0 — scaffold: repo, tooling configs, migration,
  build/typecheck/lint/test green.
- [x] Phase 1 — MVP: full schema, protocol core + reducer, join flow, bin page
  (photos w/ derived primary, notes w/ time+geo, location sheet), allocate +
  print sheet, create-group script + BOOTSTRAP_* envs, deploy.yml.
- [x] Phase 2 (core) — continuous scanner root (barcode-detector ponyfill,
  torch, reticle, recent bins, manual-entry fallback), camera singleton reuse.
- [x] Phase 3 (data layer) — Dexie replica, op outbox w/ optimistic apply,
  blob outbox (upload retry, thumbs kept forever), device-name cache. Built
  early because the "online-only" variant would have been throwaway.
- [x] Tests: 6 reducer convergence (order-independence + re-application) + 6
  API integration (join/allocate/push/pull/idempotency/foreign-bin/blob).
- [x] **Photo renditions + cache policy** (2026-07-06, user request) — every
  capture now makes THREE content-addressed blobs: thumb (320px, synced,
  kept locally forever), display (1600px — the op's canonical `hash`,
  unchanged), original (native res, only when the source beats 1600px;
  EXIF-free re-encode like everything else). `entry.addPhoto` payload gains
  optional thumbHash/originalHash; BinState gains derived primaryThumbHash;
  migration 0003. Upload order thumb→display→original (originals DEFERRED
  behind everything visible; their bytes drop locally once the server
  confirms). Local cache policy (`prunePhotoCache` after each sync cycle):
  thumbs forever, display bytes kept while primary-of-some-bin OR viewed
  within the per-device RETENTION window — user-configurable in Settings
  ("Keep photos offline": 1 week / 1 month / Forever; default 1 month;
  "Forever" for off-grid event weeks — user request 2026-07-06), else
  evicted (refetch on demand; never touches pending). Originals always drop
  after upload regardless (nothing displays them). PREFETCH (user request
  2026-07-06): Settings "Download all photos now" (`prefetchAllPhotos`)
  fetches every missing thumb+display rendition (batches of 4, progress in
  the button, skips originals/deleted entries) — the "leaving cell coverage"
  button, best paired with Forever retention.
  Dexie v2 migrates old blob rows. NOTE: nothing displays originals yet —
  archival for future zoom/AI use.
- [x] **Sticker-only entry, landing page, first-boot setup, admin page**
  (2026-07-06, user request) — access-code form removed from visible UI
  (unlinked `/join` keeps it working); branded landing (`/api/landing`,
  migration 0002 adds landing_title/landing_subtitle/admin_password_hash);
  `/setup` first-boot wizard (creates group + auto-joins operator; replaces
  BOOTSTRAP_* envs); `/admin` page: config/branding, code+password rotation,
  paste-import of pre-existing stickers, device revocation. 21 API tests.
  Limitation (documented in api/landing.ts): multi-group deploys serve the
  FIRST group's landing branding — one origin can't know the group.
- [x] **Auth recovery + install nudge** (2026-07-06, user request) — a 401
  during sync sets the `authDead` meta flag (cleared by the next good cycle):
  SyncBadge turns red "signed out", settings shows a sign-back-in card that
  re-joins via access code WITHOUT touching local data. `lib/auth.ts`
  signBackIn reuses the old deviceId when its row was deleted (authorship
  continuity — API-tested) and REFUSES a code for a different group (would
  push this group's outbox into another tenant). Install nudge: `lib/install`
  captures `beforeinstallprompt` early; one-time toast (`InstallHint`) +
  settings card (native prompt on Chromium, Share→Add-to-Home-Screen text on
  iOS), all hidden when already standalone.
- [x] **Auto-scan mode** (2026-07-06, user request) — the primary usage mode:
  the root camera never leaves the screen. Scanning an active bin makes it
  "current": its contents/history peek up over the camera (`BinPeek`,
  read-only; header links to the full page) and a pinned "Capture contents
  of #N" button shoots straight off the live viewfinder (no navigation).
  Detection keeps running, so a different box's QR in frame auto-switches;
  the SAME box never re-pops a peek the user collapsed. Current bin persists
  in meta (`currentBin`) across visits, restored collapsed. Recent-bin chips
  set the current bin instead of navigating. Unclaimed / not-in-replica bins
  still navigate to `/:binId` (claim flow / sync dead-end need the page).
- [x] **Per-bin secret codes** (2026-07-06) — full spec implemented (see spec
  section incl. as-built deviations): schema+migration 0001, allocate embeds
  codes in ops, `/api/auth/join-by-bin`, scanner keeps `?CODE` in the URL,
  sticker-URL FirstRun gate (name-only join + access-code fallback), print
  page QR/caption/code text. Tests: reducer claim-before-allocate convergence
  + API join-by-bin suite (14 pass).
- [x] Phase 3 (PWA shell) — DONE 2026-07-06. vite-plugin-pwa: manifest
  (standalone, portrait, theme #242424, icons incl. maskable — generated by
  `scripts/generate-icons.ts` (sharp) into `public/`), Workbox precache +
  navigateFallback (denylist `/api/`), CacheFirst `blobs` cache for
  `/api/blobs/{sha256}`, NetworkOnly `/api/*`, update prompt via
  `PwaUpdatePrompt` toast (`registerType: "prompt"`, NEVER auto-reload).
  **SUPERSEDED 2026-08-09** — see `plans/blank-app-after-deploy.md`. Holding a
  new build behind a tap meant devices sat on old code indefinitely and
  shipped fixes reached nobody. Now: activate immediately, reload at the first
  moment it can't interrupt anyone (`app/lib/appUpdate.ts`). The "never
  auto-update" rule was an implementation choice from this phase, never a user
  decision — it was later mistaken for one, which cost a day.
  Registration + head links are hand-rolled in root.tsx (`injectRegister:
  false`) because SPA-mode index.html is React-prerendered, not vite HTML.
- [x] Publishability sweep (2026-07-06) — scrubbed all tenant/host strings
  from tracked files (`.env.example`, deploy.yml, CLAUDE.md, comments,
  README, this plan); operator specifics moved to untracked `plans/local.md`.
- [x] **Category labels + weight** (2026-07-06, user request) — many-to-many
  category labels ("booze", "soda", "liquid", "kitchen", "shade"…) so boxes of
  a kind group together, plus an optional per-box weight. Design decisions:
  labels are group-defined rows driven by `label.upsert`/`label.archive` (same
  op-shape as locations; carry an optional Mantine `color`). MEMBERSHIP is LWW
  *per label*: `bin.setLabel {labelId, present}` folds into `fieldClocks` under
  `label:<id>` keys, and the bin's `labelIds` is the derived SORTED present set
  — so concurrent toggles of different labels never clobber each other, and the
  sorted array stays order-independent (convergence-tested). No new StateStore
  membership table; only a `label` definition table + `bin.label_ids`/
  `bin.weight_grams` columns (additive migration 0004). Weight rides the
  existing `binFieldsSchema` LWW scalar path, stored canonically in GRAMS (UI
  enters lb/kg per-device pref; `app/lib/labels.ts`). Dexie v3 adds a `labels`
  table + a multiEntry `*labelIds` index (indexed "all boxes tagged X"). UI:
  LabelChips (reusable multi-select + create), LabelSheet (bin-page categories
  + weight), WeightInput (lb/kg toggle), category chips/weight badge on the bin
  page + all-boxes + search rows, category filter chips on Search (browse a
  category), label management (+colors) in Settings, labels folded into the
  search index. Tests: 2 reducer convergence + 1 API round-trip (26 pass total).
  Built alongside a concurrent session (per user: waited for its commits first;
  slotted labels/weight in next to the renditions/retire work).
- [ ] Deploy — create GitHub repo (push master only — history already clean;
  see `plans/local.md`), register runner + host layout + reverse-proxy block
  per `plans/local.md`; then push & watch CI.
- [x] Desktop UI cleanup (2026-07-09, user: "make it better") — see the
  "Desktop UI cleanup" section: PAGE_MAXW page columns, ResponsiveSheet
  (drawer↔modal), opt-in desktop camera + manual entry + LED release,
  history-aware back, per-route titles, /bins↔/search cross-links.
- [ ] Phase 4 — per-device unclaimed-ID reserve (offline new-box without
  sticker), print layout for real label stock, location reorder, retired-bin
  browsing, unarchive places UI.
- [x] **Integration tokens + public API** (user request) — DONE 2026-07-07
  (author model A). Migration 0005 adds `kind`/`scope`/
  `allowedOrigins`/`tokenPrefix` to `device`; `authenticate()` returns
  `kind`/`scope`/`allowedOrigins` + `canWrite()` gate (push and blob PUT need
  write scope; admin is member-only); `api/v1.ts` read surface (`GET
  /api/v1/bins` (+`?location=`/`?status=`), `/api/v1/bins/:id` with entries +
  author labels, `/api/v1/locations`) — never exposes `secretCode`; admin
  `integrations` create/list/revoke (token `bins_<prefix>_<secret>`, hash
  stored, shown once) + admin-page "API tokens" section; human device list
  filtered to `kind=member`, integrations kept in `/api/devices` name cache so
  their writes attribute. (5) CORS DONE 2026-07-07 (`api/cors.ts`):
  per-integration `allowedOrigins` allowlist drives it — OPTIONS preflight
  (pre-auth, allowed if ANY integration lists the origin) + `withCors` on the
  real response (per-token enforcement); applies to `/api/v1/*`, `/api/blobs/*`,
  `/api/sync/{pull,push}`; `*` only honored where an admin set it (read scope
  only); bearer-in-header so no Allow-Credentials. (6) Tests DONE 2026-07-07
  (5 added to api.test.ts, 31 pass): mint/list/scope + hash-only + not in human
  device list; read token reads v1 but 403s on push/PUT/admin and never sees
  secretCode; write token authors ops attributed to the integration label;
  CORS preflight + real-response allowlist (listed echoes origin, unlisted gets
  nothing); revoke kills the token. Feature COMPLETE.
- [x] **Undo for deleted photos/notes** (2026-08-04, user question: "if a user
  deletes a picture — is there a way to undo, on others' devices?"; answer at
  the time was NO, then "add all 3"). Deletion stops being a one-way door:
  1. **`entry.restore` op** (client-authorable, any member — same bar as
     delete). Entry deletion is now LWW on its own `deletedClock`, exactly like
     a bin's retire/restore on the `status` clock, instead of the old
     first-write-wins-and-terminal `if (entry.deletedByOpId) return`. So a
     remove and a restore racing from two devices converge on the later one in
     any arrival order. Migration 0006 adds `bin_entry.deleted_clock`; Dexie
     v4 backfills the column to null.
  2. **Undo toast** (`app/lib/undo.tsx`, `deleteEntryWithUndo`) — 8s,
     bottom-center, with an Undo button. NO confirm dialog: a confirm taxes
     the common case and is useless against the real failure (a phone
     mis-tap, dismissed as reflexively as it appeared). Undo authors a fresh
     restore op, so an already-pushed delete and one still in the outbox take
     the identical path.
  3. **"N deleted" section** on the bin page (`DeletedEntries.tsx`), collapsed
     by default, listing deleted photos/notes with Restore — the escape hatch
     once the toast is gone, including for someone else's delete.
  Also: bottom-center toasts now sit above the fixed bottom controls
  (`TOAST_BOTTOM` in `lib/ui.ts`) — they previously rendered ON the bin page's
  ActionBar, which put the Undo button exactly where "Note" is. Tests: 4
  reducer convergence + 1 API round-trip (70 pass). Verified in a browser on
  an isolated dev instance: delete→Undo, delete→Deleted→Restore, primary photo
  recompute both ways, and the v3→v4 Dexie upgrade on a seeded pre-undo db.
- [x] **Delete photos/notes from the browse surfaces** (2026-08-19, user:
  found the lightbox delete eventually, wants it findable elsewhere + a
  confirm where a stray tap is easy). The bin page keeps its one-tap deletes
  (you're looking straight at the thing; undo toast is the guard). New:
  `DeleteEntryButton` (shared two-tap arm→"Delete?" control, auto-disarms
  4s; still routes through `deleteEntryWithUndo` so undo backs it up) on the
  desk-mode `BinDetailPane` (hero photo caption row + note rows — pane is no
  longer strictly read-only, comment updated) and on `BinPeek` note rows.
  Peek photo thumbs became tappable → `PhotoLightbox`, the lightbox
  extracted from bin.tsx (delete stays one-tap inside it: opening it IS the
  deliberate look). Also extracted `lib/authors.ts` `useAuthors()` (was
  inline in bin.tsx; desk pane now attributes hero/notes). Move-photo-to-
  other-box was proposed and REJECTED by the user ("no moving pictures").
- [x] **Deleted section on desk pane + Delete key + who-deleted**
  (2026-08-19, user request, round 2 of the above). (1) `DeletedEntries`
  now also renders at the bottom of `BinDetailPane`, so a desk-mode delete
  can be taken back without navigating. (2) Delete KEY in desk mode arms
  the hero photo's delete ("Delete?" appears), second press fires —
  keyed by entry id so switching boxes/photos disarms; ignored while a
  NON-EMPTY input has focus (the search box keeps focus during arrow
  navigation, so an empty one passes through). `DeleteEntryButton` grew
  optional controlled `armed`/`onArmedChange` for this. (3) EntryState
  gains `deletedByDeviceId` + `deletedAt`, set/cleared by the reducer
  together with `deletedByOpId` under the same `deletedClock` verdict
  (order-independence preserved; 4 new test assertions). Migration 0014
  (additive bin_entry columns), Dexie v9 (null backfill). Legacy
  tombstones stay null — replicas never re-apply old ops, so only a
  from-scratch resync backfills; display-only, cosmetic gap. UI: Deleted
  rows show "deleted by X · when". Browser-verified end-to-end on a
  seeded dev instance (two devices; deletes attributed correctly from
  both server pull and local optimistic apply; restore of another
  device's delete; Delete-key arm→fire with hero fallback; two-tap
  arm + 4s auto-disarm).
- [x] **Swipe between a box's photos** (2026-08-23, field report) —
  `PhotoLightbox` pages through the whole strip instead of showing the one
  photo it was handed: swipe on touch, arrow keys / edge buttons elsewhere,
  an `n/total` counter, and delete advancing to the next photo rather than
  closing. Only the visible slide and its two neighbours fetch renditions.
  Details + the two ordering traps in `plans/mobile-ux-and-suggestions.md`
  ("Round 2").
- [x] **Pinch/double-tap zoom in the photo viewer** (2026-08-23, field report)
  — `app/lib/photoGestures.ts`, a Pointer Events engine whose behaviour is
  ported from PhotoSwipe (MIT, credited in the file) rather than adopting the
  library, which would have replaced the modal and its delete-with-undo UI.
  Pinch anchors on the fingers, limits resist and spring back, and pan/page
  are one arbitrated gesture. Paging is decided by PROJECTED VELOCITY, not
  distance — see the plan for why no distance threshold can work. The pure
  math is exported and unit-tested (21 tests) because multi-touch is the one
  thing the browser automation can't drive.
- [x] **AI assistant** (2026-09-20) — "which box should this go in / where
  would I find X" over the whole catalog, answered server-side. Provider-
  pluggable (Gemini default, OpenAI and Anthropic implemented behind the
  same interface); prompt layered snapshot + append-only diff tail so a write
  does not invalidate the cached prefix; `group.sorting_notes` (migration
  0018) carries the one input a model cannot infer. Never yet run against a
  live provider — see `plans/ai-assist.md`.
- [x] **Phase 5 — photo descriptions** (2026-09-20) — vision over contents
  photos → `entry.setAiItems` ops → feeds BOTH the offline MiniSearch index
  and the assistant's catalog. A photo-only box is findable by typing what is
  in it. Own op type rather than the suggestion queue, attached to the entry
  (not the bin), keyed by photo hash so an image is never read twice, and
  deliberately NOT bumping the bin's updatedAt. Opt-in automatic
  (`AI_CAPTION_PHOTOS`); admin panel shows the backlog and estimated cost.
  Reasoning in `plans/ai-assist.md`.
- [x] **Wide screens + direct edits** (2026-09-21, user request: "the uis,
  especially the settings pages, need to have responsive layouts that work
  better with wide screens … i don't want to be chasing things in
  settings"). Settings/Admin flow their cards into as many columns as the
  window has room for (`CardGrid`, CSS multi-column masonry); the shelf wall
  grew hover edit/move controls on bays, shelves and box cells, and empty
  slots became "put a box here" targets. The place editor (`PlaceEditSheet`)
  and the box quick-edit (`BoxQuickEdit`) were extracted so the same editor
  opens from the wall, the box list and Settings. Categories can finally be
  renamed and recoloured; places and categories can be un-archived from
  Settings. Details, including the two traps, in
  `plans/wide-screens-and-direct-edits.md`.
- [x] **Floor plans** (2026-09-28, user request: "if I have multiple walls
  of boxes, i need more controls to show how those are laid out in a
  potentially arbitrarily shaped space"). A space (a place given a plan, or
  deep enough to hold walls) draws as a top-down map at `/shelves`: any-
  shaped room outline, walls/loose bays/zones positioned and turned to face
  their aisle, landmarks, drawn to scale or roughed in on a grid. Positions
  are their own op on their own clock (`location.setLayout`), the outline
  another (`location.setPlan`); kinds are derived from contents, so no
  existing data needed migrating. Everyone gets fullness / category
  shading and "where is this box" from the box page, desk pane, peek and
  put-away. Phone width and real touch gestures not yet verified. Details
  in `plans/floor-plan.md`.
- [ ] On-device testing (iPhone + Android): camera lifecycle in installed PWA,
  scan-to-bin latency, airplane-mode round-trip on two devices.

## Desktop UI cleanup (2026-07-09) — IMPLEMENTED

Audited the deployed site in desktop Chrome (4K window), then fixed. Phone
IA unchanged; desktop no longer renders the mobile layout stretched. The
conventions live in `app/lib/ui.ts`:

- `PAGE_MAXW` (640): every list/detail surface centers at this width —
  /bins, /search, bin page (header, content, fixed action bar's inner grid,
  ClaimBin), /print, and the scanner's bottom overlay stack. Settings/admin
  keep their pre-existing 480/520 centered columns.
- `ResponsiveSheet` (`app/components/ResponsiveSheet.tsx`): bottom Drawer at
  ≤48em, centered Modal above. Used by Location/Note/Label sheets and the
  /bins Move/Edit sheets (renamed MoveSheet/EditSheet). Bin-page lightbox:
  `fullScreen` only at ≤48em, `size="xl"` centered otherwise; the HERO photo
  is now clickable (opens the lightbox), not just the strip thumbnails.
- **Desktop scanner** (`DESKTOP_MEDIA` = hover+fine pointer, device-type not
  window-size): camera is OPT-IN — the root shows a "Scan a box sticker"
  card with Start camera + an always-available typed-bin-number input
  (`ManualBinInput`, shared with the cameraError fallback). A Stop-camera
  ActionIcon appears while scanning; `useScanner` takes
  `{enabled, releaseOnExit}` and on desktop stops the stream + clears
  `srcObject` on exit (webcam LED off). CaptureOverlay likewise stops the
  stream on close when desktop. Phone behavior byte-identical: auto-start,
  stream kept alive for the scan → snap rhythm.
- **IA fixes**: bin-page back arrow is history-back when `history.state.idx
  > 0`, scanner fallback otherwise (bins/search already used navigate(-1)).
  /bins header gained a Search icon; /search idle state gained a "Browse all
  boxes" link. Per-route `useDocumentTitle` everywhere ("All boxes · bins",
  "#100 Test Box · bins", …); scanner resets to "bins".

Verified on localhost dev (fresh group, allocated stickers, claimed a bin,
note + search round-trip, sheets-as-modals, print page): all good. NOT
deployed — commit is local; push triggers the deploy workflow.

Follow-up round (same day, user: "keep going?"):

- **/search merged into /bins**: All boxes is now the single browse
  surface — MiniSearch input (relevance-ordered when querying) + category
  filter chips + the existing bulk-move/admin controls. The near-duplicate
  row rendering that lived in search.tsx is gone with it. `routes/search
  .tsx` remains only as a `<Navigate to="/bins" state={{focusSearch}}>`
  redirect; the scanner's magnifier icon links to /bins with the same
  state, which autofocuses the input (keyboard pops for search intent).
  Caveat (commented in bins.tsx): the search index covers ACTIVE boxes
  only, so an admin's retired boxes drop out while a text query is active.
- **admin.tsx footer copy fixed**: it claimed the password is re-asked
  after reload / never stored; reality (lib/admin.ts) is remembered per
  device until Lock. Copy now says so.

Still deliberately NOT done: a desktop root that's a list instead of the
scanner card (the opt-in card feels fine so far).

## Credentials + recovery (2026-08-09, user decision)

An operator locked themselves out of their own live deployment: both the group
access code and the admin password were hash-only, `/admin` needs the CURRENT
admin password to rotate anything, and the access code only survived on devices
that had already joined. The data was perfectly intact and completely
unreachable, and "recreate the database" was very nearly the remedy.

- The access code is now stored PLAINTEXT alongside its hash (migration 0011),
  printed at startup (`api/credentials.ts`, off with `LOG_ACCESS_CODE=0`) and
  shown in `/admin`. Trade accepted deliberately: log or database access now
  means group access — close to what the code already implies, since every
  joined device caches it in plaintext for invite links.
- The ADMIN password stays hash-only and is never logged. It is the credential
  gating destructive actions, and it has a reset path instead.
- `scripts/reset-credentials.ts` sets either credential without the old one,
  touching nothing else. `--show` prints current state.
- `/api/auth/join-by-admin` + a `/join` toggle: the admin password can mint a
  device. It authorises strictly more than the access code, so it must never
  leave someone stuck behind the weaker secret. Not cached as an invite code.

## Findings / gotchas

- **react-router typegen auto-ran `pnpm install`** when `@react-router/node`
  was missing — corrupted bun's node_modules (`.pnpm` dir) and broke the build
  with a phantom `react-dom/server.bun.js` export error. Fix: keep
  `@react-router/node` in deps; if it recurs, delete node_modules + `bun
  install`.
- **`react-router build` must run under node, not `--bun`**: SPA mode executes
  a prerender of index.html at build; Bun resolves `react-dom/server` to
  `server.bun.js`, which lacks `renderToPipeableStream`. (SSR builds don't
  hit this — they never render at build time.)
- Convergence bugs the tests caught (don't reintroduce): bin `createdAt` must
  fold as **min** over ops (get-or-create stamping breaks order-independence);
  entry.remove arriving before its entry.add must still touch the bin's
  updatedAt (tombstone branch calls refreshDerived too).
- **A LOSING op must still fold its time into the bin.** `entry.remove`'s old
  early return (`if (entry.deletedByOpId) return`) skipped `refreshDerived`
  for the loser, and because createdAt folds as **min**, that made createdAt
  depend on arrival order — a latent divergence that predated undo and only
  became reachable once remove/restore could compete. The remove/restore case
  now calls refreshDerived unconditionally; a reducer test locks it in.
- **Entry stubs can now be LIVE.** A remove-before-add left a contentless stub;
  a restore-before-add leaves one too, but not deleted — so `!deletedByOpId`
  no longer implies "renderable". Anything listing entries to a human must
  also check `hasContent()` (bin page, BinPeek, `/api/v1/bins/:id`).
- **Legacy tombstones carry a null `deletedClock` on purpose.** The server
  could backfill it from the op log; the client can't (no local op log). One
  side honoring a clock the other never learned would diverge, so NEITHER
  backfills — any later verdict wins on both. Safe in practice: every restore
  op is authored after this shipped, so it out-clocks any legacy delete.
- **Mantine notifications render ~20px below their own fixed container**, so
  `bottom: <bar height>` is not enough to clear a fixed bottom bar. See
  `TOAST_BOTTOM`; re-measure in a browser rather than eyeballing it.
- `<img>` can't send the bearer header → photos are fetched via
  authenticated `fetch` and cached as blobs in Dexie (`getPhotoBlob`), which
  doubles as the offline photo cache for other devices' photos.
- fieldClocks JSON key order varies by op application order — any state
  comparison must canonicalize (see MemoryStore.snapshot).
- **RR7 SPA mode writes index.html AFTER the client bundle closes**, so
  vite-plugin-pwa's glob can't precache it. Fixed via
  `additionalManifestEntries: [{ url: "/index.html", revision: <build-time> }]`
  — if that entry is ever dropped, `createHandlerBoundToURL("/index.html")`
  throws at SW runtime and offline boot breaks silently.
- **zxing-wasm fetches its .wasm from a CDN by default** — useless offline.
  Self-hosted: `import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url"`
  + `prepareZXingModule({ overrides: { locateFile } })` in scanner.tsx; the
  hashed asset is precached (`wasm` in globPatterns, 5 MB size cap).
- Windows dev environment: TCP ports 2980–3079 sit in a Hyper-V excluded
  range, so `bun run dev` port-hunts past 3080. Environment quirk, not app.
- **iOS pauses Music/podcasts when the camera opens, even video-only** —
  attempted fix 2026-08-23: `getCameraStream` sets
  `navigator.audioSession.type = "ambient"` (Safari-only API, no-op
  elsewhere) before getUserMedia. First on-device test reported "didn't
  work", but it very likely ran the OLD build: appUpdate.ts blocks the
  silent reload while the camera is live, and on a phone the camera starts
  at open — the new code only lands after backgrounding once. Settings now
  shows a build-sha + audioSession-availability footer so retests are
  conclusive. WebKit source trace (2026-08-23) says ambient SHOULD hold:
  DOMAudioSession::setType → setCategoryOverride wins over everything in
  MediaSessionManagerCocoa::updateSessionState (video-only capture doesn't
  even force PlayAndRecord there — only audio capture does), and the GPU
  process picks Ambient as the mixable category. MDN BCD: `type` default-on
  since Safari 16.4 (`state` is the flagged part). Residual suspect if a
  clean retest still fails: AVCaptureSession's automatic app-audio-session
  configuration — Apple's header says the default (YES) "ensures the
  application's audio session is set to the PlayAndRecord category", and
  iOS 18 added `configuresApplicationAudioSessionToMixWithOthers`
  (default NO, app-level only) precisely because capture otherwise
  interrupts ongoing audio. WebKit sets neither property, and nothing
  web-side can counter it after the fact: AudioSession::setCategoryOverride
  early-returns on an unchanged value, so a same-value re-assert from JS is
  a no-op, and toggling through "auto" to force re-application risks a
  transient record category (the very bug). If it comes to that, it's a
  WebKit bug to file, not something the app can work around. Hardening
  shipped cd64bab: ambient is asserted at module load (before the first
  permission prompt) as well as before each getUserMedia.
  CAVEAT: with an explicit ambient session, `getUserMedia({ audio: true })`
  would FAIL — if mic capture is ever added, that line must change to
  "play-and-record" for the duration. Fine today: voice notes are
  dictation-first by decision, the app never captures audio. Also:
  DOMAudioSession::setType silently no-ops when the Microphone
  permissions-policy is disabled for the document (fine for our top-level
  PWA).
- **A healthy container can still 502 (2026-09-19).** The app listens on a
  unix socket in a volume shared with the reverse proxy. Anything that deletes
  that socket FILE while the process runs (a deploy hook "cleaning up") leaves
  the process holding an unlinked listener: container up, logs clean,
  `/_version` unreachable, proxy 502. `server.ts` already unlinks a stale
  socket before binding, so no external cleanup is ever needed; if the proxy
  502s and the container is up, check `ls` in the socket volume first and
  restart the container. Verified live across two deployments.
- **Page zoom is off, in three layers (2026-11-01).** An admin report: lists
  could be zoomed, leaving them cut off at the right edge. The app now sets
  `maximum-scale=1, user-scalable=no` in the viewport tag (which also stops
  iOS zooming in on a focused input under 16px), `touch-action: pan-x pan-y`
  on html and body, and a `gesturestart` block (`blockPageZoom`, `lib/ui.ts`).
  All three because public reports disagree on what current iOS honours in an
  installed app. The photo viewer and floor plan keep their own pinch: both
  are `touch-action: none` and work from pointer events. Trade-off accepted:
  low-vision users lose browser zoom in the app, though the OS Zoom
  accessibility feature still works. Verified with raw CDP touch events on a
  bare test page in headless Chromium, not on the app itself: no limits zoomed
  to 5x; the viewport tag alone or touch-action alone stayed at 1x; swipe
  scrolling and pointer events on a `touch-action: none` element still worked.
  NOT verified on an iPhone, and `gesturestart` is untested. Use
  `Input.dispatchTouchEvent` for this: `Input.synthesizePinchGesture` and
  `synthesizeScrollGesture` did nothing in headless, even on the unlocked
  control, so without a control they look like a pass.

- **Never read `e.currentTarget` inside a state updater (2026-12-13).**
  `setDraft((d) => ({ ...d, name: e.currentTarget.value }))` crashed the
  place editor on the first keystroke on every iPhone: "TypeError: null is
  not an object (evaluating 'e.currentTarget.value')". React can run the
  updater after the event finishes dispatching, when `currentTarget` is
  null. Chromium got lucky; headless WebKit reproduced it every time. Read
  the value into a const first, then call the setter.

## Things not to do

- Don't cache `/api/*` in the future service worker — the sync layer owns
  retries; a SW cache would fight the replica.
- Don't make primary photo settable, and don't write materialized tables
  outside the reducer (allocation emits ops for exactly this reason).
- Don't import code from other repos. Don't put any tenant/operator specifics
  (domain, host, group names, sibling projects) into tracked files — they go
  in untracked `plans/local.md`.
- Don't re-negotiate getUserMedia between scans (slow; iOS re-prompts).
- Don't run multi-statement DB writes outside `serializedTransaction`.

## Open questions for the user

(none open — see the integration-tokens spec's decided items above.)
