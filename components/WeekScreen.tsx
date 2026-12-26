"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MINIMUM_HOURS,
  advise,
  blockId,
  dateKey,
  dayLabel,
  hoursLabel,
  freeSlots,
  findFix,
  followPlan,
  nightKeys,
  placementProblem,
  savedPlan,
  stillFree,
  SUGGESTION_TITLES,
  timeLabel,
  tonight,
  wallTime,
  withPlan,
  type AdviceAction,
  type Block,
  type CalendarData,
  type EventChange,
  type Fix,
  type Move,
  type Placed,
  type PlannerEvent,
  type PlanState,
  type Preview,
  type Source,
  type Times,
} from "../lib/sleepPlanner";
import { inParallel } from "../lib/inParallel";
import useDayIdeas, { type Idea } from "../lib/useDayIdeas";
import BookingLink, { OpenTimes, hasBookingLink } from "./BookingLink";
import { ACTIVITY_NAMES, AiCard, ConsentBar, IdeaCard } from "./AiCards";
import FixCard from "./FixCard";
import EventDialog, { type OpenEvent } from "./EventDialog";
import Popover from "./Popover";
import SleepCalendar, { eventClass, ideaClass, isSplit, nightClass, openBlock, openEvent, pill } from "./SleepCalendar";
import { CheckInCard, MoreCard, NightCard, SuggestionCard } from "./SleepCards";

const REFRESH_MS = 10_000;

/** Meetings to move back, and the hand-placed blocks to go back to. */
type Undo = {
  moves: Move[];
  placed?: Placed;
  /** The plan before "Fix my day", and the night that had nothing saved then. */
  state?: PlanState;
  blank?: string;
  /** The night it changed. */
  night?: string;
};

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
  | { kind: "idea"; id: string }
  | { kind: "checkin" | "booking" | "ai" | "more" };

/** Writes the sleep for every protected night. */
async function syncBlocks(source: Source, state: PlanState) {
  if (state.window === null) return;
  await source.sync(savedPlan(state, await source.load()));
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
  /** As last read from Google Calendar. */
  const [read, setRead] = useState<CalendarData | null>(null);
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
  /** Saves wait for each other, so two quick changes can't write over one another. */
  const lineRef = useRef<Promise<unknown>>(Promise.resolve());
  const inLine = useCallback((work: () => Promise<void>) => {
    const next = lineRef.current.then(work);
    lineRef.current = next.catch(() => {});
    return next;
  }, []);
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
    setRead(next);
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
    window.addEventListener("focus", load);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("focus", load);
    };
  }, [refresh, fail, account]);

  const { zone } = state.settings;

  // Sleep that was saved before follows the meetings. The screen shows the new plan
  // at once, and Google Calendar gets it right after.
  const [stuck, setStuck] = useState("");
  const plan = useMemo(() => (read ? followPlan(state, read) : null), [state, read]);
  const planText = plan ? JSON.stringify(plan.map((block) => [blockId(block), block.start, block.end])) : "";
  const following = plan !== null && planText !== stuck;
  const data = useMemo(() => (read && following ? withPlan(read, plan) : read), [read, plan, following]);
  const tries = useRef({ text: "", count: 0 });

  useEffect(() => {
    if (!following || busy) return;
    const timer = window.setTimeout(() => {
      if (busyRef.current || draggingRef.current) return;
      tries.current = { text: planText, count: tries.current.text === planText ? tries.current.count + 1 : 1 };
      // Google keeps saying something else, so stop and let the user decide.
      if (tries.current.count > 2) return setStuck(planText);
      turnRef.current += 1;
      inLine(async () => {
        // Reads again, so the newest meetings count when there were several changes.
        const latest = followPlan(state, await source.load());
        if (latest) await source.sync(latest);
      })
        .then(() => setNotice("Your sleep was updated to fit your meetings."))
        .catch((problem) => {
          setStuck(planText);
          fail(problem);
        })
        .then(reload)
        .catch(fail);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [following, planText, busy, read, state, source, inLine, reload, fail]);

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
    for (const event of [...(data?.events ?? []), ...(data?.activities ?? [])]) byId.set(event.id, event);
    return [...byId.values()];
  }, [data, extra]);

  const advice = useMemo(
    () => (data ? advise({ state, data: { ...data, sample: source.sample } }) : null),
    [state, data, source],
  );

  // One complete fix for the first day that needs one. Our own code, so there is nothing to wait for.
  const fix = useMemo(() => (data ? findFix({ state, data }) : null), [state, data]);
  const fixPreview = useMemo<Preview | undefined>(
    () => fix?.better ? { fix: fix.moves.map((move) => move.id), moves: fix.moves, sleep: fix.pieces.map((piece, index) => ({ key: fix.key, start: piece.start, end: piece.end, ...(index && { part: index + 1 }) })) } : undefined,
    [fix],
  );

  // The example week isn't real, so it has no account and never goes to the AI.
  const ai = useDayIdeas({ account: source.sample ? undefined : account, state, data });

  // The example week has no all-day events, so its meetings are all there is.
  const slots = useMemo(() => {
    const taken = data?.busy ?? (source.sample ? data?.events : undefined);
    return data && taken ? freeSlots({ busy: taken, events: data.events, state, now: data.now }) : null;
  }, [data, state, source]);

  const [phone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches);

  // A sheet would cover a phone's calendar, so there the first suggestion waits to be opened.
  const first = advice?.decisions[0];
  const popup: Open | null = open !== undefined ? open : first && !phone && !fix ? { kind: "suggestion", id: first.id } : null;
  const decision = popup?.kind === "suggestion" ? advice?.decisions.find((item) => item.id === popup.id) : undefined;

  const attention = useMemo(() => decision?.preview?.fix ?? [], [decision]);
  const flagged = useMemo(() => advice?.decisions.flatMap((item) => item.preview?.fix ?? []) ?? [], [advice]);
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
  const changed = advice?.decisions.filter((item) => item.id !== "start" && item.id !== "checkin") ?? [];
  const mark = (item: (typeof changed)[number]) => `${item.id}|${item.title}`;
  const [seen, setSeen] = useState<string[]>();
  // Waits for a save to finish, and doesn't push aside something already being read.
  if (advice && !busy && (seen === undefined || popup === null || (popup.kind === "suggestion" && !decision))) {
    const marks = changed.map(mark);
    if (marks.join() !== seen?.join()) {
      setSeen(marks);
      // Whatever was there on arrival is not news.
      const news = seen && !fix && changed.find((item) => !seen.includes(mark(item)));
      if (news) {
        const day = news.focus ?? news.preview?.sleep[0]?.key;
        if (day) setGoTo({ day });
        setCopied(false);
        setTrying(undefined);
        setOpen({ kind: "suggestion", id: news.id, quick: true });
      }
    }
  }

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
    const day = nightOf(id);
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

  const toggle = (kind: "checkin" | "booking" | "ai" | "more") => show(popup?.kind === kind ? null : { kind });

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
      await inLine(work);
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

  // Sleep blocks aren't touched here. If a change affects them, there will be a suggestion to update.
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
      const id = blockId({ ...block, part: 1 });
      if (times) placed[id] = times;
      else delete placed[id];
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
      setNotice(times ? "New time saved." : "Back to the suggested time.");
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

    // The calendar shows the result, so get out of its way.
    setOpen(null);
    void run(async () => {
      // The undo on offer belongs to an earlier change.
      setUndo(null);
      const next: PlanState = { ...state };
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
        next.placed = { ...next.placed };
        delete next.placed[`${action.night}:sleep`];
        delete next.placed[`${action.night}:wind-down`];
      }
      // Settles the morning's question too.
      if (action.key) next.dismissed = { ...next.dismissed, [action.key]: true };
      if (action.do === "accept") await source.accept!(action.event!);
      save(next);
      await syncBlocks(source, next);
      if (action.do === "tonight") {
        const times = action.preview!.sleep.map((piece) => `${timeLabel(piece.start, zone)} to ${timeLabel(piece.end, zone)}`);
        setNotice(`Done. Tonight is saved: ${times.join(" and ")}.`);
      }
      if (action.do === "protect") setNotice("Done. Your sleep is in your calendar.");
      if (action.do === "accept") setNotice("Invite accepted.");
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

  // Only a yes puts a suggestion in the calendar.
  function acceptIdea(idea: Idea) {
    setOpen(null);
    void run(async () => {
      setUndo(null);
      // Looks again first, as a meeting may have come in a moment ago.
      const fresh = await source.load();
      if (!stillFree(idea, idea.day, { state, data: fresh })) {
        throw new Error("Your calendar just changed, so that time is taken. Nothing was added.");
      }
      const { type, start, end } = idea;
      await source.addActivity!({ type, title: SUGGESTION_TITLES[type], start, end });
      ai.forget(idea);
      setNotice(`${SUGGESTION_TITLES[type]} added to your calendar.`);
    });
  }

  function rejectIdea(idea: Idea) {
    setOpen(null);
    ai.reject(idea.day, idea.type);
    setError("");
    setNotice(`OK, no ${ACTIVITY_NAMES[idea.type]} ${dayName(idea.day)}.`);
  }

  function handleIdea(idea: Idea, answer: "open" | "accept" | "reject") {
    if (busy) return;
    if (answer === "accept") acceptIdea(idea);
    else if (answer === "reject") rejectIdea(idea);
    else show({ kind: "idea", id: idea.id });
  }

  const dayName = (day: string) => (day === dateKey(data!.now, zone) ? "today" : `on ${dayLabel(wallTime(day, 720, zone), zone)}`);

  /** Makes every change on the card, after checking that it still fits. */
  function applyFix(shown: Fix) {
    setOpen(null);
    setTrying(undefined);
    void run(async () => {
      setUndo(null);
      const same = (one: Fix | null) => JSON.stringify([one?.key, one?.moves, one?.pieces]);
      if (same(findFix({ state, data: await source.load() })) !== same(shown)) {
        throw new Error("Your calendar just changed, so nothing was moved. The card has the new times.");
      }
      const next: PlanState = { ...state, placed: shown.placed };
      if (shown.save) {
        next.window = state.window ?? shown.window;
        next.only = state.window === null ? [shown.key] : state.only && [...new Set([...state.only, shown.key])];
      }
      const blank = !data!.blocks.some((block) => block.nightDate === shown.key);
      // Offered even when only a part of it was saved.
      setUndo({ moves: shown.moves, state, blank: blank && shown.save ? shown.key : undefined, night: shown.pieces.length ? shown.key : undefined });
      await inParallel(shown.moves.map((move) => () => source.move(move.id, move.start, move.end)));
      save(next);
      // Only the night on the card. Other saved nights follow by themselves.
      if (shown.pieces.length) await source.sync(savedPlan({ ...next, only: [shown.key] }, await source.load()));
      setNotice("Done. Your day is fixed.");
    });
  }

  function markEvent(mark: string, flexible: boolean) {
    save({ ...state, settings: { ...state.settings, marks: { ...state.settings.marks, [mark]: flexible ? "movable" : "fixed" } } });
  }

  function handleUndo() {
    if (!undo) return;
    void run(async () => {
      await inParallel(undo.moves.map((move) => () => source.move(move.id, move.from.start, move.from.end)));
      const next = undo.state ? { ...state, window: undo.state.window, only: undo.state.only, placed: undo.state.placed } : undo.placed ? { ...state, placed: undo.placed } : state;
      if (undo.blank) {
        // A night that had no sleep saved before goes back to that.
        const now = await source.load();
        await source.sync(savedPlan({ ...next, only: [] }, { ...now, blocks: now.blocks.filter((block) => block.nightDate !== undo.blank) }));
      } else if (undo.night) await source.sync(savedPlan({ ...next, only: [undo.night] }, await source.load()));
      else if (!undo.state) await syncBlocks(source, next);
      save(next);
      setUndo(null);
      setNotice("Moved back.");
    });
  }

  function handleRemove() {
    setOpen(null);
    void run(async () => {
      const count = await source.remove();
      setUndo(null);
      save({ settings: state.settings, window: null });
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
  const aboutEvent = popup?.kind === "suggestion" ? (popup.event ?? (/^(invite|late):/.test(popup.id) && !popup.night ? attention[0] : undefined)) : undefined;
  const aboutNight = popup?.kind === "night" ? popup.night : popup?.kind === "suggestion" ? (popup.night ?? nightOf(popup.id)) : undefined;
  const clicked = popup?.kind === "suggestion" && popup.event ? events.find((event) => event.id === popup.event) : undefined;
  const idea = popup?.kind === "idea" ? ai.ideas.find((item) => item.id === popup.id) : undefined;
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
      null
    );
  }

  const tool = (kind: "checkin" | "booking" | "ai" | "more", label: string) => (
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
  const toolPopover = (kind: "checkin" | "booking" | "ai" | "more", label: string, children: React.ReactNode) => (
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
        {first && !fix && !decision && (
          <button
            type="button"
            onClick={() => openSuggestion(first.id)}
            className="min-h-11 rounded-full bg-[#FFC44D] px-5 font-bold text-[#1D060B] hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white max-md:order-last max-md:w-full"
          >
            {advice.decisions.length === 1 ? "See our suggestion" : `See ${advice.decisions.length} suggestions`}
          </button>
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
      {!source.sample && ai.on === null && <ConsentBar onAnswer={ai.setOn} />}
      <FixCard
        fix={fix}
        events={events}
        zone={zone}
        busy={busy}
        onFix={() => applyFix(fix!)}
        onTry={(on) => setTrying(on ? fixPreview : undefined)}
        onZone={(mark, place) => place && save({ ...state, zones: { ...state.zones, [mark]: place } })}
      />

      <SleepCalendar
        events={events}
        blocks={data.blocks}
        nights={advice.nights}
        asking={asking}
        offer={offer && !decision ? { ...offer, label: offerLabel } : undefined}
        flagged={flagged}
        openNight={aboutNight}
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
        marks={state.settings.marks}
        onMark={markEvent}
        // Without a plan there is no suggested time to go back to.
        placed={state.window === null ? undefined : state.placed}
        onMoveBlock={moveBlock}
        goTo={goTo}
        sheet={popup !== null}
        ideas={ai.ideas}
        roomy={ai.on === true}
        onIdea={handleIdea}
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
              </button>
            )}
            {!source.sample && tool("ai", ai.on ? "AI: on" : "AI: off")}
            {tool("checkin", slept === undefined ? "Log last night" : `Last night: ${hoursLabel(slept)} h`)}
            {slots && tool("booking", "Let clients book")}
            {tool("more", "More")}
          </>
        }
      />

      {(decision || night) && (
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
              advice={advice}
              zone={zone}
              busy={busy}
              copied={copied}
              onAction={handleAction}
              onPreview={setTrying}
              onOpen={openSuggestion}
              onEditEvent={clicked && (() => setEditing(openEvent(clicked, state.settings.marks)))}
              onDetails={popup?.kind === "suggestion" && popup.quick ? () => show({ ...popup, quick: false }) : undefined}
            />
          ) : (
            <NightCard
              name={night!.key === today ? "Tonight" : `${dayLabel(wallTime(night!.key, 720, zone), zone)} night`}
              night={night!}
              tonight={night!.key === today ? advice.tonight : null}
              zone={zone}
              now={data.now}
              onEdit={
                (blockOf(night!.key)?.start ?? 0) > data.now && !isSplit(data.blocks, blockOf(night!.key)!)
                  ? () => setEditing(openBlock(blockOf(night!.key)!, data.now, state.placed))
                  : undefined
              }
            />
          )}
        </Popover>
      )}
      {idea && (
        <Popover key={idea.id} label="Suggestion" anchor={() => document.getElementsByClassName(ideaClass(idea.id))[0] ?? null} takeFocus onClose={() => show(null)}>
          <IdeaCard idea={idea} zone={zone} busy={busy} onAccept={() => acceptIdea(idea)} onReject={() => rejectIdea(idea)} />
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
      {!source.sample && toolPopover(
        "ai",
        "AI suggestions",
        <AiCard on={ai.on === true} status={ai.status} count={ai.ideas.length} usesAi={ai.usesAi} onSwitch={ai.setOn} />,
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
            onMark={markEvent}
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
            className={`pointer-events-auto flex items-center gap-4 rounded-2xl px-5 py-2 text-[17px] shadow-2xl ${error ? "bg-[#FFD9CE] text-[#5C1505]" : "bg-white text-[#1D060B]"}`}
          >
            <span className="py-2">{message}</span>
            {!busy && undo && (
              <button type="button" onClick={handleUndo} className="min-h-11 font-bold underline underline-offset-4">
                {!undo.placed && !undo.state && undo.moves.length > 0 ? (undo.moves.length === 1 ? "Move it back" : "Move them back") : "Undo"}
              </button>
            )}
            {!busy && (
              <button
                type="button"
                aria-label="Close message"
                onClick={() => {
                  setError("");
                  setNotice("");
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
