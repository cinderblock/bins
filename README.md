# bins

Offline-first PWA inventory tracker for group storage bins. Stick a QR code on
every box; scanning it opens that bin's page — latest top-down contents photo,
notes, location — with one-tap ways to add more. Group-agnostic by design:
any club, hackerspace, event crew, or family with too many totes can
self-host it on their own domain and database.

**The fast flow:** open the app → it's a live scanner → point at a box →
bin page appears → snap a contents photo / dictate a note / set location →
back → scan the next box. Every addition records who, when, and (with consent)
where.

## Features

- **QR-first**: `https://your-host/123#7HX6` on a sticker is the whole UX
  entry point — the URL fragment is that bin's secret, so scanning any
  sticker once proves physical access and logs you in (a hand-typed bare
  `/123` grants nothing, and the fragment never appears in server logs).
  Print sticker sheets in-app; fresh stickers are claimed on first scan
  (works offline — allocations sync into every device's replica beforehand).
- **Offline-first**: full local replica (IndexedDB), append-only op-log sync
  with last-writer-wins merges, photos captured offline upload later. Built
  for storage units, basements, and other dead zones.
- **"Which box is X in"** search over names, subtext, shelves, labels and
  notes — offline,
  fuzzy ("sharpee" finds the Sharpies).
- **AI assistant** (optional, off without a key): asks the whole inventory
  where a thing should go — naming existing boxes with room, or saying
  plainly that it is time to start a new one — and answers "where would I
  find X" by meaning rather than spelling. It reads your categories, shelf
  geometry, fill levels and your own sorting conventions, and it only ever
  proposes: every answer is a link to a real box, and nothing is written
  without a tap. Works with Gemini, OpenAI or Anthropic; budget-capped, and
  the offline search above is untouched. See `.env.example`.
- **One search box, not two buttons** (optional, `TYPESAFE_AI_API_KEY`): a
  decision classifier reads what you typed and works out whether you are
  looking for a thing or putting one away, and says so only when it is sure —
  when it genuinely cannot tell ("new box of drill bits" — find it, or file
  it?) it asks instead of guessing. It also shortlists boxes before the
  expensive prompt is built, and second-opinions "should we start a new box"
  with a probability rather than an unexplained boolean. Unset, all three
  quietly do not happen and the two buttons come back.
- **Photo descriptions** (optional, same key): reads each box's contents
  photo and files the words beside it, so a box that was only ever
  photographed is findable by typing what's in it. This is the gap it
  closes — snapping a photo is the fast path, and nothing else indexes a
  picture. The words arrive as ordinary ops, so they sync to every device
  and the **offline** search uses them too. Each image is read once (cached
  by content hash), the admin page shows the backlog and the estimated cost
  before you spend it, and the photo viewer shows what was read so a wrong
  guess is visible rather than buried.
- **No accounts**: scanning any sticker once IS the login — pick a display
  name and you're in. Signed-out visitors on any other URL get a branded
  landing page (title/subtitle set per group) that names the box they were
  after, if any, and offers the shared access code as the quiet second way
  in (`/join`, also the bootstrap path and the invite-link target). One
  deploy hosts many groups (`group_id` on every tenant table).
- **First-boot setup & admin**: a fresh database greets the first visitor
  with a setup wizard (group name, landing branding, access code, admin
  password) that also joins them as the first member. A password-gated admin
  page handles branding edits, importing pre-printed stickers (`id,code`
  lines), and device revocation.
- **Label-first box setup**: for an admin (or any member, while an admin
  has opened box making to everyone — for today or until turned off), a
  new box opens on a label
  studio — title, subtext, a generated black-and-white line drawing (guided
  by a sentence and up to five reference pictures, with a Lite/Flash/Pro
  model choice and the cost shown), a free live preview, size, categories,
  fill level — then prints the sticker straight to an IPP printer (anything
  that does AirPrint) or to any endpoint that accepts a PNG.
  The chosen drawing lives on the box, so a reprint is free and identical.
- **Passkeys for admin**: open `/admin/passkey` on a phone, unlock once, and
  save a passkey (Face ID, fingerprint, device unlock). From then on that
  device unlocks admin with the passkey; the password is never typed on it.
  Passkeys belong to the group, are listed and revocable in admin, and a
  passkey unlock lasts ninety days or until Lock.
- **Admins from anywhere, everyone else on the LAN**: a perimeter-protected
  deployment can set `REMOTE_ACCESS=passkey` and widen its proxy to forward
  outsiders (without the perimeter header). From outside, the only way in is
  a passkey sign-in — no access code, no sticker, no password — and it works
  in a fresh browser, minting the device on the spot. A member who takes a
  phone off-site sees a sign-in card until they are back on the network.
- **Put boxes away by scanning**: in the scanner, "Put away" picks a shelf —
  scan that shelf's own sticker, or tap one you used recently — and then
  every box you scan lands there, with a running count and no taps in
  between. A shelf sticker can say anything: the app learns what an unknown
  one means the first time you scan it, so stickers printed long before any
  of this still work.
- **Scans are recorded**: every printed sticker carries a short code in its
  QR fragment, so opening one records a sighting (when, and which sticker).
  Boxes show "scanned 3d ago", and a scan of an older print than the box's
  current label says so. The in-app scanner records sightings too.
- **Box numbers are optional**: `BOX_NUMBERS=internal` hides the number
  everywhere and puts an opaque handle (`/b/<uuid>`) on stickers instead;
  ids stay integers underneath and every old `/<number>` link keeps working.
- **Sizes with icons** (admin-defined, a one-tap S/M/L starter set) and a
  **fill level** (empty … full) on every box.
- **Shelves**: describe a bay of numbered shelves in one go, put a box in a
  numbered slot from the location sheet (it shows what's already there),
  and see the whole wall at `/shelves` — every bay, shelf and slot with the
  box in it. Freeform places ("Sam's truck") still work.
- **Floor plans**: when there is more than one wall, lay them out on a
  top-down map of the room — any shape of room, drawn to measurements (feet
  or metres, per device) or roughed in on a grid. Drag walls, loose bays and
  open areas into place, turn them to face the aisle, and mark doors,
  pillars and workbenches to find your way by. Everyone can shade the map
  by how full each bay is or by what's in it, tap a wall to open its
  shelves, and follow "where is this box" from a box's page, a search
  result, a scan or a shelf scanned in put-away straight to the right bay.
- **Edit what you're looking at**: on the wall, an unlocked admin gets edit
  and move controls on hover — on a bay, on a shelf, on a box in a slot —
  and an empty slot is a "put a box here" target. The same place editor is
  reachable from Settings › Places and the admin shelf builder, so fixing a
  mislabelled shelf never means going to find it somewhere else. Categories
  can be renamed and recoloured, and both places and categories can be
  un-archived, from Settings.
- **Wide screens**: Settings and Admin flow their sections into as many
  columns as the window has room for, instead of one narrow ribbon; the box
  list already pairs with a detail pane past 75em.
- **Suggested edits**: anyone can change what's *in* a box — photos, notes,
  location, categories, fill level, weight — and it applies instantly. A
  box's identity (name, size, subtext) is how the whole group finds it, so
  those changes queue for an admin instead: one sheet, which saves directly
  if you've unlocked admin and otherwise sends a proposal with an optional
  "why". Works offline like everything else; approving competes on the normal
  merge clocks, so approving a stale suggestion can't clobber a newer name.
- **Notifications (optional)**: with VAPID keys configured, admins can opt in
  to a web-push notification when a suggestion arrives — the one event that
  waits on a human. Off entirely without keys.
- **Photos done right**: on-device downscale (~300 KB), content-addressed
  (sha256) storage, latest top-down shot automatically becomes the bin's
  primary picture.
- **Deleting is undoable, for everyone**: deleting a photo or note offers an
  Undo toast, and the bin page and desk-mode pane keep a collapsed "N deleted"
  section — showing who deleted what, and when — that anyone can restore
  from later, including something a housemate deleted on their phone last
  week. Deletes are available wherever you spot the mistake (bin page,
  desk-mode pane, scanner peek); away from the bin page they take two taps —
  or two presses of the Delete key in desk mode — so a stray touch can't
  fire one. Nothing is really erased: the op log is append-only and
  photo blobs are never garbage-collected, so a restore is just another op
  that syncs to every device.
- **Phone-first, desktop-aware**: phones boot straight into the live
  scanner; desktops get an opt-in camera (type a bin number instead — the
  webcam faces you, not the boxes), centered page columns instead of
  stretched mobile layouts, and dialogs where phones get bottom sheets.
  Touch devices get finger-sized targets and tappable buttons in place of
  keyboard-only affordances — never a decorative icon that looks pressable.
- **Report a problem from anywhere**: shake the phone or tap the tab on the
  screen's edge. The report carries a screenshot, what was on the page, recent
  taps, failures and sync state, and queues offline. Pages showing codes or
  passwords send no screenshot or page text, and typed values are never recorded. The tab shows whether the fixing agent is online and how far
  along it is.

## Stack

Bun · React Router v7 (SPA mode) · React 19 · Mantine 8 · Dexie (IndexedDB) ·
Drizzle + SQLite (server) · Biome. The op-log reducer in `shared/` is
isomorphic — the exact same code materializes state on the server (SQLite) and
in the browser (IndexedDB), which is what makes offline merge trustworthy
(see `shared/reducer.test.ts`).

## Development

```sh
bun install
cp .env.example .env
bun run dev              # web on :3000, API on :3001 (Vite proxies /api)
```

Open http://localhost:3000 — a fresh database opens the first-boot setup
wizard; create your group and you're the first member. Allocate stickers
under Print and scan away. Camera APIs need a secure context — on a phone,
use a TLS-terminating proxy to your dev machine or test against a deploy.

Checks: `bun test` (reducer convergence + API integration), `bun run
typecheck`, `bun run lint`, `bun run build`.

## Deployment

Single Bun process on a unix socket behind any TLS reverse proxy:

```sh
bun run build
SOCKET_PATH=/run/bins/bins.sock DATABASE_PATH=/srv/bins/data/bins.db \
  PHOTOS_PATH=/srv/bins/data/photos bun server.ts
```

SQLite migrates itself on boot; the first visit to a fresh instance opens the
setup wizard.

The `Dockerfile` builds the same server into an image. `.github/workflows/build.yml`
publishes it to `ghcr.io/cinderblock/bins:<sha>` on every push to `master` —
and stops there. **Pushing does not deploy.** Which build each deployment runs is
pinned in the ops repo (`cinderblock/ops`, `servers/<host>/stacks/<name>/pin.json`,
one per instance), and only an ops push applies it; the build's job summary
prints the block to paste. Rollback is reverting that pin. The container's
entrypoint stages each release at `/srv/bins/releases/<sha>` on the app volume
and runs from there, which is what keeps the asset fallback below working.

Optional extras are all env-gated and off by default — see `.env.example`.
For push notifications, generate a keypair once and keep it in the
environment (rotating it silently unsubscribes every admin):

```sh
bun scripts/generate-vapid.ts
```

### Updates reach devices on their own

An installed PWA keeps running the build it cached, so a deploy is not the
same event as devices picking it up. New builds therefore activate as soon as
they're ready and the page reloads at the first moment it can't interrupt
anyone: backgrounded, or with nothing focused for typing and no camera preview
live. Unsaved typing and an open sheet hold it back even in the background, so
switching apps partway through a note never loses the note. To make the gap visible rather than invisible, each
device reports the commit it is running and `/admin`'s device list marks
anything behind the server as `old build`.

A deploy keeps the last few releases runnable and ~30 servable (stripped to
just their client build), so a device on an older build can still fetch its
own chunks, boot, and update itself instead of stranding. If one ever does get
stuck on a blank screen, `/<origin>/api/recover` clears the service worker and
caches — deliberately under `/api/`, which the worker never intercepts — and
leaves IndexedDB alone, so nothing captured offline is lost.

### Fixing reports automatically (optional)

`scripts/report-watcher.ts` turns reports from `/admin`'s queue into shipped
fixes using the Claude Code CLI: it fixes each one in its own worktree, runs the
checks, pushes to master and waits for the deployment. Configuration and usage
are at the top of the file. An admin's report is followed as an instruction.
A member's report gets an agent with no shell or network, is fixed only if it's
an obvious interface bug, and has its diff gated and independently reviewed.

### If you lose the access code or admin password

Neither is recoverable from a hash, so the access code is stored readable:
it's printed at startup, shown in `/admin`, and `LOG_ACCESS_CODE=0` turns the
logging off (see `.env.example` for the trade). The admin password is only
ever hashed and never logged.

To set either without knowing the old one — no data touched, existing devices
stay signed in:

```sh
bun scripts/reset-credentials.ts --show
bun scripts/reset-credentials.ts --access-code "a phrase you'll remember"
bun scripts/reset-credentials.ts --admin-password "…"
```

Recreating the database is never the answer: these are two columns on one row,
and everything else is your inventory. If you still know the admin password,
`/join` accepts it directly ("I have the admin password instead") — it
authorises strictly more than the access code, so it should never leave you
locked out behind it.

## How sync works (short version)

Every mutation is an **op** (`bin.claim`, `entry.addPhoto`, `bin.setLocation`,
…) with a uuidv7 id. Clients apply ops to their replica optimistically and
queue them; the server assigns a global sequence, clamps client clocks, and
materializes the same reducer into SQLite. Pulls replay canonical ops — the
reducer is idempotent and order-independent (scalar fields: per-field
last-writer-wins clocks; photos/notes: append-only; the primary photo is
derived, so it can't conflict). Photo bytes travel separately, content-
addressed by sha256, so uploads are retry-safe and ops can reference photos
that haven't finished uploading.

## License

MIT
