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
6. [ ] Neon review (role design) of screenshots + flows; apply; re-check  ← current
7. [ ] Commit, push, deploy (ask before the ops pin bump)

## Findings / gotchas

- Headless WebKit on Windows treats `http://10.255.x.x` as insecure
  (`crypto.randomUUID is not a function`); bind the dev server to all
  interfaces and drive it via `http://localhost`.

- The place editor's focus trap landed on the sheet's close button, not on
  Name (`autoFocus` loses to Mantine's trap); `data-autofocus` fixes it.
- An empty new bay used to fall into the wall's catch-all column, labelled
  with the WALL's name, so "+ Shelf" over it added to the wall. A plain
  childless place under a wall now gets its own column.
- The global `biome check` reports "format" on many files: CRLF working
  copies on Windows. Pre-existing; see ISSUES.md.

## Things not to do

- Don't put tenant specifics in screenshots sent for review: use a scratch
  database with made-up names.
