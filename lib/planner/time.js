// Time helpers. Every instant is a UTC timestamp in milliseconds, and every
// wall-clock time is read through an IANA zone, so clock changes are handled.
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const formatters = new Map();

function parts(ms, zone) {
  if (!formatters.has(zone)) {
    formatters.set(
      zone,
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      }),
    );
  }
  const result = {};
  for (const { type, value } of formatters.get(zone).formatToParts(ms)) {
    result[type] = Number(value);
  }
  return result;
}

function offset(ms, zone) {
  const p = parts(ms, zone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

export function dateKey(ms, zone) {
  const p = parts(ms, zone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function minuteOfDay(ms, zone) {
  const p = parts(ms, zone);
  return p.hour * 60 + p.minute;
}

export function addDays(key, count) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + count)).toISOString().slice(0, 10);
}

export function weekday(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

// The instant that is `minutes` after midnight on `key`. Values past 1440 roll
// into the next day, so 25 * 60 is 1am the following morning.
export function wallTime(key, minutes, zone) {
  const day = addDays(key, Math.floor(minutes / 1440));
  const [year, month, date] = day.split("-").map(Number);
  const rest = ((minutes % 1440) + 1440) % 1440;
  const guess = Date.UTC(year, month - 1, date, 0, rest);
  const first = guess - offset(guess, zone);
  return guess - offset(first, zone);
}

// Before 4am, "tonight" is still the night that started yesterday evening.
export function tonight(now, zone) {
  return dateKey(now - 4 * HOUR, zone);
}

export function nightKeys(now, zone, count) {
  const first = tonight(now, zone);
  return Array.from({ length: count }, (_, index) => addDays(first, index));
}

export function parseClock(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function clockLabel(minutes) {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}${hour < 12 ? "am" : "pm"}`;
}

export const timeLabel = (ms, zone) => clockLabel(minuteOfDay(ms, zone));

export function dayLabel(ms, zone, style = "long") {
  return new Intl.DateTimeFormat("en-US", { weekday: style, timeZone: zone }).format(ms);
}

export function hoursLabel(hours) {
  return String(Math.round(hours * 10) / 10);
}

export const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
