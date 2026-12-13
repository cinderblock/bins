# Open box making to members

Companion to `plans/bins.md`.

## Goal

Operator request 2026-12-13 (helpers on site, no admin): "I need a way to
either delegate someone temporarily with box making powers, or to open it up
to all." Today "New box" (the label studio at `/new`) is admin-only.

## Decisions

- **One group-wide switch, with an optional end time**, set from `/admin`:
  Admins only / Everyone until end of today / Everyone until turned off.
  Covers both asks with one mechanism ("temporarily" = the end time; "open to
  all" = no end time). No per-device grants: helpers' devices would have to
  be picked out of the device list mid-event, and the switch already expires.
- **What "box making" covers** = exactly what `/new` needs: allocate one id,
  label preview + print, label art (generate / history / remove / darkness /
  status). Art spends money; the art budget (`ART_*` ledger) still caps it.
- **Not covered**: relabeling or renaming EXISTING boxes (identity edits stay
  admin-direct / member-suggest), new box sizes, sticker sheets, retire,
  everything else under `/api/admin`.
- **Endpoints keep their `/api/admin/bins/*` paths**, gated by
  `requireBoxMaker` instead of `requireAdmin`: no client/server skew for
  cached PWAs mid-event, no duplicate routes.
- Members learn the switch from `GET /api/auth/me` (`boxMaking`), fetched on
  mount like `/api/ai/status`; offline = not offered (allocation needs the
  server anyway).

## Steps

1. [x] Schema: `group.box_making` ('admins' | 'everyone'), `group.box_making_until` (ms, null = no end). Migration.
2. [x] Server: `requireBoxMaker`, route the studio endpoints through it, admin PATCH + config, `/api/auth/me`.
3. [x] Client: `useBoxMaker()`; `/new`, "New box" button, studio (size creation stays admin-only).
4. [x] Admin UI: "Who can make boxes" segmented control + status line.
5. [x] Tests (api.test.ts), typecheck, lint, test.
6. [x] Shipped 2026-12-13: bins `dfab61d` pinned in ops `6486d6ac`, deploy
       green, `/_version` on both instances reports `dfab61d`.

## Findings

- A closed group must keep answering members exactly as `requireAdmin` did
  (400 "admin password required" / 403 "wrong admin password"):
  `api.test.ts` "allocate stickers…" asserts the 400, and the studio shows
  that message. `requireBoxMaker` returns the admin gate's own response.
- `biome check --write` on the tree rewrites ~50 untouched files since the
  Biome 2 bump (and `biome check .` already fails on master). Format only the
  files you touched (`biome format --write <file>`).
- `bun test` must run under `srmctl run --slots 2` (compute-budget hook).

## Things not to do

- Don't open `/api/admin/bins/allocate` with a count > 1 to members: sticker
  sheets stay admin-only (decision 2026-07-06). Members allocate 1 at a time.
