import type { CalendarEvent } from "./useGoogleCalendar";

export const CONSISTENCY = [
  "Fairly consistent",
  "It varies depending on work",
  "Very unpredictable",
];
export const PREFERENCE = [
  "Early nights",
  "Late nights",
  "Early mornings",
  "Late mornings",
  "Somewhere in between",
  "I'm flexible or not sure",
];

/** One choice about nights and one about mornings can be combined. */
export function togglePreference(selected: string[], value: string) {
  if (selected.includes(value)) {
    return selected.filter((item) => item !== value);
  }
  const index = PREFERENCE.indexOf(value);
  if (index > 3) return [value];
  const opposite = PREFERENCE[index ^ 1];
  return PREFERENCE.slice(0, 4).filter(
    (item) => item === value || (item !== opposite && selected.includes(item)),
  );
}
export const COMMITMENTS = [
  "A set wake-up time",
  "Family or childcare",
  "Exercise or routines",
  "Something else",
  "Nothing fixed",
];
export const LATE_MEETINGS = [
  "I'd rather avoid them",
  "Only when they're important",
  "A few nights a week is fine",
];
export const DISRUPTORS = [
  "Late calls",
  "Early starts",
  "A changing schedule",
  "A busy mind",
  "Something else",
];
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type Step1Answers = {
  asleep: string; // HH:MM
  awake: string; // HH:MM
  consistency: string;
  preference: string[];
  sleepHours: number | null; // null means "Not sure"
  commitment: string;
  commitmentTime: string; // HH:MM
  commitmentDays: string[];
  lateMeetings: string;
  latestCallEnd: string; // HH:MM
  disruptor: string;
};

export const DEFAULT_ANSWERS: Step1Answers = {
  asleep: "23:00",
  awake: "07:00",
  consistency: "",
  preference: [],
  sleepHours: 8,
  commitment: "",
  commitmentTime: "",
  commitmentDays: [],
  lateMeetings: "",
  latestCallEnd: "22:00",
  disruptor: "",
};

export type QuestionId =
  | "timeZone"
  | "quietWeek"
  | "people"
  | "repeatingCall"
  | "bedtime"
  | "lateCalls";

export type Question = {
  id: QuestionId;
  text: string;
  options: { value: string; label: string }[];
  multiple?: boolean;
};

export type Step2Answers = Partial<Record<QuestionId, string[]>>;

export type Intake = { step1: Step1Answers; step2: Step2Answers };

export const SOMEWHERE_ELSE = "elsewhere";

const DAY_MINUTES = 24 * 60;
const MAX_QUESTIONS = 3;
/** Which questions win when more than three apply. */
const PRIORITY: QuestionId[] = [
  "timeZone",
  "quietWeek",
  "bedtime",
  "repeatingCall",
  "people",
  "lateCalls",
];
const ORDER: QuestionId[] = [
  "timeZone",
  "quietWeek",
  "people",
  "repeatingCall",
  "bedtime",
  "lateCalls",
];

const mod = (value: number) =>
  ((value % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

function toMinutes(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function formatClock(minutes: number) {
  const value = mod(minutes);
  if (value === 0) return "midnight";
  if (value === 12 * 60) return "noon";
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return `${hours % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""}${hours < 12 ? "am" : "pm"}`;
}

export const formatTime = (time: string) => formatClock(toMinutes(time));

export const cityName = (timeZone: string) =>
  timeZone.split("/").pop()!.replaceAll("_", " ");

function localParts(time: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "long",
    })
      .formatToParts(time)
      .map((part) => [part.type, part.value]),
  );
  const clock = Number(parts.hour) * 60 + Number(parts.minute);
  return {
    clock,
    weekday: parts.weekday,
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function offsetMinutes(time: number, timeZone: string) {
  const { date, clock } = localParts(time, timeZone);
  const [year, month, day] = date.split("-").map(Number);
  const asUtc = Date.UTC(year, month - 1, day, 0, clock);
  return Math.round((asUtc - time) / 60000);
}

/** The time zone the person is sleeping in, once they have told us. */
export function sleepTimeZone(
  step2: Step2Answers,
  deviceZone: string,
): string {
  const answer = step2.timeZone?.[0];
  return answer && answer !== SOMEWHERE_ELSE ? answer : deviceZone;
}

type AnalysisInput = {
  events: CalendarEvent[];
  calendarZone: string | null;
  deviceZone: string;
  now: number;
  step1: Step1Answers;
  step2: Step2Answers;
};

export function analyzeCalendar({
  events,
  calendarZone,
  deviceZone,
  now,
  step1,
  step2,
}: AnalysisInput) {
  const zone = sleepTimeZone(step2, deviceZone);
  const bed = toMinutes(step1.asleep);
  const sleepLength = mod(toMinutes(step1.awake) - bed);
  const latestEnd = toMinutes(step1.latestCallEnd);
  const lateSpan = mod(toMinutes(step1.awake) - latestEnd);
  const day = 24 * 60 * 60 * 1000;

  const meetings = events
    .filter((event) => !event.allDay && event.busy)
    .map((event) => {
      const start = Date.parse(event.start);
      const end = Date.parse(event.end);
      const duration = Math.round((end - start) / 60000);
      const startClock = localParts(start, zone).clock;
      const endClock = localParts(end, zone).clock;
      const fromBed = mod(startClock - bed);
      const startsAsleep = fromBed < sleepLength;
      const runsPastBed = !startsAsleep && fromBed + duration > DAY_MINUTES;
      // "Late" runs into the first half of the night; "early" cuts the second.
      const late =
        runsPastBed || (startsAsleep && fromBed < sleepLength / 2);
      const minutesPastBed = startsAsleep
        ? fromBed + duration
        : fromBed + duration - DAY_MINUTES;
      const bedInstant =
        start + (startsAsleep ? -fromBed : DAY_MINUTES - fromBed) * 60000;
      const pastLatest = mod(endClock - latestEnd);

      return {
        event,
        start,
        end,
        startClock,
        endClock,
        inSleep: startsAsleep || runsPastBed,
        late,
        minutesPastBed,
        night: localParts(bedInstant, zone).date,
        afterLatestEnd: pastLatest > 0 && pastLatest <= lateSpan,
      };
    });

  const past = meetings.filter(
    (meeting) => meeting.start >= now - 28 * day && meeting.start < now,
  );
  const upcoming = meetings.filter((meeting) => meeting.end > now);
  const found: Question[] = [];

  if (
    calendarZone &&
    offsetMinutes(now, calendarZone) !== offsetMinutes(now, deviceZone)
  ) {
    found.push({
      id: "timeZone",
      text: `Your calendar says ${cityName(calendarZone)}, but you seem to be in ${cityName(deviceZone)}. Where are you sleeping this week?`,
      options: [
        { value: calendarZone, label: cityName(calendarZone) },
        { value: deviceZone, label: cityName(deviceZone) },
        { value: SOMEWHERE_ELSE, label: "Somewhere else" },
      ],
    });
  }

  if (upcoming.length < 3) {
    found.push({
      id: "quietWeek",
      text: "Your week looks quiet. Is that right?",
      options: ["Yes", "My work is on another calendar"].map(option),
    });
  }

  const people = new Map<string, { name: string; count: number }>();
  for (const { event } of [...past, ...upcoming]) {
    for (const person of event.people) {
      const entry = people.get(person.email);
      people.set(person.email, {
        name: person.name,
        count: (entry?.count ?? 0) + 1,
      });
    }
  }
  if (people.size > 0) {
    found.push({
      id: "people",
      text: "You meet these people most. Who is important?",
      multiple: true,
      options: [...people]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 6)
        .map(([email, { name }]) => ({ value: email, label: name })),
    });
  }

  const repeating = upcoming.find(
    (meeting) => meeting.event.seriesId && meeting.inSleep,
  );
  if (repeating) {
    const series = meetings.filter(
      (meeting) => meeting.event.seriesId === repeating.event.seriesId,
    );
    const weekdays = [
      ...new Set(
        series.map((meeting) => localParts(meeting.start, zone).weekday),
      ),
    ];
    const when =
      weekdays.length === 1
        ? `every ${weekdays[0]}`
        : weekdays.length >= 5
          ? "most days"
          : `every ${weekdays.slice(0, -1).join(", ")} and ${weekdays.at(-1)}`;
    const timing = repeating.late
      ? `ends at ${formatClock(repeating.endClock)}`
      : `starts at ${formatClock(repeating.startClock)}`;
    found.push({
      id: "repeatingCall",
      text: `Your “${repeating.event.title}” call ${timing} ${when}. Can it move?`,
      options: ["Yes", "No", "Not sure"].map(option),
    });
  }

  const lateLastWeek = past.filter(
    (meeting) => meeting.late && meeting.start >= now - 7 * day,
  );
  const lateNights = new Set(lateLastWeek.map((meeting) => meeting.night)).size;
  if (lateNights >= 2) {
    const latest = Math.max(
      ...lateLastWeek.map((meeting) => meeting.minutesPastBed),
    );
    const bedtime = formatClock(bed);
    found.push({
      id: "bedtime",
      text: `You said ${bedtime}, but calls ran until ${formatClock(bed + latest)} on ${lateNights} nights last week. Which is more normal?`,
      options: [bedtime, "After the calls", "It changes every week"].map(option),
    });
  }

  const lateAhead = upcoming.filter((meeting) => meeting.afterLatestEnd).length;
  if (step1.lateMeetings === LATE_MEETINGS[0] && lateAhead > 0) {
    found.push({
      id: "lateCalls",
      text: `You'd rather avoid late calls, but you have ${lateAhead} in the next 7 days. What should we do?`,
      options: ["Help me move them", "Keep these, limit new ones"].map(option),
    });
  }

  const chosen = new Set(
    found
      .map((question) => question.id)
      .sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b))
      .slice(0, MAX_QUESTIONS),
  );

  return {
    meetingCount: past.length,
    lateCount: past.filter((meeting) => meeting.late).length,
    questions: found
      .filter((question) => chosen.has(question.id))
      .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)),
  };
}

function option(value: string) {
  return { value, label: value };
}
