import type { ClientOp } from "@shared/ops";
import type {
  BinState,
  BoxSizeState,
  EntryState,
  LabelState,
  LocationState,
  SuggestionState,
} from "@shared/reducer";
/**
 * The client-side replica: Dexie (IndexedDB). Materialized state (bins,
 * entries, locations) is reducer output — the same shapes the server holds —
 * plus the outboxes (pendingOps, photo blobs) and a small meta KV.
 *
 * The op enqueue path writes the pending op, the optimistic state update, and
 * (for photos) the blob in ONE Dexie transaction, so a crash can never leave
 * an op without its blob or vice versa.
 */
import Dexie, { type EntityTable } from "dexie";

export interface PendingOpRow {
  /** uuidv7 — time-ordered, so sorting by opId is enqueue order. */
  opId: string;
  op: ClientOp;
}

export type BlobRole = "thumb" | "display" | "original";

/** One row per photo RENDITION (thumb/display/original are separate blobs). */
export interface BlobRow {
  /** sha256 hex of this rendition's bytes. */
  hash: string;
  mime: string;
  /** pending = captured here, not yet uploaded. done = server has it. */
  status: "pending" | "done";
  /** Drives upload ordering (originals last) + cache eviction policy. */
  role: BlobRole;
  /** Null = uploaded and locally evicted; refetched on demand. */
  bytes: Blob | null;
  /** LRU clock for prunePhotoCache (see lib/photos.ts). */
  lastAccessAt: number;
}

export interface MetaRow {
  key: string;
  // biome-ignore lint/suspicious/noExplicitAny: heterogeneous KV store
  value: any;
}

export interface Identity {
  token: string;
  deviceId: string;
  groupId: string;
  groupName: string;
  displayName: string;
}

class BinsDatabase extends Dexie {
  bins!: EntityTable<BinState, "id">;
  entries!: EntityTable<EntryState, "id">;
  locations!: EntityTable<LocationState, "id">;
  labels!: EntityTable<LabelState, "id">;
  boxSizes!: EntityTable<BoxSizeState, "id">;
  /** Errors waiting to reach the server (lib/errors.ts). Diagnostics, not state. */
  errorQueue!: EntityTable<QueuedError, "id">;
  /** Reports waiting to reach the server (lib/reports.ts). */
  reportQueue!: EntityTable<QueuedReport, "id">;
  suggestions!: EntityTable<SuggestionState, "id">;
  pendingOps!: EntityTable<PendingOpRow, "opId">;
  blobs!: EntityTable<BlobRow, "hash">;
  meta!: EntityTable<MetaRow, "key">;
}

export const db = new BinsDatabase("bins");

db.version(1).stores({
  bins: "id, updatedAt, status",
  entries: "id, binId, effectiveTime",
  locations: "id, sortOrder",
  pendingOps: "opId",
  blobs: "hash, status",
  meta: "key",
});

// v2: blobs become one row per rendition (thumb/display/original). Old rows
// held both full+thumb slots keyed by the display hash — carry them over as
// display-role rows (preserving pending uploads); old un-addressed thumb
// bytes are dropped (regenerable/refetchable).
db.version(2)
  .stores({
    bins: "id, updatedAt, status",
    entries: "id, binId, effectiveTime",
    locations: "id, sortOrder",
    pendingOps: "opId",
    blobs: "hash, status, role, lastAccessAt",
    meta: "key",
  })
  .upgrade((tx) =>
    tx
      .table("blobs")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        row.role = "display";
        row.bytes = row.full ?? row.thumb ?? null;
        row.lastAccessAt = Date.now();
        // undefined properties are dropped by IndexedDB's structured clone.
        row.full = undefined;
        row.thumb = undefined;
      }),
  );

// v3: category labels. New `labels` table + a multiEntry `*labelIds` index on
// bins so "show every box tagged X" is a single indexed query. Backfill
// labelIds=[] on existing bin rows so the index and reads are consistent
// before the next reducer pass rewrites them.
db.version(3)
  .stores({
    bins: "id, updatedAt, status, *labelIds",
    entries: "id, binId, effectiveTime",
    locations: "id, sortOrder",
    labels: "id, sortOrder",
    pendingOps: "opId",
    blobs: "hash, status, role, lastAccessAt",
    meta: "key",
  })
  .upgrade((tx) =>
    tx
      .table("bins")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        if (!Array.isArray(row.labelIds)) row.labelIds = [];
      }),
  );

// v4: entries gain `deletedClock` (delete/undelete is now LWW — see
// shared/reducer.ts). No index changes, so no `.stores()` — Dexie carries v3's
// schema forward. Rows deleted before undo shipped get null, matching the
// server's own un-backfilled rows: both sides then treat any later verdict as
// the winner, so the two replicas stay in step rather than one honoring a
// clock the other never learned.
db.version(4).upgrade((tx) =>
  tx
    .table("entries")
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (row.deletedClock === undefined) row.deletedClock = null;
    }),
);

/**
 * Structured locations. Backfill explicit nulls rather than leaving the fields
 * absent, so replica rows have the same shape as freshly-reduced ones — code
 * reading `bin.locationId` gets null, never undefined, whatever a device's
 * history is.
 */
db.version(5).upgrade(async (tx) => {
  await tx
    .table("bins")
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (row.locationId === undefined) row.locationId = null;
      if (row.slot === undefined) row.slot = null;
    });
  await tx
    .table("locations")
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (row.parentId === undefined) row.parentId = null;
      if (row.cols === undefined) row.cols = null;
      if (row.rows === undefined) row.rows = null;
    });
});

// v9: entries gain `deletedByDeviceId`/`deletedAt` — who deleted a thing, and
// when, shown in the Deleted section. Backfill explicit nulls (same shape as
// freshly-reduced rows); tombstones materialized before this stay null on
// this device, since a replica never re-applies old ops. Display-only, so
// that gap is cosmetic, not divergence.
db.version(9).upgrade((tx) =>
  tx
    .table("entries")
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (row.deletedByDeviceId === undefined) row.deletedByDeviceId = null;
      if (row.deletedAt === undefined) row.deletedAt = null;
    }),
);

// v13: entries gain the AI photo description (`entry.setAiItems`). No index
// changes — the words are searched through the MiniSearch index rebuilt in
// lib/search.ts, not by Dexie. Backfill explicit nulls so replica rows match
// freshly-reduced ones; null means "no model has looked at this photo", which
// is deliberately distinct from an empty array meaning "looked, saw nothing".
db.version(13).upgrade((tx) =>
  tx
    .table("entries")
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (row.aiItems === undefined) row.aiItems = null;
      if (row.aiModel === undefined) row.aiModel = null;
      if (row.aiPhotoHash === undefined) row.aiPhotoHash = null;
      if (row.aiItemsClock === undefined) row.aiItemsClock = null;
    }),
);

// v14: places gain a floor-plan position (`location.setLayout`) and spaces a
// floor plan (`location.setPlan`). No index changes — the map reads every
// place anyway. Backfill explicit nulls so replica rows match freshly-reduced
// ones.
db.version(14).upgrade((tx) =>
  tx
    .table("locations")
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (row.layout === undefined) row.layout = null;
      if (row.plan === undefined) row.plan = null;
    }),
);

// v15: a queue for reports written with no signal. A new table, nothing to
// backfill, and like errorQueue it is never part of reducer state.
db.version(15).stores({
  bins: "id, updatedAt, status, *labelIds, handle, lastSeenAt",
  entries: "id, binId, effectiveTime",
  locations: "id, sortOrder, code",
  labels: "id, sortOrder",
  boxSizes: "id, sortOrder",
  suggestions: "id, binId, status, [binId+status], createdAt",
  pendingOps: "opId",
  blobs: "hash, status, role, lastAccessAt",
  errorQueue: "++id, at",
  reportQueue: "id, at",
  meta: "key",
});

// v12: a shelf can carry the string printed on its own sticker, so scanning
// one files a box onto it. Indexed because put-away looks a place up by code
// on every shelf scan. `code` is stored as typed (case preserved) and matched
// case-insensitively, so the index is a starting point, not the match itself.
db.version(12)
  .stores({
    bins: "id, updatedAt, status, *labelIds, handle, lastSeenAt",
    entries: "id, binId, effectiveTime",
    locations: "id, sortOrder, code",
    labels: "id, sortOrder",
    boxSizes: "id, sortOrder",
    suggestions: "id, binId, status, [binId+status], createdAt",
    pendingOps: "opId",
    blobs: "hash, status, role, lastAccessAt",
    errorQueue: "++id, at",
    meta: "key",
  })
  .upgrade((tx) =>
    tx
      .table("locations")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        if (row.code === undefined) row.code = null;
      }),
  );

// v11: sticker codes and sightings. `lastSeenAt` is indexed so "not scanned
// since" is a range query rather than a scan. Backfill nulls as ever.
db.version(11)
  .stores({
    bins: "id, updatedAt, status, *labelIds, handle, lastSeenAt",
    entries: "id, binId, effectiveTime",
    locations: "id, sortOrder",
    labels: "id, sortOrder",
    boxSizes: "id, sortOrder",
    suggestions: "id, binId, status, [binId+status], createdAt",
    pendingOps: "opId",
    blobs: "hash, status, role, lastAccessAt",
    errorQueue: "++id, at",
    meta: "key",
  })
  .upgrade((tx) =>
    tx
      .table("bins")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        for (const key of [
          "stickerCode",
          "lastSeenAt",
          "lastSeenVia",
          "lastSeenCode",
        ]) {
          if (row[key] === undefined) row[key] = null;
        }
      }),
  );

// v10: box handles + the warehouse batch (fill level, description, art
// fields; a place's span; a size's icon). `handle` is indexed because the
// /b/<handle> route resolves it on every load. Backfill explicit nulls so
// replica rows keep the same shape as freshly-reduced ones (see v5).
db.version(10)
  .stores({
    bins: "id, updatedAt, status, *labelIds, handle",
    entries: "id, binId, effectiveTime",
    locations: "id, sortOrder",
    labels: "id, sortOrder",
    boxSizes: "id, sortOrder",
    suggestions: "id, binId, status, [binId+status], createdAt",
    pendingOps: "opId",
    blobs: "hash, status, role, lastAccessAt",
    errorQueue: "++id, at",
    meta: "key",
  })
  .upgrade(async (tx) => {
    await tx
      .table("bins")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        for (const key of [
          "handle",
          "fillLevel",
          "description",
          "artPrompt",
          "labelArtHash",
        ]) {
          if (row[key] === undefined) row[key] = null;
        }
      });
    await tx
      .table("locations")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        if (row.span === undefined) row.span = null;
      });
    await tx
      .table("boxSizes")
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        if (row.icon === undefined) row.icon = null;
      });
  });

// v8: a local queue for browser errors, so failures that happen with no
// signal still reach the server later. Not reducer state — never in the sync
// transaction lists.
db.version(8).stores({
  bins: "id, updatedAt, status, *labelIds",
  entries: "id, binId, effectiveTime",
  locations: "id, sortOrder",
  labels: "id, sortOrder",
  boxSizes: "id, sortOrder",
  suggestions: "id, binId, status, [binId+status], createdAt",
  pendingOps: "opId",
  blobs: "hash, status, role, lastAccessAt",
  errorQueue: "++id, at",
  meta: "key",
});

// v7: admin-defined box sizes. A fresh table, filled by the next pull —
// nothing to backfill, since a bin with no sizeId simply shows its legacy
// sizeClass text.
db.version(7).stores({
  bins: "id, updatedAt, status, *labelIds",
  entries: "id, binId, effectiveTime",
  locations: "id, sortOrder",
  labels: "id, sortOrder",
  boxSizes: "id, sortOrder",
  suggestions: "id, binId, status, [binId+status], createdAt",
  pendingOps: "opId",
  blobs: "hash, status, role, lastAccessAt",
  meta: "key",
});

// v6: suggested edits. `[binId+status]` serves the bin page's "waiting for an
// admin" line and `status` serves the admin queue's count, both without a
// table scan. Nothing to backfill — a fresh table, filled by the next pull.
db.version(6).stores({
  bins: "id, updatedAt, status, *labelIds",
  entries: "id, binId, effectiveTime",
  locations: "id, sortOrder",
  labels: "id, sortOrder",
  suggestions: "id, binId, status, [binId+status], createdAt",
  pendingOps: "opId",
  blobs: "hash, status, role, lastAccessAt",
  meta: "key",
});

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export const IDENTITY_KEY = "identity";
export const LAST_SEQ_KEY = "lastSeq";
/** True when the server 401'd this device's token — see lib/auth.ts. */
export const AUTH_DEAD_KEY = "authDead";
/**
 * True when the server refused this device with "passkey required": it is
 * off the deployment's network and holds no passkey session. Cleared by a
 * passkey sign-in or by a sync that succeeds (back on the network). See
 * components/RemoteSignIn.tsx.
 */
export const REMOTE_LOCKED_KEY = "remoteLocked";
/** One-time "add to home screen" nudge already shown. */
export const INSTALL_HINT_KEY = "installHintShown";
/** Verified group admin password, remembered on this device (see lib/admin.ts). */
export const ADMIN_PASSWORD_KEY = "adminPassword";
/** Group access code cached on devices that know it, for invite links (lib/invite.ts). */
export const ACCESS_CODE_KEY = "accessCode";
/**
 * This device does inventory WORK, not scanning — a laptop used for looking
 * through photos, categorising and verifying. Suppresses the camera entirely
 * and opens on the browse/search surface. Per device, not per deployment: the
 * same group has campers on phones scanning and campers on laptops sorting.
 */
export const NO_CAMERA_KEY = "noCamera";

/** One report, awaiting signal. */
export type QueuedReport = {
  /** Minted here, so a retried upload lands once. */
  id: string;
  text: string;
  route: string | null;
  buildSha: string | null;
  userAgent: string | null;
  context: Record<string, unknown>;
  screenshot: Blob | null;
  at: number;
};

/** Open reports this device is following: id → last status it announced. */
export const REPORTS_TRACKED_KEY = "reportsTracked";
/** Shake to report: "on", "off", or unset for the platform default. */
export const SHAKE_KEY = "shakeToReport";
/**
 * Set when the person turned ON the report tab at the edge of the screen.
 * Off by default (2026-12-13): on a phone it sat over shelf names and box
 * cells on every page. Shake and Settings › Report a problem stay. (The old
 * "reportTabHidden" key is ignored, so everyone starts from off.)
 */
export const REPORT_TAB_SHOWN_KEY = "reportTabShown";

/** One queued browser error, awaiting upload. */
export type QueuedError = {
  id?: number;
  kind: string;
  message: string;
  stack: string | null;
  route: string | null;
  buildSha: string | null;
  userAgent: string | null;
  at: number;
};

export async function getIdentity(): Promise<Identity | undefined> {
  return getMeta<Identity>(IDENTITY_KEY);
}

/** Wipe everything local — leave group / troubleshooting reset. */
export async function resetLocalData(): Promise<void> {
  await db.delete();
  window.location.href = "/";
}
