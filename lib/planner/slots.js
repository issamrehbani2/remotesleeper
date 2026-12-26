// Free times a client can book. Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { lastCallEnd } from "./advice.js";
import { DAY, HOUR, MINUTE, nightKeys, parseClock, tonight, wallTime, weekday } from "./time.js";
import { desiredBlocks, planWeek } from "./plan.js";

export const SLOT = 30 * MINUTE;
const DAYS = 3;

// `busy` is every stretch already taken in the calendar. The result is a list
// of start times only: nothing says why the other times are missing.
export function freeSlots({ busy, events, state, now }) {
  const { settings } = state;
  const fixed = events.filter((event) => event.status === "fixed");
  // Start from last night, in case the host is asleep right now.
  const keys = nightKeys(now - DAY, settings.zone, DAYS + 3);
  // Every night follows the same rules as the plan, saved or not.
  const placed = state.placed ?? {};
  const nights = planWeek(keys, fixed, settings, placed);
  // Nothing after the latest time a call should end, until 4am.
  const today = tonight(now, settings.zone);
  const evenings = keys.map((key) => {
    const end = lastCallEnd(state, key, today);
    return { start: wallTime(key, end, settings.zone), end: wallTime(key, Math.max(end, 28 * 60), settings.zone) };
  });
  // Fixed commitments outside the calendar. A wake-up time isn't one: sleep covers it.
  const committed = keys.flatMap((key) =>
    (settings.commitments ?? [])
      .filter((item) => item.type !== "wake" && item.days.includes(weekday(key)))
      .map((item) => {
        const start = wallTime(key, parseClock(item.time), settings.zone);
        return { start, end: start + HOUR };
      }),
  );
  const taken = [
    ...busy,
    ...evenings,
    ...committed,
    ...desiredBlocks(nights, fixed, settings, now, placed),
    // Clear time around the whole night, with any meeting inside it. Also covers the wind-down.
    ...nights.filter((night) => night.hours > 0).map((night) => ({
      start: night.start - CONFIG.gapBeforeSleep * MINUTE,
      end: night.end + CONFIG.gapAfterWaking * MINUTE,
    })),
    // Sleep caught up later in the day. A booking too close to it would make it move.
    ...nights.flatMap((night) => night.pieces.filter((piece) => piece.late)).map((piece) => ({
      start: piece.start - CONFIG.startAfter * MINUTE,
      end: Math.max(piece.end, piece.start + CONFIG.shortestGap * MINUTE) + CONFIG.stopBefore * MINUTE,
    })),
  ];

  const slots = [];
  for (let start = Math.ceil(now / SLOT) * SLOT; start + SLOT <= now + DAYS * DAY; start += SLOT) {
    if (!taken.some((item) => item.start < start + SLOT && item.end > start)) slots.push(start);
  }
  return slots;
}
