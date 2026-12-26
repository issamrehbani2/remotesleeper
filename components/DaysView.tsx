"use client";

import { useEffect, useState } from "react";
import { planNight } from "../lib/sleep";
import type { CalendarEvent } from "../lib/useGoogleCalendar";

type DayEvent = {
  id: string;
  title: string;
  time: string;
  left: number;
  right: number;
  allDay: boolean;
};

type PositionedDayEvent = DayEvent & {
  lane: number;
  laneCount: number;
};

type SelectedEvent = {
  title: string;
  time: string;
};

const ROW_COLUMNS = "72px minmax(0, 1fr) 44px";
const AXIS_MARKS = [
  { label: "12 PM", position: 0 },
  { label: "6 PM", position: 25 },
  { label: "12 AM", position: 50 },
  { label: "6 AM", position: 75 },
  { label: "12 PM", position: 100 },
];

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

function formatDay(date: Date) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date);
}

function formatTime(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatSleepRange(start: Date, end: Date) {
  const startTime = formatTime(start);
  const endTime = formatTime(end);
  const startPeriod = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12: true,
  })
    .format(start)
    .replace(/[0-9]/g, "")
    .trim();
  const endPeriod = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    hour12: true,
  })
    .format(end)
    .replace(/[0-9]/g, "")
    .trim();

  return startPeriod === endPeriod
    ? `Sleep ${startTime.replace(/\s[AP]M$/, "")} – ${endTime}`
    : `Sleep ${startTime} – ${endTime}`;
}

function parseAllDayDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function getEventSegments(
  events: CalendarEvent[],
  rowStart: Date,
  rowEnd: Date,
) {
  const segments: DayEvent[] = [];
  const rowDuration = rowEnd.getTime() - rowStart.getTime();

  for (const event of events) {
    const eventStart = event.allDay
      ? parseAllDayDate(event.start)
      : new Date(event.start);
    const eventEnd = event.allDay
      ? parseAllDayDate(event.end)
      : new Date(event.end);
    if (
      Number.isNaN(eventStart.getTime()) ||
      Number.isNaN(eventEnd.getTime()) ||
      eventEnd <= eventStart
    ) {
      continue;
    }

    const clippedStart =
      eventStart < rowStart ? rowStart : eventStart;
    const clippedEnd = eventEnd > rowEnd ? rowEnd : eventEnd;
    if (clippedEnd <= clippedStart) {
      continue;
    }

    segments.push({
      id: event.id,
      title: event.title,
      time: event.allDay
        ? "All day"
        : `${formatTime(clippedStart)} – ${formatTime(clippedEnd)}`,
      left:
        ((clippedStart.getTime() - rowStart.getTime()) / rowDuration) * 100,
      right:
        ((clippedEnd.getTime() - rowStart.getTime()) / rowDuration) * 100,
      allDay: event.allDay,
    });
  }

  return segments;
}

function positionOverlappingEvents(events: DayEvent[]) {
  const sorted = [...events].sort(
    (a, b) => a.left - b.left || b.right - a.right,
  );
  const positioned: PositionedDayEvent[] = [];
  let groupStart = 0;

  while (groupStart < sorted.length) {
    let groupEnd = groupStart + 1;
    let latestRight = sorted[groupStart].right;

    while (
      groupEnd < sorted.length &&
      sorted[groupEnd].left < latestRight
    ) {
      latestRight = Math.max(latestRight, sorted[groupEnd].right);
      groupEnd += 1;
    }

    const laneEnds: number[] = [];
    const group = sorted.slice(groupStart, groupEnd).map((event) => {
      let lane = laneEnds.findIndex((right) => right <= event.left);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(event.right);
      } else {
        laneEnds[lane] = event.right;
      }

      return { event, lane };
    });

    for (const { event, lane } of group) {
      positioned.push({
        ...event,
        lane,
        laneCount: laneEnds.length,
      });
    }

    groupStart = groupEnd;
  }

  return positioned;
}

export default function DaysView({ events }: { events: CalendarEvent[] }) {
  const [today, setToday] = useState<Date | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<SelectedEvent | null>(
    null,
  );
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setToday(startOfDay(new Date()));
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const days = today
    ? Array.from({ length: 7 }, (_, index) => addDays(today, index))
    : [];

  return (
    <>
      <section aria-label="Sleep plans and calendar events" className="w-full">
        <div
          className="grid items-end gap-2 border-b border-white/[0.08] pb-2 text-[9px] text-[#8492a9] sm:text-xs"
          style={{ gridTemplateColumns: ROW_COLUMNS }}
          aria-hidden="true"
        >
          <div />
          <div className="relative h-4">
            {AXIS_MARKS.map((mark) => (
              <span
                key={`${mark.position}-${mark.label}`}
                className="absolute top-0 whitespace-nowrap"
                style={{
                  left: `${mark.position}%`,
                  transform:
                    mark.position === 0
                      ? "none"
                      : mark.position === 100
                        ? "translateX(-100%)"
                        : "translateX(-50%)",
                }}
              >
                {mark.label}
              </span>
            ))}
          </div>
          <div className="text-right">Sleep</div>
        </div>

        {days.map((day, index) => {
          const rowStart = new Date(day);
          rowStart.setHours(12, 0, 0, 0);
          const rowEnd = new Date(rowStart);
          rowEnd.setDate(rowEnd.getDate() + 1);

          const plan = planNight(day, events);
          const rowEvents = getEventSegments(events, rowStart, rowEnd);
          const allDayEvents = positionOverlappingEvents(
            rowEvents.filter((event) => event.allDay),
          );
          const timedEvents = positionOverlappingEvents(
            rowEvents.filter((event) => !event.allDay),
          );
          const isCurrent = index === 0;
          const timelineLaneHeight = isCurrent ? 25 : 21;
          const allDayHeight =
            allDayEvents.length > 0
              ? Math.max(...allDayEvents.map((event) => event.laneCount)) *
                timelineLaneHeight
              : 0;
          const eventLaneCount =
            timedEvents.length > 0
              ? Math.max(...timedEvents.map((event) => event.laneCount))
              : 0;
          const eventHeight = eventLaneCount * timelineLaneHeight;
          const sleepTop = eventHeight + 3;
          const timelineHeight = sleepTop + 20;
          const sleepLeft =
            ((plan.sleepStart.getTime() - rowStart.getTime()) /
              (rowEnd.getTime() - rowStart.getTime())) *
            100;
          const sleepRight =
            ((plan.sleepEnd.getTime() - rowStart.getTime()) /
              (rowEnd.getTime() - rowStart.getTime())) *
            100;

          return (
            <article
              key={day.toISOString()}
              className={`grid gap-2 border-b border-white/[0.07] last:border-b-0 ${
                isCurrent ? "py-4 sm:py-5" : "py-3"
              }`}
              style={{ gridTemplateColumns: ROW_COLUMNS }}
            >
              <div className="pt-1">
                {isCurrent && (
                  <p className="mb-1 text-[9px] font-semibold tracking-[0.14em] text-[#d49a53] uppercase sm:text-[10px]">
                    Tonight
                  </p>
                )}
                <p
                  className={`whitespace-nowrap font-medium ${
                    isCurrent
                      ? "text-xs text-[#eef2fa] sm:text-sm"
                      : "text-[10px] text-[#aab6ca] sm:text-xs"
                  }`}
                >
                  {formatDay(day)} → {formatDay(addDays(day, 1))}
                </p>
              </div>

              <div className="min-w-0">
                {isCurrent && (
                  <div className="mb-3">
                    <p className="text-lg font-semibold tracking-tight text-[#f0c887] sm:text-2xl">
                      {formatSleepRange(plan.sleepStart, plan.sleepEnd)}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-[#aab6ca] sm:text-sm">
                      {plan.reason}
                    </p>
                  </div>
                )}

                <div
                  className="relative"
                  style={{ height: allDayHeight || undefined }}
                >
                  {allDayHeight > 0 && (
                    <>
                      <div className="pointer-events-none absolute inset-0">
                        {AXIS_MARKS.map((mark) => (
                          <span
                            key={`all-day-line-${mark.position}`}
                            className="absolute inset-y-0 border-l border-white/[0.04]"
                            style={{ left: `${mark.position}%` }}
                          />
                        ))}
                      </div>
                      {allDayEvents.map((event) => {
                        const laneHeight = timelineLaneHeight;
                        const laneTop = event.lane * laneHeight;
                        const width = event.right - event.left;

                        return (
                          <button
                            key={`${event.id}-${index}-all-day`}
                            type="button"
                            aria-label={`${event.title}, All day`}
                            onClick={() =>
                              setSelectedEvent({
                                title: event.title,
                                time: event.time,
                              })
                            }
                            className="absolute z-[1] flex h-[19px] min-w-0 items-center overflow-hidden rounded bg-[#315d8b] px-1 text-left text-[9px] font-medium text-[#eef5ff] sm:text-[10px]"
                            style={{
                              top: laneTop + 1,
                              left: `${event.left}%`,
                              width: `${width}%`,
                            }}
                          >
                            <span className="truncate">{event.title}</span>
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>

                <div className="relative mt-1" style={{ height: timelineHeight }}>
                  {AXIS_MARKS.map((mark) => (
                    <span
                      key={`time-line-${mark.position}`}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 border-l border-white/[0.07]"
                      style={{ left: `${mark.position}%` }}
                    />
                  ))}

                  {timedEvents.map((event) => {
                    const laneHeight = timelineLaneHeight;
                    const laneTop = event.lane * laneHeight;
                    const width = event.right - event.left;

                    return (
                      <button
                        key={`${event.id}-${index}`}
                        type="button"
                        aria-label={`${event.title}, ${event.time}`}
                        onClick={() =>
                          setSelectedEvent({
                            title: event.title,
                            time: event.time,
                          })
                        }
                        className="absolute z-[2] flex h-[19px] min-w-0 items-center overflow-hidden rounded bg-[#315d8b] px-1 text-left text-[9px] font-medium text-[#eef5ff] transition hover:bg-[#3c70a5] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#a9c9ed] sm:text-[10px]"
                        style={{
                          top: laneTop + 1,
                          left: `${event.left}%`,
                          width: `${width}%`,
                        }}
                      >
                        <span className="truncate">{event.title}</span>
                      </button>
                    );
                  })}

                  <div
                    className="absolute z-[1] flex h-[18px] items-center overflow-hidden rounded bg-[#d49a53]/25 px-1 text-[9px] font-medium text-[#f0c887] sm:text-[10px]"
                    style={{
                      top: sleepTop,
                      left: `${sleepLeft}%`,
                      width: `${sleepRight - sleepLeft}%`,
                    }}
                  >
                    Sleep
                  </div>
                </div>
              </div>

              <p
                className={`pt-1 text-right font-semibold tabular-nums ${
                  plan.hours < 6
                    ? "text-[#d98b8b]"
                    : isCurrent
                      ? "text-[#f0c887]"
                      : "text-[#aab6ca]"
                } ${isCurrent ? "text-sm sm:text-base" : "text-xs sm:text-sm"}`}
                aria-label={`${plan.hours.toFixed(1)} hours of sleep`}
              >
                {plan.hours.toFixed(1)}h
              </p>
            </article>
          );
        })}
      </section>

      {selectedEvent && (
        <div
          role="presentation"
          onClick={() => setSelectedEvent(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 sm:items-center"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="selected-event-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#101a2b] p-5 shadow-xl"
          >
            <p className="text-xs font-medium tracking-[0.18em] text-[#8492a9] uppercase">
              Calendar event
            </p>
            <h2
              id="selected-event-title"
              className="mt-2 text-lg font-semibold text-[#eef2fa]"
            >
              {selectedEvent.title}
            </h2>
            <p className="mt-1 text-sm text-[#aab6ca]">{selectedEvent.time}</p>
            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              className="mt-5 w-full rounded-xl bg-white/10 px-4 py-3 text-sm font-medium text-[#eef2fa] hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d49a53]"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
