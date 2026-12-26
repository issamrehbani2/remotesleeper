"use client";

import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { DatesSetArg, DayHeaderContentArg, EventClickArg, EventContentArg, EventInput } from "@fullcalendar/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { dateKey, minuteOfDay, timeLabel, type Block, type PlannerEvent } from "../lib/sleepPlanner";

const calendarPlugins = [dayGridPlugin, timeGridPlugin, interactionPlugin];

// The side list, in the style of "My calendars". Each row can be hidden.
const LAYERS = [
  { key: "meeting", label: "Meetings", color: "#039be5" },
  { key: "pending", label: "Invites to answer", color: "#039be5" },
  { key: "sleep", label: "Sleep", color: "#3f51b5" },
  { key: "extra", label: "To-do list and naps", color: "#616161" },
] as const;

type Layer = (typeof LAYERS)[number]["key"];

const COLORS = {
  meeting: { backgroundColor: "#039be5", borderColor: "#039be5", textColor: "#ffffff" },
  pending: { backgroundColor: "#ffffff", borderColor: "#039be5", textColor: "#0277bd" },
  sleep: { backgroundColor: "#3f51b5", borderColor: "#3f51b5", textColor: "#ffffff" },
  nap: { backgroundColor: "#7986cb", borderColor: "#7986cb", textColor: "#ffffff" },
  "wind-down": { backgroundColor: "#616161", borderColor: "#616161", textColor: "#ffffff" },
};

const BLOCK_TITLES = { sleep: "Sleep", nap: "Nap", "wind-down": "To-do list" };

// FullCalendar draws in this computer's time zone. Handing it the clock time in
// the plan's zone, without an offset, shows that zone's times wherever you are.
function wallClock(ms: number, zone: string) {
  const minutes = minuteOfDay(ms, zone);
  const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
  const minute = String(minutes % 60).padStart(2, "0");
  return `${dateKey(ms, zone)}T${hour}:${minute}:00`;
}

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

function eventContent({ event, timeText, view }: EventContentArg) {
  const short = !event.end || !event.start || event.end.getTime() - event.start.getTime() < 3_600_000;
  // Events under an hour get one line, "Title, 10am", as there's no room for two.
  const oneLine = short || view.type === "dayGridMonth";
  return (
    <div className={`gc-event ${oneLine ? "gc-event-line" : ""}`}>
      <span className="gc-event-title">
        {event.title}
        {oneLine && ","}
      </span>
      <span>{oneLine ? timeText.split(" – ")[0] : timeText}</span>
    </div>
  );
}

type SleepCalendarProps = {
  events: PlannerEvent[];
  blocks: Block[];
  zone: string;
  now: number;
  /** Shows an "Open in Google Calendar" link. Only for a real calendar. */
  googleLink: boolean;
  onRangeChange?: (start: Date, end: Date) => void;
  /** Shown above the grid, for example when the sign-in has expired. */
  banner?: React.ReactNode;
  /** The side panel to the right of the grid. */
  children?: React.ReactNode;
};

type Selected = { title: string; time: string; link: string | null };

const pill =
  "inline-flex h-9 items-center rounded-full border border-[#747775] px-4 text-sm font-medium hover:bg-[#e9eef6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b57d0]";
const round =
  "flex h-9 w-9 items-center justify-center rounded-full text-xl leading-none hover:bg-[#e9eef6] focus-visible:outline-2 focus-visible:outline-[#0b57d0]";

export default function SleepCalendar({
  events,
  blocks,
  zone,
  now,
  googleLink,
  onRangeChange,
  banner,
  children,
}: SleepCalendarProps) {
  const calendarRef = useRef<FullCalendar>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [isMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [sidebar, setSidebar] = useState(() => window.matchMedia("(min-width: 1360px)").matches);
  const [title, setTitle] = useState("");
  const [view, setView] = useState(isMobile ? "timeGridDay" : "timeGridWeek");
  const [shown, setShown] = useState<{ start: Date; end: Date } | null>(null);
  const [hidden, setHidden] = useState<Partial<Record<Layer, boolean>>>({});
  const [selected, setSelected] = useState<Selected | null>(null);
  const [today] = useState(() => wallClock(now, zone));
  const [offset] = useState(
    () =>
      new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
        .formatToParts(now)
        .find((part) => part.type === "timeZoneName")?.value ?? "",
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The grid changes width when the side list opens, without a window resize.
  useEffect(() => {
    const observer = new ResizeObserver(() => calendarRef.current?.getApi().updateSize());
    observer.observe(gridRef.current!);
    return () => observer.disconnect();
  }, []);

  const calendarEvents = useMemo<EventInput[]>(
    () => [
      ...events
        .filter((event) => !hidden[event.status === "pending" ? "pending" : "meeting"])
        .map((event) => ({
          id: event.id,
          title: event.title,
          start: wallClock(event.start, zone),
          end: wallClock(event.end, zone),
          ...COLORS[event.status === "pending" ? "pending" : "meeting"],
          extendedProps: { from: event.start, to: event.end, link: event.link },
        })),
      ...blocks
        .filter((block) => !hidden[block.type === "sleep" ? "sleep" : "extra"])
        .map((block) => ({
          id: `${block.type}-${block.nightDate}`,
          title: BLOCK_TITLES[block.type],
          start: wallClock(block.start, zone),
          end: wallClock(block.end, zone),
          ...COLORS[block.type],
          extendedProps: { from: block.start, to: block.end, link: null },
        })),
    ],
    [events, blocks, zone, hidden],
  );

  const googleUrl = shown
    ? `https://calendar.google.com/calendar/r/week/${shown.start.getFullYear()}/${shown.start.getMonth() + 1}/${shown.start.getDate()}`
    : "https://calendar.google.com/calendar/r/week";

  function handleDatesSet(info: DatesSetArg) {
    const { currentStart, currentEnd, type } = info.view;
    setTitle(rangeTitle(type, currentStart, currentEnd));
    setView(type);
    setShown({ start: currentStart, end: currentEnd });
    onRangeChange?.(info.start, info.end);
  }

  function handleEventClick(info: EventClickArg) {
    info.jsEvent.preventDefault();
    const { from, to, link } = info.event.extendedProps;
    setSelected({
      title: info.event.title,
      time: `${timeLabel(from, zone)} to ${timeLabel(to, zone)}`,
      link,
    });
  }

  const api = () => calendarRef.current?.getApi();

  return (
    <div className="flex min-h-[100svh] flex-col bg-[#f8fafd] font-[family-name:var(--font-roboto)] text-[#1f1f1f] md:h-[100svh]">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 md:h-16 md:flex-nowrap">
        <button
          type="button"
          aria-label="Side list"
          aria-expanded={sidebar}
          onClick={() => setSidebar(!sidebar)}
          className={`${round} hidden md:flex`}
        >
          ☰
        </button>
        <svg aria-hidden="true" viewBox="0 0 32 32" className="h-8 w-8">
          <rect x="2" y="4" width="28" height="26" rx="5" fill="#3f51b5" />
          <path d="M19 10a8 8 0 1 0 5 12 7 7 0 0 1-5-12Z" fill="#fff" />
        </svg>
        <p className="mr-4 whitespace-nowrap text-[22px] text-[#444746]">Remote Sleeper</p>
        <button type="button" onClick={() => api()?.today()} className={pill}>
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
        <h2 className="mr-auto whitespace-nowrap text-[22px] font-normal">{title}</h2>
        {googleLink && (
          <a href={googleUrl} target="_blank" rel="noreferrer" className={`${pill} whitespace-nowrap`}>
            Open in Google Calendar ↗
          </a>
        )}
        <select
          aria-label="View"
          value={view}
          onChange={(event) => api()?.changeView(event.target.value)}
          className={`${pill} cursor-pointer bg-transparent px-3`}
        >
          <option value="timeGridDay">Day</option>
          <option value="timeGridWeek">Week</option>
          <option value="dayGridMonth">Month</option>
        </select>
      </header>

      <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
        {sidebar && shown && (
          <nav aria-label="Calendars" className="hidden w-60 shrink-0 flex-col gap-6 overflow-y-auto px-4 pt-2 md:flex">
            <MiniMonth shown={shown} today={new Date(today)} onPick={(date) => api()?.gotoDate(date)} />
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

        <section aria-label="Your calendar" className="flex h-[80svh] min-w-0 shrink-0 flex-col gap-2 px-2 pb-3 md:h-auto md:flex-1 md:shrink md:px-0">
          {banner}
          <div
            ref={gridRef}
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
              slotDuration="01:00:00"
              slotLabelFormat={{ hour: "numeric", hour12: true }}
              eventTimeFormat={{ hour: "numeric", minute: "2-digit", omitZeroMinute: true, meridiem: "short" }}
              defaultRangeSeparator=" – "
              allDaySlot={false}
              events={calendarEvents}
              datesSet={handleDatesSet}
              eventClick={handleEventClick}
              dayHeaderContent={dayHeader}
              eventContent={eventContent}
              // Month view draws filled bars, not outlined dots.
              eventDisplay="block"
            />
          </div>
        </section>

        {children}
      </div>

      {selected && (
        <div
          role="presentation"
          onClick={() => setSelected(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/20 p-4 sm:items-center"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-event-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl"
          >
            <h2 id="calendar-event-title" className="text-[22px]">
              {selected.title}
            </h2>
            <p className="mt-2 text-sm text-[#444746]">{selected.time}</p>
            {selected.link && (
              <a
                href={selected.link}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-block text-sm font-medium text-[#0b57d0] underline"
              >
                Open in Google Calendar ↗
              </a>
            )}
            <div className="mt-4 flex justify-end">
              <button type="button" autoFocus onClick={() => setSelected(null)} className={pill}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
