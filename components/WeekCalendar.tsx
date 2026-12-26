"use client";

import { useEffect, useRef, useState } from "react";
import type { CalendarEvent } from "../lib/useGoogleCalendar";

const HOUR_HEIGHT = 64;
const DAY_HEIGHT = HOUR_HEIGHT * 24;
const DEFAULT_SLEEP_START = 23 * 60;
const DEFAULT_SLEEP_END = 7 * 60;

type TimeSegment = {
  id: string;
  title: string;
  startMinute: number;
  endMinute: number;
};

type TimedSegment = TimeSegment & {
  displayStart: Date;
  displayEnd: Date;
};

type PositionedSegment = TimedSegment & {
  lane: number;
  laneCount: number;
};

function startOfDay(date: Date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function minutesAfterMidnight(date: Date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function formatDayName(date: Date) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date);
}

function formatDayDate(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatHour(hour: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12: true,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, 1, hour)));
}

function formatEventTime(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function getAllDayEvents(events: CalendarEvent[], day: Date) {
  const key = dateKey(day);

  return events.filter((event) => {
    if (!event.allDay) {
      return false;
    }

    return (
      event.start <= key &&
      event.end > key
    );
  });
}

function getTimedSegments(events: CalendarEvent[], day: Date): TimedSegment[] {
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);

  return events
    .filter((event) => !event.allDay)
    .flatMap((event): TimedSegment[] => {
      const eventStart = new Date(event.start);
      const eventEnd = new Date(event.end);
      if (
        Number.isNaN(eventStart.getTime()) ||
        Number.isNaN(eventEnd.getTime()) ||
        eventEnd <= dayStart ||
        eventStart >= dayEnd ||
        eventEnd <= eventStart
      ) {
        return [];
      }

      const clippedStart =
        eventStart <= dayStart ? dayStart : eventStart;
      const clippedEnd = eventEnd >= dayEnd ? dayEnd : eventEnd;

      return [
        {
          id: `${event.id}-${dateKey(day)}`,
          title: event.title,
          startMinute:
            clippedStart === dayStart
              ? 0
              : minutesAfterMidnight(clippedStart),
          endMinute:
            clippedEnd.getTime() === dayEnd.getTime()
              ? 24 * 60
              : minutesAfterMidnight(clippedEnd),
          displayStart: clippedStart,
          displayEnd: clippedEnd,
        },
      ];
    })
    .sort((a, b) => a.startMinute - b.startMinute);
}

function positionOverlappingEvents(segments: TimedSegment[]) {
  const positioned: PositionedSegment[] = [];
  let groupStart = 0;

  while (groupStart < segments.length) {
    let groupEnd = groupStart + 1;
    let latestEnd = segments[groupStart].endMinute;

    while (
      groupEnd < segments.length &&
      segments[groupEnd].startMinute < latestEnd
    ) {
      latestEnd = Math.max(latestEnd, segments[groupEnd].endMinute);
      groupEnd += 1;
    }

    const group = segments.slice(groupStart, groupEnd);
    const laneEnds: number[] = [];
    const groupPositions = group.map((segment) => {
      let lane = laneEnds.findIndex((endMinute) => endMinute <= segment.startMinute);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(segment.endMinute);
      } else {
        laneEnds[lane] = segment.endMinute;
      }

      return { segment, lane };
    });

    for (const { segment, lane } of groupPositions) {
      positioned.push({
        ...segment,
        lane,
        laneCount: laneEnds.length,
      });
    }

    groupStart = groupEnd;
  }

  return positioned;
}

function getSleepSegments(day: Date) {
  const segments: TimeSegment[] = [];
  const crossesMidnight = DEFAULT_SLEEP_END <= DEFAULT_SLEEP_START;
  const sourceDays = crossesMidnight
    ? [addDays(day, -1), day]
    : [day];
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);

  for (const sourceDay of sourceDays) {
    const sleepStart = new Date(sourceDay);
    sleepStart.setHours(
      Math.floor(DEFAULT_SLEEP_START / 60),
      DEFAULT_SLEEP_START % 60,
      0,
      0,
    );

    const sleepEnd = new Date(sourceDay);
    if (crossesMidnight) {
      sleepEnd.setDate(sleepEnd.getDate() + 1);
    }
    sleepEnd.setHours(
      Math.floor(DEFAULT_SLEEP_END / 60),
      DEFAULT_SLEEP_END % 60,
      0,
      0,
    );

    const clippedStart = sleepStart < dayStart ? dayStart : sleepStart;
    const clippedEnd = sleepEnd > dayEnd ? dayEnd : sleepEnd;
    if (clippedEnd <= clippedStart) {
      continue;
    }

    segments.push({
      id: `sleep-${dateKey(sourceDay)}`,
      title: "Sleep",
      startMinute:
        clippedStart.getTime() === dayStart.getTime()
          ? 0
          : minutesAfterMidnight(clippedStart),
      endMinute:
        clippedEnd.getTime() === dayEnd.getTime()
          ? 24 * 60
          : minutesAfterMidnight(clippedEnd),
    });
  }

  return segments;
}

type WeekCalendarProps = {
  events: CalendarEvent[];
};

export default function WeekCalendar({ events }: WeekCalendarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [weekStart, setWeekStart] = useState<Date | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [initialScrollMinute, setInitialScrollMinute] = useState<number | null>(
    null,
  );
  const [selectedDay, setSelectedDay] = useState(0);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const current = new Date();
      setWeekStart(startOfDay(current));
      setNow(current);
      setInitialScrollMinute(minutesAfterMidnight(current));
    });

    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const updateViewport = () => setIsMobile(mediaQuery.matches);

    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    if (initialScrollMinute === null) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = Math.max(
          0,
          (initialScrollMinute / 60) * HOUR_HEIGHT - 120,
        );
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [initialScrollMinute, isMobile, selectedDay]);

  const days = weekStart
    ? Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
    : [];
  const visibleDays = isMobile
    ? days.slice(selectedDay, selectedDay + 1)
    : days;
  const columnsStyle = {
    gridTemplateColumns: `48px repeat(${visibleDays.length}, minmax(0, 1fr))`,
  };
  const currentDayKey = now ? dateKey(now) : "";
  const currentTime = now ? minutesAfterMidnight(now) : -1;

  return (
    <section className="w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d1524]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <h2 className="text-sm font-medium text-[#dce4f1] sm:text-base">
          {isMobile && visibleDays.length > 0
            ? `${formatDayName(visibleDays[0])}, ${formatDayDate(visibleDays[0])}`
            : "This week"}
        </h2>
        {isMobile && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Previous day"
              onClick={() => setSelectedDay((day) => Math.max(0, day - 1))}
              disabled={selectedDay === 0}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-lg text-[#dce4f1] hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Next day"
              onClick={() =>
                setSelectedDay((day) => Math.min(days.length - 1, day + 1))
              }
              disabled={selectedDay >= days.length - 1}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-lg text-[#dce4f1] hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
            >
              ›
            </button>
          </div>
        )}
      </div>

      <div className="grid border-b border-white/10" style={columnsStyle}>
        <div />
        {visibleDays.map((day) => {
          const isToday = dateKey(day) === currentDayKey;
          return (
            <div
              key={dateKey(day)}
              className={`border-l border-white/10 px-1 py-3 text-center sm:px-2 ${
                isToday ? "bg-[#d49a53]/10" : ""
              }`}
            >
              <p
                className={`text-xs font-medium sm:text-sm ${
                  isToday ? "text-[#e4b46f]" : "text-[#aab6ca]"
                }`}
              >
                {formatDayName(day)}
              </p>
              <p
                className={`mt-1 text-sm font-semibold sm:text-base ${
                  isToday ? "text-[#f0c887]" : "text-[#eef2fa]"
                }`}
              >
                {formatDayDate(day)}
              </p>
            </div>
          );
        })}
      </div>

      <div className="grid border-b border-white/10" style={columnsStyle}>
        <div className="flex items-center justify-end pr-2 text-[10px] text-[#8492a9] sm:text-xs">
          All day
        </div>
        {visibleDays.map((day) => (
          <div
            key={`all-day-${dateKey(day)}`}
            className="min-h-10 space-y-1 border-l border-white/10 p-1"
          >
            {getAllDayEvents(events, day).map((event) => (
              <div
                key={event.id}
                title={event.title}
                className="truncate rounded bg-[#315d8b] px-1.5 py-1 text-[10px] font-medium text-[#e5efff] sm:text-xs"
              >
                {event.title}
              </div>
            ))}
          </div>
        ))}
      </div>

      <div
        ref={scrollRef}
        className="h-[65svh] min-h-[360px] max-h-[560px] overflow-y-auto overscroll-contain"
        aria-label="Weekly calendar, scroll to view the day"
      >
        <div className="grid" style={columnsStyle}>
          <div className="relative border-r border-white/10" style={{ height: DAY_HEIGHT }}>
            {Array.from({ length: 24 }, (_, hour) => (
              <div
                key={hour}
                className="absolute right-1 z-10 -translate-y-1/2 whitespace-nowrap bg-[#0d1524] px-1 text-[10px] text-[#8492a9] sm:right-2 sm:text-xs"
                style={{ top: hour * HOUR_HEIGHT + 2 }}
              >
                {formatHour(hour)}
              </div>
            ))}
          </div>

          {visibleDays.map((day) => {
            const key = dateKey(day);
            const isToday = key === currentDayKey;
            const timedEvents = positionOverlappingEvents(
              getTimedSegments(events, day),
            );

            return (
              <div
                key={key}
                className={`relative border-l border-white/10 ${
                  isToday ? "bg-white/[0.015]" : ""
                }`}
                style={{ height: DAY_HEIGHT }}
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <div
                    key={hour}
                    aria-hidden="true"
                    className="absolute inset-x-0 border-t border-white/[0.07]"
                    style={{ top: hour * HOUR_HEIGHT }}
                  />
                ))}
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 border-t border-white/[0.07]"
                  style={{ top: DAY_HEIGHT }}
                />

                {getSleepSegments(day).map((sleep) => (
                  <div
                    key={sleep.id}
                    className="absolute z-[1] overflow-hidden rounded-md border border-[#d49a53]/35 bg-[#d49a53]/20 px-1.5 py-1 text-[10px] font-medium text-[#f0c887] sm:px-2 sm:text-xs"
                    style={{
                      top: (sleep.startMinute / 60) * HOUR_HEIGHT,
                      height:
                        ((sleep.endMinute - sleep.startMinute) / 60) *
                        HOUR_HEIGHT,
                      left: 3,
                      right: 3,
                    }}
                  >
                    Sleep
                  </div>
                ))}

                {timedEvents.map((event) => {
                  const eventStart = event.displayStart;
                  const eventEnd = event.displayEnd;
                  const laneWidth = 100 / event.laneCount;
                  const height = Math.max(
                    18,
                    ((event.endMinute - event.startMinute) / 60) *
                      HOUR_HEIGHT,
                  );

                  return (
                    <div
                      key={event.id}
                      title={`${event.title} · ${formatEventTime(eventStart)} – ${formatEventTime(eventEnd)}`}
                      className="absolute z-[2] overflow-hidden rounded-md border border-[#78a9dc]/40 bg-[#315d8b] px-1 py-1 text-[10px] leading-tight text-[#eef5ff] shadow-sm sm:px-1.5 sm:text-xs"
                      style={{
                        top: (event.startMinute / 60) * HOUR_HEIGHT,
                        height,
                        left: `calc(${event.lane * laneWidth}% + 2px)`,
                        width: `calc(${laneWidth}% - 4px)`,
                      }}
                    >
                      <p className="truncate font-semibold">{event.title}</p>
                      <p className="mt-0.5 truncate text-[9px] text-[#d4e4f8] sm:text-[10px]">
                        {formatEventTime(eventStart)} – {formatEventTime(eventEnd)}
                      </p>
                    </div>
                  );
                })}

                {isToday && now && currentTime >= 0 && (
                  <div
                    className="pointer-events-none absolute inset-x-0 z-10 border-t border-[#ef6b68]"
                    style={{ top: (currentTime / 60) * HOUR_HEIGHT }}
                  >
                    <span className="absolute -left-[45px] -top-2 rounded bg-[#ef6b68] px-1 py-0.5 text-[9px] font-semibold text-white">
                      {formatEventTime(now)}
                    </span>
                    <span className="absolute -left-1 -top-[4px] h-2 w-2 rounded-full bg-[#ef6b68]" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
