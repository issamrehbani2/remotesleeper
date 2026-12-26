import { SAMPLE_SETTINGS, makeSample } from "../sample.js";
import { MINUTE, wallTime } from "../time.js";

export const ZONE = "Asia/Bangkok";
// Saturday, December 26, 2026, 4pm in Bangkok. The sample week starts the next day.
export const REAL_NOW = Date.parse("2026-12-26T16:00:00+07:00");
export const TUESDAY = "2026-12-29";

export const settings = (changes = {}) => ({ ...structuredClone(SAMPLE_SETTINGS), ...changes });
export const sample = () => makeSample(REAL_NOW);
export function event(title, key, from, length, extra = {}) {
  const start = wallTime(key, from * 60, ZONE);
  return { id: title, title, start, end: start + length * MINUTE, status: "fixed", others: [], canMove: true, private: false, link: null, ...extra };
}
export const wall = (ms, zone = ZONE) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(ms).replace(",", "");
