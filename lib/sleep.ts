import type { CalendarEvent } from "./useGoogleCalendar";

const MAX_START_SHIFT_MINUTES = 2 * 60;
const START_STEP_MINUTES = 15;
const MINUTES_AFTER_EVENT = 60;
const MINUTES_BEFORE_EVENT = 30;
const MAX_SLEEP_HOURS = 8;

export type NightPlan = {
  sleepStart: Date;
  sleepEnd: Date;
  hours: number;
  reason: string;
};

type TimedEvent = {
  title: string;
  start: Date;
  end: Date;
};

function getTimedEvents(events: CalendarEvent[]): TimedEvent[] {
  return events
    .filter((event) => !event.allDay && !event.remoteSleeper)
    .flatMap((event) => {
      const start = new Date(event.start);
      const end = new Date(event.end);
      if (
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime()) ||
        end <= start
      ) {
        return [];
      }

      return [{ title: event.title, start, end }];
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

function getReason(
  start: Date,
  end: Date,
  previousEvent: TimedEvent | undefined,
  nextEvent: TimedEvent | undefined,
  preferredStart: Date,
) {
  const reasons: string[] = [];

  if (
    previousEvent &&
    preferredStart.getTime() <
      previousEvent.end.getTime() + MINUTES_AFTER_EVENT * 60_000 &&
    start.getTime() >=
      previousEvent.end.getTime() + MINUTES_AFTER_EVENT * 60_000
  ) {
    reasons.push(`Starts an hour after ${previousEvent.title}.`);
  }

  if (
    nextEvent &&
    preferredStart.getTime() + MAX_SLEEP_HOURS * 60 * 60_000 >
      nextEvent.start.getTime() - MINUTES_BEFORE_EVENT * 60_000 &&
    end.getTime() ===
      nextEvent.start.getTime() - MINUTES_BEFORE_EVENT * 60_000
  ) {
    reasons.push(`Ends 30 minutes before ${nextEvent.title}.`);
  }

  return reasons.length > 0
    ? reasons.join(" ")
    : "No events conflict with your usual sleep.";
}

export function planNight(date: Date, events: CalendarEvent[]): NightPlan {
  const preferredStart = new Date(date);
  preferredStart.setHours(23, 0, 0, 0);

  const timedEvents = getTimedEvents(events);
  let bestPlan:
    | {
        sleepStart: Date;
        sleepEnd: Date;
        hours: number;
        previousEvent?: TimedEvent;
        nextEvent?: TimedEvent;
      }
    | undefined;

  for (
    let shiftMinutes = -MAX_START_SHIFT_MINUTES;
    shiftMinutes <= MAX_START_SHIFT_MINUTES;
    shiftMinutes += START_STEP_MINUTES
  ) {
    const sleepStart = new Date(
      preferredStart.getTime() + shiftMinutes * 60_000,
    );

    const overlapsEvent = timedEvents.some(
      (event) =>
        event.start.getTime() <= sleepStart.getTime() &&
        event.end.getTime() > sleepStart.getTime(),
    );
    if (overlapsEvent) {
      continue;
    }

    const previousEvent = timedEvents
      .filter((event) => event.end.getTime() <= sleepStart.getTime())
      .reduce<TimedEvent | undefined>(
        (latest, event) =>
          !latest || event.end.getTime() > latest.end.getTime()
            ? event
            : latest,
        undefined,
      );
    if (
      previousEvent &&
      sleepStart.getTime() <
        previousEvent.end.getTime() + MINUTES_AFTER_EVENT * 60_000
    ) {
      continue;
    }

    const nextEvent = timedEvents.find(
      (event) => event.start.getTime() >= sleepStart.getTime(),
    );
    const preferredEnd =
      sleepStart.getTime() + MAX_SLEEP_HOURS * 60 * 60_000;
    const latestAllowedEnd = nextEvent
      ? Math.min(
          preferredEnd,
          nextEvent.start.getTime() - MINUTES_BEFORE_EVENT * 60_000,
        )
      : preferredEnd;
    if (latestAllowedEnd <= sleepStart.getTime()) {
      continue;
    }

    const sleepEnd = new Date(latestAllowedEnd);
    const hours =
      (sleepEnd.getTime() - sleepStart.getTime()) / (60 * 60_000);
    if (
      !bestPlan ||
      hours > bestPlan.hours ||
      (hours === bestPlan.hours &&
        Math.abs(sleepStart.getTime() - preferredStart.getTime()) <
          Math.abs(bestPlan.sleepStart.getTime() - preferredStart.getTime()))
    ) {
      bestPlan = {
        sleepStart,
        sleepEnd,
        hours,
        previousEvent,
        nextEvent,
      };
    }
  }

  if (!bestPlan) {
    return {
      sleepStart: preferredStart,
      sleepEnd: preferredStart,
      hours: 0,
      reason: "No safe 15-minute sleep start fits around these events.",
    };
  }

  return {
    sleepStart: bestPlan.sleepStart,
    sleepEnd: bestPlan.sleepEnd,
    hours: bestPlan.hours,
    reason: getReason(
      bestPlan.sleepStart,
      bestPlan.sleepEnd,
      bestPlan.previousEvent,
      bestPlan.nextEvent,
      preferredStart,
    ),
  };
}
