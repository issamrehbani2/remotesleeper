"use client";

import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { DatesSetArg, EventClickArg, EventInput } from "@fullcalendar/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { dateKey, minuteOfDay, timeLabel, type Block, type PlannerEvent } from "../lib/sleepPlanner";

const calendarPlugins = [dayGridPlugin, timeGridPlugin, interactionPlugin];

const COLORS = {
  meeting: { backgroundColor: "#d9822b", borderColor: "#d9822b", textColor: "#ffffff" },
  pending: { backgroundColor: "#fff4e5", borderColor: "#d9822b", textColor: "#8a4b08" },
  sleep: { backgroundColor: "#5f86c9", borderColor: "#5f86c9", textColor: "#ffffff" },
  nap: { backgroundColor: "#a9bfe4", borderColor: "#a9bfe4", textColor: "#16294d" },
  "wind-down": { backgroundColor: "#8e9bb3", borderColor: "#8e9bb3", textColor: "#ffffff" },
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

type SleepCalendarProps = {
  events: PlannerEvent[];
  blocks: Block[];
  zone: string;
  now: number;
  /** Shows an "Open in Google Calendar" link. Only for a real calendar. */
  googleLink: boolean;
  onRangeChange?: (start: Date, end: Date) => void;
};

type Selected = { title: string; time: string; link: string | null };

const buttonStyle =
  "min-h-9 rounded-lg border border-[#d1d5db] bg-white px-3 text-sm font-medium text-[#374151] hover:bg-[#f9fafb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3977b8]";

export default function SleepCalendar({
  events,
  blocks,
  zone,
  now,
  googleLink,
  onRangeChange,
}: SleepCalendarProps) {
  const calendarRef = useRef<FullCalendar>(null);
  const [isMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [title, setTitle] = useState("");
  const [view, setView] = useState(isMobile ? "timeGridDay" : "timeGridWeek");
  const [shownStart, setShownStart] = useState<Date | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [today] = useState(() => wallClock(now, zone));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const calendarEvents = useMemo<EventInput[]>(
    () => [
      ...events.map((event) => ({
        id: event.id,
        title: event.status === "pending" ? `Invite: ${event.title}` : event.title,
        start: wallClock(event.start, zone),
        end: wallClock(event.end, zone),
        ...COLORS[event.status === "pending" ? "pending" : "meeting"],
        extendedProps: { from: event.start, to: event.end, link: event.link },
      })),
      ...blocks.map((block) => ({
        id: `${block.type}-${block.nightDate}`,
        title: BLOCK_TITLES[block.type],
        start: wallClock(block.start, zone),
        end: wallClock(block.end, zone),
        ...COLORS[block.type],
        extendedProps: { from: block.start, to: block.end, link: null },
      })),
    ],
    [events, blocks, zone],
  );

  const googleUrl = shownStart
    ? `https://calendar.google.com/calendar/r/week/${shownStart.getFullYear()}/${shownStart.getMonth() + 1}/${shownStart.getDate()}`
    : "https://calendar.google.com/calendar/r/week";

  function handleDatesSet(info: DatesSetArg) {
    setTitle(info.view.title);
    setView(info.view.type);
    setShownStart(info.start);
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
    <section aria-label="Your calendar" className="flex h-full min-h-0 flex-col gap-3 text-[#1f2937]">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => api()?.today()} className={buttonStyle}>
          Today
        </button>
        <button type="button" aria-label="Previous" onClick={() => api()?.prev()} className={buttonStyle}>
          ‹
        </button>
        <button type="button" aria-label="Next" onClick={() => api()?.next()} className={buttonStyle}>
          ›
        </button>
        <h2 className="mr-auto px-1 text-lg font-semibold">{title || "Calendar"}</h2>
        {[
          ["Day", "timeGridDay"],
          ["Week", "timeGridWeek"],
          ["Month", "dayGridMonth"],
        ].map(([label, name]) => (
          <button
            key={name}
            type="button"
            aria-pressed={view === name}
            onClick={() => api()?.changeView(name)}
            className={`${buttonStyle} ${view === name ? "!bg-[#e8eef6] !text-[#24476b]" : ""}`}
          >
            {label}
          </button>
        ))}
        {googleLink && (
          <a
            href={googleUrl}
            target="_blank"
            rel="noreferrer"
            className={`${buttonStyle} inline-flex items-center !text-[#1a56c4]`}
          >
            Open in Google Calendar ↗
          </a>
        )}
      </div>

      <div className="sleep-calendar min-h-0 flex-1 overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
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
          eventMinHeight={11}
          scrollTime="00:00:00"
          scrollTimeReset={false}
          slotDuration="01:00:00"
          slotLabelFormat={{ hour: "numeric", hour12: true }}
          eventTimeFormat={{ hour: "numeric", minute: "2-digit", hour12: true }}
          allDaySlot={false}
          events={calendarEvents}
          datesSet={handleDatesSet}
          eventClick={handleEventClick}
          eventClassNames={(arg) => {
            const { start, end } = arg.event;
            return start && end && end.getTime() - start.getTime() < 3_600_000 ? ["sleep-calendar-short-event"] : [];
          }}
          eventContent={(info) => (
            <div className="sleep-calendar-label">
              <b>{info.event.title}</b>
              <span>{info.timeText}</span>
            </div>
          )}
        />
      </div>

      <p className="text-xs text-[#6b7280]">Times shown in {zone.split("/").pop()?.replaceAll("_", " ")}.</p>

      {selected && (
        <div
          role="presentation"
          onClick={() => setSelected(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-4 sm:items-center"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-event-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-xl"
          >
            <h2 id="calendar-event-title" className="font-semibold">
              {selected.title}
            </h2>
            <p className="mt-2 text-sm text-[#4b5563]">{selected.time}</p>
            {selected.link && (
              <a
                href={selected.link}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-block text-sm font-medium text-[#1a56c4] underline"
              >
                Open in Google Calendar ↗
              </a>
            )}
            <button type="button" autoFocus onClick={() => setSelected(null)} className={`${buttonStyle} mt-4 w-full`}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
