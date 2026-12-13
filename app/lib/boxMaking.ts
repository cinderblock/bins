/**
 * Whether this device may make a new box: always with admin unlocked, and
 * for any member while an admin has opened box making to everyone (see
 * api/boxMaking.ts). The studio's endpoints still sit under /api/admin and
 * still take an `adminPassword` field; a member sends an empty one and the
 * server admits them on the group's switch instead.
 */
import { useEffect, useState } from "react";
import { useAdminPassword } from "./admin";
import { apiJson } from "./api";

export type BoxMakingState = {
  open: boolean;
  /** Epoch ms when it lapses back to admins-only; null = until turned off. */
  until: number | null;
};

/** The group's switch as the server sees it; null offline or on error. */
export async function fetchBoxMaking(): Promise<BoxMakingState | null> {
  try {
    const me = await apiJson<{ boxMaking?: BoxMakingState }>("/api/auth/me");
    return me.boxMaking ?? null;
  } catch {
    // Offline: making a box needs the server for its id anyway, so "not
    // now" is the honest answer.
    return null;
  }
}

/**
 * The group's switch, refreshed on mount and whenever the app comes back to
 * the foreground, so an admin opening it up reaches helpers' phones without
 * a reload. Also flips closed on its own at the moment it lapses.
 */
export function useBoxMakingOpen(): boolean | undefined {
  // undefined until the first answer, so /new doesn't flash "needs admin".
  const [state, setState] = useState<BoxMakingState | null | undefined>(
    undefined,
  );
  const [, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      fetchBoxMaking().then((next) => {
        if (live) setState(next);
      });
    };
    refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Re-render at the lapse moment. setTimeout caps at ~24.8 days; anything
  // longer is caught by the next foreground refresh instead.
  const until = state?.open ? state.until : null;
  useEffect(() => {
    if (until === null) return;
    const wait = until - Date.now();
    if (wait <= 0 || wait > 2_147_483_647) return;
    const timer = setTimeout(() => setTick((t) => t + 1), wait);
    return () => clearTimeout(timer);
  }, [until]);

  if (state === undefined) return undefined;
  if (!state?.open) return false;
  return state.until === null || state.until > Date.now();
}

/**
 * What to hand the label studio: the admin credential when admin is
 * unlocked, "" for a member while box making is open, null when this device
 * can't make boxes, undefined while still loading.
 */
export function useBoxMaker():
  | { credential: string; admin: boolean }
  | null
  | undefined {
  const adminPassword = useAdminPassword();
  const open = useBoxMakingOpen();
  if (adminPassword === undefined) return undefined;
  if (typeof adminPassword === "string")
    return { credential: adminPassword, admin: true };
  if (open === undefined) return undefined;
  return open ? { credential: "", admin: false } : null;
}
