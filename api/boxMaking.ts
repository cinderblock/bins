/**
 * Who may make a new box right now. The switch lives on the group row
 * (group.boxMaking / boxMakingUntil); admins can always make boxes, and
 * members can while an admin has opened it up and it hasn't lapsed.
 */
import type { schema } from "../db/client.server";

type GroupRow = typeof schema.group.$inferSelect;

/** Whether this group currently lets every member make boxes. */
export function boxMakingOpen(group: GroupRow, now = Date.now()): boolean {
  if (group.boxMaking !== "everyone") return false;
  return group.boxMakingUntil === null || group.boxMakingUntil.getTime() > now;
}

/** The member-visible view of the switch (GET /api/auth/me, admin config). */
export function boxMakingView(group: GroupRow) {
  const open = boxMakingOpen(group);
  return {
    open,
    until: open ? (group.boxMakingUntil?.getTime() ?? null) : null,
  };
}
