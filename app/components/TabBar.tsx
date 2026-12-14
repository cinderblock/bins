/**
 * The one way around the app: a labelled bar along the bottom of the
 * top-level screens. It replaced a scatter of unlabelled header icons and the
 * scanner's own row of buttons, whose labels clipped on a phone ("All box",
 * "Settinç") — every screen now reaches every other the same way, and nobody
 * has to decode a glyph to find the box list.
 *
 * Only on the top-level screens: a box page has its own action bar along the
 * bottom, and sub-pages (admin, print, new box) keep a back arrow.
 */
import { Text, UnstyledButton } from "@mantine/core";
import {
  IconBoxMultiple,
  IconLayoutGrid,
  IconQrcode,
  IconSearch,
  IconSettings,
} from "@tabler/icons-react";
import type { ComponentType } from "react";
import { Link, useLocation } from "react-router";
import { type HomeSurface, useHomeSurface } from "~/lib/home";
import { PAGE_MAXW } from "~/lib/ui";

const BAR_HEIGHT = 60;

/** Room to leave below a page's content (or a fixed layout's bottom edge). */
export const TAB_BAR_SPACE = `calc(${BAR_HEIGHT}px + env(safe-area-inset-bottom))`;

const TAB_PATHS = new Set([
  "/",
  "/scan",
  "/bins",
  "/search",
  "/shelves",
  "/settings",
]);

export function showsTabBar(pathname: string): boolean {
  return TAB_PATHS.has(pathname);
}

type Tab = {
  key: HomeSurface | "search" | "settings";
  label: string;
  to: string;
  state?: { focusSearch: true };
  Icon: ComponentType<{ size?: number; stroke?: number }>;
};

const TABS: Tab[] = [
  { key: "scan", label: "Scan", to: "/scan", Icon: IconQrcode },
  { key: "bins", label: "Boxes", to: "/bins", Icon: IconBoxMultiple },
  { key: "shelves", label: "Shelves", to: "/shelves", Icon: IconLayoutGrid },
  // The box list with its search field focused: search IS that list,
  // filtered, so it is a way in rather than a page of its own.
  {
    key: "search",
    label: "Search",
    to: "/bins",
    state: { focusSearch: true },
    Icon: IconSearch,
  },
  { key: "settings", label: "Settings", to: "/settings", Icon: IconSettings },
];

export function TabBar() {
  const { pathname, state } = useLocation();
  const home = useHomeSurface();
  // The box list reached through Search lights Search, not Boxes.
  const searching = Boolean(
    (state as { focusSearch?: boolean } | null)?.focusSearch,
  );
  const current =
    pathname === "/"
      ? home
      : searching && pathname === "/bins"
        ? "search"
        : pathname.slice(1);

  return (
    <nav
      aria-label="Main"
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 100,
        paddingBottom: "env(safe-area-inset-bottom)",
        background: "var(--mantine-color-body)",
        borderTop: "1px solid var(--mantine-color-default-border)",
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${TABS.length}, 1fr)`,
          height: BAR_HEIGHT,
          maxWidth: PAGE_MAXW,
          margin: "0 auto",
        }}
      >
        {TABS.map(({ key, label, to, state, Icon }) => {
          const active = key === current;
          return (
            <UnstyledButton
              key={key}
              component={Link}
              to={to}
              state={state}
              aria-current={active ? "page" : undefined}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
                minWidth: 0,
                color: active
                  ? "var(--mantine-primary-color-light-color)"
                  : "var(--mantine-color-dimmed)",
              }}
            >
              <Icon size={24} stroke={active ? 2.2 : 1.6} />
              <Text size="xs" fw={active ? 600 : 400} c="inherit">
                {label}
              </Text>
            </UnstyledButton>
          );
        })}
      </div>
    </nav>
  );
}
