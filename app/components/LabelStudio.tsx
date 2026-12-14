/**
 * The label-first way to set up a box.
 *
 * Modelled on a label generator, because that is what making a box actually
 * is: decide what the sticker will say (title, subtext), what it will show
 * (a line drawing, guided by a sentence and a few reference pictures), see
 * it as you type, and print. The rest — size, categories, how full — sits
 * on the same screen so a box is described once, at the desk, while it is
 * open in front of you.
 *
 * Generating never blocks: every tap is another candidate, side by side,
 * and the one you tap is the one the box keeps. The chosen picture lives on
 * the box (labelArtHash), so a reprint months from now is free and identical.
 *
 * A NEW box does not exist until it has to: `/new` opens the studio with no
 * box at all, and the first thing that needs one — a drawing, a print, a
 * save — allocates it. Walking away from an untouched studio costs nothing.
 * `edit` revisits an existing box from its Label button.
 *
 * Every request to the server (drawing, preview, print) carries what THIS
 * FORM says — title, subtext, chosen drawing — rather than relying on the
 * box row having synced first. The sync engine is asynchronous by design and
 * a request that raced it once drew a picture of "a storage box".
 */
import {
  ActionIcon,
  Badge,
  Button,
  Divider,
  FileButton,
  Group,
  Image,
  Loader,
  Paper,
  SegmentedControl,
  Slider,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { BinFields } from "@shared/ops";
import type { BinState } from "@shared/reducer";
import {
  IconClipboard,
  IconMapPin,
  IconPhotoUp,
  IconPrinter,
  IconSparkles,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { FillLevelInput } from "~/components/FillLevel";
import { LabelChips } from "~/components/LabelChips";
import { LabelPreview } from "~/components/LabelPreview";
import { LabelPrintSheet } from "~/components/LabelSheet.print";
import { type LocationChoice, LocationSheet } from "~/components/LocationSheet";
import { NeedsServer, useServerDown } from "~/components/NeedsServer";
import { PhotoImg } from "~/components/PhotoImg";
import { SizePicker } from "~/components/SizePicker";
import { WeightInput } from "~/components/WeightInput";
import {
  claimBin,
  setBinFields,
  setBinLabel,
  setBinLocation,
} from "~/lib/actions";
import { apiJson } from "~/lib/api";
import { type BoxRef, boxPath, useBoxNumbersInternal } from "~/lib/boxRef";
import { useBoxSizes } from "~/lib/boxSizes";
import { useDeployment } from "~/lib/deployment";
import {
  type ArtReference,
  type ArtStatus,
  cutLabelDrawing,
  type DarknessRange,
  fetchArtStatus,
  fetchLabelDrawings,
  formatUsd,
  generateLabelArt,
  type LabelDrawing,
  makeReference,
  previewCut,
  removeLabelDrawing,
} from "~/lib/labelArt";
import { describeBinLocationLong, usePlaceMap } from "~/lib/places";
import { syncNow } from "~/lib/sync";

type Candidate = {
  id: string;
  status: "pending" | "done" | "failed";
  hash: string | null;
  dataUrl: string | null;
  error: string | null;
  model: string;
  /** Words painted out of the drawing; null = the check didn't run. */
  textRemoved: number | null;
  /** Which "3 variations" direction made it; null = a plain Generate. */
  variantLabel: string | null;
  /**
   * The box's history row (api/art.ts), once the server has made it. Null
   * while pending or failed: those exist only in this session.
   */
  drawingId: string | null;
  /** The drawing before the cut, which the darkness slider re-cuts. */
  sourceHash: string | null;
  /** Where black starts in `hash`; the slider's position. */
  threshold: number | null;
};

/** A history row as a tile: finished, from the server, any session. */
function candidateOf(drawing: LabelDrawing): Candidate {
  return {
    id: drawing.id,
    status: "done",
    hash: drawing.hash,
    // Shown from the blob cache by hash (PhotoImg), not carried inline.
    dataUrl: null,
    error: null,
    model: drawing.model,
    textRemoved: drawing.textRemoved,
    variantLabel: drawing.variantLabel,
    drawingId: drawing.id,
    sourceHash: drawing.sourceHash,
    threshold: drawing.threshold,
  };
}

/** The little a studio needs to know about its box once it has one. */
type BoxIdentity = BoxRef & {
  secretCode: string | null;
  stickerCode: string | null;
};

const MAX_REFERENCES = 5;

/** The subtext as printed: trimmed lines, blanks dropped, at most four. */
export function subtextLines(description: string): string[] {
  return description
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4);
}

export function LabelStudio({
  bin,
  mode,
  adminPassword,
  admin = true,
  onDone,
}: {
  /** The box, or null for a box that will be allocated on first need. */
  bin: BinState | null;
  mode: "new" | "edit";
  /**
   * Sent with every studio request. "" for a member making a box while the
   * group has box making open (lib/boxMaking.ts) — the server admits them on
   * that switch instead.
   */
  adminPassword: string;
  /** False for such a member: admin-only extras (new sizes) stay hidden. */
  admin?: boolean;
  /** Called with the box (allocated by then, unless nothing was ever saved). */
  onDone: (box: BoxRef | null) => void;
}) {
  const sizes = useBoxSizes();
  const deployment = useDeployment();
  const numbersInternal = useBoxNumbersInternal();

  // --- what the box says ---------------------------------------------------
  const [name, setName] = useState(bin?.name ?? "");
  const [description, setDescription] = useState(bin?.description ?? "");
  const [sizeId, setSizeId] = useState<string | null>(bin?.sizeId ?? null);
  const [labels, setLabels] = useState<Set<string>>(
    new Set(bin?.labelIds ?? []),
  );
  const [fillLevel, setFillLevel] = useState<number | null>(
    bin?.fillLevel ?? null,
  );
  const [weightGrams, setWeightGrams] = useState<number | null>(
    bin?.weightGrams ?? null,
  );
  // Where a NEW box will live, written on save. Someone making a box is
  // usually standing where it goes; the box page has its own picker after.
  const [where, setWhere] = useState<LocationChoice | null>(null);
  const [whereOpen, setWhereOpen] = useState(false);
  const placeById = usePlaceMap();
  const whereFields =
    where && "locationId" in where
      ? { locationId: where.locationId, slot: where.slot, locationName: null }
      : { locationId: null, slot: null, locationName: where?.name ?? null };

  // --- what it shows -------------------------------------------------------
  const [artPrompt, setArtPrompt] = useState(bin?.artPrompt ?? "");
  const [references, setReferences] = useState<ArtReference[]>([]);
  const [art, setArt] = useState<ArtStatus | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [chosenHash, setChosenHash] = useState<string | null>(
    bin?.labelArtHash ?? null,
  );
  const [chosenUrl, setChosenUrl] = useState<string | null>(null);
  // The darkness slider: the server's range, and while a finger is on it,
  // the cut being shown (computed here, from the source, per step).
  const [darknessRange, setDarknessRange] = useState<DarknessRange | null>(
    null,
  );
  const [liveDarkness, setLiveDarkness] = useState<number | null>(null);
  const [liveArtUrl, setLiveArtUrl] = useState<string | null>(null);
  const [cutting, setCutting] = useState(false);

  const serverDown = useServerDown();
  const [saving, setSaving] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);

  // The box this studio is editing. Null until allocated (the `/new` case);
  // a ref as well as state because flush() runs inside async handlers that
  // must see the identity the moment it exists, not on the next render.
  const [box, setBox] = useState<BoxIdentity | null>(
    bin
      ? {
          id: bin.id,
          handle: bin.handle,
          secretCode: bin.secretCode,
          stickerCode: bin.stickerCode,
        }
      : null,
  );
  const boxRef = useRef<BoxIdentity | null>(box);
  // In `new` mode the first save is the claim; after that, ordinary edits.
  const claimedRef = useRef(mode === "edit" || bin?.status === "active");
  // What was last written, so a flush only sends what changed since.
  const writtenRef = useRef<BinFields>({
    name: bin?.name ?? null,
    description: bin?.description ?? null,
    sizeId: bin?.sizeId ?? null,
    fillLevel: bin?.fillLevel ?? null,
    weightGrams: bin?.weightGrams ?? null,
    artPrompt: bin?.artPrompt ?? null,
    labelArtHash: bin?.labelArtHash ?? null,
  });
  const writtenLabelsRef = useRef<Set<string>>(new Set(bin?.labelIds ?? []));
  const writtenWhereRef = useRef<LocationChoice | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchArtStatus(adminPassword)
      .then((status) => {
        if (cancelled) return;
        setArt(status);
        setModel((m) => m ?? status.defaultModel);
      })
      .catch(() => {
        if (!cancelled) setArt(null);
      });
    return () => {
      cancelled = true;
    };
  }, [adminPassword]);

  // The box's earlier drawings, from any device and session, as tiles
  // before this session's. A new box has none until its first drawing.
  const boxId = box?.id ?? null;
  useEffect(() => {
    if (boxId === null) return;
    let cancelled = false;
    fetchLabelDrawings(adminPassword, boxId)
      .then(({ drawings, thresholds }) => {
        if (cancelled) return;
        setDarknessRange(thresholds);
        setCandidates((prev) => {
          const have = new Set(prev.map((c) => c.drawingId));
          const earlier = drawings
            .filter((d) => !have.has(d.id))
            .reverse()
            .map(candidateOf);
          return [...earlier, ...prev];
        });
      })
      .catch(() => {
        // Not fatal: the studio still makes drawings without its history.
      });
    return () => {
      cancelled = true;
    };
  }, [adminPassword, boxId]);

  // The chosen picture, for the live preview: from this session's
  // candidates when it was just made, else from the local blob cache.
  useEffect(() => {
    if (!chosenHash) {
      setChosenUrl(null);
      return;
    }
    const fresh = candidates.find((c) => c.hash === chosenHash)?.dataUrl;
    if (fresh) {
      setChosenUrl(fresh);
      return;
    }
    let revoked: string | null = null;
    let cancelled = false;
    void import("~/lib/photos").then(({ getPhotoBlob }) =>
      getPhotoBlob(chosenHash, "display").then((blob) => {
        if (cancelled || !blob) return;
        revoked = URL.createObjectURL(blob);
        setChosenUrl(revoked);
      }),
    );
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [chosenHash, candidates]);

  function currentFields(): BinFields {
    return {
      name: name.trim() || null,
      description: description.trim() || null,
      sizeId,
      fillLevel,
      weightGrams,
      artPrompt: artPrompt.trim() || null,
      labelArtHash: chosenHash,
    };
  }

  /**
   * The box, allocating one if this studio has none yet. Concurrent callers
   * share one allocation: two quick taps on Generate, or "3 variations",
   * must not each allocate a box of their own.
   */
  const allocatingRef = useRef<Promise<BoxIdentity> | null>(null);
  function ensureBox(): Promise<BoxIdentity> {
    if (boxRef.current) return Promise.resolve(boxRef.current);
    if (!allocatingRef.current) {
      allocatingRef.current = allocateBox().finally(() => {
        allocatingRef.current = null;
      });
    }
    return allocatingRef.current;
  }

  async function allocateBox(): Promise<BoxIdentity> {
    const response = await apiJson<{
      bins: { id: number; handle: string | null; code: string | null }[];
    }>("/api/admin/bins/allocate", {
      method: "POST",
      body: JSON.stringify({ adminPassword, count: 1 }),
    });
    const created = response.bins[0];
    if (!created) throw new Error("server allocated nothing");
    const identity: BoxIdentity = {
      id: created.id,
      handle: created.handle,
      secretCode: created.code,
      stickerCode: null,
    };
    boxRef.current = identity;
    setBox(identity);
    return identity;
  }

  /**
   * Write everything that changed, allocating the box first if it doesn't
   * exist. The first write of a new box is its claim; every later write is a
   * setFields carrying only changed keys, so a field left alone can never
   * clobber another device's newer value. Returns once the server has it.
   *
   * One at a time: two overlapping flushes would both see the box unclaimed
   * and both claim it, or both diff against the same "last written".
   */
  const flushChainRef = useRef<Promise<unknown>>(Promise.resolve());
  function flush(): Promise<BoxIdentity> {
    const next = flushChainRef.current.then(flushNow, flushNow);
    flushChainRef.current = next.catch(() => {});
    return next;
  }

  async function flushNow(): Promise<BoxIdentity> {
    const target = await ensureBox();
    const next = currentFields();
    if (!claimedRef.current) {
      await claimBin(target.id, next);
      claimedRef.current = true;
      writtenRef.current = next;
      for (const id of labels) await setBinLabel(target.id, id, true);
      writtenLabelsRef.current = new Set(labels);
    } else {
      const changed: BinFields = {};
      for (const key of Object.keys(next) as (keyof BinFields)[]) {
        if (next[key] !== writtenRef.current[key]) {
          // biome-ignore lint/suspicious/noExplicitAny: same key both sides
          (changed as any)[key] = next[key];
        }
      }
      if (Object.keys(changed).length > 0) {
        await setBinFields(target.id, changed);
        writtenRef.current = { ...writtenRef.current, ...changed };
      }
      for (const id of labels)
        if (!writtenLabelsRef.current.has(id))
          await setBinLabel(target.id, id, true);
      for (const id of writtenLabelsRef.current)
        if (!labels.has(id)) await setBinLabel(target.id, id, false);
      writtenLabelsRef.current = new Set(labels);
    }
    if (where && where !== writtenWhereRef.current) {
      await setBinLocation(
        target.id,
        "locationId" in where
          ? { locationId: where.locationId, slot: where.slot }
          : where.name,
      );
      writtenWhereRef.current = where;
    }
    await syncNow();
    return target;
  }

  function toggleLabel(labelId: string, present: boolean) {
    setLabels((prev) => {
      const next = new Set(prev);
      if (present) next.add(labelId);
      else next.delete(labelId);
      return next;
    });
  }

  async function addReferences(files: File[]) {
    const room = MAX_REFERENCES - references.length;
    const picked = files.slice(0, Math.max(0, room));
    const made: ArtReference[] = [];
    for (const file of picked) {
      try {
        made.push(await makeReference(file));
      } catch {
        notifications.show({
          message: `Couldn't read ${file.name}`,
          color: "red",
        });
      }
    }
    setReferences((prev) => [...prev, ...made].slice(0, MAX_REFERENCES));
  }

  // Paste a picture anywhere on the studio to make it a reference, as the
  // label generator does. Only when the clipboard holds an image: a text
  // paste into the title or subtext must reach the field untouched. Through
  // a ref so the listener, registered once, always sees the current count.
  const addReferencesRef = useRef(addReferences);
  addReferencesRef.current = addReferences;
  const artOn = art?.available === true;
  useEffect(() => {
    if (!artOn) return;
    function onPaste(event: ClipboardEvent) {
      // `items`, not `files`: an image copied from a web page arrives only
      // as an item in some browsers.
      const images = Array.from(event.clipboardData?.items ?? [])
        .filter(
          (item) => item.kind === "file" && item.type.startsWith("image/"),
        )
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (images.length === 0) return;
      event.preventDefault();
      void addReferencesRef.current(images);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [artOn]);

  /**
   * The Paste button: a phone has no keyboard shortcut and nowhere to
   * long-press that isn't a text field. Reading the clipboard needs the
   * browser's permission prompt (Safari shows its own Paste bubble), so
   * this only runs from a tap.
   */
  async function pasteReferences() {
    try {
      const items = await navigator.clipboard.read();
      const images: File[] = [];
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        images.push(new File([blob], "pasted", { type }));
      }
      if (images.length === 0) {
        notifications.show({ message: "No picture on the clipboard" });
        return;
      }
      await addReferences(images);
    } catch {
      notifications.show({
        message:
          "Couldn't read the clipboard. Allow it when asked, or use Add pictures.",
        color: "red",
      });
    }
  }

  /**
   * Take a candidate off the strip, and out of the box's history on every
   * device. If it was the label's, the label has none until another is
   * tapped. Optimistic: on failure it comes back with a note.
   */
  function removeCandidate(candidate: Candidate) {
    setCandidates((prev) => prev.filter((c) => c.id !== candidate.id));
    if (candidate.hash && candidate.hash === chosenHash) setChosenHash(null);
    if (!candidate.drawingId) return;
    removeLabelDrawing(adminPassword, candidate.drawingId).catch((err) => {
      setCandidates((prev) => [candidate, ...prev]);
      notifications.show({
        message: `Couldn't remove that drawing: ${err instanceof Error ? err.message : String(err)}`,
        color: "red",
      });
    });
  }

  // The darkness slider belongs to the label's drawing, when it has a
  // source to re-cut (drawings made before sources were kept have none).
  const chosen = candidates.find(
    (c) => c.hash !== null && c.hash === chosenHash && c.sourceHash !== null,
  );

  /** Follow the finger: cut the source here, no server round trip. */
  const previewRunRef = useRef(0);
  function previewDarkness(threshold: number) {
    setLiveDarkness(threshold);
    if (!chosen?.sourceHash) return;
    const run = ++previewRunRef.current;
    previewCut(chosen.sourceHash, threshold)
      .then((url) => {
        // Only the latest step paints; earlier ones finish late on slow
        // devices and would flicker the preview backwards.
        if (run === previewRunRef.current) setLiveArtUrl(url);
      })
      .catch(() => {});
  }

  /**
   * Let go: the server re-cuts the source and stores the result, so the
   * label still points at exactly what prints. Free: no model is called.
   *
   * One cut in flight at a time, and only the newest wish waits behind it:
   * keyboard nudges commit on every press, and a second drag can end
   * before the first cut returns. The slider stays live throughout, and
   * the preview keeps following it until the queue is empty.
   */
  const wantedDarknessRef = useRef<number | null>(null);
  const cuttingRef = useRef(false);
  async function commitDarkness(threshold: number) {
    const target = chosen;
    if (!target?.drawingId) return;
    wantedDarknessRef.current = threshold;
    if (cuttingRef.current) return;
    cuttingRef.current = true;
    setCutting(true);
    try {
      while (wantedDarknessRef.current !== null) {
        const want = wantedDarknessRef.current;
        wantedDarknessRef.current = null;
        const cut = await cutLabelDrawing(
          adminPassword,
          target.drawingId,
          want,
        );
        setCandidates((prev) =>
          prev.map((c) =>
            c.id === target.id
              ? {
                  ...c,
                  hash: cut.hash,
                  dataUrl: cut.dataUrl,
                  threshold: cut.threshold,
                }
              : c,
          ),
        );
        setChosenHash(cut.hash);
      }
    } catch (err) {
      wantedDarknessRef.current = null;
      notifications.show({
        message: `Couldn't change the darkness: ${err instanceof Error ? err.message : String(err)}`,
        color: "red",
      });
    } finally {
      cuttingRef.current = false;
      previewRunRef.current++;
      setLiveDarkness(null);
      setLiveArtUrl(null);
      setCutting(false);
    }
  }

  /**
   * Another candidate. Never disabled while one is in flight: each tap is a
   * separate job with its own nonce, so the results are different pictures
   * and the person picks. The request carries the title, subtext and
   * instructions as typed right now.
   */
  async function generate(variant?: { id: string; label: string }) {
    if (!name.trim()) {
      notifications.show({ message: "Give the box a title first" });
      return;
    }
    const id = crypto.randomUUID();
    const chosenModel = model ?? art?.defaultModel ?? "";
    setCandidates((prev) => [
      ...prev,
      {
        id,
        status: "pending",
        hash: null,
        dataUrl: null,
        error: null,
        model: chosenModel,
        textRemoved: null,
        variantLabel: variant?.label ?? null,
        drawingId: null,
        sourceHash: null,
        threshold: null,
      },
    ]);
    try {
      const target = await flush();
      const result = await generateLabelArt(adminPassword, target.id, {
        title: name.trim(),
        lines: subtextLines(description),
        model: chosenModel,
        instructions: artPrompt.trim() || null,
        references,
        nonce: id,
        variant: variant?.id,
      });
      setCandidates((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                status: "done",
                hash: result.hash,
                dataUrl: result.dataUrl,
                textRemoved: result.textRemoved,
                drawingId: result.id,
                sourceHash: result.sourceHash,
                threshold: result.threshold,
              }
            : c,
        ),
      );
      setArt((prev) =>
        prev
          ? { ...prev, spentUsd: result.spentUsd, budgetUsd: result.budgetUsd }
          : prev,
      );
      // The first picture becomes the label's picture without a further tap;
      // a later one replaces it only when tapped.
      setChosenHash((current) => current ?? result.hash);
    } catch (err) {
      setCandidates((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                status: "failed",
                error: err instanceof Error ? err.message : String(err),
              }
            : c,
        ),
      );
    }
  }

  /**
   * Three pictures at once, each asked a different way (ArtStatus.variants),
   * so they differ in kind rather than by luck. Safe to fire together:
   * ensureBox and flush each run once however many callers overlap.
   */
  function generateVariations() {
    for (const variant of art?.variants ?? []) void generate(variant);
  }

  async function save(then: "done" | "print") {
    setSaving(true);
    try {
      const target = await flush();
      if (then === "print") {
        setPrintOpen(true);
      } else {
        notifications.show({
          message: mode === "new" ? "Box set up" : "Saved",
          color: "green",
        });
        onDone(target);
      }
    } catch (err) {
      notifications.show({
        message: err instanceof Error ? err.message : String(err),
        color: "red",
      });
    } finally {
      setSaving(false);
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  // The fragment: the secret on closed deployments, else the current
  // sticker code (a print mints a new one, so the printed QR differs from
  // this sketch by exactly that — the exact render is the print sheet's).
  const fragment = box?.secretCode ?? box?.stickerCode ?? null;
  const previewUrl = box
    ? (fragment
        ? `${origin}${boxPath(box, numbersInternal)}#${fragment}`
        : `${origin}${boxPath(box, numbersInternal)}`
      ).toUpperCase()
    : null;
  const lines = subtextLines(description);
  const canPrint = deployment?.labelPrinting === true;
  const modelInfo = art?.models.find((m) => m.id === model);
  const pending = candidates.filter((c) => c.status === "pending").length;

  return (
    <Stack gap="md">
      <TextInput
        label="Title"
        description={
          art?.available === false
            ? "Large text at the top of the label."
            : "Large text at the top — it also tells the drawing what to draw."
        }
        placeholder="e.g. USB cables"
        size="lg"
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        autoFocus={mode === "new"}
      />
      <Textarea
        label="Subtext"
        description="A few short lines under the title."
        placeholder={"e.g. USB-A to USB-C\nData cables\nVarious lengths"}
        autosize
        minRows={2}
        maxRows={4}
        value={description}
        onChange={(e) => setDescription(e.currentTarget.value)}
      />

      <NeedsServer what="Drawings and printing" />

      <Stack gap={4} align="center">
        <LabelPreview
          title={name}
          lines={lines}
          url={previewUrl}
          artUrl={liveArtUrl ?? chosenUrl}
          drawings={art?.available !== false}
        />
        {/* The box's drawing persists across visits, so it needs a way off
            that doesn't depend on this session's candidates. Shown even with
            drawings turned off: a box can keep a picture from before. */}
        {chosen && darknessRange && (
          <Stack gap={2} w="100%" maw={360}>
            <Group justify="space-between">
              <Text size="xs" fw={500}>
                Darkness
              </Text>
              {cutting && <Loader size={12} />}
            </Group>
            {/* A 1-bit label has no grey, so this moves where black starts:
                lighter frees dark fills, darker keeps faint lines. */}
            <Slider
              min={darknessRange.min}
              max={darknessRange.max}
              step={4}
              value={liveDarkness ?? chosen.threshold ?? darknessRange.default}
              onChange={previewDarkness}
              onChangeEnd={(value) => void commitDarkness(value)}
              disabled={serverDown}
              marks={[
                { value: darknessRange.min, label: "Lighter" },
                { value: darknessRange.default },
                { value: darknessRange.max, label: "Darker" },
              ]}
              label={null}
              mb="md"
            />
          </Stack>
        )}
        {chosenHash && (
          <Button
            variant="subtle"
            color="gray"
            size="xs"
            leftSection={<IconTrash size={14} />}
            onClick={() => setChosenHash(null)}
          >
            Remove the drawing from this label
          </Button>
        )}
      </Stack>

      {art?.available ? (
        <Paper p="sm" radius="md" withBorder>
          <Stack gap="xs">
            <Group justify="space-between">
              <Text fw={600} size="sm">
                Line drawing
              </Text>
              {art.budgetUsd != null ? (
                <Text size="xs" c="dimmed">
                  {formatUsd(Math.max(0, art.budgetUsd - art.spentUsd))} left
                  this month
                </Text>
              ) : (
                <Text size="xs" c="dimmed">
                  {formatUsd(art.spentUsd)} spent this month
                </Text>
              )}
            </Group>
            <Textarea
              label="Extra instructions (optional)"
              placeholder="e.g. show different connector types, include a coiled cable"
              autosize
              minRows={1}
              maxRows={3}
              value={artPrompt}
              onChange={(e) => setArtPrompt(e.currentTarget.value)}
            />
            <div>
              <Text size="sm" fw={500} mb={4}>
                Reference pictures (optional)
              </Text>
              <Group gap="xs">
                {references.map((ref, i) => (
                  <div
                    key={ref.data.slice(0, 32)}
                    style={{ position: "relative" }}
                  >
                    <Image
                      src={ref.previewUrl}
                      alt={`Reference ${i + 1}`}
                      w={56}
                      h={56}
                      radius="sm"
                      fit="cover"
                    />
                    <ActionIcon
                      size="xs"
                      radius="xl"
                      variant="filled"
                      color="gray"
                      aria-label="Remove reference"
                      style={{ position: "absolute", top: -6, right: -6 }}
                      onClick={() =>
                        setReferences((prev) => prev.filter((_, j) => j !== i))
                      }
                    >
                      <IconX size={12} />
                    </ActionIcon>
                  </div>
                ))}
                {references.length < MAX_REFERENCES && (
                  <>
                    <FileButton
                      onChange={(files) => void addReferences(files)}
                      accept="image/*"
                      multiple
                    >
                      {(props) => (
                        <Button
                          {...props}
                          variant="default"
                          size="sm"
                          leftSection={<IconPhotoUp size={16} />}
                        >
                          Add pictures
                        </Button>
                      )}
                    </FileButton>
                    {typeof navigator !== "undefined" &&
                      typeof navigator.clipboard?.read === "function" && (
                        <Button
                          variant="default"
                          size="sm"
                          leftSection={<IconClipboard size={16} />}
                          onClick={() => void pasteReferences()}
                        >
                          Paste
                        </Button>
                      )}
                  </>
                )}
              </Group>
              <Text size="xs" c="dimmed" mt={4}>
                Style hints for the drawing, not stored on the box. You can also
                paste a picture anywhere here.
              </Text>
            </div>
            <Group justify="space-between" align="flex-end">
              <div>
                <Text size="xs" c="dimmed" mb={2}>
                  Model
                </Text>
                <SegmentedControl
                  size="xs"
                  value={model ?? art.defaultModel}
                  onChange={setModel}
                  data={art.models.map((m) => ({
                    value: m.id,
                    label: `${m.label} · ${formatUsd(m.usd)}`,
                  }))}
                />
              </div>
              <Button
                leftSection={<IconSparkles size={16} />}
                rightSection={
                  modelInfo ? (
                    <Badge size="xs" variant="light" color="gray">
                      {formatUsd(modelInfo.usd)}
                    </Badge>
                  ) : undefined
                }
                onClick={() => void generate()}
                disabled={!name.trim() || serverDown}
              >
                {candidates.length === 0 ? "Generate" : "Another one"}
              </Button>
            </Group>
            {art.variants.length > 0 && (
              <Button
                variant="light"
                leftSection={<IconSparkles size={16} />}
                rightSection={
                  modelInfo ? (
                    <Badge size="xs" variant="light" color="gray">
                      {formatUsd(modelInfo.usd * art.variants.length)}
                    </Badge>
                  ) : undefined
                }
                onClick={generateVariations}
                disabled={!name.trim() || serverDown}
              >
                {art.variants.length} variations:{" "}
                {art.variants.map((v) => v.label.toLowerCase()).join(", ")}
              </Button>
            )}
            {pending > 0 && (
              <Text size="xs" c="dimmed">
                {pending} drawing{pending === 1 ? "" : "s"} on the way…
              </Text>
            )}
            {candidates.length > 0 && (
              <Group gap="xs" align="flex-start">
                {candidates.map((c) => (
                  <Stack key={c.id} gap={2} w={96}>
                    <div style={{ position: "relative" }}>
                      <UnstyledButton
                        disabled={c.status !== "done"}
                        onClick={() => c.hash && setChosenHash(c.hash)}
                        aria-label={
                          c.status === "done"
                            ? "Use this drawing"
                            : c.status === "failed"
                              ? `Failed: ${c.error}`
                              : "Drawing in progress"
                        }
                        style={{
                          width: 96,
                          height: 72,
                          borderRadius: 6,
                          background: "#fff",
                          display: "grid",
                          placeItems: "center",
                          overflow: "hidden",
                          border: `2px solid ${
                            c.hash && c.hash === chosenHash
                              ? "var(--mantine-primary-color-filled)"
                              : "var(--mantine-color-default-border)"
                          }`,
                        }}
                      >
                        {c.status === "pending" && <Loader size="sm" />}
                        {c.status === "failed" && (
                          <Text size="xs" c="red" ta="center" px={4}>
                            failed
                          </Text>
                        )}
                        {c.status === "done" && c.dataUrl && (
                          <img
                            src={c.dataUrl}
                            alt="Candidate drawing"
                            style={{
                              maxWidth: "100%",
                              maxHeight: "100%",
                              objectFit: "contain",
                            }}
                          />
                        )}
                        {c.status === "done" && !c.dataUrl && c.hash && (
                          <PhotoImg
                            hash={c.hash}
                            alt="Earlier drawing"
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "contain",
                              background: "#fff",
                            }}
                          />
                        )}
                      </UnstyledButton>
                      {c.status !== "pending" && (
                        <ActionIcon
                          size="xs"
                          radius="xl"
                          variant="filled"
                          color="gray"
                          aria-label="Remove this drawing"
                          style={{ position: "absolute", top: -6, right: -6 }}
                          onClick={() => removeCandidate(c)}
                        >
                          <IconX size={12} />
                        </ActionIcon>
                      )}
                    </div>
                    {c.variantLabel && (
                      <Text size="xs" fw={500} ta="center" lh={1.2}>
                        {c.variantLabel}
                      </Text>
                    )}
                    {c.status === "done" && c.textRemoved !== 0 && (
                      <Text size="xs" c="dimmed" ta="center" lh={1.2}>
                        {c.textRemoved === null
                          ? "Not checked for text"
                          : `Text removed in ${c.textRemoved} place${c.textRemoved === 1 ? "" : "s"}`}
                      </Text>
                    )}
                  </Stack>
                ))}
              </Group>
            )}
            {candidates.some((c) => c.status === "failed") && (
              <Text size="xs" c="red">
                {candidates.find((c) => c.status === "failed")?.error}
              </Text>
            )}
          </Stack>
        </Paper>
      ) : null}

      <Divider label="About the box" labelPosition="center" />
      {mode === "new" && (
        <div>
          <Text size="sm" fw={500} mb={4}>
            Where it lives
          </Text>
          <Button
            variant="default"
            fullWidth
            justify="flex-start"
            leftSection={<IconMapPin size={16} />}
            onClick={() => setWhereOpen(true)}
          >
            {describeBinLocationLong(whereFields, placeById) ?? "Pick a place"}
          </Button>
          <LocationSheet
            bin={{ id: box?.id ?? -1, ...whereFields }}
            opened={whereOpen}
            onClose={() => setWhereOpen(false)}
            // "Clear location" on a box with none yet just means none.
            onChoose={(choice) =>
              setWhere("name" in choice && choice.name === null ? null : choice)
            }
          />
        </div>
      )}
      <SizePicker
        sizes={sizes}
        value={sizeId}
        onChange={setSizeId}
        adminPassword={admin ? adminPassword : null}
      />
      <div>
        <Text size="sm" fw={500} mb={4}>
          Categories
        </Text>
        <LabelChips selected={labels} onToggle={toggleLabel} />
      </div>
      <FillLevelInput value={fillLevel} onChange={setFillLevel} />
      <WeightInput grams={weightGrams} onChange={setWeightGrams} />

      {/* One action, because making a box IS printing its label: save, then
          the print sheet with the exact render. Saving without a sticker is
          the exception (a reprint not needed, a quick edit), so it sits
          underneath, quiet. Without a printer there is only the save. */}
      {/* Pinned to the bottom: a title and a place is often the whole box,
          and Save shouldn't be a scroll past drawings and sizes away. */}
      <Stack
        gap={4}
        py="xs"
        style={{
          position: "sticky",
          bottom: 0,
          zIndex: 5,
          background: "var(--mantine-color-body)",
          borderTop: "1px solid var(--mantine-color-default-border)",
          paddingBottom:
            "calc(var(--mantine-spacing-xs) + env(safe-area-inset-bottom))",
        }}
      >
        {canPrint ? (
          <Button
            size="lg"
            leftSection={<IconPrinter size={18} />}
            loading={saving}
            // The printer lives on the server's network and a new box needs
            // an id from it, so neither half of this works from here.
            disabled={!name.trim() || serverDown}
            onClick={() => void save("print")}
          >
            {serverDown ? "Can't print — server down" : "Save & print label"}
          </Button>
        ) : (
          <Button
            size="lg"
            loading={saving}
            disabled={serverDown && box === null}
            onClick={() => void save("done")}
          >
            {mode === "new" ? "Save box" : "Save"}
          </Button>
        )}
        {canPrint && (
          <Button
            variant="subtle"
            color="gray"
            size="sm"
            // An EXISTING box can still be edited offline — the op queues
            // like any other. Only a box that doesn't exist yet is blocked,
            // because allocating its id needs the server.
            disabled={saving || (serverDown && box === null)}
            onClick={() => void save("done")}
          >
            Save without printing
          </Button>
        )}
      </Stack>

      {box && (
        <LabelPrintSheet
          binId={box.id}
          adminPassword={adminPassword}
          artAvailable={art?.available === true}
          content={{ title: name.trim(), lines, labelArtHash: chosenHash }}
          opened={printOpen}
          onClose={() => {
            setPrintOpen(false);
            onDone(box);
          }}
        />
      )}
    </Stack>
  );
}
