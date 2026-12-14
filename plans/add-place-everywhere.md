# An "add a place" button wherever someone looks for one

Requested 2026-12-13 by the operator, after an iPhone user (a) crashed the
place editor (fixed, `47f6eb3`) and (b) couldn't find how to add a second
shelf: the Shelves page's "Add a place" disappears once one place exists.

## Goal

1. Anywhere a user would think "add a shelf / place here", a button is there.
2. A Gemini 4 Neon review of the whole UX (public-facing-review skill), with
   the worthwhile suggestions applied.

## Decisions already made (don't re-ask)

- Operator: "anywhere a user thinks the button should be, we should have a
  button there." This overrides the old shelves.tsx rule that adding was
  offered only in the empty state.
- **Adding is for every member, editing stays admin** (agent's call,
  2026-12-13). Creating a place was already open to members everywhere else
  (location sheet, move sheet, Settings › Places); only the shelf wall hid
  it behind admin. The wall's pencils (edit existing) stay admin-only.

- **All eight review buckets A–H approved** (operator, 2026-12-13: "i like
  them all. make UX better!"). F included: the report tab defaults to off,
  reversing the 2026-11-01 default; shake and Settings › Report stay.

## Inventory: where someone looks, and what's there

| Surface | Before | After |
|---|---|---|
| Shelves, empty | "Add a place" (admin) | same, every member |
| Shelves, a wall drawn | nothing | "+ shelf" on top of each column; "+ bay" tile after the last column; "+" in the header for a new wall/space |
| Floor plan (edit side panel) | text: "use the place editor's Inside field" | "Add a wall or bay in X" button |
| New box (label studio) | no location at all | "Where it lives" row, opens the location sheet in pick-only mode, written on save |
| Box page, "no location set" text | plain text | tappable, opens the location sheet |
| Location sheet | "New place" / "New place in X" | unchanged |
| Bulk move sheet | "New place" | unchanged |
| Settings › Places | inline field + "+" | unchanged |
| Admin › Places | "Add a place", "Add a bay of shelves" | unchanged |
| Bind sticker sheet | "New" | unchanged |

## Steps

1. [x] Shelves wall buttons (shelves.tsx)
2. [x] Floor plan side-panel button (FloorPlanView.tsx)
3. [x] LocationSheet pick-only mode; label studio "Where it lives"
4. [x] Box page location line tappable
5. [x] Checks: typecheck, tests, headless WebKit walk-through with screenshots
6. [x] Neon review (role design) of screenshots + flows; place items applied
7. [x] Operator decides the review buckets below: all approved
8. [x] Build A–H: H `d19bbee`, E+F `a97afe4`, G `8c73b39`, D `cc189fd`,
   C `a4758b6`, A `9b08468`, B `88550ea`
9. [x] Neon re-review of the result; applied in `0a4ad33`
10. [x] Pushed `ba2388c`; deployed to both instances via ops `1eec7d16`
    (2026-12-13 6:3x PM PST); both `/_version` report `ba2388c`

## Neon review (2026-12-13)

Applied (all about adding places): "+ Shelf" opens "New shelf" with the
bay's slot grid already on; "+ Bay" opens "New bay" without slot, height,
or sticker fields; columns read "Bay D"; an empty bay draws "No shelves
yet"; the header "+" adds inside whatever is on screen, not "nowhere";
the empty state draws plain places as cards with "+ Place" beside them;
Settings › Places sorts by path and uses the same sheet; Admin's two add
buttons sit together; the box page location line has a chevron and says
"Set location" when empty.

All approved by the operator and built (step 8):

- A. Location picker: tapping a container opens it, "Here (X)" assigns;
  shelves listed bottom-up like the wall; relabel "somewhere else…".
- B. Navigation: one labelled bottom bar (Boxes, Shelves, Search,
  Settings) instead of clipped labels and unlabelled header icons; a
  labelled "+ Place"; Admin under Settings; archive off the list rows.
- C. Shelf wall slot tiles: no pin/pencil overlays on boxes; a tap opens
  a small sheet (Open, Move, Edit).
- D. New-box studio: header with back; hide the drawing placeholder and
  the "drawings are off" notice when drawings are off; sticky Save.
- E. Toasts: dismiss when a sheet opens (they cover sheet buttons);
  Neon also suggested top-centre.
- F. Report tab: Neon wants it off by default (it covers shelf content
  on phones). This reverses the 2026-11-01 decision for shake + button.
- G. Members can "Add a bay of shelves" from the Shelves empty state.
- H. Copy polish: "bin" → "box" on Scan, "0 ops" → "0 changes", the
  "#fragment" sentence, clipped "Stack"/"CURRENT" badges in Admin, the
  empty photo card as a "Take contents photo" button.

## Neon re-review (2026-12-13)

Applied (`0a4ad33`): four tabs (Search duplicated Boxes); no "+" on leaf
places in the picker; leaf rows untinted so only "Here (…)" is tinted;
"Not on a shelf?" only at the picker's top level; Admin card first in
Settings once unlocked; device badge label no longer clips; Places copy.

Not applied, with reason:
- "Settings › Places is empty": a timing artifact, the shot was taken
  before Dexie answered; the rows render a moment later.
- Drop the picker's bottom Close: kept, it is the thumb-reach way out on
  a phone, where the X is at the top.
- Number prefixes on "Not on a shelf" chips: they use `boxTitle`, the
  app-wide convention (numbers may be internal).
- Left for a later pass (bigger, not asked): wider bay columns so slot
  labels don't truncate; "Categories & fill" on the box page styled as a
  tappable row; a smaller label preview and "Subtext" rename in the
  new-box studio; a selected ring on category colours; the unstyled boot
  fallback screen.

## Findings / gotchas

- Headless WebKit on Windows treats `http://10.255.x.x` as insecure
  (`crypto.randomUUID is not a function`); bind the dev server to all
  interfaces and drive it via `http://localhost`.

- The place editor's focus trap landed on the sheet's close button, not on
  Name (`autoFocus` loses to Mantine's trap); `data-autofocus` fixes it.
- An empty new bay used to fall into the wall's catch-all column, labelled
  with the WALL's name, so "+ Shelf" over it added to the wall. A plain
  childless place under a wall now gets its own column.
- The tab bar (B) is on the top-level paths only (`showsTabBar` in
  components/TabBar.tsx); the scanner's fixed layout and the two-pane box
  list stop `TAB_BAR_SPACE` short of the bottom, other pages get a spacer.
- The box list renders nothing until Dexie answers, so the Search tab's
  focus needs `autoFocus` on first arrival and an effect keyed on
  `location.key` when the list is already open.
- The global `biome check` reports "format" on many files: CRLF working
  copies on Windows. Pre-existing; see ISSUES.md.

## Things not to do

- Don't put tenant specifics in screenshots sent for review: use a scratch
  database with made-up names.
