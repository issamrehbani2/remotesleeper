// What a booking link shows: the host's name and email, their free start
// times, and when those were last updated. Nothing else belongs in here.
const MINUTE = 60_000;
const DAY = 86_400_000;
export const SLOT_MS = 30 * MINUTE;

const MAX_SLOTS = 200;
const MAX_NAME = 60;
const MAX_EMAIL = 254;
// One plain address: no spaces, commas or brackets that could add more guests.
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export type Booking = {
  name: string;
  email: string;
  /** UTC timestamps, in milliseconds. */
  slots: number[];
  updatedAt: number;
};

// Drops invisible characters, including ones that reverse the text direction.
export function cleanName(value: string) {
  return value.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
}

export function isEmail(value: string) {
  return value.length <= MAX_EMAIL && EMAIL.test(value);
}

export const isLinkId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{22}$/.test(value);
export const isLinkKey = (value: unknown): value is string => typeof value === "string" && /^[\w-]{43}$/.test(value);

// Checks every field and copies only the known ones, so nothing extra is ever
// stored or shown. Null means it can't be trusted.
export function readBooking(data: unknown): Booking | null {
  if (typeof data !== "object" || data === null) return null;
  const { name, email, slots, updatedAt } = data as Record<string, unknown>;
  if (typeof name !== "string" || typeof email !== "string" || !isEmail(email)) return null;
  if (typeof updatedAt !== "number" || !(updatedAt > 0 && updatedAt < 8e15)) return null;
  if (!Array.isArray(slots) || slots.length > MAX_SLOTS) return null;
  // Slots cover a few days, so anything far from the last update is wrong.
  if (slots.some((slot) => !Number.isInteger(slot) || Math.abs(slot - updatedAt) > 7 * DAY)) return null;
  const shown = cleanName(name);
  if (!shown) return null;
  return { name: shown, email, slots: [...new Set(slots as number[])].sort((a, b) => a - b), updatedAt };
}

// A pre-filled event in the client's own Google Calendar. Nothing is saved
// until they press Save there.
export function googleEventLink({ name, email }: Booking, start: number) {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `Call with ${name}`,
    dates: `${stamp(start)}/${stamp(start + SLOT_MS)}`,
    add: email,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}
