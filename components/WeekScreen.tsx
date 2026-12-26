"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  advise,
  blockId,
  dateKey,
  desiredBlocks,
  isProtected,
  nightKeys,
  nightsInView,
  placementProblem,
  planWeek,
  type AdviceAction,
  type Block,
  type CalendarData,
  type EventChange,
  type Move,
  type Placed,
  type PlannerEvent,
  type PlanState,
  type Source,
  type Times,
  type View,
} from "../lib/sleepPlanner";
import SleepCalendar from "./SleepCalendar";
import SleepPanel from "./SleepPanel";

const REFRESH_MS = 10_000;

/** Meetings to move back, and the hand-placed blocks to go back to. */
type Undo = { moves: Move[]; placed?: Placed };

type WeekScreenProps = {
  source: Source;
  initialState: PlanState;
  onStateChange?: (state: PlanState) => void;
  onEdit?: () => void;
  onReset?: () => void;
  /** Shown above the calendar, for example when the sign-in has expired. */
  banner?: React.ReactNode;
};

/** Writes the blocks for protected nights. With a view, only for nights on screen. */
async function syncBlocks(source: Source, state: PlanState, view?: View) {
  if (state.window === null) return;
  const data = await source.load();
  const events = data.events.filter((event) => event.status === "fixed");
  const keys = nightsInView(data, state.settings.zone, view).filter((key) => isProtected(state, key));
  const nights = planWeek(keys, state.window, events, state.settings, state.placed);
  // A sync removes whatever it isn't given, so hand back the other nights as they are.
  // Not ones that have started, or second copies: a sync would add those again.
  const others = new Map<string, Block>();
  for (const block of data.blocks) {
    const id = blockId(block);
    if (block.start > data.now && !keys.includes(block.nightDate) && !others.has(id)) others.set(id, block);
  }
  await source.sync([...others.values(), ...desiredBlocks(nights, events, state.settings, data.now, state.placed)]);
}

export default function WeekScreen({
  source,
  initialState,
  onStateChange,
  onEdit,
  onReset,
  banner,
}: WeekScreenProps) {
  const [state, setState] = useState(initialState);
  const [data, setData] = useState<CalendarData | null>(null);
  const [extra, setExtra] = useState<PlannerEvent[]>([]);
  const [view, setView] = useState<View>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<Undo | null>(null);
  const [copied, setCopied] = useState(false);
  const busyRef = useRef(false);
  const rangeRef = useRef<{ from: number; to: number } | null>(null);
  const turnRef = useRef(0);
  const draggingRef = useRef(false);

  const fail = useCallback((problem: unknown) => {
    setError(problem instanceof Error ? problem.message : "Something went wrong. Please try again.");
  }, []);

  // Reads the plan's week and whichever week is on screen.
  const reload = useCallback(async () => {
    const turn = ++turnRef.current;
    const range = rangeRef.current;
    const [next, more] = await Promise.all([
      source.load(),
      range && source.range ? source.range(range.from, range.to) : [],
    ]);
    // A newer read or a change has started since, so this one is out of date.
    if (turn !== turnRef.current) return;
    setData(next);
    if (range === rangeRef.current) setExtra(more);
  }, [source]);

  const refresh = useCallback(async () => {
    await reload();
    if (!busyRef.current) setError("");
  }, [reload]);

  useEffect(() => {
    const load = () => {
      if (!busyRef.current && !draggingRef.current && document.visibilityState === "visible") refresh().catch(fail);
    };
    const first = window.setTimeout(() => refresh().catch(fail), 0);
    const interval = window.setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [refresh, fail]);

  const { zone } = state.settings;

  // Other days were opened. Advise on those, and fetch its meetings so it doesn't look empty.
  const showRange = useCallback(
    (start: Date, end: Date) => {
      const range = { from: start.getTime(), to: end.getTime() };
      setView({ from: dateKey(range.from, zone), to: dateKey(range.to, zone) });
      rangeRef.current = range;
      source.range?.(range.from, range.to).then((found) => {
        // Mid-drag, the next refresh picks this week up instead.
        if (range === rangeRef.current && !draggingRef.current) setExtra(found);
      }, fail);
    },
    [source, fail, zone],
  );

  // New events arriving mid-drag would make the calendar lose the drop.
  const handleDragging = useCallback((dragging: boolean) => {
    draggingRef.current = dragging;
    if (dragging) turnRef.current += 1;
  }, []);

  const events = useMemo(() => {
    const byId = new Map(extra.map((event) => [event.id, event]));
    for (const event of data?.events ?? []) byId.set(event.id, event);
    return [...byId.values()];
  }, [data, extra]);

  const advice = useMemo(
    () => (data ? advise({ state, data: { ...data, sample: source.sample }, view }) : null),
    [state, data, source, view],
  );

  function save(next: PlanState) {
    setState(next);
    onStateChange?.(next);
  }

  /** Resolves to an error message, or null if the work was saved. */
  async function run(work: () => Promise<void>) {
    let failed: string | null = null;
    busyRef.current = true;
    turnRef.current += 1;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (problem) {
      failed = problem instanceof Error ? problem.message : "Something went wrong. Please try again.";
      setError(failed);
    } finally {
      // Show what is really in the calendar, even after a partial save.
      try {
        await reload();
      } catch (problem) {
        fail(problem);
      }
      busyRef.current = false;
      setBusy(false);
    }
    return failed;
  }

  // Sleep blocks aren't touched here. If a change affects them, the panel offers an update.
  function saveEvent(change: EventChange) {
    const before = events.find((event) => event.id === change.id);
    return run(async () => {
      setUndo(null);
      await source.saveEvent(change);
      const onlyMoved = before && change.times && change.title === undefined && !change.notify;
      if (onlyMoved) {
        setUndo({ moves: [{ id: before.id, ...change.times!, from: { start: before.start, end: before.end } }] });
      }
      setNotice(!change.id ? "Event added." : onlyMoved ? "Event moved." : "Event saved.");
    });
  }

  function deleteEvent(id: string, notify: boolean) {
    return run(async () => {
      setUndo(null);
      await source.deleteEvent(id, notify);
      setNotice("Event deleted.");
    });
  }

  /** Null times hand the block back to the planner. */
  function moveBlock(block: Block, times: Times | null) {
    return run(async () => {
      setUndo(null);
      const now = data!.now;
      const problem = times && placementProblem(block, times, now, zone);
      if (problem) throw new Error(problem);

      // Nights that are over don't need remembering.
      const [first] = nightKeys(now, zone, 1);
      const placed = Object.fromEntries(Object.entries(state.placed ?? {}).filter(([id]) => id.slice(0, 10) >= first));
      if (times) placed[blockId(block)] = times;
      else delete placed[blockId(block)];
      // Moving a block means wanting it, even on a night that wasn't protected yet.
      const only = state.only && [...new Set([...state.only, block.nightDate])];
      const next = { ...state, placed, only };

      // Blocks from another browser can be here before there's a plan to sync.
      const alone = state.window === null && times !== null && block.id !== undefined;
      if (alone) await source.move(block.id!, times.start, times.end);
      else await syncBlocks(source, next);
      save(next);
      setUndo({
        moves: alone ? [{ id: block.id!, ...times, from: { start: block.start, end: block.end } }] : [],
        placed: state.placed ?? {},
      });
      setNotice(times ? "Block moved." : "Back to the suggested time.");
    });
  }

  function handleAction(action: AdviceAction) {
    setCopied(false);
    if (action.do === "open") {
      window.open(action.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (action.do === "copy") {
      navigator.clipboard.writeText(action.text ?? "").then(
        () => setCopied(true),
        () => setError(`Couldn't copy. The message is: ${action.text}`),
      );
      return;
    }
    if (action.do === "dismiss") {
      save({ ...state, dismissed: { ...state.dismissed, [action.key!]: true } });
      return;
    }

    void run(async () => {
      let next: PlanState = { ...state };
      if (action.window !== undefined) {
        // A new bedtime for the week replaces nights that were moved by hand.
        if (action.window !== state.window) next.placed = {};
        next.window = action.window;
        // Protect the nights on screen, next to any that already are.
        const all = nightKeys(data!.now, zone, data!.nights);
        const shown = nightsInView(data!, zone, view);
        const only = all.filter((key) => shown.includes(key) || isProtected(state, key));
        next.only = only.length === all.length ? undefined : only;
      }
      if (action.do === "release") {
        next.placed = { ...next.placed };
        delete next.placed[`${action.night}:sleep`];
      }
      if (action.do === "nap") {
        next.settings = { ...next.settings, naps: [...(next.settings.naps ?? []), action.night!] };
      }
      if (action.do === "nap" || action.do === "keep") {
        next = { ...next, kept: { ...next.kept, [action.night!]: action.signature! } };
      }
      if (action.do === "accept") await source.accept!(action.event!);
      if (action.do === "move") {
        const moves = action.groups!.flatMap((group) => group.moves);
        const moved: Move[] = [];
        setUndo(null);
        for (const move of moves) {
          await source.move(move.id, move.start, move.end);
          moved.push(move);
          setUndo({ moves: [...moved] });
        }
        setNotice(moves.length === 1 ? "Meeting moved." : `${moves.length} meetings moved.`);
      }
      save(next);
      await syncBlocks(source, next, view);
    });
  }

  function handleUndo() {
    if (!undo) return;
    void run(async () => {
      for (const move of undo.moves) await source.move(move.id, move.from.start, move.from.end);
      const next = undo.placed ? { ...state, placed: undo.placed } : state;
      await syncBlocks(source, next);
      save(next);
      setUndo(null);
      setNotice("Moved back.");
    });
  }

  function handleRemove() {
    void run(async () => {
      const count = await source.remove();
      setUndo(null);
      save({ settings: { ...state.settings, naps: [] }, window: null });
      setNotice(count === 1 ? "Removed 1 block." : `Removed ${count} blocks.`);
    });
  }

  if (!data || !advice) {
    return (
      <main className="flex min-h-[100svh] flex-col items-center justify-center gap-4 bg-[#080f1d] px-5 text-center text-sm text-[#a9b5ca]">
        {banner}
        <p role={error ? "alert" : "status"}>{error || "Reading your calendar…"}</p>
      </main>
    );
  }

  return (
    <main>
      <SleepCalendar
        events={events}
        blocks={data.blocks}
        zone={state.settings.zone}
        now={data.now}
        googleLink={!source.sample}
        onRangeChange={showRange}
        busy={busy}
        onDragging={handleDragging}
        onSave={saveEvent}
        onDelete={deleteEvent}
        // Without a plan there is no suggested time to go back to.
        placed={state.window === null ? undefined : state.placed}
        onMoveBlock={moveBlock}
        banner={banner}
      >
        <SleepPanel
          advice={advice}
          events={data.events}
          zone={state.settings.zone}
          sample={source.sample}
          busy={busy}
          notice={notice}
          error={error}
          copied={copied}
          onAction={handleAction}
          onUndo={undo ? handleUndo : undefined}
          onRemove={handleRemove}
          onEdit={onEdit}
          onReset={onReset}
        />
      </SleepCalendar>
    </main>
  );
}
