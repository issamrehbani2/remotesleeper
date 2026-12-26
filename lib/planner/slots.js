// Free times a client can book. Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { isProtected } from "./advice.js";
import { DAY, MINUTE, nightKeys } from "./time.js";
import { desiredBlocks, planWeek, usualStart } from "./plan.js";

export const SLOT = 30 * MINUTE;
const DAYS = 3;

// `busy` is every stretch already taken in the calendar. The result is a list
// of start times only: nothing says why the other times are missing.
export function freeSlots({ busy, events, state, now }) {
  const { settings } = state;
  const fixed = events.filter((event) => event.status === "fixed");
  // Start from last night, in case the host is asleep right now.
  const keys = nightKeys(now - DAY, settings.zone, DAYS + 3);
  // Protected nights follow the plan, including sleep the user moved by hand.
  // The others are kept free around the usual bedtime.
  const placed = state.placed ?? {};
  const guarded = keys.filter((key) => isProtected(state, key));
  const open = keys.filter((key) => !isProtected(state, key));
  const nights = [
    ...planWeek(guarded, state.window, fixed, settings, placed),
    ...planWeek(open, usualStart(settings), fixed, settings),
  ];
  const taken = [
    ...busy,
    ...desiredBlocks(nights, fixed, settings, now, placed),
    // The planner's own gaps around sleep, which also cover the wind-down.
    // Without them, one booking would push the night to another time.
    ...nights.filter((night) => night.hours > 0).map((night) => ({
      start: night.start - CONFIG.gapBeforeSleep * MINUTE,
      end: night.end + CONFIG.gapAfterWaking * MINUTE,
    })),
  ];

  const slots = [];
  for (let start = Math.ceil(now / SLOT) * SLOT; start + SLOT <= now + DAYS * DAY; start += SLOT) {
    if (!taken.some((item) => item.start < start + SLOT && item.end > start)) slots.push(start);
  }
  return slots;
}
