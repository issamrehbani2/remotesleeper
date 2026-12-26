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
  blockId,
  dateKey,
  dayLabel,
  lengthLabel,
  minuteOfDay,
  timeLabel,
  wallTime,
  type Block,
  type EventChange,
  kindOf,
  type Settings,
  type Night,
  type Placed,
  type PlannerEvent,
  type Preview,
  type Times,
} from "../lib/sleepPlanner";
import type { Idea } from "../lib/useDayIdeas";
import { SUGGESTION_TITLES } from "../lib/sleepPlanner";
import EventDialog, { type OpenEvent } from "./EventDialog";

const calendarPlugins = [dayGridPlugin, timeGridPlugin, interactionPlugin];

// The side list, in the style of "My calendars". Each row can be hidden.
const LAYERS = [
  { key: "meeting", label: "Meetings", color: "#039be5" },
  { key: "pending", label: "Invites to answer", color: "#039be5" },
  { key: "sleep", label: "Sleep", color: "#3f51b5" },
  { key: "extra", label: "To-do list, activities", color: "#0b8043" },
] as const;

type Layer = (typeof LAYERS)[number]["key"];

const COLORS = {
  meeting: { backgroundColor: "#039be5", borderColor: "#039be5", textColor: "#ffffff" },
  pending: { backgroundColor: "#ffffff", borderColor: "#039be5", textColor: "#0277bd" },
  sleep: { backgroundColor: "#3f51b5", borderColor: "#3f51b5", textColor: "#ffffff" },
  nap: { backgroundColor: "#7986cb", borderColor: "#7986cb", textColor: "#ffffff" },
  activity: { backgroundColor: "#0b8043", borderColor: "#0b8043", textColor: "#ffffff" },
  "wind-down": { backgroundColor: "#0b8043", borderColor: "#0b8043", textColor: "#ffffff" },
};

// Sleep that is too short.
const SHORT = { backgroundColor: "#b8432a", borderColor: "#b8432a", textColor: "#ffffff" };

// Events the sleep plan suggests changing.
const FIX = { backgroundColor: "#c5221f", borderColor: "#c5221f", textColor: "#ffffff" };

const BLOCK_TITLES = { sleep: "Sleep", nap: "Nap", "wind-down": "To-do list" };
const blockTitle = (block: Block) => ((block.part ?? 1) > 1 ? "Back to sleep" : BLOCK_TITLES[block.type]);
const samePart = (block: Block) => (item: Preview["sleep"][number]) => item.key === block.nightDate && (item.part ?? 1) === (block.part ?? 1);
const sleepName = (part: number | undefined, start: number, end: number) => `${(part ?? 1) > 1 ? "Back to sleep" : "Sleep"}, ${lengthLabel((end - start) / 60_000)}`;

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

/** Hours each end of a saved night would shift. A change of day has no path to show. */
function sleepShift(preview: Preview | undefined, block: Block, zone: string) {
  const night = block.type === "sleep" ? preview?.sleep.find(samePart(block)) : undefined;
  if (!night || (night.start === block.start && night.end === block.end)) return undefined;
  const sameDay = (a: number, b: number) => dateKey(a, zone) === dateKey(b, zone);
  if (!sameDay(night.start, block.start) || !sameDay(night.end, block.end)) return undefined;
  return { top: (night.start - block.start) / HOUR, bottom: (night.end - block.end) / HOUR };
}

function sleepMotion(preview: Preview | undefined, block: Block, zone: string) {
  if (sleepShift(preview, block, zone)) return "gc-stretch";
  const night = block.type === "sleep" && preview?.sleep.find(samePart(block));
  return night && (night.start !== block.start || night.end !== block.end) ? "gc-vanish" : "";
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
type SleepText = { title: string; times: string; ask?: string };

/** Room for the name, the time, the reason and two buttons. */
const IDEA_LENGTH = 45 * 60_000;

/** A short suggestion is drawn taller than it is, into the free time around it. */
function ideaSpan(idea: Idea, taken: Times[], ideas: Idea[]): Times {
  let extra = IDEA_LENGTH - (idea.end - idea.start);
  if (extra <= 0) return idea;
  // Two short suggestions share the gap between them. A long one needs none of it.
  const long = (item: Idea) => item.end - item.start >= IDEA_LENGTH;
  const starts = [...taken.map((item) => item.start), ...ideas.map((item) => (long(item) ? item.start : (item.start + idea.end) / 2))];
  const ends = [...taken.map((item) => item.end), ...ideas.map((item) => (long(item) ? item.end : (item.end + idea.start) / 2))];
  const below = Math.min(...starts.filter((ms) => ms >= idea.end));
  const above = Math.max(...ends.filter((ms) => ms <= idea.start));
  const down = Math.min(extra, below - idea.end);
  extra -= down;
  const up = Math.min(extra, idea.start - above);
  return { start: idea.start - up, end: idea.end + down };
}

function ideaContent(idea: Idea, time: string) {
  const name = SUGGESTION_TITLES[idea.type];
  return (
    <div className="gc-idea-in">
      <button type="button" data-answer="open" className="gc-idea-text" title={`${name}, ${time}. ${idea.reason}`}>
        <b>
          {name}
          {idea.ai && <i>AI</i>}
        </b>
        <span>{time}</span>
        <span className="gc-idea-why">{idea.reason}</span>
      </button>
      <button type="button" data-answer="accept" aria-label={`Accept: ${name}, ${time}`} title="Accept" className="gc-idea-yes">
        ✓
      </button>
      <button type="button" data-answer="reject" aria-label={`Reject: ${name}, ${time}`} title="Reject" className="gc-idea-no">
        ✕
      </button>
    </div>
  );
}

function eventContent({ event, timeText, view, isEnd }: EventContentArg) {
  const { idea, ideaTime } = event.extendedProps as { idea?: Idea; ideaTime?: string };
  if (idea) return ideaContent(idea, ideaTime!);
  const { movesTo, sleep, motion } = event.extendedProps as { movesTo?: string; sleep?: SleepText; motion?: Motion };
  if (sleep && view.type !== "dayGridMonth") {
    return (
      <div ref={setMotion(motion)} className="gc-event gc-sleep">
        <span className="gc-event-title">{sleep.title}</span>
        <span>{sleep.times}</span>
        {/* Past midnight a night is drawn in two parts. The morning has the room. */}
        {sleep.ask && isEnd && (
          <button type="button" className="gc-ask">
            {sleep.ask}
          </button>
        )}
      </div>
    );
  }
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
export function openBlock(block: Block, now: number, placed?: Placed, split = false): OpenEvent {
  const change = block.start > now && !split;
  return {
    id: blockId(block),
    block,
    placed: placed?.[blockId({ ...block, part: 1 })] !== undefined,
    title: blockTitle(block),
    start: block.start,
    end: block.end,
    canEdit: change,
    repeats: false,
    guests: 0,
    link: null,
    note: change ? undefined : split ? "Your sleep is split around a meeting that night. Move the meeting, and your sleep follows." : "This has already started.",
  };
}

/** Any other event, ready for the dialog. */
export function openEvent(event: PlannerEvent, marks?: Settings["marks"]): OpenEvent {
  return {
    id: event.id,
    title: event.title,
    start: event.start,
    end: event.end,
    canEdit: event.canEdit,
    repeats: event.seriesId !== null,
    guests: event.others.length,
    link: event.link,
    ...(event.canMove && !event.activity && { flexible: kindOf(event, marks) === "flexible", mark: event.seriesId ?? event.id }),
    note: event.canEdit ? undefined : "Only the organizer can change this event.",
  };
}

/** A night in more than one piece. Its pieces follow the meetings, so they aren't moved one by one. */
export const isSplit = (blocks: Block[], block: Block) =>
  block.type === "sleep" && blocks.filter((item) => item.type === "sleep" && item.nightDate === block.nightDate).length > 1;

/** How the pop-ups find what they point at. */
export const eventClass = (id: string) => `gc-id-${id}`;
export const ideaClass = (id: string) => `gc-idea-${id}`;
export const nightClass = (key: string) => `gc-night-${key}`;

type SleepCalendarProps = {
  events: PlannerEvent[];
  blocks: Block[];
  nights: Night[];
  /** Nights with a suggestion waiting. */
  asking: string[];
  /** A button for a night that has nothing saved yet, so no block to carry one. */
  offer?: { key: string; start: number; end: number; label: string };
  /** Events with a suggestion waiting, by id. */
  flagged: string[];
  /** The night a pop-up is open on. */
  openNight?: string;
  /** Changes the sleep plan suggests, drawn over the calendar. */
  preview?: Preview;
  /** Events the open suggestion is about, by id. */
  attention: string[];
  /** Acts the preview out: once, and held there while an option is pointed at. On a touch screen it goes there and back. */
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
  /** Which of their own events the user said can or can't move. */
  marks?: Settings["marks"];
  onMark: (mark: string, flexible: boolean) => void;
  /** Blocks the user has moved, which can go back to the suggested time. */
  placed?: Placed;
  onMoveBlock: (block: Block, times: Times | null) => Promise<string | null>;
  /** A day to bring on screen. A new object goes there again. */
  goTo?: { day: string };
  /** A phone has a sheet open, so there is no room for the bar at the top. */
  sheet?: boolean;
  /** Suggestions waiting for a yes or a no. They are only drawn, and aren't in the calendar. */
  ideas?: Idea[];
  /** Taller hours, so suggestions have room for their buttons. */
  roomy?: boolean;
  onIdea?: (idea: Idea, answer: "open" | "accept" | "reject") => void;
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
  offer,
  flagged,
  openNight,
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
  marks,
  onMark,
  placed,
  onMoveBlock,
  goTo,
  sheet = false,
  ideas,
  roomy = false,
  onIdea,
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
    // The hours change height with it, without the grid changing size.
  }, [roomy]);

  const calendarEvents = useMemo<EventInput[]>(
    () => [
      ...events
        .filter((event) => !hidden[event.activity ? "extra" : event.status === "pending" ? "pending" : "meeting"])
        .map((event) => ({
          id: event.id,
          title: event.title,
          start: wallClock(event.start, zone),
          end: wallClock(event.end, zone),
          ...(attention.includes(event.id) ? FIX : COLORS[event.activity ? "activity" : event.status === "pending" ? "pending" : "meeting"]),
          classNames: [
            eventClass(event.id),
            attention.includes(event.id) ? "gc-fix" : flagged.includes(event.id) ? "gc-flag" : "",
            play && slideHours(preview, event.id, zone) ? "gc-slide" : "",
          ],
          editable: event.canEdit,
          extendedProps: { event, movesTo: moveLabel(preview, event.id, zone), motion: play && slideHours(preview, event.id, zone) },
        })),
      ...(view === "dayGridMonth" ? [] : (ideas ?? [])).map((idea) => {
        const span = ideaSpan(idea, [...events, ...blocks], ideas!.filter((other) => other !== idea));
        return {
          id: `idea-${idea.id}`,
          start: wallClock(span.start, zone),
          end: wallClock(span.end, zone),
          backgroundColor: "transparent",
          borderColor: "transparent",
          textColor: "#0b5d33",
          classNames: ["gc-idea", ideaClass(idea.id)],
          editable: false,
          extendedProps: { idea, ideaTime: `${timeLabel(idea.start, zone)} – ${timeLabel(idea.end, zone)}` },
        };
      }),
      // In the background, so meetings keep their full width on top of it.
      ...(hidden.sleep || view === "dayGridMonth" ? [] : (preview?.sleep ?? []))
        // Saved sleep that acts out the change itself needs no second block.
        .filter((night) => {
          const block = blocks.find((item) => item.type === "sleep" && samePart(item)(night));
          if (!block) return true;
          if (block.start === night.start && block.end === night.end) return false;
          return play ? !sleepShift(preview, block, zone) : !preview?.moves.length;
        })
        .map((night) => ({
        id: `ghost-sleep-${night.key}-${night.part ?? 1}`,
        start: wallClock(night.start, zone),
        end: wallClock(night.end, zone),
        display: "background",
        classNames: ["gc-ghost-bg", nightClass(night.key), play ? "gc-appear" : ""],
        extendedProps: {
          sleep: {
            title: sleepName(night.part, night.start, night.end),
            times: `Suggested, ${timeLabel(night.start, zone)} – ${timeLabel(night.end, zone)}`,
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
      ...blocks
        .filter((block) => !hidden[block.type === "sleep" ? "sleep" : "extra"])
        .map((block) => {
          const night = block.type === "sleep" ? nights.find((item) => item.key === block.nightDate) : undefined;
          const poor = night?.state === "short";
          const movable = block.start > now && !isSplit(blocks, block);
          return {
            id: blockId(block),
            title: blockTitle(block),
            start: wallClock(block.start, zone),
            end: wallClock(block.end, zone),
            ...(poor ? SHORT : COLORS[block.type]),
            classNames: [
              play ? sleepMotion(preview, block, zone) : "",
              block.type === "sleep" ? nightClass(block.nightDate) : "",
              block.type === "sleep" && openNight === block.nightDate ? "gc-open" : "",
            ],
            editable: movable,
            // The others are too short to grab by an edge.
            durationEditable: movable && block.type === "sleep",
            extendedProps: {
              block,
              motion: play && sleepShift(preview, block, zone),
              sleep: block.type === "sleep" ? ({
                title: sleepName(block.part, block.start, block.end),
                times: `${timeLabel(block.start, zone)} – ${timeLabel(block.end, zone)}`,
                ask: (block.part ?? 1) === 1 && asking.includes(block.nightDate) && openNight !== block.nightDate ? (poor ? "Fix this" : "1 suggestion") : undefined,
              } satisfies SleepText) : undefined,
            },
          };
        }),
    ],
    [events, blocks, nights, asking, offer, flagged, openNight, preview, attention, play, zone, hidden, view, now, ideas],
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

  // The first suggestions may be below the fold. Not while a pop-up is pointing at a meeting.
  const firstIdea = ideas?.length ? Math.min(...ideas.map((idea) => minuteOfDay(idea.start, zone))) : undefined;
  const ideasSeen = useRef(false);
  const pointing = attention.length > 0;
  useEffect(() => {
    if (ideasSeen.current || firstIdea === undefined || pointing) return;
    ideasSeen.current = true;
    calendarRef.current?.getApi().scrollToTime({ minutes: Math.max(0, firstIdea - 45) });
  }, [firstIdea, pointing]);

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
    const item = info.event.extendedProps as { event?: PlannerEvent; block?: Block; night?: string; idea?: Idea };
    if (item.idea) {
      const answer = (info.jsEvent.target as Element).closest<HTMLElement>("[data-answer]")?.dataset.answer;
      onIdea?.(item.idea, answer === "accept" || answer === "reject" ? answer : "open");
      return;
    }
    // Around that button is empty calendar, where a click adds an event as usual.
    if (item.night && !onOffer.current) return;
    const night = item.night ?? (item.block?.type === "sleep" ? item.block.nightDate : undefined);
    if (night) onPickNight(night);
    else if (item.event) {
      if (!onPick(item.event.id)) setSelected(openEvent(item.event, marks));
    } else if (item.block) setSelected(openBlock(item.block, now, placed, isSplit(blocks, item.block)));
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
      setSelected({ ...openEvent(event, marks), ...times, saved: { start: event.start, end: event.end } });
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
            data-roomy={roomy || undefined}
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
          onMark={onMark}
          onReset={selected.block && selected.placed ? () => onMoveBlock(selected.block!, null) : undefined}
          onClose={close}
        />
      )}
    </div>
  );
}
