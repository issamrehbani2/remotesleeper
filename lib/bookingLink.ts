// The booking link. Everything sits after "#", which browsers never send to a
// server. It holds the host's name and email, the free start times, and when
// the link was made. Nothing else belongs in here.
const MINUTE = 60_000;
const DAY = 86_400_000;
export const SLOT_MS = 30 * MINUTE;

const MAX_LINK = 8_000;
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
  madeAt: number;
};

// Drops invisible characters, including ones that reverse the text direction.
export function cleanName(value: string) {
  return value.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
}

export function isEmail(value: string) {
  return value.length <= MAX_EMAIL && EMAIL.test(value);
}

export function encodeBooking({ name, email, slots, madeAt }: Booking) {
  const json = JSON.stringify({
    name,
    email,
    made: Math.floor(madeAt / MINUTE),
    slots: slots.map((slot) => slot / MINUTE),
  });
  const bytes = new TextEncoder().encode(json);
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// Anyone can write a link, so every field is checked. Null means a broken link.
export function decodeBooking(text: string): Booking | null {
  if (!text || text.length > MAX_LINK) return null;
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (typeof data !== "object" || data === null) return null;
    const { name, email, made, slots } = data as Record<string, unknown>;
    if (typeof name !== "string" || typeof email !== "string" || !isEmail(email)) return null;
    if (typeof made !== "number" || !Number.isInteger(made) || made <= 0) return null;
    if (!Array.isArray(slots) || slots.length > MAX_SLOTS) return null;

    const shown = cleanName(name);
    const madeAt = made * MINUTE;
    const times = slots.map((slot) => (Number.isInteger(slot) ? (slot as number) * MINUTE : NaN));
    // Links cover a few days, so anything far from when it was made is wrong.
    if (!shown || times.some((time) => !(time >= madeAt && time <= madeAt + 7 * DAY))) return null;
    if (Number.isNaN(new Date(madeAt + 7 * DAY).getTime())) return null;
    return { name: shown, email, madeAt, slots: [...new Set(times)].sort((a, b) => a - b) };
  } catch {
    return null;
  }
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
