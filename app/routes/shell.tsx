/**
 * App shell: first-run gate (no identity → onboarding) + boots the sync
 * engine and geo beacon once identity exists. The only global chrome is the
 * tab bar on the top-level screens (components/TabBar); the scanner and bin
 * pages own their full-screen layouts.
 */
import { notifications } from "@mantine/notifications";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { FirstRun } from "~/components/FirstRun";
import { InstallHint } from "~/components/InstallHint";
import { Landing } from "~/components/Landing";
import { RemoteSignIn } from "~/components/RemoteSignIn";
import { ReportLauncher } from "~/components/ReportLauncher";
import { SyncBanner } from "~/components/SyncBanner";
import { showsTabBar, TAB_BAR_SPACE, TabBar } from "~/components/TabBar";
import { installUnsavedTracking } from "~/lib/appUpdate";
import { crumb, installBreadcrumbs } from "~/lib/breadcrumbs";
import { db, IDENTITY_KEY, type Identity, REMOTE_LOCKED_KEY } from "~/lib/db";
import { refreshDeployment, useDeployment } from "~/lib/deployment";
import { installErrorReporting } from "~/lib/errors";
import { binIdFromScan } from "~/lib/format";
import { startGeo } from "~/lib/geo";
import { watchBackend } from "~/lib/health";
import { lockPortrait } from "~/lib/orientation";
import { warnIfStorageTight } from "~/lib/storage";
// Imported for its side effect too: captures `beforeinstallprompt` early.
import "~/lib/install";
import { startSync } from "~/lib/sync";

export default function Shell() {
  const location = useLocation();
  // undefined = still loading, null = no identity yet.
  const identity = useLiveQuery(
    async () => ((await db.meta.get(IDENTITY_KEY))?.value as Identity) ?? null,
    [],
    undefined,
  );
  const deployment = useDeployment();
  // The server has refused this device for want of a passkey session (it is
  // off the network) — see lib/api.ts and components/RemoteSignIn.
  const remoteLocked = useLiveQuery(
    async () => (await db.meta.get(REMOTE_LOCKED_KEY))?.value === true,
    [],
    false,
  );

  useEffect(() => {
    if (identity) {
      startSync();
      void startGeo();
    }
  }, [identity]);

  // Notice when the server comes back without anyone tapping anything.
  useEffect(() => {
    watchBackend();
  }, []);

  // Refresh the deploy-time flags on EVERY boot, not just while signed out.
  // They decide which gate and which home surface render, and an already-
  // joined device would otherwise never learn that the operator changed one.
  // Cheap, unauthenticated, and a failure leaves the cached value alone.
  useEffect(() => {
    void refreshDeployment();
  }, []);

  // From the first keystroke: see lib/appUpdate.
  useEffect(() => {
    installUnsavedTracking();
    installBreadcrumbs();
  }, []);

  // Every page change, for the trail a report carries. Not the hash, which is
  // where a sticker's code lives.
  useEffect(() => {
    crumb("nav", location.pathname + location.search);
  }, [location.pathname, location.search]);

  // Bending down to scan a low box shouldn't reflow the page mid-scan.
  // Best effort — see lib/orientation.
  useEffect(() => {
    lockPortrait();
  }, []);

  // Before anything else: an error nobody records is an error nobody fixes.
  useEffect(() => {
    installErrorReporting();
  }, []);

  // Say it once on boot too, so a device that filled up overnight is flagged
  // before anyone tries to photograph anything.
  useEffect(() => {
    if (!identity) return;
    void warnIfStorageTight((message) =>
      notifications.show({ message, color: "orange", autoClose: 10000 }),
    );
  }, [identity]);

  if (identity === undefined || deployment === undefined) return null;
  if (identity === null) {
    // Off the network, on a deployment that lets passkey holders in from
    // there: the passkey sign-in is the whole gate. Before the sticker
    // branch, because a sticker join is refused from here too — and a
    // sign-in leaves the URL alone, so the box still opens afterwards.
    if (deployment.remote) return <RemoteSignIn />;
    // Landing unauthenticated on a sticker URL (`/{id}#{CODE}`) is the primary
    // (and only advertised) way in: the (id, code) pair joins with just a
    // name. Reuse the QR parser on the current location (any origin works —
    // it's discarded).
    const target = binIdFromScan(
      `https://local${location.pathname}${location.search}${location.hash}`,
    );
    if (target?.code != null) {
      return (
        <FirstRun
          sticker={{
            binId: target.binId,
            handle: target.handle,
            code: target.code,
          }}
        />
      );
    }
    // The two unauthenticated routes handle themselves: the unlinked /join
    // (access-code bootstrap/fallback) and first-boot /setup.
    if (location.pathname === "/join" || location.pathname === "/setup") {
      return <Outlet />;
    }
    // A server with no group yet has exactly one useful destination. This has
    // to come BEFORE the open-access branch: that branch offers a name-only
    // join card, and on a fresh database that join can only ever fail with
    // "not set up yet" — a dead end with no way to reach the wizard, because
    // the redirect used to live only in <Landing>, which open access skips.
    if (deployment.needsSetup) return <Navigate to="/setup" replace />;
    // Perimeter-protected deployment: reaching the app at all is the proof of
    // access, so ask for a name instead of showing a dead-end landing page.
    if (deployment.openAccess) return <FirstRun sticker={null} />;
    // Everything else: branded landing. A bare `/{id}` (a box URL typed or
    // shared without its sticker code) grants nothing by design, but it does
    // tell us WHICH box the visitor wanted — worth saying, instead of
    // dropping them on generic branding with no idea what went wrong.
    return <Landing binId={target?.binId ?? undefined} />;
  }
  // A joined device the server is refusing: the app would just show a stale
  // replica and a banner that never clears. Say what is going on instead.
  if (remoteLocked)
    return <RemoteSignIn locked groupName={identity.groupName} />;
  return (
    <>
      <SyncBanner />
      <InstallHint />
      <ReportLauncher />
      <Outlet />
      {showsTabBar(location.pathname) && (
        <>
          {/* So the end of a page can scroll clear of the bar. */}
          <div aria-hidden style={{ height: TAB_BAR_SPACE }} />
          <TabBar />
        </>
      )}
    </>
  );
}
