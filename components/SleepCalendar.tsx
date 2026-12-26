"use client";

import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { type DateClickArg, type EventResizeDoneArg } from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import type {
  DateSelectArg,
  DatesSetArg,
  DayHeaderContentArg,
  EventClickArg,
  EventContentArg,
  EventDropArg,
  EventInput,
} from "@fullcalendar/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MINIMUM_HOURS,
  blockId,
  dateKey,
  dayLabel,
  hoursLabel,
  isActivity,
  minuteOfDay,
  timeLabel,
  wallTime,
  type Block,
  type EventChange,
  type Night,
  type Placed,
  type PlannerEvent,
  type Preview,
  type Times,
} from "../lib/sleepPlanner";
import EventDialog, { type OpenEvent } from "./EventDialog";

const calendarPlugins = [dayGridPlugin, timeGridPlugin, interactionPlugin];

// The side list, in the style of "My calendars". Each row can be hidden.
const LAYERS = [
  { key: "meeting", label: "Meetings", color: "#039be5" },
  { key: "pending", label: "Invites to answer", color: "#039be5" },
  { key: "sleep", label: "Sleep", color: "#3f51b5" },
  { key: "extra", label: "To-do list, naps and breaks", color: "#616161" },
] as const;

type Layer = (typeof LAYERS)[number]["key"];

const COLORS = {
  meeting: { backgroundColor: "#039be5", borderColor: "#039be5", textColor: "#ffffff" },
  pending: { backgroundColor: "#ffffff", borderColor: "#039be5", textColor: "#0277bd" },
  sleep: { backgroundColor: "#3f51b5", borderColor: "#3f51b5", textColor: "#ffffff" },
  nap: { backgroundColor: "#7986cb", borderColor: "#7986cb", textColor: "#ffffff" },
  activity: { backgroundColor: "#0b8043", borderColor: "#0b8043", textColor: "#ffffff" },
  "wind-down": { backgroundColor: "#616161", borderColor: "#616161", textColor: "#ffffff" },
};

// Sleep that is too short, or has a meeting in it.
const SHORT = { backgroundColor: "#b8432a", borderColor: "#b8432a", textColor: "#ffffff" };

// Events the sleep plan suggests changing.
const FIX = { backgroundColor: "#c5221f", borderColor: "#c5221f", textColor: "#ffffff" };

export const BLOCK_TITLES: Record<Block["type"], string> = {
  sleep: "Sleep",
  "second-sleep": "Sleep, second part",
  nap: "Nap",
  "wind-down": "To-do list",
  walk: "Walk outside",
  coffee: "Coffee",
  focus: "Focus time",
  break: "Short break",
};

const isSleep = (block: Block) => block.type === "sleep" || block.type === "second-sleep";
const colorOf = (block: Block) =>
  isActivity(block) ? COLORS.activity : COLORS[isSleep(block) ? "sleep" : (block.type as "nap" | "wind-down")];

// FullCalendar draws in this computer's time zone. Handing it the clock time in
// the plan's zone, without an offset, shows that zone's times wherever you are.
function wallClock(ms: number, zone: string) {
  const minutes = minuteOfDay(ms, zone);
  const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
  const minute = String(minutes % 60).padStart(2, "0");
  return `${dateKey(ms, zone)}T${hour}:${minute}:00`;
}

// The other way: a spot on the grid, read as clock time in the plan's zone.
function fromGrid(date: Date, zone: string) {
  const two = (value: number) => String(value).padStart(2, "0");
  const key = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return wallTime(key, date.getHours() * 60 + date.getMinutes(), zone);
}

const HOUR = 3_600_000;

const month = (date: Date, style: "short" | "long" = "long") => date.toLocaleString("en-US", { month: style });

// "December 2026", or "Dec 2026 – Jan 2027" when the week crosses a boundary.
function rangeTitle(view: string, start: Date, end: Date) {
  if (view === "timeGridDay") return `${month(start)} ${start.getDate()}, ${start.getFullYear()}`;
  const last = new Date(end.getTime() - 1);
  if (view === "dayGridMonth" || start.getMonth() === last.getMonth()) {
    return `${month(start)} ${start.getFullYear()}`;
  }
  const from = start.getFullYear() === last.getFullYear() ? "" : ` ${start.getFullYear()}`;
  return `${month(start, "short")}${from} – ${month(last, "short")} ${last.getFullYear()}`;
}

function MiniMonth({
  shown,
  today,
  onPick,
}: {
  shown: { start: Date; end: Date };
  today: Date;
  onPick: (date: Date) => void;
}) {
  const [offset, setOffset] = useState(0);
  const first = new Date(shown.start.getFullYear(), shown.start.getMonth() + offset, 1);
  const days = Array.from(
    { length: 42 },
    (_, index) => new Date(first.getFullYear(), first.getMonth(), index + 1 - first.getDay()),
  );
  const arrow = "h-7 w-7 rounded-full text-lg leading-none hover:bg-[#e9eef6]";

  return (
    <div className="select-none">
      <div className="flex items-center gap-1 pb-1 pl-2">
        <p className="mr-auto text-sm font-medium">
          {month(first)} {first.getFullYear()}
        </p>
        <button type="button" aria-label="Previous month" onClick={() => setOffset(offset - 1)} className={arrow}>
          ‹
        </button>
        <button type="button" aria-label="Next month" onClick={() => setOffset(offset + 1)} className={arrow}>
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 justify-items-center text-[10px]">
        {["S", "M", "T", "W", "T", "F", "S"].map((letter, index) => (
          <span key={index} aria-hidden="true" className="py-1 text-[#444746]">
            {letter}
          </span>
        ))}
        {days.map((day) => {
          const isToday = day.toDateString() === today.toDateString();
          // A day or week is shaded. A whole month isn't.
          const inView = day >= shown.start && day < shown.end && shown.end.getTime() - shown.start.getTime() < 8 * 86_400_000;
          return (
            <button
              key={day.toISOString()}
              type="button"
              aria-label={day.toDateString()}
              onClick={() => {
                setOffset(0);
                onPick(day);
              }}
              className={`my-px h-6 w-6 rounded-full ${
                isToday
                  ? "bg-[#0b57d0] font-medium text-white"
                  : inView
                    ? "bg-[#d3e3fd] text-[#041e49]"
                    : `hover:bg-[#e9eef6] ${day.getMonth() === first.getMonth() ? "" : "text-[#8a8d91]"}`
              }`}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function dayHeader({ date, view, isToday }: DayHeaderContentArg) {
  const weekday = date.toLocaleString("en-US", { weekday: "short" }).toUpperCase();
  if (view.type === "dayGridMonth") return <span className="gc-weekday">{weekday}</span>;
  return (
    <span className="flex flex-col items-center">
      <span className={`gc-weekday ${isToday ? "!text-[#0b57d0]" : ""}`}>{weekday}</span>
      <span className={`gc-date ${isToday ? "gc-today" : ""}`}>{date.getDate()}</span>
    </span>
  );
}

/** Hours an event would slide down the grid. Another day has no path to show. */
function slideHours(preview: Preview | undefined, id: string, zone: string) {
  const move = preview?.moves.find((item) => item.id === id);
  if (!move || dateKey(move.start, zone) !== dateKey(move.from.start, zone)) return undefined;
  const hours = (move.start - move.from.start) / HOUR;
  return { top: hours, bottom: hours };
}

/** Where a saved sleep would go. Null when it would be gone, undefined when nothing is suggested for it. */
function plannedFor(preview: Preview | undefined, block: Block): Times | null | undefined {
  const night = isSleep(block) ? preview?.sleep.find((item) => item.key === block.nightDate) : undefined;
  return night && (block.type === "sleep" ? night : (night.second ?? null));
}

/** Hours each end of a saved sleep would shift. A change of day has no path to show. */
function sleepShift(preview: Preview | undefined, block: Block, zone: string) {
  const night = plannedFor(preview, block);
  if (!night || (night.start === block.start && night.end === block.end)) return undefined;
  const sameDay = (a: number, b: number) => dateKey(a, zone) === dateKey(b, zone);
  if (!sameDay(night.start, block.start) || !sameDay(night.end, block.end)) return undefined;
  return { top: (night.start - block.start) / HOUR, bottom: (night.end - block.end) / HOUR };
}

function sleepMotion(preview: Preview | undefined, block: Block, zone: string) {
  if (sleepShift(preview, block, zone)) return "gc-stretch";
  const night = plannedFor(preview, block);
  return night === null || (night && (night.start !== block.start || night.end !== block.end)) ? "gc-vanish" : "";
}

/** The hours of a suggested night, both parts together. */
const nightHours = ({ start, end, second }: Preview["sleep"][number]) =>
  (end - start + (second ? second.end - second.start : 0)) / HOUR;

/** Whether the preview moves this event to another day, where it can't slide to. */
function leaves(preview: Preview | undefined, id: string, zone: string) {
  return preview?.moves.some((item) => item.id === id) && !slideHours(preview, id, zone);
}

type Motion = { top: number; bottom: number };

// The preview is only drawn: the event itself stays put until the user confirms.
// Set from the content, as the calendar keeps an event's element when it changes.
const setMotion = (motion: Motion | undefined) => (content: HTMLElement | null) => {
  const style = content?.closest<HTMLElement>(".fc-event")?.style;
  style?.setProperty("--top", String(motion?.top ?? 0));
  style?.setProperty("--bottom", String(motion?.bottom ?? 0));
};

/** What a sleep block says: how long, when, and whether there is something to do. */
type SleepText = { title: string; times: string; ask?: string; loading?: boolean };

function eventContent({ event, timeText, view, isEnd }: EventContentArg) {
  const { movesTo, sleep, motion } = event.extendedProps as { movesTo?: string; sleep?: SleepText; motion?: Motion };
  if (sleep && view.type !== "dayGridMonth") {
    return (
      <div ref={setMotion(motion)} className="gc-event gc-sleep">
        {/* First, so the text wraps around it in the top right corner. */}
        {/* Past midnight a night is drawn in two parts. The morning has the room. */}
        {sleep.ask && isEnd && (
          <button type="button" className="gc-ask" aria-busy={sleep.loading}>
            {sleep.loading && <span aria-hidden="true" className="gc-spinner" />}
            {sleep.ask}
          </button>
        )}
        <span className="gc-event-title">{sleep.title}</span> <span>{sleep.times}</span>
      </div>
    );
  }
  // An outline of where something was, which has no text.
  if (!event.title) return null;
  const short = !event.end || !event.start || event.end.getTime() - event.start.getTime() < 3_600_000;
  // Events under an hour get one line, "Title, 10am", as there's no room for two.
  const oneLine = short || view.type === "dayGridMonth";
  if (movesTo) {
    const from = timeText.split(" – ")[0];
    return (
      <div ref={setMotion(motion)} className={`gc-event ${oneLine ? "gc-event-line" : ""}`} title={`${event.title}: ${from} to ${movesTo}`}>
        <span className="gc-event-title">
          Move to {movesTo}
        </span>
        <span>{event.title}</span>
      </div>
    );
  }
  return (
    <div ref={setMotion(motion)} className={`gc-event ${oneLine ? "gc-event-line" : ""}`}>
      <span className="gc-event-title">
        {event.title}
        {oneLine && ","}
      </span>
      <span>{oneLine ? timeText.split(" – ")[0] : timeText}</span>
    </div>
  );
}

/** The time a marked event would move to, with the day if that changes. */
function moveLabel(preview: Preview | undefined, id: string, zone: string) {
  const move = preview?.moves.find((item) => item.id === id);
  if (!move) return undefined;
  const sameDay = dateKey(move.start, zone) === dateKey(move.from.start, zone);
  return `${sameDay ? "" : `${dayLabel(move.start, zone, "short")} `}${timeLabel(move.start, zone)}`;
}

const DAY = 24 * HOUR;

/** A sleep, to-do list or nap block, ready for the dialog. */
export function openBlock(block: Block, now: number, placed?: Placed): OpenEvent {
  return {
    id: blockId(block),
    block,
    placed: placed?.[blockId(block)] !== undefined,
    title: BLOCK_TITLES[block.type],
    start: block.start,
    end: block.end,
    canEdit: block.start > now,
    repeats: false,
    guests: 0,
    link: null,
    note: block.start > now ? undefined : "This has already started.",
  };
}

/** Any other event, ready for the dialog. */
export function openEvent(event: PlannerEvent): OpenEvent {
  return {
    id: event.id,
    title: event.title,
    start: event.start,
    end: event.end,
    canEdit: event.canEdit,
    repeats: event.seriesId !== null,
    guests: event.others.length,
    link: event.link,
    note: event.canEdit ? undefined : "Only the organizer can change this event.",
  };
}

/** How the pop-ups find what they point at. */
export const eventClass = (id: string) => `gc-id-${id}`;
export const nightClass = (key: string) => `gc-night-${key}`;

type SleepCalendarProps = {
  events: PlannerEvent[];
  blocks: Block[];
  nights: Night[];
  /** Nights with a suggestion waiting. */
  asking: string[];
  /** Those where it is only about the day after. */
  ideas: string[];
  /** A button for a night that has nothing saved yet, so no block to carry one. */
  offer?: { key: string; start: number; end: number; label: string };
  /** Events with a suggestion waiting, by id. */
  flagged: string[];
  /** The night a pop-up is open on. */
  openNight?: string;
  /** That pop-up is still on its way, so the night's button shows a spinner. */
  loading?: boolean;
  /** Changes the sleep plan suggests, drawn over the calendar. */
  preview?: Preview;
  /** Events the open suggestion is about, by id. */
  attention: string[];
  /** Acts the preview out: "hover" goes there and stays while an option is open. "touch" goes there and back, once. */
  play?: "hover" | "touch";
  /** An event was clicked. True when a suggestion opened for it, instead of the event itself. */
  onPick: (id: string) => boolean;
  onPickNight: (key: string) => void;
  zone: string;
  now: number;
  /** A real calendar, where guests get emails. */
  googleLink: boolean;
  /** The days on screen changed: another view, or another date. */
  onRangeChange?: (start: Date, end: Date) => void;
  busy: boolean;
  /** Events must not change while one is being dragged or resized. */
  onDragging: (dragging: boolean) => void;
  /** Both resolve to an error message, or null once saved. */
  onSave: (change: EventChange) => Promise<string | null>;
  onDelete: (id: string, notify: boolean) => Promise<string | null>;
  /** Blocks the user has moved, which can go back to the suggested time. */
  placed?: Placed;
  onMoveBlock: (block: Block, times: Times | null) => Promise<string | null>;
  /** A day to bring on screen. A new object goes there again. */
  goTo?: { day: string };
  /** A phone has a sheet open, so there is no room for the bar at the top. */
  sheet?: boolean;
  /** More buttons for the bar at the top. */
  tools?: React.ReactNode;
};

export const pill =
  "inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border border-[#747775] px-4 text-sm font-medium hover:bg-[#e9eef6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b57d0]";
const round =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none hover:bg-[#e9eef6] focus-visible:outline-2 focus-visible:outline-[#0b57d0]";

export default function SleepCalendar({
  events,
  blocks,
  nights,
  asking,
  ideas,
  offer,
  flagged,
  openNight,
  loading = false,
  preview,
  attention,
  play,
  onPick,
  onPickNight,
  zone,
  now,
  googleLink,
  onRangeChange,
  busy,
  onDragging,
  onSave,
  onDelete,
  placed,
  onMoveBlock,
  goTo,
  sheet = false,
  tools,
}: SleepCalendarProps) {
  const calendarRef = useRef<FullCalendar>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [isMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [sidebar, setSidebar] = useState(() => false);
  const [title, setTitle] = useState("");
  const [view, setView] = useState(isMobile ? "timeGridDay" : "timeGridWeek");
  const [shown, setShown] = useState<{ start: Date; end: Date } | null>(null);
  const [hidden, setHidden] = useState<Partial<Record<Layer, boolean>>>({});
  const [selected, setSelected] = useState<OpenEvent | null>(null);
  const close = useCallback(() => setSelected(null), []);
  // Follows the clock, so a tab left open overnight still knows the day.
  const today = wallClock(now, zone);
  const [jumps, setJumps] = useState(0);
  const skipScroll = useRef(false);
  /** The press now under way began on a button that has no block around it. */
  const onOffer = useRef(false);
  const [offset] = useState(
    () =>
      new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
        .formatToParts(now)
        .find((part) => part.type === "timeZoneName")?.value ?? "",
  );

  // The preview slides by hours, so it needs to know how tall one is.
  function measure() {
    const slot = gridRef.current?.querySelector(".fc-timegrid-slot-lane");
    if (slot) gridRef.current!.style.setProperty("--hour", `${slot.getBoundingClientRect().height * 4}px`);
  }

  // The grid changes width when the side list opens, without a window resize.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      calendarRef.current?.getApi().updateSize();
      measure();
    });
    observer.observe(gridRef.current!);
    return () => observer.disconnect();
  }, []);

  // Letting go of an option slides everything back. After a save it is already where it
  // should be, so there it must not.
  const [was, setWas] = useState({ play, events, blocks, back: false });
  if (was.play !== play || was.events !== events || was.blocks !== blocks) {
    const same = was.events === events && was.blocks === blocks;
    setWas({ play, events, blocks, back: was.play === "hover" && !play && same && !busy });
  }

  const calendarEvents = useMemo<EventInput[]>(
    () => [
      ...events
        .filter((event) => !hidden[event.status === "pending" ? "pending" : "meeting"])
        .map((event) => ({
          id: event.id,
          title: event.title,
          start: wallClock(event.start, zone),
          end: wallClock(event.end, zone),
          ...(attention.includes(event.id) ? FIX : COLORS[event.status === "pending" ? "pending" : "meeting"]),
          classNames: [
            eventClass(event.id),
            attention.includes(event.id) ? "gc-fix" : flagged.includes(event.id) ? "gc-flag" : "",
            play && slideHours(preview, event.id, zone) ? "gc-slide" : "",
            play && leaves(preview, event.id, zone) ? "gc-leave" : "",
            play && preview?.away?.includes(event.id) ? "gc-away" : "",
          ],
          editable: event.canEdit,
          extendedProps: { event, movesTo: moveLabel(preview, event.id, zone), motion: play && slideHours(preview, event.id, zone) },
        })),
      // A meeting that goes to another day shows up there.
      ...(play !== "hover" ? [] : events)
        .filter((event) => leaves(preview, event.id, zone) && !hidden[event.status === "pending" ? "pending" : "meeting"])
        .map((event) => {
          const move = preview!.moves.find((item) => item.id === event.id)!;
          return {
            id: `preview-move-${event.id}`,
            title: event.title,
            start: wallClock(move.start, zone),
            end: wallClock(move.start + event.end - event.start, zone),
            ...COLORS.meeting,
            classNames: ["gc-appear"],
            editable: false,
          };
        }),
      // Where things were, for as long as they are drawn somewhere else.
      ...(play !== "hover" || view === "dayGridMonth"
        ? []
        : [
            ...events.filter((event) => !hidden[event.status === "pending" ? "pending" : "meeting"] && slideHours(preview, event.id, zone)),
            ...blocks.filter((block) => (!hidden.sleep && sleepShift(preview, block, zone)) || (!hidden.extra && block.id && slideHours(preview, block.id, zone))),
          ]
      ).map((item) => ({
        id: `was-${item.id ?? item.start}`,
        start: wallClock(item.start, zone),
        end: wallClock(item.end, zone),
        display: "background",
        classNames: ["gc-was"],
      })),
      // In the background, so meetings keep their full width on top of it.
      ...(hidden.sleep || view === "dayGridMonth" ? [] : (preview?.sleep ?? []))
        .flatMap((night) => [
          { key: night.key, type: "sleep", start: night.start, end: night.end },
          ...(night.second ? [{ key: night.key, type: "second-sleep", ...night.second }] : []),
        ])
        // Saved sleep that acts out the change itself needs no second block.
        .filter((night) => {
          const block = blocks.find((item) => item.type === night.type && item.nightDate === night.key);
          if (!block) return true;
          if (block.start === night.start && block.end === night.end) return false;
          return play ? !sleepShift(preview, block, zone) : !preview?.moves.length;
        })
        .map((night) => ({
        id: `ghost-${night.type}-${night.key}`,
        start: wallClock(night.start, zone),
        end: wallClock(night.end, zone),
        display: "background",
        classNames: ["gc-ghost-bg", nightClass(night.key), play ? "gc-appear" : ""],
        extendedProps: {
          sleep: {
            title: "Suggested sleep",
            times: `${timeLabel(night.start, zone)} – ${timeLabel(night.end, zone)}, ${hoursLabel((night.end - night.start) / HOUR)} hours`,
          } satisfies SleepText,
        },
      })),
      ...(offer && !hidden.sleep && view !== "dayGridMonth"
        ? [{
            id: "offer",
            start: wallClock(offer.start, zone),
            end: wallClock(offer.end, zone),
            display: "background",
            classNames: ["gc-offer"],
            extendedProps: { night: offer.key, sleep: { title: "", times: "", ask: offer.label } satisfies SleepText },
          }]
        : []),
      ...(preview?.nap && !hidden.extra
        ? [{
            id: "preview-nap",
            title: BLOCK_TITLES.nap,
            start: wallClock(preview.nap.start, zone),
            end: wallClock(preview.nap.end, zone),
            ...COLORS.nap,
            classNames: ["gc-appear"],
            editable: false,
          }]
        : []),
      ...(hidden.extra ? [] : (preview?.add ?? [])).map((block) => ({
        id: `preview-${block.type}`,
        title: BLOCK_TITLES[block.type],
        start: wallClock(block.start, zone),
        end: wallClock(block.end, zone),
        ...colorOf(block),
        classNames: ["gc-add"],
        editable: false,
      })),
      ...blocks
        .filter((block) => !hidden[isSleep(block) ? "sleep" : "extra"])
        .map((block) => {
          const night = isSleep(block) ? nights.find((item) => item.key === block.nightDate) : undefined;
          const part = hoursLabel((block.end - block.start) / HOUR);
          // Half of a split night says so, or it would look like far too little sleep.
          const hours = night?.second ? `${part} of ${hoursLabel(night.hours)} hours` : `${part} hours`;
          // While it is acted out, it says what it would become.
          const shift = play === "hover" ? sleepShift(preview, block, zone) : undefined;
          const next = shift && preview!.sleep.find((item) => item.key === block.nightDate)!;
          const times = shift ? plannedFor(preview, block)! : block;
          const nextPart = hoursLabel((times.end - times.start) / HOUR);
          const slides = isActivity(block) && block.id ? slideHours(preview, block.id, zone) : undefined;
          const poor = next ? nightHours(next) < MINIMUM_HOURS : night?.state === "short" || night?.state === "clash";
          return {
            id: `${block.type}-${block.nightDate}`,
            title: BLOCK_TITLES[block.type],
            start: wallClock(block.start, zone),
            end: wallClock(block.end, zone),
            ...(poor ? SHORT : colorOf(block)),
            classNames: [
              play ? sleepMotion(preview, block, zone) : "",
              isActivity(block) && block.id ? eventClass(block.id) : "",
              play && slides ? "gc-slide" : "",
              isSleep(block) ? nightClass(block.nightDate) : "",
              isSleep(block) && openNight === block.nightDate ? "gc-open" : "",
            ],
            editable: block.start > now,
            // The others are too short to grab by an edge.
            durationEditable: block.start > now && (isSleep(block) || block.type === "focus"),
            extendedProps: {
              block,
              motion: play && (slides ?? sleepShift(preview, block, zone)),
              movesTo: slides && moveLabel(preview, block.id!, zone),
              sleep: isSleep(block) ? ({
                // The saved block may be longer than what a new meeting leaves of the night.
                title: next ? `Sleep, ${nextPart}${next.second ? ` of ${hoursLabel(nightHours(next))}` : ""} hours` : night?.state === "short" ? `Only ${hoursLabel(night.hours)} hours` : `Sleep, ${hours}`,
                times: `${timeLabel(times.start, zone)} – ${timeLabel(times.end, zone)}`,
                ask: !next && block.type === "sleep" && asking.includes(block.nightDate) && (openNight !== block.nightDate || loading) ? (ideas.includes(block.nightDate) ? `Plan ${dayLabel(night?.second?.end ?? block.end, zone)}` : poor ? "Fix this" : "1 suggestion") : undefined,
                loading: loading && openNight === block.nightDate,
              } satisfies SleepText) : undefined,
            },
          };
        }),
    ],
    [events, blocks, nights, asking, ideas, offer, flagged, openNight, loading, preview, attention, play, zone, hidden, view, now],
  );

  // Day view is taller than the screen, so bring the suggested change into sight.
  const dayStart = view === "timeGridDay" ? shown?.start.getTime() : undefined;
  const changes = [
    ...events.filter((event) => preview?.fix.includes(event.id)).map((event) => event.start),
    ...(preview?.sleep ?? []).map((night) => night.start),
  ].map((ms) => new Date(wallClock(ms, zone)).getTime());
  const firstChange = changes.length ? Math.min(...changes) : undefined;
  useEffect(() => {
    const skip = skipScroll.current;
    skipScroll.current = false;
    if (skip || dayStart === undefined || firstChange === undefined) return;
    calendarRef.current?.getApi().scrollToTime({ milliseconds: Math.max(0, firstChange - dayStart - HOUR) });
  }, [dayStart, firstChange]);

  // Only when asked, and not when that day is already on screen.
  const lastGoTo = useRef<{ day: string }>(undefined);
  useEffect(() => {
    const api = calendarRef.current?.getApi();
    if (!goTo || !api || lastGoTo.current === goTo) return;
    lastGoTo.current = goTo;
    const day = new Date(`${goTo.day}T00:00:00`);
    // The calendar redraws at once, which React doesn't allow from inside an effect.
    if (day < api.view.currentStart || day >= api.view.currentEnd) window.setTimeout(() => api.gotoDate(goTo.day), 0);
  }, [goTo]);

  function handleDatesSet(info: DatesSetArg) {
    const { currentStart, currentEnd, type } = info.view;
    setTitle(rangeTitle(type, currentStart, currentEnd));
    setView(type);
    setShown({ start: currentStart, end: currentEnd });
    requestAnimationFrame(measure);
    onRangeChange?.(new Date(fromGrid(info.start, zone)), new Date(fromGrid(info.end, zone)));
  }

  function handleEventClick(info: EventClickArg) {
    info.jsEvent.preventDefault();
    const item = info.event.extendedProps as { event?: PlannerEvent; block?: Block; night?: string };
    // Around that button is empty calendar, where a click adds an event as usual.
    if (item.night && !onOffer.current) return;
    const night = item.night ?? (item.block && isSleep(item.block) ? item.block.nightDate : undefined);
    if (night) onPickNight(night);
    else if (item.event) {
      if (!onPick(item.event.id)) setSelected(openEvent(item.event));
    } else if (item.block) setSelected(openBlock(item.block, now, placed));
  }

  function openNew(start: number, end = start + HOUR) {
    setSelected({ title: "", start, end, canEdit: true, repeats: false, guests: 0, link: null });
  }

  // A day in month view has no time, so start at 9am.
  function openDay(date: Date) {
    openNew(fromGrid(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9), zone));
  }

  // Shows the current time too, as today may already be on screen.
  function handleToday() {
    const current = new Date(today);
    // Changing the day would otherwise scroll to a suggestion instead.
    skipScroll.current = view === "timeGridDay" && !!shown && (current < shown.start || current >= shown.end);
    api()?.today();
    api()?.scrollToTime({ minutes: Math.max(0, minuteOfDay(now, zone) - 60) });
    // Brings the small month back as well.
    setJumps(jumps + 1);
  }

  function handleCreate() {
    const current = new Date(today);
    if (shown && (current < shown.start || current >= shown.end)) openDay(shown.start);
    else openNew(Math.ceil(now / HOUR) * HOUR);
  }

  function handleDateClick(info: DateClickArg) {
    // The button is part of the background, so a click on it lands here too.
    if (onOffer.current) return;
    if (info.allDay) openDay(info.date);
    else openNew(fromGrid(info.date, zone));
  }

  function handleSelect(info: DateSelectArg) {
    api()?.unselect();
    if (info.allDay) openDay(info.start);
    else openNew(fromGrid(info.start, zone), fromGrid(info.end, zone));
  }

  async function handleMoved(info: EventDropArg | EventResizeDoneArg) {
    const { event, block } = info.event.extendedProps as { event?: PlannerEvent; block?: Block };
    if (busy || !info.event.start || !info.event.end) return info.revert();
    const times = { start: fromGrid(info.event.start, zone), end: fromGrid(info.event.end, zone) };
    if (block && (await onMoveBlock(block, times))) info.revert();
    if (!event) return;
    // Guests would get an email, so ask before saving a drag.
    if (googleLink && event.others.length > 0) {
      info.revert();
      setSelected({ ...openEvent(event), ...times, saved: { start: event.start, end: event.end } });
      return;
    }
    if (await onSave({ id: event.id, times, notify: false })) info.revert();
  }

  const api = () => calendarRef.current?.getApi();

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#f8fafd] font-[family-name:var(--font-roboto)] text-[#1f1f1f]">
      <header className={`flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 md:h-16 md:flex-nowrap ${sheet ? "max-md:hidden" : ""}`}>
        <button
          type="button"
          aria-label="Side list"
          aria-expanded={sidebar}
          onClick={() => setSidebar(!sidebar)}
          className={`${round} hidden md:flex`}
        >
          ☰
        </button>
        <button type="button" onClick={handleCreate} className={pill}>
          + Create
        </button>
        <button type="button" onClick={handleToday} className={pill}>
          Today
        </button>
        <div className="flex">
          <button type="button" aria-label="Previous" onClick={() => api()?.prev()} className={round}>
            ‹
          </button>
          <button type="button" aria-label="Next" onClick={() => api()?.next()} className={round}>
            ›
          </button>
        </div>
        <h2 className="mr-auto min-w-0 truncate text-lg font-normal max-md:sr-only lg:text-[22px]">{title}</h2>
        <div className="flex gap-2 [scrollbar-width:none] max-md:order-last max-md:w-full max-md:overflow-x-auto max-md:py-1">{tools}</div>
        <select
          aria-label="View"
          value={view}
          onChange={(event) => api()?.changeView(event.target.value)}
          className={`${pill} cursor-pointer bg-transparent px-3 max-md:ml-auto`}
        >
          <option value="timeGridDay">Day</option>
          <option value="timeGridWeek">Week</option>
          <option value="dayGridMonth">Month</option>
        </select>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {sidebar && shown && (
          <nav aria-label="Calendars" className="hidden w-60 shrink-0 flex-col gap-6 overflow-y-auto px-4 pt-2 md:flex">
            <MiniMonth key={jumps} shown={shown} today={new Date(today)} onPick={(date) => api()?.gotoDate(date)} />
            <fieldset>
              <legend className="pb-2 text-sm font-medium">My calendars</legend>
              {LAYERS.map((layer) => (
                <label key={layer.key} className="flex h-8 cursor-pointer items-center gap-3 rounded-md px-1 text-sm hover:bg-[#e9eef6]">
                  <input
                    type="checkbox"
                    checked={!hidden[layer.key]}
                    onChange={() => setHidden({ ...hidden, [layer.key]: !hidden[layer.key] })}
                    className="h-[18px] w-[18px]"
                    style={{ accentColor: layer.color }}
                  />
                  {layer.label}
                </label>
              ))}
            </fieldset>
          </nav>
        )}

        <section aria-label="Your calendar" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-2 pb-3 max-md:pt-2 md:pl-3">
          <div
            ref={gridRef}
            // Noted at the start, as the calendar may redraw before the click is done.
            onPointerDownCapture={(event) => {
              onOffer.current = (event.target as Element).closest(".gc-offer .gc-ask") !== null;
            }}
            data-play={play}
            data-back={was.back || undefined}
            className="sleep-calendar min-h-0 flex-1 overflow-hidden rounded-3xl bg-white pt-1 pr-2"
            style={{ "--zone": `"${offset}"` } as React.CSSProperties}
          >
            <FullCalendar
              ref={calendarRef}
              plugins={calendarPlugins}
              initialView={isMobile ? "timeGridDay" : "timeGridWeek"}
              initialDate={today}
              now={today}
              firstDay={new Date(today).getDay()}
              headerToolbar={false}
              height="100%"
              expandRows
              // Side by side, so one never covers another's text.
              slotEventOverlap={false}
              nowIndicator
              // Keeps a 5-minute block from pushing the sleep block beside it.
              eventMinHeight={12}
              scrollTime="00:00:00"
              scrollTimeReset={false}
              // A grabbed event jumps to the middle of its row, so rows are as
              // small as the drag steps. Only the hour lines are drawn.
              slotDuration="00:15:00"
              // A night ends the next morning, so a day runs until 2pm after it.
              views={{ timeGridDay: { slotMaxTime: "38:00:00" } }}
              slotLaneClassNames={({ time }) => (time && time.milliseconds >= DAY ? ["gc-next-day"] : [])}
              slotLabelContent={({ time, text }) =>
                time.milliseconds === DAY && shown ? (
                  <b className="text-[#0b57d0]">
                    {new Date(shown.start.getTime() + 1.5 * DAY).toLocaleString("en-US", { weekday: "short" }).toUpperCase()}
                  </b>
                ) : (
                  text
                )
              }
              slotLabelInterval="01:00:00"
              slotLabelFormat={{ hour: "numeric", hour12: true }}
              eventTimeFormat={{ hour: "numeric", minute: "2-digit", omitZeroMinute: true, meridiem: "short" }}
              defaultRangeSeparator=" – "
              allDaySlot={false}
              events={calendarEvents}
              datesSet={handleDatesSet}
              eventClick={handleEventClick}
              // A click adds an hour. Dragging picks the length.
              dateClick={handleDateClick}
              selectable
              selectMirror
              selectMinDistance={5}
              select={handleSelect}
              snapDuration="00:15:00"
              eventResizableFromStart
              eventDragStart={() => onDragging(true)}
              eventDragStop={() => onDragging(false)}
              eventResizeStart={() => onDragging(true)}
              eventResizeStop={() => onDragging(false)}
              eventDrop={handleMoved}
              eventResize={handleMoved}
              dayHeaderContent={dayHeader}
              eventContent={eventContent}
              // Month view draws filled bars, not outlined dots.
              eventDisplay="block"
            />
          </div>
        </section>
      </div>

      {selected && (
        <EventDialog
          key={`${selected.id}-${selected.start}`}
          event={selected}
          zone={zone}
          busy={busy}
          emailsGuests={googleLink}
          onSave={(change) => (selected.block ? onMoveBlock(selected.block, change.times!) : onSave(change))}
          onDelete={onDelete}
          onReset={selected.block && selected.placed ? () => onMoveBlock(selected.block!, null) : undefined}
          onClose={close}
        />
      )}
    </div>
  );
}
