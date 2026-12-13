/**
 * Join + identity endpoints. No accounts: proving membership — the group
 * access code, or a valid (binId, code) pair off a sticker — with a display
 * name mints a device row and a long-lived opaque bearer token (returned
 * once, stored hashed). Revocation = delete the device row.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/client.server";
import { normalizeSecretCode, secretCodeSchema } from "../shared/ops";
import { boxMakingView } from "./boxMaking";
import { isOpenAccess, openJoinAllowed } from "./config";
import { type Ctx, error, json, sha256Hex } from "./context";

const displayName = z.string().min(1).max(100);
const deviceId = z.string().uuid();

const joinSchema = z.object({
  accessCode: z.string().min(1).max(200),
  displayName,
  deviceId,
});

const joinByAdminSchema = z.object({
  adminPassword: z.string().min(1).max(200),
  displayName,
  deviceId,
});

/**
 * A sticker names its box by number (`/123#CODE`) or, on deployments that
 * keep numbers internal, by opaque handle (`/b/<uuid>#CODE`). Either works
 * here; the code is what proves anything.
 */
const joinByBinSchema = z
  .object({
    binId: z.number().int().positive().optional(),
    handle: z.string().uuid().optional(),
    code: secretCodeSchema,
    displayName,
    deviceId,
  })
  .refine((v) => v.binId !== undefined || v.handle !== undefined, {
    message: "binId or handle required",
  });

const joinOpenSchema = z.object({ displayName, deviceId });

export function normalizeAccessCode(code: string): string {
  return code.trim().toLowerCase();
}

/** What a joined device stores: its bearer and who it is. */
export type MintedIdentity = {
  token: string;
  deviceId: string;
  groupId: string;
  groupName: string;
  displayName: string;
};

/**
 * Create the device row + bearer token. Null when the id is already taken:
 * a stale/duplicated deviceId must not let anyone adopt another device's
 * identity — the client just regenerates a uuid and retries.
 */
export async function createDevice(
  group: { id: string; name: string },
  displayName: string,
  deviceId: string,
  extra: { adminUntil?: Date } = {},
): Promise<MintedIdentity | null> {
  const existing = await db.query.device.findFirst({
    where: eq(schema.device.id, deviceId),
  });
  if (existing) return null;

  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.insert(schema.device).values({
    id: deviceId,
    groupId: group.id,
    displayName,
    tokenHash: sha256Hex(token),
    ...(extra.adminUntil ? { adminUntil: extra.adminUntil } : {}),
  });

  return {
    token,
    deviceId,
    groupId: group.id,
    groupName: group.name,
    displayName,
  };
}

/** Mint the device row + bearer token — the shared tail of every join path. */
export async function mintDevice(
  group: { id: string; name: string },
  displayName: string,
  deviceId: string,
): Promise<Response> {
  const identity = await createDevice(group, displayName, deviceId);
  if (!identity) return error(409, "device id already registered");
  return json(identity);
}

export async function handleJoin(req: Request): Promise<Response> {
  const parsed = joinSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid join request");
  const { accessCode, displayName, deviceId } = parsed.data;

  const group = await db.query.group.findFirst({
    where: eq(
      schema.group.accessCodeHash,
      sha256Hex(normalizeAccessCode(accessCode)),
    ),
  });
  if (!group) return error(403, "unknown access code");

  return mintDevice(group, displayName, deviceId);
}

/**
 * Join with the ADMIN password instead of the access code.
 *
 * Reported by an operator who went to /admin on a new device and was asked for
 * a group access code they didn't have: every admin endpoint needs a member
 * token AND the admin password, so knowing the more privileged secret still
 * left them locked out behind the less privileged one. That's backwards.
 *
 * No privilege escalation: the admin password already authorises everything
 * the access code does and much more, so accepting it here grants nothing new.
 * The password identifies the group, so this works on a multi-group deploy.
 */
export async function handleJoinByAdmin(req: Request): Promise<Response> {
  const parsed = joinByAdminSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) return error(400, "invalid join request");
  const { adminPassword, displayName, deviceId } = parsed.data;

  const group = await db.query.group.findFirst({
    where: eq(schema.group.adminPasswordHash, sha256Hex(adminPassword)),
  });
  if (!group) return error(403, "wrong admin password");

  return mintDevice(group, displayName, deviceId);
}

/**
 * Join by sticker: a valid (binId, code) pair seen once = proof of physical
 * access to the group's stuff. Works for ANY bin status — a fresh unclaimed
 * sticker is as good as a claimed one. Bare bin ids grant nothing.
 */
export async function handleJoinByBin(req: Request): Promise<Response> {
  const parsed = joinByBinSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid join request");
  const { binId, handle, code, displayName, deviceId } = parsed.data;

  // Short IDs (and handles) are globally unique across groups; the bin
  // resolves the group.
  const bin = await db.query.bin.findFirst({
    where:
      binId !== undefined
        ? eq(schema.bin.id, binId)
        : eq(schema.bin.handle, (handle as string).toLowerCase()),
    columns: { groupId: true, secretCode: true },
  });
  if (
    !bin?.secretCode ||
    normalizeSecretCode(bin.secretCode) !== normalizeSecretCode(code)
  ) {
    // One error for both unknown-bin and wrong-code: don't leak which ids exist.
    return error(403, "unknown bin or code");
  }

  const group = await db.query.group.findFirst({
    where: eq(schema.group.id, bin.groupId),
  });
  if (!group) return error(403, "unknown bin or code");

  return mintDevice(group, displayName, deviceId);
}

/**
 * Join with nothing but a name. Only exists when the deployment declares
 * itself perimeter-protected (OPEN_ACCESS) — otherwise it 404s, so a closed
 * deployment doesn't even advertise the route.
 *
 * Single-group only: with no access code and no sticker there is nothing in
 * the request that could select between groups, and silently picking one
 * would put a member (and their ops) in the wrong tenant.
 */
export async function handleJoinOpen(req: Request): Promise<Response> {
  if (!isOpenAccess()) return error(404, "no such endpoint");
  if (!openJoinAllowed(req)) return error(403, "not on a trusted network");

  const parsed = joinOpenSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid join request");
  const { displayName, deviceId } = parsed.data;

  // NOT 409: the client treats that as a device-id collision and retries with
  // a fresh uuid, which would never help here.
  const groups = await db.query.group.findMany({
    columns: { id: true, name: true },
  });
  if (groups.length === 0) return error(503, "not set up yet");
  const group = groups[0];
  if (groups.length > 1 || !group)
    return error(503, "open join needs exactly one group");

  return mintDevice(group, displayName, deviceId);
}

export async function handleMe(req: Request, ctx: Ctx): Promise<Response> {
  if (req.method === "GET") {
    const group = await db.query.group.findFirst({
      where: eq(schema.group.id, ctx.groupId),
    });
    return json({
      deviceId: ctx.deviceId,
      displayName: ctx.displayName,
      group: { id: ctx.groupId, name: group?.name ?? "" },
      // Whether this member may make a new box right now (an admin opened
      // it up); admins can regardless. See api/boxMaking.ts.
      boxMaking: group ? boxMakingView(group) : { open: false, until: null },
    });
  }
  // PATCH — rename this device's author label.
  const parsed = z
    .object({ displayName: z.string().min(1).max(100) })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid rename");
  await db
    .update(schema.device)
    .set({ displayName: parsed.data.displayName })
    .where(eq(schema.device.id, ctx.deviceId));
  return json({ ok: true });
}

export async function handleDevices(ctx: Ctx): Promise<Response> {
  const rows = await db.query.device.findMany({
    where: eq(schema.device.groupId, ctx.groupId),
    columns: { id: true, displayName: true },
  });
  return json({ devices: rows });
}
