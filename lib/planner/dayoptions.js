// The times a day suggestion may use. Our code decides these, never the AI. Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { planNight } from "./plan.js";
import { HOUR, MINUTE, addDays, parseClock, wallTime, weekday } from "./time.js";

/** What each suggestion is called in the calendar. */
export const TITLES = {
  coffee: "Coffee",
  gym: "Gym",
  walk: "Walk",
  focus: "Focus time",
  break: "Break",
  "wind-down": "Wind down",
};
// Enough once a day, so a day that has one gets no more.
const ONCE = ["coffee", "gym", "wind-down"];
const GYM_BEFORE_SLEEP = 3 * HOUR;
const LONG_GAP = 90 * MINUTE;
const BACK_TO_BACK = 5 * MINUTE;
const STEP = 15 * MINUTE;

export const overlaps = (a, b) => a.start < b.end && b.start < a.end;

function merge(list) {
  const result = [];
  for (const { start, end } of [...list].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else result.push({ start, end });
  }
  return result;
}

/** The planned sleep for a night. The same rules as everywhere, so it needs no saved block. */
function sleepOn(key, { state, data }) {
  const fixed = data.events.filter((event) => event.status === "fixed");
  return planNight(key, fixed, state.settings, state.placed);
}

/** Everything already taken around a day, including commitments that aren't in the calendar. */
function takenOn(day, { state, data }) {
  const { commitments = [], zone } = state.settings;
  const committed = [day, addDays(day, 1)].flatMap((key) =>
    commitments
      .filter((item) => item.type !== "wake" && item.days.includes(weekday(key)))
      .map((item) => {
        const start = wallTime(key, parseClock(item.time), zone);
        return { start, end: start + HOUR };
      }),
  );
  // Sleep that was cut short continues later, and may reach into the day.
  const sleep = [addDays(day, -1), day].flatMap((key) => sleepOn(key, { state, data }).pieces);
  // Our own blocks come from `blocks`, which may be ahead of what Google has.
  const others = (data.busy ?? []).filter((item) => !item.ours);
  return merge([...others, ...data.events, ...(data.activities ?? []), ...data.blocks, ...sleep, ...committed]);
}

/** True while nothing has come in the way of a suggestion. */
export const stillFree = (item, day, input) =>
  item.start >= input.data.now && !takenOn(day, input).some((other) => overlaps(item, other));

/**
 * `sleep` is the coming night, `busy` the taken times that day, and `options` the numbered choices.
 * All of them keep clear of sleep, with time to wake up and to wind down.
 */
export function dayOptions({ day, state, data }) {
  const input = { state, data };
  const sleep = sleepOn(day, input);
  const woke = sleepOn(addDays(day, -1), input).end;
  const from = Math.max(woke + CONFIG.gapAfterWaking * MINUTE, data.now);
  const to = sleep.start - CONFIG.gapBeforeSleep * MINUTE;
  const night = { start: sleep.start, end: sleep.end };
  if (from >= to) return { sleep: night, busy: [], options: [] };

  const taken = takenOn(day, input);
  const busy = taken
    .map((item) => ({ start: Math.max(item.start, woke), end: Math.min(item.end, sleep.start) }))
    .filter((item) => item.end > item.start);
  const gaps = [];
  let cursor = from;
  for (const item of taken) {
    if (item.start > cursor) gaps.push({ start: cursor, end: Math.min(item.start, to) });
    cursor = Math.max(cursor, item.end);
  }
  gaps.push({ start: cursor, end: to });
  const free = gaps.filter((gap) => gap.end > gap.start);

  const ours = Object.values(TITLES);
  // Not from now on: a coffee this morning still counts this afternoon.
  const inDay = (event) => event.end > woke && event.start < sleep.start;
  const today = data.events.filter(inDay).sort((a, b) => a.start - b.start);
  const accepted = (data.activities ?? []).filter(inDay);
  const has = (type) => today.some((event) => event.title === TITLES[type]) || accepted.some((item) => item.activity === type);
  const meetings = today.filter((event) => !ours.includes(event.title));
  const found = [];
  const add = (type, start, minutes) => {
    const item = { type, start, end: start + minutes * MINUTE };
    if (ONCE.includes(type) && has(type)) return false;
    if (!free.some((gap) => item.start >= gap.start && item.end <= gap.end)) return false;
    if (!found.some((other) => other.type === type && other.start === start)) found.push(item);
    return true;
  };
  // The free time closest to the one we'd like, on a quarter hour.
  const closest = (wanted, minutes, { until = to, room = 0 } = {}) =>
    free
      .filter((gap) => gap.end - gap.start >= room)
      .map((gap) => {
        const first = Math.ceil(gap.start / STEP) * STEP;
        const last = Math.floor((Math.min(gap.end, until) - minutes * MINUTE) / STEP) * STEP;
        return last < first ? null : Math.min(Math.max(Math.round(wanted / STEP) * STEP, first), last);
      })
      .filter((start) => start !== null)
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0];
  const near = (type, wanted, minutes, limits) => {
    const start = closest(wanted, minutes, limits);
    if (start !== undefined) add(type, start, minutes);
  };
  const latest = { coffee: sleep.start - CONFIG.coffeeBefore * MINUTE, gym: sleep.start - GYM_BEFORE_SLEEP };

  // Counted from waking up, so they also suit someone who sleeps late.
  for (const hours of [1, 6]) near("coffee", woke + hours * HOUR, 15, { until: latest.coffee });
  for (const wanted of [woke + HOUR, woke + 5 * HOUR, sleep.start - 6 * HOUR]) near("gym", wanted, 45, { until: latest.gym });
  for (const hours of [2, 7]) {
    const count = found.length;
    near("focus", woke + hours * HOUR, 90, { room: 2 * HOUR });
    if (found.length === count) near("focus", woke + hours * HOUR, 60, { room: LONG_GAP });
  }
  let walks = 0;
  // The latest ones first: a walk helps most before an evening call.
  for (const meeting of [...meetings].reverse()) {
    if (walks < 3 && (add("walk", meeting.start - 15 * MINUTE, 15) || add("walk", meeting.start - 10 * MINUTE, 10))) walks += 1;
  }
  let run = 0;
  let end = -Infinity;
  let breaks = 0;
  for (const [index, meeting] of meetings.entries()) {
    run = meeting.start - end <= BACK_TO_BACK ? run + 1 : 1;
    end = Math.max(run === 1 ? -Infinity : end, meeting.end);
    const next = meetings[index + 1];
    if (run > 1 && breaks < 2 && !(next && next.start - end <= BACK_TO_BACK) && add("break", end, 10)) breaks += 1;
  }
  add("wind-down", to - 30 * MINUTE, 30);

  const options = found.sort((a, b) => a.start - b.start || a.end - b.end).map((item, index) => ({ n: index + 1, ...item }));
  return { sleep: night, busy, options };
}

/** Every event by its id, times and status. Our own blocks and activities are never in `events`. */
export const eventPrint = (events) => events.map((event) => [event.id, event.start, event.end, event.status].join("|")).sort();

/**
 * What the suggestions for a day depend on, as text. It changes with the meetings and the sleep,
 * and not with the time or with anything the app itself puts in the calendar.
 */
export function daySchedule({ day, state, data }) {
  const input = { state, data };
  const nights = [addDays(day, -1), day].map((key) => sleepOn(key, input));
  const from = wallTime(day, 0, state.settings.zone);
  const inDay = (item) => item.end > from && item.start < nights[1].start;
  const away = merge((data.busy ?? []).filter((item) => !item.ours && inDay(item))).map((item) => [item.start, item.end]);
  return JSON.stringify([day, nights.map((night) => night.pieces.map((piece) => [piece.start, piece.end])), eventPrint(data.events.filter(inDay)), away, state.settings.commitments ?? []]);
}
