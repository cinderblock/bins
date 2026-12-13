/**
 * Admin card: who may make new boxes. Opening it to everyone lets helpers
 * use "New box" (allocate one id, print its label, draw its art) without the
 * admin password; sticker sheets and every other admin action stay
 * admin-only. "Today" lapses at the end of this device's local day, so a day
 * of helpers needs no clean-up. Applies on tap — no separate save.
 */
import { Paper, SegmentedControl, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { apiJson } from "~/lib/api";

export type BoxMakingConfig = {
  boxMaking: "admins" | "everyone";
  boxMakingUntil: number | null;
};

type Choice = "admins" | "today" | "always";

function choiceOf(config: BoxMakingConfig, now: number): Choice {
  if (config.boxMaking !== "everyone") return "admins";
  if (config.boxMakingUntil === null) return "always";
  // A lapsed "today" is admins-only again; show it as such.
  return config.boxMakingUntil > now ? "today" : "admins";
}

/** The last millisecond of this device's local day. */
function endOfToday(): number {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function formatUntil(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function BoxMakingSwitch({
  adminPassword,
  config,
  onSaved,
}: {
  adminPassword: string;
  config: BoxMakingConfig;
  /** The server's answer, so the page's copy of the config stays current. */
  onSaved: (next: BoxMakingConfig) => void;
}) {
  const [busy, setBusy] = useState(false);
  const choice = choiceOf(config, Date.now());

  async function choose(next: Choice) {
    if (next === choice) return;
    setBusy(true);
    try {
      const res = await apiJson<{ config: BoxMakingConfig }>(
        "/api/admin/group",
        {
          method: "POST",
          body: JSON.stringify({
            adminPassword,
            boxMaking: next === "admins" ? "admins" : "everyone",
            boxMakingUntil: next === "today" ? endOfToday() : null,
          }),
        },
      );
      onSaved(res.config);
      notifications.show({
        message:
          next === "admins"
            ? "Only admins can make boxes now"
            : "Everyone can make boxes now",
        color: "green",
      });
    } catch (err) {
      notifications.show({
        message: err instanceof Error ? err.message : String(err),
        color: "red",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper p="md" radius="lg" withBorder>
      <Stack gap="sm">
        <Text fw={600}>Who can make boxes</Text>
        <SegmentedControl
          fullWidth
          disabled={busy}
          value={choice}
          onChange={(v) => void choose(v as Choice)}
          data={[
            { value: "admins", label: "Admins only" },
            { value: "today", label: "Everyone today" },
            { value: "always", label: "Everyone" },
          ]}
        />
        <Text size="xs" c="dimmed">
          {choice === "admins"
            ? "Members don't see “New box”. Turn this on for a day of helpers instead of sharing the admin password."
            : choice === "today"
              ? `Anyone in the group can start a new box and print its label until ${formatUntil(config.boxMakingUntil ?? 0)}. Sticker sheets and everything else here stay admin-only.`
              : "Anyone in the group can start a new box and print its label until you turn this off. Sticker sheets and everything else here stay admin-only."}
        </Text>
      </Stack>
    </Paper>
  );
}
