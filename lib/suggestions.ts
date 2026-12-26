import type { CalendarEvent } from "./useGoogleCalendar";
import { planNight, type NightPlan } from "./sleep";

export type WindDownMinutes = 5 | 15 | 30;

export type TonightSuggestionId =
  | "last-coffee"
  | "gym"
  | "wind-down"
  | "sleep";

export type TonightSuggestion = {
  id: TonightSuggestionId;
  nightDate: string;
  title: string;
  start: Date;
  end: Date;
  reason: string;
  description?: string;
};

export const WIND_DOWN_STEPS = [
  "Close work apps",
  "Write down unfinished tasks",
  "Breathe slowly",
  "Stretch",
  "Read",
] as const;

type BusyInterval = {
  start: Date;
  end: Date;
};

const COFFEE_DURATION_MINUTES = 15;
const GYM_DURATION_MINUTES = 45;
const GYM_BEFORE_SLEEP_MINUTES = 3 * 60;
const COFFEE_BEFORE_SLEEP_HOURS = 8;

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localDateFromCalendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function getBusyIntervals(events: CalendarEvent[]): BusyInterval[] {
  return events
    .filter((event) => !event.remoteSleeper)
    .flatMap((event) => {
      const start = event.allDay
        ? localDateFromCalendarDate(event.start)
        : new Date(event.start);
      const end = event.allDay
        ? localDateFromCalendarDate(event.end)
        : new Date(event.end);

      if (
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime()) ||
        end <= start
      ) {
        return [];
      }

      return [{ start, end }];
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

function overlapsBusyInterval(
  start: Date,
  end: Date,
  intervals: BusyInterval[],
) {
  return intervals.some(
    (interval) => interval.start < end && interval.end > start,
  );
}

function roundUpToFiveMinutes(date: Date) {
  return new Date(Math.ceil(date.getTime() / 300_000) * 300_000);
}

function findGymSlot(
  now: Date,
  sleepStart: Date,
  intervals: BusyInterval[],
) {
  const duration = GYM_DURATION_MINUTES * 60_000;
  const latestEnd = new Date(
    sleepStart.getTime() - GYM_BEFORE_SLEEP_MINUTES * 60_000,
  );
  let cursor = roundUpToFiveMinutes(now);

  if (cursor.getTime() + duration > latestEnd.getTime()) {
    return null;
  }

  for (const interval of intervals) {
    if (interval.end <= cursor) {
      continue;
    }
    if (
      interval.start > cursor &&
      interval.start.getTime() - cursor.getTime() >= duration &&
      cursor.getTime() + duration <= latestEnd.getTime()
    ) {
      return { start: cursor, end: new Date(cursor.getTime() + duration) };
    }
    if (interval.end > cursor) {
      cursor = roundUpToFiveMinutes(interval.end);
    }
    if (cursor.getTime() + duration > latestEnd.getTime()) {
      return null;
    }
  }

  return cursor.getTime() + duration <= latestEnd.getTime()
    ? { start: cursor, end: new Date(cursor.getTime() + duration) }
    : null;
}

function createSuggestion(
  id: TonightSuggestionId,
  nightDate: string,
  title: string,
  start: Date,
  end: Date,
  reason: string,
  description?: string,
): TonightSuggestion {
  return { id, nightDate, title, start, end, reason, description };
}

export function getTonightSuggestions(
  now: Date,
  events: CalendarEvent[],
  windDownMinutes: WindDownMinutes,
): { plan: NightPlan; suggestions: TonightSuggestion[] } {
  const plan = planNight(now, events);
  const suggestions: TonightSuggestion[] = [];
  const nightDate = localDateKey(now);

  if (plan.hours <= 0) {
    return { plan, suggestions };
  }

  const busyIntervals = getBusyIntervals(events);
  const coffeeStart = new Date(
    plan.sleepStart.getTime() -
      COFFEE_BEFORE_SLEEP_HOURS * 60 * 60_000,
  );
  const coffeeEnd = new Date(
    coffeeStart.getTime() + COFFEE_DURATION_MINUTES * 60_000,
  );

  if (
    coffeeStart > now &&
    !overlapsBusyInterval(coffeeStart, coffeeEnd, busyIntervals)
  ) {
    suggestions.push(
      createSuggestion(
        "last-coffee",
        nightDate,
        "Last coffee",
        coffeeStart,
        coffeeEnd,
        "About 8 hours before sleep.",
      ),
    );
  }

  const gymSlot = findGymSlot(now, plan.sleepStart, busyIntervals);
  if (gymSlot) {
    suggestions.push(
      createSuggestion(
        "gym",
        nightDate,
        "Gym",
        gymSlot.start,
        gymSlot.end,
        "45 minutes in a free gap, ending at least 3 hours before sleep.",
      ),
    );
  }

  const windDownStart = new Date(
    plan.sleepStart.getTime() - windDownMinutes * 60_000,
  );
  const windDownDescription = WIND_DOWN_STEPS.map(
    (step, index) => `${index + 1}. ${step}`,
  ).join("\n");
  if (
    windDownStart > now &&
    !overlapsBusyInterval(windDownStart, plan.sleepStart, busyIntervals)
  ) {
    suggestions.push(
      createSuggestion(
        "wind-down",
        nightDate,
        "Wind down",
        windDownStart,
        plan.sleepStart,
        `A ${windDownMinutes}-minute routine that ends when sleep starts.`,
        windDownDescription,
      ),
    );
  }

  if (plan.sleepStart > now) {
    suggestions.push(
      createSuggestion(
        "sleep",
        nightDate,
        "Sleep",
        plan.sleepStart,
        plan.sleepEnd,
        plan.reason,
      ),
    );
  }

  return { plan, suggestions };
}
