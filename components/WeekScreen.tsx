"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MINIMUM_HOURS,
  advise,
  blockId,
  dateKey,
  dayLabel,
  hoursLabel,
  isActivity,
  desiredBlocks,
  freeSlots,
  sleepLength,
  isProtected,
  nightKeys,
  placementProblem,
  planWeek,
  timeLabel,
  tonight,
  wallTime,
  type AdviceAction,
  type Block,
  type Decision,
  type CalendarData,
  type EventChange,
  type Move,
  type Placed,
  type PlannerEvent,
  type PlanState,
  type Preview,
  type Source,
  type Times,
} from "../lib/sleepPlanner";
import { inParallel } from "../lib/inParallel";
import { requestFor } from "../lib/suggest";
import { useSuggestion } from "../lib/useSuggestion";
import BookingLink, { OpenTimes, hasBookingLink } from "./BookingLink";
import EventDialog, { type OpenEvent } from "./EventDialog";
import Popover from "./Popover";
import SleepCalendar, { BLOCK_TITLES, eventClass, nightClass, openBlock, openEvent, pill } from "./SleepCalendar";
import { CheckInCard, MoreCard, NightCard, SuggestionCard } from "./SleepCards";

const REFRESH_MS = 10_000;

/** Meetings to move back, the hand-placed blocks to go back to, the nights those belong to, and what was added for which suggestion. */
type Undo = { moves: Move[]; placed?: Placed; nights?: string[]; added?: { ids: string[]; key?: string } };

/** The night's sleep goes back to the planner, in both its parts. */
function release(placed: Placed | undefined, night: string) {
  const next = { ...placed };
  delete next[`${night}:sleep`];
  delete next[`${night}:second-sleep`];
  return next;
}

type WeekScreenProps = {
  source: Source;
  /** Labels what is saved for this Google account. The sample week has none. */
  account?: string;
  initialState: PlanState;
  onStateChange?: (state: PlanState) => void;
  onEdit?: () => void;
  onReset?: () => void;
  /** Shown at the top, for example when the sign-in has expired. */
  banner?: React.ReactNode;
};

/** The pop-up on screen, and what it points at. */
type Open =
  | { kind: "suggestion"; id: string; event?: string; night?: string; quick?: boolean }
  | { kind: "night"; night: string }
  | { kind: "checkin" | "booking" | "more" };

/**
 * Writes the blocks for the nights the user just agreed to change. The others stay as the
 * calendar has them, even if the plan would move them, and so do activities.
 */
async function syncBlocks(source: Source, state: PlanState, agreed: (key: string) => boolean) {
  if (state.window === null) return;
  const data = await source.load();
  const events = data.events.filter((event) => event.status === "fixed");
  const keys = nightKeys(data.now, state.settings.zone, data.nights).filter((key) => isProtected(state, key) && agreed(key));
  const nights = planWeek(keys, state.window, events, state.settings, state.placed);
  // A sync removes whatever it isn't given, so hand back the other nights as they are.
  // Not ones that have started, or second copies: a sync would add those again.
  const others = new Map<string, Block>();
  for (const block of data.blocks) {
    const id = blockId(block);
    // Last night's second sleep can still be moved by hand once its own night is over.
    const own = block.type === "second-sleep" ? state.placed?.[id] : undefined;
    if (block.start > data.now && !isActivity(block) && !keys.includes(block.nightDate) && !others.has(id)) others.set(id, { ...block, ...own });
  }
  await source.sync([...others.values(), ...desiredBlocks(nights, events, state.settings, data.now, state.placed)]);
}

export default function WeekScreen({
  source,
  account,
  initialState,
  onStateChange,
  onEdit,
  onReset,
  banner,
}: WeekScreenProps) {
  const [state, setState] = useState(initialState);
  const [data, setData] = useState<CalendarData | null>(null);
  const [extra, setExtra] = useState<PlannerEvent[]>([]);
  /** Undefined until the user opens or closes something. Then the first suggestion shows itself. */
  const [open, setOpen] = useState<Open | null>();
  const [goTo, setGoTo] = useState<{ day: string }>();
  /** An event whose details were opened from a pop-up. */
  const [editing, setEditing] = useState<OpenEvent | null>(null);
  const closeEditing = useCallback(() => setEditing(null), []);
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
      // Clients may be looking at the booking link, so keep it fresh in a background tab.
      const wanted = document.visibilityState === "visible" || (account !== undefined && hasBookingLink(account));
      if (!busyRef.current && !draggingRef.current && wanted) refresh().catch(fail);
    };
    const first = window.setTimeout(() => refresh().catch(fail), 0);
    const interval = window.setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [refresh, fail, account]);

  const { zone } = state.settings;

  // Other days were opened, so fetch their meetings. The plan itself stays the same.
  const showRange = useCallback(
    (start: Date, end: Date) => {
      const range = { from: start.getTime(), to: end.getTime() };
      rangeRef.current = range;
      source.range?.(range.from, range.to).then((found) => {
        // Mid-drag, the next refresh picks this week up instead.
        if (range === rangeRef.current && !draggingRef.current) setExtra(found);
      }, fail);
    },
    [source, fail],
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
    () => (data ? advise({ state, data: { ...data, sample: source.sample } }) : null),
    [state, data, source],
  );

  // The example week has no all-day events, so its meetings are all there is.
  const slots = useMemo(() => {
    const taken = data?.busy ?? (source.sample && data ? [...data.events, ...data.blocks.filter(isActivity)] : undefined);
    return data && taken ? freeSlots({ busy: taken, events: data.events, state, now: data.now }) : null;
  }, [data, state, source]);

  const [phone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches);

  // A sheet would cover a phone's calendar, so there the first suggestion waits to be opened.
  const first = advice?.decisions[0];
  const popup: Open | null = open !== undefined ? open : first && !first.support && !phone ? { kind: "suggestion", id: first.id } : null;
  const found = popup?.kind === "suggestion" ? advice?.decisions.find((item) => item.id === popup.id) : undefined;
  // Adding one idea must not reshuffle the others while they are being read, so a day's
  // ideas stay as they were until its meetings or sleep change.
  const [held, setHeld] = useState<Decision>();
  if (found?.support && (held?.id !== found.id || held.support!.version !== found.support.version)) setHeld(found);
  const decision = useMemo(
    () => (found?.support && held?.id === found.id ? { ...found, support: held.support } : found),
    [found, held],
  );

  // Only times go to the AI, and only for the suggestion that is open.
  const suggestion = useSuggestion(decision && data && advice ? requestFor(decision, advice.nights, data.events, zone, sleepLength(state.settings) / 60) : null);

  /** A day's ideas are nothing to look at until they are all there, so their pop-up waits. */
  const loading = decision?.support !== undefined && suggestion !== null && !suggestion.picks;

  const attention = useMemo(() => decision?.preview?.fix ?? [], [decision]);
  const flagged = useMemo(() => advice?.decisions.flatMap((item) => item.preview?.fix ?? []) ?? [], [advice]);
  /** Nights whose only open suggestion is about the day after. */
  const ideas = useMemo(() => {
    const about = (support: boolean) => advice?.decisions.filter((item) => (item.support !== undefined) === support).flatMap((item) => item.focus ?? []) ?? [];
    const fixes = about(false);
    return about(true).filter((key) => !fixes.includes(key));
  }, [advice]);
  const asking = useMemo(
    () => [
      ...(advice?.decisions.flatMap((item) => item.focus ?? []) ?? []),
      // One button is enough for a suggestion about the whole week.
      ...(advice?.decisions.find((item) => item.id === "start")?.preview?.sleep.slice(0, 1).map((night) => night.key) ?? []),
    ],
    [advice],
  );

  // The one-tap way in from the calendar, where the night has no saved sleep to hold it.
  const offer = ["checkin", "start", "outdated"]
    .map((id) => advice?.decisions.find((item) => item.id === id)?.preview?.sleep[0])
    .find((night) => night && !data?.blocks.some((block) => block.type === "sleep" && block.nightDate === night.key));
  const offerLabel = advice?.nights.some((item) => item.short) ? "Fix this" : "See suggestion";

  // The option being pointed at, acted out in the calendar.
  const [trying, setTrying] = useState<Preview>();

  // A change that costs sleep asks for a decision by itself. That covers a new invite, a
  // meeting that was moved or added, and the knock-on effect of the last choice.
  // Ideas for a day, and a night that is merely a little short, wait on their buttons.
  const tight = (item: Decision) => !item.id.startsWith("short:") || advice!.nights.some((night) => night.key === item.focus && night.short);
  const changed = advice?.decisions.filter((item) => item.id !== "start" && item.id !== "checkin" && !item.support && tight(item)) ?? [];
  // With the times in it, so that moving a meeting once more asks once more.
  const mark = (item: (typeof changed)[number]) => `${item.id}|${item.title}|${item.detail}`;
  const [seen, setSeen] = useState<string[]>();
  // Waits for a save to finish, and doesn't push aside something already being read.
  if (advice && !busy && (seen === undefined || popup === null || (popup.kind === "suggestion" && !decision))) {
    const marks = changed.map(mark);
    if (marks.join() !== seen?.join()) {
      setSeen(marks);
      // Whatever was there on arrival is not news.
      const news = seen && changed.find((item) => !seen.includes(mark(item)));
      if (news) {
        const day = news.focus ?? news.preview?.sleep[0]?.key;
        if (day) setGoTo({ day });
        setCopied(false);
        setTrying(undefined);
        setOpen({ kind: "suggestion", id: news.id, quick: true });
      }
    }
  }

  // Good news leaves by itself, as it can lie on top of a meeting. Problems stay until closed.
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (!notice || busy || reading) return;
    const timer = window.setTimeout(() => setNotice(""), 8000);
    return () => window.clearTimeout(timer);
  }, [notice, busy, reading]);

  const [touch] = useState(() => typeof window !== "undefined" && window.matchMedia("(hover: none)").matches);
  // Until then only the meetings in question are marked. A finger can't point, so on a
  // touch screen the sleep plays once as the suggestion opens.
  const marked = useMemo(
    () => decision?.preview && { ...decision.preview, sleep: touch ? decision.preview.sleep : [] },
    [decision, touch],
  );

  function show(next: Open | null) {
    setCopied(false);
    setTrying(undefined);
    // An old message would sit on top of what was just opened.
    if (next) setNotice("");
    setOpen(next);
  }

  /** The night a suggestion is about. For the whole week, the first one. */
  const nightOf = (id: string) => {
    const about = advice?.decisions.find((item) => item.id === id);
    return about?.focus ?? about?.preview?.sleep[0]?.key;
  };

  function openSuggestion(id: string) {
    const day = advice?.decisions.find((item) => item.id === id)?.support?.day ?? nightOf(id);
    if (day) setGoTo({ day });
    show({ kind: "suggestion", id });
  }

  function openNight(key: string) {
    const about =
      advice!.decisions.find((item) => item.focus === key) ??
      advice!.decisions.find((item) => ["start", "outdated"].includes(item.id) && item.preview?.sleep.some((night) => night.key === key));
    show(about ? { kind: "suggestion", id: about.id, night: key } : { kind: "night", night: key });
  }

  function openPlannedEvent(id: string) {
    const about = advice!.decisions.find((item) => item.preview?.fix.includes(id));
    if (about) show({ kind: "suggestion", id: about.id, event: id });
    return about !== undefined;
  }

  const toggle = (kind: "checkin" | "booking" | "more") => show(popup?.kind === kind ? null : { kind });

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

  // Only the meeting changes. If it lands in the sleep, a suggestion asks what to do about it.
  function saveEvent(change: EventChange) {
    const before = events.find((event) => event.id === change.id);
    // Makes room for that suggestion, whatever was open.
    if (change.times) show(null);
    return run(async () => {
      setUndo(null);
      await source.saveEvent(change);
      const onlyMoved = before && change.times && change.title === undefined && !change.notify;
      if (onlyMoved) setUndo({ moves: [{ id: before.id, ...change.times!, from: { start: before.start, end: before.end } }] });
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
      if (times && isActivity(block)) {
        await source.move(block.id!, times.start, times.end);
        setUndo({ moves: [{ id: block.id!, ...times, from: { start: block.start, end: block.end } }] });
        setNotice("New time saved.");
        return;
      }

      // Nights that are over don't need remembering. The last one may have a second sleep to come.
      const [first] = nightKeys(now - 24 * 3_600_000, zone, 1);
      let placed: Placed = Object.fromEntries(Object.entries(state.placed ?? {}).filter(([id]) => id.slice(0, 10) >= first));
      if (times) placed[blockId(block)] = times;
      // One part of a split night makes no sense without the other.
      else if (block.type === "sleep" || block.type === "second-sleep") placed = release(placed, block.nightDate);
      else delete placed[blockId(block)];
      // Moving a block means wanting it, even on a night that wasn't protected yet.
      const only = state.only && [...new Set([...state.only, block.nightDate])];
      const next = { ...state, placed, only };

      // Blocks from another browser can be here before there's a plan to sync.
      const alone = state.window === null && times !== null && block.id !== undefined;
      if (alone) await source.move(block.id!, times.start, times.end);
      else await syncBlocks(source, next, (key) => key === block.nightDate);
      save(next);
      setUndo({
        moves: alone ? [{ id: block.id!, ...times, from: { start: block.start, end: block.end } }] : [],
        placed: state.placed ?? {},
        nights: [block.nightDate],
      });
      setNotice(times ? "New time saved." : "Back to the suggested time.");
    });
  }

  /** Adds the ideas the user chose. The card stays until nothing is left to add. */
  function addActivities(id: string, blocks: Block[], done: boolean) {
    if (done) show(null);
    void run(async () => {
      setUndo(null);
      const ids = await source.add(blocks);
      if (done) save({ ...state, dismissed: { ...state.dismissed, [id]: true } });
      setUndo({ moves: [], added: { ids, key: done ? id : undefined } });
      setNotice(blocks.length === 1 ? `${BLOCK_TITLES[blocks[0].type]} added.` : `Added ${blocks.length} to your calendar.`);
    });
  }

  function handleAction(action: AdviceAction) {
    setCopied(false);
    setTrying(undefined);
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
      setOpen(null);
      return;
    }

    // Only what was on the card changes. Nights with a question of their own wait for an answer.
    const waiting = advice!.decisions.flatMap((item) => (item.support || item.id === decision?.id ? [] : (item.focus ?? [])));
    const chosen = [decision?.focus, action.night, ...(action.extra ?? []).map((night) => night.key)];
    const agreed = (key: string) => {
      // A new bedtime is for the whole week.
      if (action.window !== undefined && action.window !== state.window) return true;
      if (action.do === "protect" || action.window !== undefined) return !waiting.includes(key);
      return !(action.do === "accept" && !action.night) && chosen.includes(key);
    };
    const nights = nightKeys(data!.now, zone, data!.nights).filter(agreed);
    // Back means where the calendar had it, not where the plan would put it.
    const back = { ...state.placed };
    for (const block of data!.blocks) {
      if ((block.type === "sleep" || block.type === "second-sleep") && nights.includes(block.nightDate) && block.start > data!.now && advice!.nights.some((night) => night.key === block.nightDate && night.state !== "protected")) {
        back[blockId(block)] = { start: block.start, end: block.end };
      }
    }

    // The calendar shows the result, so get out of its way.
    setOpen(null);
    void run(async () => {
      // The undo on offer belongs to an earlier change.
      setUndo(null);
      let next: PlanState = { ...state };
      if (action.window !== undefined) {
        // A new bedtime for the week replaces nights that were moved by hand.
        if (action.window !== state.window) next.placed = {};
        next.window = action.window;
        // One tap covers the whole plan, whatever days are on screen.
        next.only = undefined;
      }
      if (action.do === "tonight") {
        next.window = state.window ?? action.bedtime!;
        // Without a plan, this protects tonight alone. A partial plan just gains tonight.
        if (state.window === null) next.only = [action.night!];
        else if (state.only) next.only = [...new Set([...state.only, action.night!])];
        // The new time replaces one set by hand, or the calendar would keep the old one.
        next.placed = release(next.placed, action.night!);
        delete next.placed[`${action.night}:wind-down`];
      }
      // Settles the morning's question too.
      if (action.key) next.dismissed = { ...next.dismissed, [action.key]: true };
      if (action.do === "release" || action.whole) next.placed = release(next.placed, action.night!);
      if (action.do === "split") {
        const [first, second] = action.parts!;
        next.placed = { ...next.placed, [`${action.night}:sleep`]: first, [`${action.night}:second-sleep`]: second };
        delete next.placed[`${action.night}:wind-down`];
        // Chosen knowingly, so don't ask again if it is still under the minimum.
        next.kept = { ...next.kept, [action.night!]: action.signature! };
        if (action.event) await source.accept!(action.event);
      }
      if (action.do === "makeup" || (action.do === "release" && action.signature)) next.kept = { ...next.kept, [action.night!]: action.signature! };
      // Later nights that make up lost sleep are held at their longer times.
      if (action.extra?.length) {
        next.placed = { ...next.placed, ...Object.fromEntries(action.extra.map(({ key, start, end }) => [`${key}:sleep`, { start, end }])) };
        for (const { key } of action.extra) delete next.placed[`${key}:wind-down`];
      }
      if (action.do === "nap") {
        next.settings = { ...next.settings, naps: [...(next.settings.naps ?? []), action.night!] };
      }
      if ((action.do === "nap" || action.do === "keep") && action.night) {
        next = { ...next, kept: { ...next.kept, [action.night]: action.signature! } };
      }
      for (const { key, parts } of action.hold ?? []) {
        next.placed = release(next.placed, key);
        parts.forEach((part, index) => (next.placed![`${key}:${index ? "second-sleep" : "sleep"}`] = part));
      }
      if (action.do === "accept") await source.accept!(action.event!);
      if (action.groups) {
        const moves = action.groups.flatMap((group) => group.moves);
        const moved: Move[] = [];
        await inParallel(
          moves.map((move) => async () => {
            await source.move(move.id, move.start, move.end);
            moved.push(move);
            setUndo({ moves: [...moved], placed: back, nights });
          }),
        );
        setNotice(moves.length === 1 ? "Event moved." : `${moves.length} events moved.`);
      }
      save(next);
      // Keeping a night leaves everything where it is.
      if (action.do !== "keep" && nights.length) await syncBlocks(source, next, agreed);
      if (action.do === "move" && nights.length) setNotice(`${action.groups!.flatMap((group) => group.moves).length === 1 ? "Event moved" : "Events moved"}, and your sleep is saved.`);
      if (action.do === "tonight") {
        const [saved] = action.preview!.sleep;
        const length = (saved.end - saved.start) / 3_600_000;
        const short = length < MINIMUM_HOURS ? ` It is still only ${hoursLabel(length)} hours.` : "";
        setNotice(`Done. Tonight is saved: ${timeLabel(saved.start, zone)} to ${timeLabel(saved.end, zone)}.${short}`);
      }
      if (["protect", "release"].includes(action.do)) setNotice("Done. Your sleep is in your calendar.");
      if (action.do === "release") setUndo({ moves: [], placed: back, nights });
      if (action.do === "keep") setNotice("Kept as it is.");
      if (action.do === "split") {
        setNotice(`Done. ${hoursLabel(action.hours!)} hours of sleep in two parts${action.event ? ", and the invite is accepted" : ""}.`);
        // An accepted invite can't be taken back from here.
        if (!action.event && !action.groups) setUndo({ moves: [], placed: back, nights });
      }
      if (action.do === "makeup") {
        setNotice("Done. Later nights are longer to make up for it.");
        setUndo({ moves: [], placed: back, nights });
      }
      if (action.do === "nap") setNotice("Done. Your nap is in your calendar.");
      if (action.do === "accept") setNotice(nights.length ? "Invite accepted, and your sleep is saved." : "Invite accepted.");
    });
  }

  // Kept in this browser. It only changes the suggestions and which times are offered.
  function checkIn(hours: number) {
    const date = tonight(data!.now, zone);
    const dismissed = { ...state.dismissed };
    delete dismissed[`checkin:${date}`];
    save({ ...state, dismissed, checkIn: { date, hours } });
    const short = hours < MINIMUM_HOURS;
    if (short) setGoTo({ day: date });
    show(short ? { kind: "suggestion", id: "checkin" } : null);
    if (!short) setNotice("Saved. That's a full night.");
  }

  function handleUndo() {
    if (!undo) return;
    setReading(false);
    void run(async () => {
      await inParallel(undo.moves.map((move) => () => source.move(move.id, move.from.start, move.from.end)));
      const next = undo.placed ? { ...state, placed: undo.placed } : { ...state };
      if (undo.added) {
        await inParallel(undo.added.ids.map((id) => () => source.deleteEvent(id, false)));
        next.dismissed = { ...state.dismissed };
        if (undo.added.key) delete next.dismissed[undo.added.key];
      }
      if (undo.nights?.length) await syncBlocks(source, next, (key) => undo.nights!.includes(key));
      save(next);
      setUndo(null);
      setNotice(undo.added ? "Taken out again." : "Moved back.");
    });
  }

  function handleRemove() {
    setOpen(null);
    void run(async () => {
      const count = await source.remove();
      setUndo(null);
      save({ settings: { ...state.settings, naps: [] }, window: null });
      setNotice(count === 1 ? "Removed 1 block." : `Removed ${count} blocks.`);
    });
  }

  if (!data || !advice) {
    return (
      <main className="flex min-h-[100svh] flex-col items-center justify-center gap-4 bg-[#340C14] px-5 text-center font-[family-name:var(--font-source-sans)] text-xl text-[#EBD9DC]">
        {banner}
        <p role={error ? "alert" : "status"}>{error || "Reading your calendar…"}</p>
      </main>
    );
  }

  // While saving, the cover over the page says so.
  const message = busy ? "" : error || notice;
  const today = tonight(data.now, zone);
  const slept = state.checkIn?.date === today ? state.checkIn.hours : undefined;
  const blockOf = (key: string) => data.blocks.find((block) => block.type === "sleep" && block.nightDate === key);

  // The clicked meeting or night, or else whatever the suggestion is about.
  const aboutEvent = popup?.kind === "suggestion" ? (popup.event ?? (/^(invite|late|clash|overlap):/.test(popup.id) && !popup.night ? attention[0] : undefined)) : undefined;
  const aboutNight = popup?.kind === "night" ? popup.night : popup?.kind === "suggestion" ? (popup.night ?? nightOf(popup.id)) : undefined;
  const clicked = popup?.kind === "suggestion" && popup.event ? events.find((event) => event.id === popup.event) : undefined;
  const night = popup?.kind === "night" ? advice.nights.find((item) => item.key === popup.night) : undefined;

  function findAnchor() {
    // A night past midnight has two parts. Point at the bigger one.
    const biggest = (name: string) =>
      [...document.getElementsByClassName(name)].sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0];
    // With no sleep saved for that night yet, point at the meeting in the way.
    return (
      (aboutEvent && biggest(eventClass(aboutEvent))) ||
      (aboutNight && biggest(nightClass(aboutNight))) ||
      (attention[0] && biggest(eventClass(attention[0]))) ||
      (decision?.support && biggest("gc-add")) ||
      null
    );
  }

  const tool = (kind: "checkin" | "booking" | "more", label: string) => (
    <button
      type="button"
      id={`tool-${kind}`}
      aria-expanded={popup?.kind === kind}
      onClick={() => toggle(kind)}
      className={`${pill} ${popup?.kind === kind ? "bg-[#340C14] !text-white hover:!bg-[#340C14]" : ""}`}
    >
      {label}
    </button>
  );
  const toolPopover = (kind: "checkin" | "booking" | "more", label: string, children: React.ReactNode) => (
    <Popover
      label={label}
      anchor={() => document.getElementById(`tool-${kind}`)}
      below
      takeFocus
      hidden={popup?.kind !== kind}
      onClose={() => show(null)}
    >
      {children}
    </Popover>
  );

  return (
    <main className="flex h-[100svh] flex-col bg-[#340C14] max-md:pb-[var(--sheet,0px)] font-[family-name:var(--font-source-sans)] text-[18px] leading-snug text-white">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <p className="flex items-center gap-2.5 font-[family-name:var(--font-outfit)] text-[20px] font-extrabold tracking-[-0.02em]">
          <span aria-hidden="true" className="h-5 w-5 rounded-full bg-[linear-gradient(115deg,#FFC44D_50%,#6A3742_50%)]" />
          Remote Sleeper
        </p>
        <div aria-live="polite" className="min-w-0 max-md:order-last max-md:w-full md:border-l-2 md:border-[#6A3742] md:pl-6">
          <h1 className="font-bold">{advice.status.title}</h1>
          <p className="text-[16px] text-[#EBD9DC]">{advice.status.detail}</p>
        </div>
        {first && !decision && (
          <button
            type="button"
            onClick={() => openSuggestion(first.id)}
            className="min-h-11 rounded-full bg-[#FFC44D] px-5 font-bold text-[#1D060B] hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white max-md:order-last max-md:w-full"
          >
            {advice.decisions.length === 1 ? "See our suggestion" : `See ${advice.decisions.length} suggestions`}
          </button>
        )}
        {loading && (
          <p role="status" className="flex min-h-11 items-center gap-3 font-bold max-md:order-last">
            <span aria-hidden="true" className="h-5 w-5 rounded-full border-3 border-[#6A3742] border-t-[#FFC44D] motion-safe:animate-spin" />
            Finding ideas for {dayLabel(wallTime(decision.support!.day, 720, zone), zone)}…
          </p>
        )}
        {source.sample && (
          <p className="ml-auto flex items-center gap-3 text-[16px]">
            <span className="text-[#EBD9DC] max-md:hidden">Example week, not your data</span>
            <button
              type="button"
              onClick={onReset}
              className="min-h-10 font-bold underline decoration-[#8A5560] decoration-2 underline-offset-4 hover:decoration-[#FFC44D] focus-visible:outline-3 focus-visible:outline-[#FFC44D]"
            >
              Start over
            </button>
          </p>
        )}
      </header>
      {banner && <div className="px-4 pb-3">{banner}</div>}

      <SleepCalendar
        events={events}
        blocks={data.blocks}
        nights={advice.nights}
        asking={asking}
        ideas={ideas}
        offer={offer && !decision ? { ...offer, label: offerLabel } : undefined}
        flagged={flagged}
        openNight={aboutNight}
        loading={loading}
        preview={trying ?? marked}
        attention={attention}
        play={trying ? "hover" : touch && decision ? "touch" : undefined}
        onPick={openPlannedEvent}
        onPickNight={openNight}
        zone={zone}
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
        goTo={goTo}
        sheet={popup !== null && !loading}
        tools={
          <>
            {advice.tonight && (
              <button
                type="button"
                onClick={() => {
                  setGoTo({ day: today });
                  show({ kind: "night", night: today });
                }}
                className={pill}
              >
                Tonight: {timeLabel(advice.tonight.start, zone)} – {timeLabel(advice.tonight.end, zone)}
                {advice.tonight.second && ` + ${timeLabel(advice.tonight.second.start, zone)} – ${timeLabel(advice.tonight.second.end, zone)}`}
              </button>
            )}
            {tool("checkin", slept === undefined ? "Log last night" : `Last night: ${hoursLabel(slept)} h`)}
            {slots && tool("booking", "Let clients book")}
            {tool("more", "More")}
          </>
        }
      />

      {(decision || night) && !loading && (
        <Popover
          // Another subject is another pop-up, so the focus follows.
          key={decision?.id ?? night?.key}
          label={decision ? "Suggestion" : "Your night"}
          anchor={findAnchor}
          // Appearing by itself, it mustn't take the keyboard from what is being typed.
          takeFocus={open !== undefined && !(popup?.kind === "suggestion" && popup.quick)}
          onClose={() => show(null)}
        >
          {decision ? (
            <SuggestionCard
              decision={decision}
              suggestion={suggestion}
              added={data.blocks.filter((block) => block.nightDate === decision.support?.day).map((block) => block.type)}
              onAdd={(blocks, done) => addActivities(decision.id, blocks, done)}
              advice={advice}
              zone={zone}
              busy={busy}
              copied={copied}
              onAction={handleAction}
              onPreview={setTrying}
              onOpen={openSuggestion}
              onEditEvent={clicked && (() => setEditing(openEvent(clicked)))}
              quick={popup?.kind === "suggestion" && !!popup.quick}
            />
          ) : (
            <NightCard
              name={night!.key === today ? "Tonight" : `${dayLabel(wallTime(night!.key, 720, zone), zone)} night`}
              night={night!}
              tonight={night!.key === today ? advice.tonight : null}
              nap={advice.around.find((item) => item.id === `nap:${night!.key}`)}
              zone={zone}
              now={data.now}
              onEdit={
                (blockOf(night!.key)?.start ?? 0) > data.now
                  ? () => setEditing(openBlock(blockOf(night!.key)!, data.now, state.placed))
                  : undefined
              }
            />
          )}
        </Popover>
      )}
      {toolPopover("checkin", "Last night", <CheckInCard slept={slept} busy={busy} onCheckIn={checkIn} />)}
      {/* Stays mounted while closed, as it keeps the online times up to date. */}
      {slots && toolPopover(
        "booking",
        "Let clients book", 
        // The example must never touch a real link saved in this browser.
        source.sample ? (
          <>
            <OpenTimes slots={slots} zone={zone} now={data.now} slept={slept} />
            <p className="mt-3 text-[16px] text-[#C9AEB3]">This is an example week, so there is no link to send.</p>
          </>
        ) : (
          account && <BookingLink account={account} slots={slots} zone={zone} now={data.now} slept={slept} busy={busy} />
        ),
      )}
      {toolPopover(
        "more",
        "More",
        <MoreCard
          googleUrl={source.sample ? undefined : "https://calendar.google.com/calendar/r/week"}
          busy={busy}
          onEdit={source.sample ? undefined : onEdit}
          onRemove={source.sample ? undefined : handleRemove}
        />,
      )}

      {editing && (
        <div className="font-[family-name:var(--font-roboto)] text-base text-[#1f1f1f]">
          <EventDialog
            event={editing}
            zone={zone}
            busy={busy}
            emailsGuests={!source.sample}
            onSave={async (change) => {
              if (!editing.block) return saveEvent(change);
              const problem = await moveBlock(editing.block, change.times!);
              if (problem) return problem;
              // Show the new time in the calendar, with nothing on top of it.
              show(null);
              setGoTo({ day: dateKey(change.times!.start, zone) });
              return null;
            }}
            onDelete={deleteEvent}
            onReset={editing.block && editing.placed ? () => moveBlock(editing.block!, null) : undefined}
            onClose={closeEditing}
          />
        </div>
      )}

      {/* A modal dialog, so nothing can be clicked or typed into until the calendar is up to date. */}
      {busy && (
        <dialog
          ref={(box) => {
            if (box && !box.open) box.showModal();
          }}
          onCancel={(event) => event.preventDefault()}
          aria-label="Saving"
          className="saving fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center bg-[#1D060B]/55 outline-none backdrop:bg-transparent"
        >
          <p role="status" className="flex items-center gap-4 rounded-2xl bg-white px-7 py-5 text-xl font-bold text-[#1D060B] shadow-2xl">
            <span aria-hidden="true" className="h-7 w-7 rounded-full border-4 border-[#EBD9DC] border-t-[#340C14] motion-safe:animate-spin" />
            Saving to your calendar…
          </p>
        </dialog>
      )}

      {/* The one place that says how a change went, whatever is open. */}
      <div className={`pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 ${popup ? "max-md:top-3 max-md:bottom-auto" : ""}`}>
        {message && (
          <div
            role={error ? "alert" : "status"}
            onPointerEnter={() => setReading(true)}
            onPointerLeave={() => setReading(false)}
            onFocus={() => setReading(true)}
            onBlur={() => setReading(false)}
            className={`pointer-events-auto flex items-center gap-4 rounded-2xl px-5 py-2 text-[17px] shadow-2xl ${error ? "bg-[#FFD9CE] text-[#5C1505]" : "bg-white text-[#1D060B]"}`}
          >
            <span className="py-2">{message}</span>
            {!busy && undo && (
              <button type="button" onClick={handleUndo} className="min-h-11 font-bold underline underline-offset-4">
                {!undo.placed && undo.moves.length > 0 ? (undo.moves.length === 1 ? "Move it back" : "Move them back") : "Undo"}
              </button>
            )}
            {!busy && (
              <button
                type="button"
                aria-label="Close message"
                onClick={() => {
                  setError("");
                  setNotice("");
                  setReading(false);
                }}
                className="min-h-11 px-1 text-xl leading-none"
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
