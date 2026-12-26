import { CONFIG } from "./config.js";
import { MINUTE, clockLabel, dateKey, dayLabel, minuteOfDay, nightKeys, parseClock, plural, timeLabel, tonight, wallTime } from "./time.js";
import { sleepLength, usualStart } from "./plan.js";

const cityName = (zone) => zone.split("/").pop().replaceAll("_", " ");

function peopleMet(events) {
  const people = new Map();
  for (const event of events) {
    for (const person of event.others) {
      const entry = people.get(person.email) ?? { ...person, count: 0 };
      entry.count += 1;
      people.set(person.email, entry);
    }
  }
  return [...people.values()].sort((a, b) => b.count - a.count).slice(0, 8);
}

// The latest a meeting ends on each night, as minutes after the evening's midnight.
function lastEndings(events, zone) {
  const nights = new Map();
  for (const event of events) {
    const key = tonight(event.end, zone);
    const minutes = minuteOfDay(event.end, zone) + (dateKey(event.end, zone) === key ? 0 : 1440);
    if (minutes >= 18 * 60) nights.set(key, Math.max(nights.get(key) ?? 0, minutes));
  }
  return nights;
}

export function describeHistory(history, settings) {
  const late = 23 * 60;
  const count = [...history].filter((event) => {
    const key = tonight(event.end, settings.zone);
    const minutes = minuteOfDay(event.end, settings.zone) + (dateKey(event.end, settings.zone) === key ? 0 : 1440);
    return minutes > late;
  }).length;
  return `You had ${plural(history.length, "meeting")} in the last 4 weeks. ${count} ended after 11pm.`;
}

// The second round of questions. Each one needs something in the calendar to
// trigger it. Plain rules pick them, so the same calendar always asks the same things.
export function followUps({ history, upcoming, settings, calendarZone, deviceZone, now }) {
  const questions = [];
  const zone = settings.zone;

  if (calendarZone && deviceZone && wallTime("2027-01-04", 720, calendarZone) !== wallTime("2027-01-04", 720, deviceZone)) {
    questions.push({
      id: "zone",
      text: `Your calendar says ${cityName(calendarZone)}, but this computer says ${cityName(deviceZone)}. Where are you sleeping this week?`,
      kind: "one",
      options: [
        { value: deviceZone, label: cityName(deviceZone) },
        { value: calendarZone, label: cityName(calendarZone) },
      ],
    });
  }

  const week = upcoming.filter((event) => event.start < now + 7 * 1440 * MINUTE);
  if (week.length < CONFIG.quietWeekMeetings) {
    questions.push({
      id: "quiet",
      text: `Your next 7 days have ${week.length === 0 ? "no meetings" : `only ${plural(week.length, "meeting")}`}. Is that right?`,
      kind: "one",
      options: [
        { value: "yes", label: "Yes, it's a quiet week" },
        { value: "elsewhere", label: "My work is on another calendar" },
      ],
    });
  }

  const people = peopleMet([...history, ...upcoming].filter((event) => !event.private));
  if (people.length) {
    questions.push({
      id: "people",
      text: "You meet these people most. Who is important?",
      hint: "We plan around important people first. Choose as many as you like.",
      kind: "many",
      options: people.map((person) => ({ value: person.email, label: person.name || person.email })),
    });
  }

  const usual = usualStart(settings);
  const length = sleepLength(settings);
  const keys = nightKeys(now, zone, CONFIG.nights);
  const inSleep = (event) =>
    keys.some((key) => {
      const start = wallTime(key, usual, zone);
      return event.end > start && event.start < start + length * MINUTE;
    });
  const repeating = upcoming.find((event) => event.seriesId && !event.private && inSleep(event));
  if (repeating) {
    questions.push({
      id: "repeating",
      series: repeating.seriesId,
      text: `"${repeating.title}" repeats during your usual sleep. The next one is ${dayLabel(repeating.start, zone)}, ${timeLabel(repeating.start, zone)} to ${timeLabel(repeating.end, zone)}. Can it move?`,
      kind: "one",
      options: [
        { value: "movable", label: "Yes, it could move" },
        { value: "fixed", label: "No, it's fixed" },
        { value: "unsure", label: "I'm not sure" },
      ],
    });
  }

  const lastWeek = history.filter((event) => event.end > now - 7 * 1440 * MINUTE);
  const clashes = [...lastEndings(lastWeek, zone).values()].filter((end) => end > usual);
  if (clashes.length >= CONFIG.bedtimeClashNights) {
    const typical = clashes.sort((a, b) => a - b)[Math.floor(clashes.length / 2)];
    questions.push({
      id: "bedtime",
      after: typical + CONFIG.gapBeforeSleep,
      text: `You said you fall asleep at ${clockLabel(usual)}, but meetings ran past that on ${clashes.length} nights last week. Which is more normal?`,
      kind: "one",
      options: [
        { value: "said", label: `Asleep at ${clockLabel(usual)}` },
        { value: "after", label: `Asleep around ${clockLabel(typical + CONFIG.gapBeforeSleep)}, after the calls` },
        { value: "varies", label: "It changes every week" },
      ],
    });
  }

  let cutoff = parseClock(settings.cutoff);
  if (cutoff < 12 * 60) cutoff += 1440;
  const late = [...lastEndings(week, zone).values()].filter((end) => end > cutoff).length;
  if (settings.lateMeetings === "avoid" && late > 0) {
    questions.push({
      id: "late",
      text: `You'd rather avoid late calls, but ${plural(late, "night")} this week run past ${clockLabel(cutoff)}. What should we do?`,
      kind: "one",
      options: [
        { value: "move", label: "Help me move them" },
        { value: "keep", label: "Keep these and plan around them" },
      ],
    });
  }

  return questions.slice(0, CONFIG.followUpLimit);
}

export function applyFollowUp(settings, question, answer) {
  const next = structuredClone(settings);
  if (question.id === "zone") next.zone = answer;
  if (question.id === "quiet") next.otherCalendar = answer === "elsewhere";
  if (question.id === "people") next.important = answer;
  if (question.id === "repeating") {
    next.marks = { ...next.marks };
    if (answer === "unsure") delete next.marks[question.series];
    else next.marks[question.series] = answer;
  }
  if (question.id === "bedtime") {
    if (answer === "after") {
      const minutes = question.after % 1440;
      next.usualStart = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    }
    if (answer === "varies") next.consistency = "unpredictable";
  }
  if (question.id === "late") next.moveLate = answer === "move";
  return next;
}
