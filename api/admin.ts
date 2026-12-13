/**
 * Admin surface: group config (name, landing branding, code/password
 * rotation), sticker import for pre-existing printed labels, and device
 * management. Gated by the member's device token (which identifies the
 * group) PLUS the group's admin password on EVERY request — stateless, no
 * admin sessions to steal or expire.
 */
import { and, asc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { db, schema } from "../db/client.server";
import { DrizzleStateStore } from "../db/store.server";
import { type CanonicalOp, secretCodeSchema } from "../shared/ops";
import { applyOp } from "../shared/reducer";
import { captionPending, captionStatus } from "./ai/caption";
import { aiErrorResponse } from "./ai/handler";
import { allocateBins, allocateSchema } from "./allocate";
import {
  artCutSchema,
  artHistorySchema,
  artRemoveSchema,
  artRequestSchema,
  handleArt,
  handleArtCut,
  handleArtHistory,
  handleArtRemove,
  handleArtStatus,
} from "./art";
import { normalizeAccessCode } from "./auth";
import { boxMakingOpen } from "./boxMaking";
import { BUILD_SHA } from "./build";
import { publicOrigin } from "./config";
import {
  type Ctx,
  error,
  json,
  serializedTransaction,
  sha256Hex,
} from "./context";
import { handleErrorClear, handleErrorList } from "./errors";
import { handleLabelPreview, handleLabelPrint, labelSchema } from "./label";
import {
  handlePasskeyList,
  handlePasskeyRegisterOptions,
  handlePasskeyRegisterVerify,
  handlePasskeyRemove,
} from "./passkeys";
import { handleSubscribe } from "./push";
import { handleAdminReportList, handleAdminReportUpdate } from "./reports";

type GroupRow = typeof schema.group.$inferSelect;

/**
 * Optional, because a device unlocked by passkey sends none (the client
 * still fills the field with a sentinel, which is ignored — see
 * requireAdmin). Present and non-empty, it is checked as it always was.
 */
const withPassword = z.object({
  adminPassword: z.string().max(200).optional(),
});

const patchSchema = withPassword.extend({
  name: z.string().min(1).max(100).optional(),
  /** Empty string resets to the derived default (stored as null). */
  landingTitle: z.string().max(200).optional(),
  landingSubtitle: z.string().max(200).optional(),
  newAccessCode: z.string().min(4).max(200).optional(),
  newAdminPassword: z.string().min(4).max(200).optional(),
  /** How this group sorts things; empty string clears it (stored as null). */
  sortingNotes: z.string().max(4000).optional(),
  /** Who may make boxes; see group.boxMaking. */
  boxMaking: z.enum(["admins", "everyone"]).optional(),
  /** Epoch ms when "everyone" lapses; null = until turned off. */
  boxMakingUntil: z.number().int().positive().nullable().optional(),
});

const importSchema = withPassword.extend({
  bins: z
    .array(
      z.object({
        id: z.number().int().positive().max(999_999_999),
        code: secretCodeSchema,
      }),
    )
    .min(1)
    .max(1000),
});

const dimension = z.number().int().positive().max(100_000).nullish();
const boxSizeSchema = withPassword.extend({
  /** Omitted = create; supplied = edit that definition in place. */
  sizeId: z.string().uuid().optional(),
  name: z.string().min(1).max(100),
  lengthMm: dimension,
  widthMm: dimension,
  heightMm: dimension,
  sortOrder: z.number().int().optional(),
  icon: z.string().max(40).nullish(),
});
const boxSizeArchiveSchema = withPassword.extend({
  sizeId: z.string().uuid(),
  archived: z.boolean(),
});

const revokeSchema = withPassword.extend({ deviceId: z.string().uuid() });

const binStatusSchema = withPassword.extend({
  binId: z.number().int().positive(),
});

/** A CORS origin like "https://app.example.com" (scheme + host, no path), or *. */
const originSchema = z
  .string()
  .trim()
  .max(200)
  .refine(
    (o) => o === "*" || /^https?:\/\/[^/]+$/.test(o),
    "origin must be scheme://host or *",
  );

const createIntegrationSchema = withPassword.extend({
  label: z.string().min(1).max(100),
  scope: z.enum(["read", "write"]),
  allowedOrigins: z.array(originSchema).max(20).optional(),
});

const revokeIntegrationSchema = withPassword.extend({
  integrationId: z.string().uuid(),
});

const resolveSuggestionSchema = withPassword.extend({
  suggestionId: z.string().uuid(),
  accepted: z.boolean(),
});

/**
 * Mint an opaque integration token `bins_<prefix>_<secret>`. The prefix is
 * stored plaintext so the admin UI can identify a token it otherwise only ever
 * sees the hash of; the secret is what authenticates. Shown to the operator
 * exactly once, at creation.
 */
function newIntegrationToken(): { token: string; prefix: string } {
  const prefix = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const secret = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  return { token: `bins_${prefix}_${secret}`, prefix };
}

/** Public view of an integration row (never includes the token or its hash). */
function integrationView(row: typeof schema.device.$inferSelect) {
  return {
    id: row.id,
    label: row.displayName,
    scope: row.scope,
    tokenPrefix: row.tokenPrefix,
    allowedOrigins: row.allowedOrigins ?? [],
    lastSeenAt: row.lastSeenAt?.getTime() ?? null,
    createdAt: row.createdAt.getTime(),
  };
}

/** Returns the caller's group when the admin password checks out. */
export async function requireAdmin(
  ctx: Ctx,
  body: unknown,
): Promise<GroupRow | Response> {
  const group = await db.query.group.findFirst({
    where: eq(schema.group.id, ctx.groupId),
  });
  if (!group) return error(403, "no such group");
  // A device that unlocked with a passkey is admin until that runs out or
  // it locks — no password on the wire at all. The sentinel the client
  // sends in that state is never compared to anything.
  if (ctx.adminUntil !== null && ctx.adminUntil > Date.now()) return group;
  const parsed = withPassword.safeParse(body);
  if (!parsed.success || !parsed.data.adminPassword)
    return error(400, "admin password required");
  if (!group.adminPasswordHash) {
    return error(403, "admin access is not configured for this group");
  }
  if (sha256Hex(parsed.data.adminPassword) !== group.adminPasswordHash) {
    return error(403, "wrong admin password");
  }
  return group;
}

/**
 * The endpoints that making ONE new box needs — what the label studio at
 * /new calls. They keep their /api/admin paths (no skew for cached clients)
 * but admit any member while the group's box making is open.
 */
const BOX_MAKER_PATHS = new Set([
  "/api/admin/bins/allocate",
  "/api/admin/bins/label",
  "/api/admin/bins/label/preview",
  "/api/admin/bins/art",
  "/api/admin/bins/art/history",
  "/api/admin/bins/art/remove",
  "/api/admin/bins/art/cut",
  "/api/admin/art/status",
]);

/**
 * Admin, or any member while box making is open. Returns whether the caller
 * proved admin, because sticker-sheet allocation (count > 1) stays admin-only.
 */
async function requireBoxMaker(
  ctx: Ctx,
  body: unknown,
): Promise<{ group: GroupRow; admin: boolean } | Response> {
  const asAdmin = await requireAdmin(ctx, body);
  if (!(asAdmin instanceof Response)) return { group: asAdmin, admin: true };
  const group = await db.query.group.findFirst({
    where: eq(schema.group.id, ctx.groupId),
  });
  if (group && boxMakingOpen(group)) return { group, admin: false };
  // Closed: exactly the admin gate's answer, as before the switch existed.
  return asAdmin;
}

function configOf(group: GroupRow) {
  return {
    name: group.name,
    landingTitle: group.landingTitle,
    landingSubtitle: group.landingSubtitle,
    // Shown to an unlocked admin so the code never has to be remembered. Null
    // for groups predating the plaintext column — rotate once to populate it.
    accessCode: group.accessCode,
    // Feeds the AI assistant's prompt (api/ai/ask.ts) — the one thing it
    // cannot infer from the label and location vocabularies.
    sortingNotes: group.sortingNotes,
    // The raw setting, so the admin form shows a lapsed "everyone until X"
    // as lapsed rather than pretending it was never set.
    boxMaking: group.boxMaking,
    boxMakingUntil: group.boxMakingUntil?.getTime() ?? null,
  };
}

/**
 * Server-author a bin status op (retire/restore). Same shape as allocation:
 * the op is written to the log and applied to the materialized store, then
 * reaches every replica through normal pull. The client triggers a sync after
 * the call so the admin's own device converges promptly.
 */
async function authorBinStatusOp(
  ctx: Ctx,
  binId: number,
  type: "bin.retire" | "bin.restore" | "bin.delete",
): Promise<void> {
  await serializedTransaction(async () => {
    const store = new DrizzleStateStore(ctx.groupId);
    const now = Date.now();
    const op: CanonicalOp = {
      opId: uuidv7(),
      type,
      binId,
      payload: {},
      clientTime: now,
      geo: null,
      seq: null,
      deviceId: null,
      effectiveTime: now,
    };
    const inserted = await db
      .insert(schema.op)
      .values({
        opId: op.opId,
        groupId: ctx.groupId,
        binId,
        deviceId: null,
        type,
        payload: {},
        clientTime: now,
        effectiveTime: now,
        serverTime: new Date(now),
      })
      .returning({ seq: schema.op.seq });
    op.seq = inserted[0]?.seq ?? null;
    await applyOp(store, op);
  });
}

/**
 * Server-author a box-size op. Sizes are a curated vocabulary — the ops are
 * written here rather than pushed by a client, the same way allocation and
 * retire/restore are, so a member can pick a size but never invent one.
 */
async function authorBoxSizeOp(
  ctx: Ctx,
  type: "boxSize.upsert" | "boxSize.archive",
  payload: Record<string, unknown>,
): Promise<void> {
  await serializedTransaction(async () => {
    const store = new DrizzleStateStore(ctx.groupId);
    const now = Date.now();
    const op = {
      opId: uuidv7(),
      type,
      binId: null,
      payload,
      clientTime: now,
      geo: null,
      seq: null as number | null,
      deviceId: null,
      effectiveTime: now,
    } as unknown as CanonicalOp;
    const inserted = await db
      .insert(schema.op)
      .values({
        opId: op.opId,
        groupId: ctx.groupId,
        binId: null,
        deviceId: null,
        type,
        payload,
        clientTime: now,
        effectiveTime: now,
        serverTime: new Date(now),
      })
      .returning({ seq: schema.op.seq });
    op.seq = inserted[0]?.seq ?? null;
    await applyOp(store, op);
  });
}

/**
 * Author the server-side half of a suggestion decision: the verdict op
 * always, plus — on accept — an ordinary bin.setFields carrying the proposed
 * values. Two ops, one transaction, one seq range: a replica can never see the
 * box change without the decision that caused it, or vice versa.
 *
 * The field change is a SEPARATE op on purpose. It competes on the same LWW
 * clocks as any other edit, so approving a week-old suggestion doesn't silently
 * clobber a newer name someone set in the meantime — it just loses the clock
 * comparison, exactly like two people editing at once.
 */
async function authorSuggestionResolution(
  ctx: Ctx,
  suggestion: typeof schema.suggestion.$inferSelect,
  accepted: boolean,
): Promise<void> {
  await serializedTransaction(async () => {
    const store = new DrizzleStateStore(ctx.groupId);
    const now = Date.now();
    const write = async (op: CanonicalOp & { binId: number }) => {
      const inserted = await db
        .insert(schema.op)
        .values({
          opId: op.opId,
          groupId: ctx.groupId,
          binId: op.binId,
          deviceId: null,
          type: op.type,
          payload: op.payload,
          clientTime: now,
          effectiveTime: now,
          serverTime: new Date(now),
        })
        .returning({ seq: schema.op.seq });
      op.seq = inserted[0]?.seq ?? null;
      await applyOp(store, op);
    };

    await write({
      opId: uuidv7(),
      type: "suggestion.resolve",
      binId: suggestion.binId,
      payload: { suggestionId: suggestion.id, accepted },
      clientTime: now,
      geo: null,
      seq: null,
      deviceId: null,
      effectiveTime: now,
    });

    if (!accepted) return;
    await write({
      opId: uuidv7(),
      type: "bin.setFields",
      binId: suggestion.binId,
      payload: suggestion.fields,
      clientTime: now,
      geo: null,
      seq: null,
      deviceId: null,
      effectiveTime: now,
    });
  });
}

/**
 * The box-making endpoints (BOX_MAKER_PATHS), already authorized as admin or
 * as a member of a group whose box making is open.
 */
async function handleBoxMaking(
  req: Request,
  ctx: Ctx,
  path: string,
  body: unknown,
  admin: boolean,
): Promise<Response> {
  if (
    path === "/api/admin/bins/label" ||
    path === "/api/admin/bins/label/preview"
  ) {
    const parsed = labelSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid label request");
    // The QR origin comes from config, not the request — see publicOrigin.
    const origin = publicOrigin(new URL(req.url).origin);
    return path.endsWith("/preview")
      ? handleLabelPreview(ctx, parsed.data, origin)
      : handleLabelPrint(ctx, parsed.data, origin);
  }

  if (path === "/api/admin/bins/art") {
    const parsed = artRequestSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid art request");
    return handleArt(ctx, parsed.data);
  }
  if (path === "/api/admin/bins/art/history") {
    const parsed = artHistorySchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid history request");
    return handleArtHistory(ctx, parsed.data);
  }
  if (path === "/api/admin/bins/art/remove") {
    const parsed = artRemoveSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid remove request");
    return handleArtRemove(ctx, parsed.data);
  }
  if (path === "/api/admin/bins/art/cut") {
    const parsed = artCutSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid darkness request");
    return handleArtCut(ctx, parsed.data);
  }
  if (path === "/api/admin/art/status") return handleArtStatus();

  if (path === "/api/admin/bins/allocate") {
    const parsed = allocateSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid allocate request");
    // A sticker sheet is provisioning, not making a box: admin-only.
    if (!admin && parsed.data.count !== 1)
      return error(403, "allocating more than one box needs admin");
    const bins = await allocateBins(ctx, parsed.data.count);
    return json({ bins });
  }

  return error(404, "no such admin endpoint");
}

export async function handleAdmin(
  req: Request,
  ctx: Ctx,
  path: string,
): Promise<Response> {
  const body: unknown = await req.json().catch(() => null);
  if (BOX_MAKER_PATHS.has(path)) {
    const maker = await requireBoxMaker(ctx, body);
    if (maker instanceof Response) return maker;
    return handleBoxMaking(req, ctx, path, body, maker.admin);
  }
  const group = await requireAdmin(ctx, body);
  if (group instanceof Response) return group;

  // Unlock check; returns the RAW config (nulls, not derived defaults) so
  // the admin form can prefill and show defaults as placeholders.
  if (path === "/api/admin/verify") return json({ config: configOf(group) });

  // Passkeys: registering one is minting a new way in, so it sits behind
  // admin like everything here; using one is a member-side ceremony
  // (/api/passkey/*, api/router.ts).
  if (path === "/api/admin/passkeys") return handlePasskeyList(group);
  if (path === "/api/admin/passkeys/register/options")
    return handlePasskeyRegisterOptions(req, ctx, group);
  if (path === "/api/admin/passkeys/register/verify")
    return handlePasskeyRegisterVerify(req, ctx, group, body);
  if (path === "/api/admin/passkeys/remove")
    return handlePasskeyRemove(group, body);

  if (path === "/api/admin/group") {
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid config");
    const p = parsed.data;
    const updates: Partial<GroupRow> = {};
    if (p.name !== undefined) updates.name = p.name.trim();
    if (p.landingTitle !== undefined)
      updates.landingTitle = p.landingTitle.trim() || null;
    if (p.landingSubtitle !== undefined)
      updates.landingSubtitle = p.landingSubtitle.trim() || null;
    if (p.newAccessCode !== undefined) {
      updates.accessCodeHash = sha256Hex(normalizeAccessCode(p.newAccessCode));
      updates.accessCode = p.newAccessCode.trim();
    }
    if (p.newAdminPassword !== undefined)
      updates.adminPasswordHash = sha256Hex(p.newAdminPassword);
    if (p.sortingNotes !== undefined)
      updates.sortingNotes = p.sortingNotes.trim() || null;
    if (p.boxMaking !== undefined) updates.boxMaking = p.boxMaking;
    if (p.boxMakingUntil !== undefined)
      updates.boxMakingUntil =
        p.boxMakingUntil === null ? null : new Date(p.boxMakingUntil);
    if (Object.keys(updates).length > 0) {
      await db
        .update(schema.group)
        .set(updates)
        .where(eq(schema.group.id, group.id));
    }
    return json({ config: configOf({ ...group, ...updates }) });
  }

  // Describing photos spends money per photo, so the admin surface shows the
  // backlog and the estimated bill before anything is spent, and the run is
  // batched so "how much" stays answerable between batches.
  if (path === "/api/admin/ai/captions") {
    return json(await captionStatus(ctx.groupId));
  }
  if (path === "/api/admin/ai/captions/run") {
    try {
      return json(await captionPending(ctx.groupId));
    } catch (err) {
      return aiErrorResponse(err);
    }
  }

  if (
    path === "/api/admin/bins/retire" ||
    path === "/api/admin/bins/restore" ||
    path === "/api/admin/bins/delete"
  ) {
    const parsed = binStatusSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid bin status request");
    // Group-scoped: an admin must never flip a bin outside their group.
    const existing = await db.query.bin.findFirst({
      where: and(
        eq(schema.bin.id, parsed.data.binId),
        eq(schema.bin.groupId, ctx.groupId),
      ),
      columns: { id: true, status: true },
    });
    if (!existing) return error(404, "no such bin");
    // Deleting goes through retiring, deliberately. Retire is the reversible
    // step that says "the contents are gone"; delete is the one that takes
    // the record out of the app. Making the destructive one reachable only
    // from the reversible one means it can't be the first thing a misaimed
    // tap does.
    if (path.endsWith("delete") && existing.status !== "retired") {
      return error(409, "retire the box first, then delete it");
    }
    await authorBinStatusOp(
      ctx,
      parsed.data.binId,
      path.endsWith("retire")
        ? "bin.retire"
        : path.endsWith("delete")
          ? "bin.delete"
          : "bin.restore",
    );
    return json({ ok: true });
  }

  if (path === "/api/admin/bins/import") {
    const parsed = importSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid import");
    const result = await serializedTransaction(async () => {
      const store = new DrizzleStateStore(ctx.groupId);
      const skipped: { id: number; reason: string }[] = [];
      let imported = 0;
      const seen = new Set<number>();
      const now = Date.now();
      for (const bin of parsed.data.bins) {
        // The short-id sequence is GLOBAL across groups — check unscoped.
        if (
          seen.has(bin.id) ||
          (await db.query.bin.findFirst({
            where: eq(schema.bin.id, bin.id),
            columns: { id: true },
          }))
        ) {
          skipped.push({ id: bin.id, reason: "id already exists" });
          continue;
        }
        seen.add(bin.id);
        const op: CanonicalOp = {
          opId: uuidv7(),
          type: "bin.allocate",
          binId: bin.id,
          payload: { code: bin.code },
          clientTime: now,
          geo: null,
          seq: null,
          deviceId: null,
          effectiveTime: now,
        };
        const inserted = await db
          .insert(schema.op)
          .values({
            opId: op.opId,
            groupId: ctx.groupId,
            binId: bin.id,
            deviceId: null,
            type: op.type,
            payload: op.payload,
            clientTime: now,
            effectiveTime: now,
            serverTime: new Date(now),
          })
          .returning({ seq: schema.op.seq });
        op.seq = inserted[0]?.seq ?? null;
        await applyOp(store, op);
        imported++;
      }
      return { imported, skipped };
    });
    return json(result);
  }

  // Turning notifications ON proves you know the admin password — that IS the
  // admin identity here (there are no admin accounts). Turning them off needs
  // only your own token: /api/push/unsubscribe.
  if (path === "/api/admin/push/subscribe") {
    return handleSubscribe(
      ctx,
      (body as { subscription?: unknown })?.subscription,
    );
  }

  if (path === "/api/admin/suggestions") {
    // The review queue: pending first (oldest first — a suggestion that has
    // been waiting longest is the one to deal with), then recent decisions so
    // an admin can see what they just did and what a co-admin decided.
    const rows = await db.query.suggestion.findMany({
      where: eq(schema.suggestion.groupId, ctx.groupId),
      orderBy: [asc(schema.suggestion.createdAt)],
      limit: 500,
    });
    const bins = await db.query.bin.findMany({
      where: eq(schema.bin.groupId, ctx.groupId),
      columns: {
        id: true,
        handle: true,
        name: true,
        sizeClass: true,
        externalLabel: true,
        description: true,
      },
    });
    const binById = new Map(bins.map((b) => [b.id, b]));
    return json({
      suggestions: rows.map((row) => ({
        id: row.id,
        binId: row.binId,
        deviceId: row.deviceId,
        fields: row.fields,
        note: row.note,
        status: row.status,
        createdAt: row.createdAt,
        resolvedAt: row.resolvedAt,
        // The CURRENT values, so the UI can render before → after without
        // needing its own replica to be in sync with the server.
        current: binById.get(row.binId) ?? null,
      })),
    });
  }

  if (path === "/api/admin/suggestions/resolve") {
    const parsed = resolveSuggestionSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid resolve request");
    // Group-scoped: an admin must never decide another group's suggestion.
    const row = await db.query.suggestion.findFirst({
      where: and(
        eq(schema.suggestion.id, parsed.data.suggestionId),
        eq(schema.suggestion.groupId, ctx.groupId),
      ),
    });
    if (!row) return error(404, "no such suggestion");
    // Already decided (a co-admin got there first, or a double tap) — say so
    // rather than authoring a second verdict op for the same suggestion.
    if (row.status !== "pending") return error(409, `already ${row.status}`);
    await authorSuggestionResolution(ctx, row, parsed.data.accepted);
    return json({ ok: true });
  }

  if (path === "/api/admin/sizes") {
    const sizes = await db.query.boxSize.findMany({
      where: eq(schema.boxSize.groupId, ctx.groupId),
      orderBy: [asc(schema.boxSize.sortOrder), asc(schema.boxSize.name)],
    });
    return json({ sizes });
  }

  if (path === "/api/admin/sizes/upsert") {
    const parsed = boxSizeSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid size");
    const p = parsed.data;
    // Appending? Put it after everything that exists, so a new size doesn't
    // silently land first just because 0 is the default.
    let sortOrder = p.sortOrder;
    if (sortOrder === undefined) {
      const existing = await db.query.boxSize.findMany({
        where: eq(schema.boxSize.groupId, ctx.groupId),
        columns: { sortOrder: true },
      });
      sortOrder =
        existing.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
    }
    const sizeId = p.sizeId ?? crypto.randomUUID();
    await authorBoxSizeOp(ctx, "boxSize.upsert", {
      sizeId,
      name: p.name.trim(),
      lengthMm: p.lengthMm ?? null,
      widthMm: p.widthMm ?? null,
      heightMm: p.heightMm ?? null,
      sortOrder,
      icon: p.icon ?? null,
    });
    return json({ sizeId });
  }

  if (path === "/api/admin/sizes/archive") {
    const parsed = boxSizeArchiveSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid archive request");
    const existing = await db.query.boxSize.findFirst({
      where: and(
        eq(schema.boxSize.id, parsed.data.sizeId),
        eq(schema.boxSize.groupId, ctx.groupId),
      ),
      columns: { id: true },
    });
    if (!existing) return error(404, "no such size");
    await authorBoxSizeOp(ctx, "boxSize.archive", {
      sizeId: parsed.data.sizeId,
      archived: parsed.data.archived,
    });
    return json({ ok: true });
  }

  if (path === "/api/admin/errors") return await handleErrorList(ctx);
  if (path === "/api/admin/errors/clear") return await handleErrorClear(ctx);
  if (path === "/api/admin/reports") return await handleAdminReportList(ctx);
  if (path === "/api/admin/reports/update")
    return await handleAdminReportUpdate(ctx, body);

  if (path === "/api/admin/devices") {
    // Human devices only — integrations have their own section below.
    const devices = await db.query.device.findMany({
      where: and(
        eq(schema.device.groupId, ctx.groupId),
        eq(schema.device.kind, "member"),
      ),
      columns: {
        id: true,
        displayName: true,
        lastSeenAt: true,
        buildSha: true,
      },
    });
    return json({
      // `serverBuild` is what the app SHOULD be running; each device reports
      // what it IS running. Without the comparison there is no way to see a
      // fleet sitting on old code, which is exactly how that went unnoticed.
      serverBuild: BUILD_SHA,
      devices: devices.map((d) => ({
        ...d,
        lastSeenAt: d.lastSeenAt?.getTime() ?? null,
        self: d.id === ctx.deviceId,
      })),
    });
  }

  if (path === "/api/admin/devices/revoke") {
    const parsed = revokeSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid revoke");
    // Group-scoped: an admin must never reach another group's devices.
    await db
      .delete(schema.device)
      .where(
        and(
          eq(schema.device.id, parsed.data.deviceId),
          eq(schema.device.groupId, ctx.groupId),
        ),
      );
    return json({ ok: true });
  }

  if (path === "/api/admin/integrations") {
    const rows = await db.query.device.findMany({
      where: and(
        eq(schema.device.groupId, ctx.groupId),
        eq(schema.device.kind, "integration"),
      ),
    });
    return json({ integrations: rows.map(integrationView) });
  }

  if (path === "/api/admin/integrations/create") {
    const parsed = createIntegrationSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid integration");
    const { label, scope, allowedOrigins } = parsed.data;
    // A wildcard CORS origin is only defensible for a read-only token.
    if (allowedOrigins?.includes("*") && scope !== "read") {
      return error(400, "wildcard origin allowed only for read scope");
    }
    const { token, prefix } = newIntegrationToken();
    const id = uuidv7();
    await db.insert(schema.device).values({
      id,
      groupId: ctx.groupId,
      displayName: label.trim(),
      tokenHash: sha256Hex(token),
      kind: "integration",
      scope,
      allowedOrigins: allowedOrigins ?? null,
      tokenPrefix: prefix,
    });
    const row = await db.query.device.findFirst({
      where: eq(schema.device.id, id),
    });
    // The raw token is returned exactly once; only its hash is stored.
    return json({ token, integration: row ? integrationView(row) : null });
  }

  if (path === "/api/admin/integrations/revoke") {
    const parsed = revokeIntegrationSchema.safeParse(body);
    if (!parsed.success) return error(400, "invalid revoke");
    // Group-scoped AND kind-scoped: never delete a person's device here.
    await db
      .delete(schema.device)
      .where(
        and(
          eq(schema.device.id, parsed.data.integrationId),
          eq(schema.device.groupId, ctx.groupId),
          eq(schema.device.kind, "integration"),
        ),
      );
    return json({ ok: true });
  }

  return error(404, "no such admin endpoint");
}
