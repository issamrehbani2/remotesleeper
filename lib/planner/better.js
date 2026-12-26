// Two better times for a meeting that has to stay with other people, and the message to ask for them.
import { CONFIG } from "./config.js";
import { commitmentsOn, planNight } from "./plan.js";
import { DAY, HOUR, MINUTE, addDays, dateKey, minuteOfDay, weekday } from "./time.js";

const { asked } = CONFIG;
export const overlap = (a, b) => a.start < b.end && b.start < a.end;
const same = (a, b) => a.start === b.start && a.end === b.end;
const isWorkday = (ms, zone) => ![0, 6].includes(weekday(dateKey(ms, zone)));

/**
 * Everything taken between two days, without the given events. Sleep has `before` and `after`
 * minutes of room around it.
 */
export function takenBetween({ state, data }, from, to, { without = [], before, after }) {
  const { settings, placed } = state;
  const gone = new Set(without.map((item) => item.id));
  const events = data.events.filter((event) => !gone.has(event.id));
  const fixed = events.filter((event) => event.status === "fixed");
  const keys = [];
  for (let key = addDays(from, -1); key <= to; key = addDays(key, 1)) keys.push(key);
  const sleep = keys.flatMap((key) => {
    const night = planNight(key, fixed, settings, placed);
    return [night.window, ...night.pieces].map((item) => ({ start: item.start - before * MINUTE, end: item.end + after * MINUTE }));
  });
  // `busy` also knows all-day events. It holds the events themselves too, so those that move are left out.
  const busy = (data.busy ?? []).filter((item) => !item.ours && !without.some((other) => same(item, other)));
  const activities = (data.activities ?? []).filter((item) => !gone.has(item.id));
  return [...events, ...activities, ...busy, ...sleep, ...keys.flatMap((key) => commitmentsOn(key, settings))];
}

/** Where the other person is, as far as we know: chosen by the user, or set on the event. */
export function theirZone(event, state) {
  return state.zones?.[event.seriesId ?? event.id] ?? (event.zone && event.zone !== state.settings.zone ? event.zone : null);
}

/** Up to two times in the coming week that are daytime for both, closest to the old time first. */
export function betterTimes(event, input) {
  const { state, data } = input;
  const { zone } = state.settings;
  const other = theirZone(event, state) ?? zone;
  const length = event.end - event.start;
  const from = Math.max(data.now + asked.notice * MINUTE, event.start - 2 * DAY);
  const to = Math.max(from, event.start) + 6 * DAY;
  const taken = takenBetween(input, dateKey(from, zone), dateKey(to + DAY, zone), {
    without: [event],
    before: CONFIG.gapBeforeSleep,
    after: CONFIG.gapAfterWaking,
  });
  const inside = (item, place, [first, last]) => {
    const start = minuteOfDay(item.start, place);
    return start >= first && start + length / MINUTE <= last;
  };
  const workday = isWorkday(event.start, zone);
  const found = [];
  for (let start = Math.ceil(from / (30 * MINUTE)) * 30 * MINUTE; start < to; start += 30 * MINUTE) {
    const item = { start, end: start + length };
    if (!inside(item, zone, asked.ours) || !inside(item, other, asked.theirs)) continue;
    if (workday && !(isWorkday(start, zone) && isWorkday(start, other))) continue;
    if (taken.some((one) => overlap(one, item))) continue;
    const office = [zone, other].filter((place) => !inside(item, place, asked.office)).length;
    found.push({ ...item, score: Math.round(Math.abs(start - event.start) / DAY) * 2 + office });
  }
  found.sort((a, b) => a.score - b.score || a.start - b.start);
  const [first] = found;
  if (!first) return [];
  const second = found.find((item) => Math.abs(item.start - first.start) >= length + HOUR);
  return [first, second].filter(Boolean).map(({ start, end }) => ({ start, end })).sort((a, b) => a.start - b.start);
}

const city = (zone) => zone.split("/").pop().replaceAll("_", " ");
const format = (ms, zone, options) => new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }).format(ms).replace(/\u202f/g, " ");
const day = (ms, zone) => format(ms, zone, { weekday: "short", month: "short", day: "numeric" });
const clock = (ms, zone) => format(ms, zone, { hour: "numeric", minute: "2-digit" });

/** "Tue, Dec 29, 8:00 PM Bangkok (8:00 AM New York)" */
export function bothTimes(ms, zone, other) {
  const ours = `${day(ms, zone)}, ${clock(ms, zone)} ${city(zone)}`;
  if (!other || other === zone) return ours;
  const date = dateKey(ms, zone) === dateKey(ms, other) ? "" : `${day(ms, other)}, `;
  return `${ours} (${date}${clock(ms, other)} ${city(other)})`;
}

/** Everything a card needs to ask for another time. Null when no time suits both. Says nothing about why. */
export function askToMove(event, input, { invite = false } = {}) {
  const times = betterTimes(event, input);
  if (!times.length) return null;
  const { zone } = input.state.settings;
  const other = theirZone(event, input.state);
  const names = event.others.map((person) => (person.name || person.email.split("@")[0]).split(" (")[0]).slice(0, 3).join(", ") || "there";
  const lines = times.map((item) => bothTimes(item.start, zone, other));
  const old = bothTimes(event.start, zone, other);
  const question = invite
    ? `Thanks for the invite to "${event.title}". ${old} doesn't work for me.`
    : `Could we move "${event.title}" from ${old}?`;
  const offer = lines.length > 1 ? "Would one of these times work for you?" : "Would this time work for you?";
  return { id: event.id, mark: event.seriesId ?? event.id, title: event.title, name: names, zone: other, times, lines, text: `Hi ${names},\n\n${question} ${offer}\n${lines.map((line) => `- ${line}`).join("\n")}\n\nThank you!` };
}
