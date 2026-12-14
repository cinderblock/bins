/**
 * Which surface "/" shows on this device — see routes/home.tsx for why there
 * are three. Shared with the tab bar, which lights the matching tab at "/".
 */
import { useDeployment } from "./deployment";
import { useDeskMode } from "./deskMode";

export type HomeSurface = "scan" | "bins" | "shelves";

/** undefined while the deployment flags or the desk-mode flag still load. */
export function useHomeSurface(): HomeSurface | undefined {
  const deployment = useDeployment();
  const deskMode = useDeskMode();
  if (deployment === undefined || deskMode === undefined) return undefined;
  // Desk mode is a device saying "no camera here", so it overrides a
  // camera-first default — but not a shelves-first one, which is just as
  // sensible at a desk.
  if (deployment.homeView === "shelves") return "shelves";
  if (deskMode) return "bins";
  return deployment.homeView === "browse" ? "bins" : "scan";
}
