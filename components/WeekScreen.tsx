"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  advise,
  desiredBlocks,
  freeSlots,
  nightKeys,
  planWeek,
  type AdviceAction,
  type CalendarData,
  type Move,
  type PlannerEvent,
  type PlanState,
  type Source,
} from "../lib/sleepPlanner";
import BookingLink, { hasBookingLink } from "./BookingLink";
import SleepCalendar from "./SleepCalendar";
import SleepPanel from "./SleepPanel";

const REFRESH_MS = 10_000;

type WeekScreenProps = {
  source: Source;
  initialState: PlanState;
  onStateChange?: (state: PlanState) => void;
  onEdit?: () => void;
  onReset?: () => void;
  /** Shown above the calendar, for example when the sign-in has expired. */
  banner?: React.ReactNode;
};

async function syncBlocks(source: Source, state: PlanState) {
  if (state.window === null) return;
  const data = await source.load();
  const events = data.events.filter((event) => event.status === "fixed");
  const keys = nightKeys(data.now, state.settings.zone, data.nights);
  const nights = planWeek(keys, state.window, events, state.settings);
  await source.sync(desiredBlocks(nights, events, state.settings, data.now));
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<Move[]>([]);
  const [copied, setCopied] = useState(false);
  const busyRef = useRef(false);

  const fail = useCallback((problem: unknown) => {
    setError(problem instanceof Error ? problem.message : "Something went wrong. Please try again.");
  }, []);

  const refresh = useCallback(async () => {
    const next = await source.load();
    setData(next);
    setError("");
  }, [source]);

  useEffect(() => {
    const load = () => {
      // Clients may be looking at the booking link, so keep it fresh in a background tab.
      const wanted = document.visibilityState === "visible" || (!source.sample && hasBookingLink());
      if (!busyRef.current && wanted) refresh().catch(fail);
    };
    const first = window.setTimeout(() => refresh().catch(fail), 0);
    const interval = window.setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [refresh, fail, source]);

  // Another week was opened: fetch its meetings so it doesn't look empty.
  const showRange = useCallback(
    (start: Date, end: Date) => {
      source.range?.(start.getTime(), end.getTime()).then(setExtra, fail);
    },
    [source, fail],
  );

  const events = useMemo(() => {
    const byId = new Map(extra.map((event) => [event.id, event]));
    for (const event of data?.events ?? []) byId.set(event.id, event);
    return [...byId.values()];
  }, [data, extra]);

  const advice = useMemo(
    () => (data ? advise({ state, data: { ...data, sample: source.sample } }) : null),
    [state, data, source],
  );

  const slots = useMemo(
    () => (data?.busy ? freeSlots({ busy: data.busy, events: data.events, state, now: data.now }) : null),
    [data, state],
  );

  function save(next: PlanState) {
    setState(next);
    onStateChange?.(next);
  }

  async function run(work: () => Promise<void>) {
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (problem) {
      fail(problem);
    } finally {
      // Show what is really in the calendar, even after a partial save.
      try {
        setData(await source.load());
      } catch (problem) {
        fail(problem);
      }
      busyRef.current = false;
      setBusy(false);
    }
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
      if (action.window !== undefined) next.window = action.window;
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
        for (const move of moves) {
          await source.move(move.id, move.start, move.end);
          moved.push(move);
          setUndo([...moved]);
        }
        setNotice(moves.length === 1 ? "Meeting moved." : `${moves.length} meetings moved.`);
      }
      save(next);
      await syncBlocks(source, next);
    });
  }

  function handleUndo() {
    void run(async () => {
      for (const move of undo) await source.move(move.id, move.from.start, move.from.end);
      setUndo([]);
      await syncBlocks(source, state);
      setNotice("Moved back.");
    });
  }

  function handleRemove() {
    void run(async () => {
      const count = await source.remove();
      setUndo([]);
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
        onRangeChange={source.range ? showRange : undefined}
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
          onUndo={undo.length ? handleUndo : undefined}
          onRemove={handleRemove}
          onEdit={onEdit}
          onReset={onReset}
          booking={slots && <BookingLink slots={slots} busy={busy} />}
        />
      </SleepCalendar>
    </main>
  );
}
