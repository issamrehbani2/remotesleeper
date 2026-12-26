"use client";

import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import type {
  DatesSetArg,
  EventClickArg,
  EventInput,
} from "@fullcalendar/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { planNight, type NightPlan } from "../lib/sleep";
import type { CalendarEvent } from "../lib/useGoogleCalendar";

const GOOGLE_EVENT_COLOR = "#3977b8";
const SLEEP_EVENT_COLOR = "#f0ddb8";
const calendarPlugins = [dayGridPlugin, timeGridPlugin, interactionPlugin];
const MINUTE_IN_MS = 60_000;

type SleepCalendarProps = {
  events: CalendarEvent[];
  eventsLoaded: boolean;
  onRangeChange: (start: Date, end: Date) => void;
};

type SelectedEvent = {
  title: string;
  time: string;
};

function formatClock(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: date.getMinutes() === 0 ? undefined : "2-digit",
    hour12: true,
  }).format(date);
}

function getNightKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function localDateFromCalendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatSleepRange(start: Date, end: Date) {
  return `${formatClock(start)} – ${formatClock(end)}`;
}

function formatEventTime(start: Date, end: Date | null, allDay: boolean) {
  if (allDay) {
    return "All day";
  }

  return end
    ? `${formatClock(start)} – ${formatClock(end)}`
    : formatClock(start);
}

export default function SleepCalendar({
  events,
  eventsLoaded,
  onRangeChange,
}: SleepCalendarProps) {
  const calendarRef = useRef<FullCalendar>(null);
  const initialSleepDateSet = useRef(false);
  const [now, setNow] = useState<Date | null>(null);
  const [isMobile, setIsMobile] = useState<boolean | null>(null);
  const [calendarHeight, setCalendarHeight] = useState(600);
  const [visibleRange, setVisibleRange] = useState<{
    start: Date;
    end: Date;
  } | null>(null);
  const [viewTitle, setViewTitle] = useState("");
  const [currentView, setCurrentView] = useState("timeGridWeek");
  const [selectedEvent, setSelectedEvent] = useState<SelectedEvent | null>(
    null,
  );

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setNow(new Date());
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const updateHeight = () => {
      setCalendarHeight(Math.max(480, window.innerHeight - 310));
    };
    const frame = window.requestAnimationFrame(updateHeight);
    window.addEventListener("resize", updateHeight);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateHeight);
    };
  }, []);

  useEffect(() => {
    const mobileQuery = window.matchMedia("(max-width: 767px)");

    const applyDefaultView = () => {
      setIsMobile(mobileQuery.matches);
      const calendar = calendarRef.current?.getApi();
      if (!calendar) {
        return;
      }

      const targetView = mobileQuery.matches
        ? "timeGridDay"
        : "timeGridWeek";
      if (calendar.view.type !== targetView) {
        calendar.changeView(targetView);
      }
    };

    applyDefaultView();
    mobileQuery.addEventListener("change", applyDefaultView);
    return () => {
      mobileQuery.removeEventListener("change", applyDefaultView);
    };
  }, []);

  const sleepPlans = useMemo(() => {
    const plans = new Map<string, NightPlan>();
    const addNight = (date: Date) => {
      const night = new Date(date);
      night.setHours(12, 0, 0, 0);
      const key = getNightKey(night);
      if (!plans.has(key)) {
        plans.set(key, planNight(night, events));
      }
    };

    if (visibleRange) {
      const night = new Date(visibleRange.start);
      night.setHours(12, 0, 0, 0);
      night.setDate(night.getDate() - 1);

      const end = new Date(visibleRange.end);
      end.setHours(12, 0, 0, 0);

      while (night < end) {
        addNight(night);
        night.setDate(night.getDate() + 1);
      }
    }

    if (now) {
      addNight(now);
    }

    return plans;
  }, [events, now, visibleRange]);
  const plan = now ? sleepPlans.get(getNightKey(now)) ?? null : null;

  useEffect(() => {
    if (
      !eventsLoaded ||
      isMobile !== true ||
      !now ||
      !plan ||
      initialSleepDateSet.current
    ) {
      return;
    }

    initialSleepDateSet.current = true;
    if (plan.sleepStart.toDateString() !== now.toDateString()) {
      calendarRef.current?.getApi().gotoDate(plan.sleepStart);
    }
  }, [eventsLoaded, isMobile, now, plan]);

  const calendarEvents = useMemo<EventInput[]>(() => {
    const googleEvents = events
      .filter((event) => !event.remoteSleeper)
      .map((event) => ({
        id: event.id,
        title: event.title,
        start: event.start,
        end: event.end,
        allDay: event.allDay,
        backgroundColor: GOOGLE_EVENT_COLOR,
        borderColor: GOOGLE_EVENT_COLOR,
        textColor: "#ffffff",
      }));

    return [
      ...googleEvents,
      ...Array.from(sleepPlans, ([key, nightPlan]) => ({
        id: `sleep-${key}`,
        title: "Sleep",
        start: nightPlan.sleepStart,
        end: nightPlan.sleepEnd,
        backgroundColor: SLEEP_EVENT_COLOR,
        borderColor: SLEEP_EVENT_COLOR,
        textColor: "#604a29",
        extendedProps: { isSleepPlan: true },
      })),
    ];
  }, [events, sleepPlans]);

  const handleDatesSet = useCallback(
    (info: DatesSetArg) => {
      setViewTitle(info.view.title);
      setCurrentView(info.view.type);
      setVisibleRange({ start: info.start, end: info.end });
      onRangeChange(info.start, info.end);
    },
    [onRangeChange],
  );

  const handleEventClick = useCallback((info: EventClickArg) => {
    info.jsEvent.preventDefault();
    const start = info.event.start;
    if (!start) {
      return;
    }
    setSelectedEvent({
      title: info.event.title,
      time: formatEventTime(start, info.event.end, info.event.allDay),
    });
  }, []);

  function changeView(view: string) {
    calendarRef.current?.getApi().changeView(view);
  }

  const moved =
    plan !== null &&
    (plan.sleepStart.getHours() !== 23 ||
      plan.sleepStart.getMinutes() !== 0 ||
      plan.hours < 8);
  const hasAllDayEvents =
    visibleRange !== null &&
    events.some((event) => {
      if (!event.allDay || event.remoteSleeper) {
        return false;
      }
      const eventStart = localDateFromCalendarDate(event.start);
      const eventEnd = localDateFromCalendarDate(event.end);
      return eventStart < visibleRange.end && eventEnd > visibleRange.start;
    });

  return (
    <section className="w-full text-[#1f2937]">
      <p className="mb-4 text-sm text-[#374151] sm:text-base">
        <span className="font-semibold">Tonight: sleep </span>
        {plan ? formatSleepRange(plan.sleepStart, plan.sleepEnd) : "11 PM – 7 AM"}
        {plan && moved && (
          <span className="ml-2 text-[#6b7280]">· {plan.reason}</span>
        )}
      </p>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => calendarRef.current?.getApi().today()}
            className="rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm font-medium text-[#374151] hover:bg-[#f9fafb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3977b8]"
          >
            Today
          </button>
          <div className="flex overflow-hidden rounded-lg border border-[#d1d5db] bg-white">
            <button
              type="button"
              aria-label="Previous"
              onClick={() => calendarRef.current?.getApi().prev()}
              className="px-3 py-2 text-base text-[#374151] hover:bg-[#f9fafb] focus-visible:outline-2 focus-visible:outline-[#3977b8]"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => calendarRef.current?.getApi().next()}
              className="border-l border-[#e5e7eb] px-3 py-2 text-base text-[#374151] hover:bg-[#f9fafb] focus-visible:outline-2 focus-visible:outline-[#3977b8]"
            >
              ›
            </button>
          </div>
        </div>

        <h2 className="order-first w-full text-center text-lg font-semibold text-[#1f2937] sm:order-none sm:w-auto sm:text-left">
          {viewTitle || "Calendar"}
        </h2>

        <div className="flex items-center rounded-lg border border-[#d1d5db] bg-white p-1">
          {[
            { label: "Day", view: "timeGridDay" },
            { label: "Week", view: "timeGridWeek" },
            { label: "Month", view: "dayGridMonth" },
          ].map(({ label, view }) => (
            <button
              key={view}
              type="button"
              aria-pressed={currentView === view}
              onClick={() => changeView(view)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition sm:px-3 sm:text-sm ${
                currentView === view
                  ? "bg-[#e8eef6] text-[#24476b]"
                  : "text-[#4b5563] hover:bg-[#f3f4f6]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="sleep-calendar overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
        {now && isMobile !== null ? (
          <FullCalendar
            ref={calendarRef}
            plugins={calendarPlugins}
            initialView={isMobile ? "timeGridDay" : "timeGridWeek"}
            firstDay={now.getDay()}
            headerToolbar={false}
            height={calendarHeight}
            expandRows
            nowIndicator
            scrollTime="00:00:00"
            scrollTimeReset={false}
            slotMinTime="00:00:00"
            slotMaxTime="24:00:00"
            slotDuration="01:00:00"
            slotLabelFormat={{
              hour: "numeric",
              hour12: true,
            }}
            eventTimeFormat={{
              hour: "numeric",
              minute: "2-digit",
              hour12: true,
            }}
            displayEventEnd
            allDaySlot={hasAllDayEvents}
            events={calendarEvents}
            datesSet={handleDatesSet}
            eventClick={handleEventClick}
            eventClassNames={(arg) => {
              const { start, end } = arg.event;
              return start &&
                end &&
                !arg.event.allDay &&
                !arg.event.extendedProps.isSleepPlan &&
                end.getTime() - start.getTime() < 60 * MINUTE_IN_MS
                ? ["sleep-calendar-short-event"]
                : [];
            }}
            eventContent={(info) => (
              info.event.extendedProps.isSleepPlan &&
              info.event.start &&
              info.event.end ? (
                <div className="sleep-calendar-sleep-label whitespace-nowrap px-1 py-0.5 text-[10px] font-semibold leading-tight">
                  Sleep {formatSleepRange(
                    info.event.start,
                    info.event.end,
                  )}
                </div>
              ) : info.event.start &&
                info.event.end &&
                !info.event.allDay &&
                info.event.end.getTime() - info.event.start.getTime() <
                  60 * MINUTE_IN_MS ? (
                <div className="sleep-calendar-short-label whitespace-nowrap px-1 text-[10px] font-medium leading-none">
                  {formatClock(info.event.start)} {info.event.title}
                </div>
              ) : (
                <div className="flex h-full flex-col overflow-hidden px-1 py-0.5 leading-tight">
                  {info.timeText && (
                    <span className="truncate text-[10px] font-medium">
                      {info.timeText}
                    </span>
                  )}
                  <span className="truncate text-xs font-semibold">
                    {info.event.title}
                  </span>
                </div>
              )
            )}
          />
        ) : (
          <div style={{ height: calendarHeight }} aria-hidden="true" />
        )}
      </div>

      {selectedEvent && (
        <div
          role="presentation"
          onClick={() => setSelectedEvent(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-4 sm:items-center"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-event-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-[#e5e7eb] bg-white p-5 text-[#1f2937] shadow-xl"
          >
            <h2
              id="calendar-event-title"
              className="text-base font-semibold"
            >
              {selectedEvent.title}
            </h2>
            <p className="mt-2 text-sm text-[#4b5563]">{selectedEvent.time}</p>
            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              className="mt-5 w-full rounded-lg bg-[#f3f4f6] px-4 py-2.5 text-sm font-medium text-[#374151] hover:bg-[#e5e7eb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3977b8]"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
