// Things that can make the day after a short or split night easier. This finds where
// each one fits. Choosing between them comes later, and adding them is up to the user.
import { CONFIG } from "./config.js";
import { HOUR, MINUTE, dateKey, wallTime } from "./time.js";

/** Blocks the user agreed to add. Unlike sleep, the plan never moves or removes them. */
export const ACTIVITIES = ["walk", "coffee", "focus", "break"];
export const isActivity = (block) => ACTIVITIES.includes(block.type);

const STEP = 15 * MINUTE;
const roundUp = (ms) => Math.ceil(ms / STEP) * STEP;

// The end of each run of meetings that is long and has no real pause in it.
function longRuns(events) {
  const runs = [];
  for (const event of [...events].sort((a, b) => a.start - b.start)) {
    const run = runs.at(-1);
    if (run && event.start - run.end < CONFIG.breakMinutes * MINUTE) run.end = Math.max(run.end, event.end);
    else runs.push({ start: event.start, end: event.end });
  }
  return runs.filter((run) => run.end - run.start >= CONFIG.breakAfterMeetings * MINUTE).map((run) => run.end);
}

// `wake` is when the last sleep ends and `bedtime` when the next one starts.
// `busy` is everything already in the day, including sleep and earlier choices.
export function supportOptions({ wake, bedtime, busy, meetings, zone, now }) {
  const options = [];
  const day = dateKey(wake, zone);
  const at = (minutes) => wallTime(day, minutes, zone);

  // The first free spot in a stretch, or null.
  function fit(type, minutes, from, until) {
    const length = minutes * MINUTE;
    let start = roundUp(Math.max(from, wake, now + 5 * MINUTE));
    for (const item of [...busy].sort((a, b) => a.start - b.start)) {
      if (item.start < start + length && item.end > start) start = roundUp(item.end);
    }
    const taken = options.some((one) => one.type === type && one.start === start);
    if (start + length > until || taken) return null;
    const option = { type, start, end: start + length };
    options.push(option);
    return option;
  }

  // Outdoors, so only in hours that are light nearly everywhere.
  const dusk = Math.min(at(CONFIG.daylight.to), bedtime - 3 * HOUR);
  const walk = fit("walk", CONFIG.walkMinutes, Math.max(wake + 30 * MINUTE, at(CONFIG.daylight.from)), dusk);
  if (walk) fit("walk", CONFIG.walkMinutes, Math.max(walk.end + 2 * HOUR, at(13 * 60)), dusk);

  const lastCoffee = bedtime - CONFIG.coffeeBefore * MINUTE;
  const coffee = fit("coffee", CONFIG.coffeeMinutes, wake + 30 * MINUTE, lastCoffee);
  if (coffee) fit("coffee", CONFIG.coffeeMinutes, coffee.end + 90 * MINUTE, lastCoffee);

  const workEnds = Math.min(at(18 * 60), bedtime - 4 * HOUR);
  const focus = fit("focus", CONFIG.focusMinutes, wake + CONFIG.gapAfterWaking * MINUTE, workEnds);
  if (focus) {
    fit("focus", CONFIG.focusMinutes, focus.end + HOUR, workEnds);
    // Room for a coffee when the morning goes to focus time.
    fit("coffee", CONFIG.coffeeMinutes, focus.end + STEP, lastCoffee);
  }

  for (const end of longRuns(meetings).filter((ms) => ms > wake && ms < bedtime).slice(0, 2)) {
    const length = CONFIG.breakMinutes * MINUTE;
    const free = !busy.some((item) => item.start < end + length && item.end > end);
    if (end > now && free) options.push({ type: "break", start: end, end: end + length });
  }
  return options.sort((a, b) => a.start - b.start);
}
