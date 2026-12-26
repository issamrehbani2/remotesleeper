// How sleep works around meetings. The usual sleep stays where it is, meetings cut
// into it, and the lost time is added at the end. Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { HOUR, MINUTE, addDays, minuteOfDay, parseClock, wallTime, weekday } from "./time.js";

const { stopBefore, startAfter, shortestPiece, shortestGap, awakeBeforeSleep } = CONFIG;

/** The usual sleep in minutes, from falling asleep to waking up. */
export function sleepLength(settings) {
  return (parseClock(settings.usualEnd) - parseClock(settings.usualStart) + 1440) % 1440 || 1440;
}

/** The usual bedtime, in minutes after the evening's midnight. */
export function usualStart(settings) {
  const usual = parseClock(settings.usualStart);
  return usual < 12 * 60 ? usual + 1440 : usual;
}

/** Commitments that aren't in the calendar. A set wake-up time is not one of these. */
export function commitmentsOn(day, settings) {
  return (settings.commitments ?? [])
    .filter((item) => item.type !== "wake" && item.days.includes(weekday(day)))
    .map((item) => {
      const start = wallTime(day, parseClock(item.time), settings.zone);
      return { start, end: start + HOUR, commitment: item };
    });
}

function wakeUpAfter(start, day, settings) {
  const times = (settings.commitments ?? [])
    .filter((item) => item.type === "wake" && item.days.includes(weekday(day)))
    .map((item) => wallTime(day, parseClock(item.time), settings.zone))
    .filter((at) => at > start);
  return times.length ? Math.min(...times) : Infinity;
}

/** The times around these events that can't be slept, joined where they touch. */
function awakeAround(items) {
  const result = [];
  const times = items.map((item) => ({ start: item.start - stopBefore * MINUTE, end: item.end + startAfter * MINUTE }));
  for (const time of times.sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && time.start <= last.end) last.end = Math.max(last.end, time.end);
    else result.push(time);
  }
  return result;
}

/**
 * One night: `pieces` of sleep, and in minutes the time the meetings `cost` and what is still `missing`.
 * `placed` holds times the user set by hand. They stand in for the usual sleep of that night.
 */
export function planNight(key, events, settings, placed = {}) {
  const morning = addDays(key, 1);
  let own = placed[`${key}:sleep`];
  // An earlier bedtime from "Fix my day" only lasts as long as it is needed.
  if (own?.auto) {
    const usual = planNight(key, events, settings, { ...placed, [`${key}:sleep`]: undefined });
    if (!usual.missing && !usual.pieces.some((piece) => piece.late)) own = undefined;
  }
  const start = own?.start ?? wallTime(key, usualStart(settings), settings.zone);
  const end = own?.end ?? start + sleepLength(settings) * MINUTE;
  const wakeUp = own && !own.auto ? Infinity : wakeUpAfter(start, morning, settings);
  const latest = Math.min(wakeUp, wallTime(morning, usualStart(settings), settings.zone) - awakeBeforeSleep * MINUTE);
  const taken = [...events, ...commitmentsOn(key, settings), ...commitmentsOn(morning, settings)].sort((a, b) => a.start - b.start);
  const cuts = taken.filter((item) => item.start < end && item.end > start);
  const later = awakeAround(taken.filter((item) => item.start >= end));

  const pieces = [];
  let left = end - start;
  let cursor = start;
  const sleep = (from, to, late = false) => {
    const until = Math.min(to, from + left);
    if (until - from < shortestPiece * MINUTE) return;
    pieces.push({ start: from, end: until, ...(late && { late }) });
    left -= until - from;
  };
  for (const awake of awakeAround(cuts)) {
    if (awake.start > cursor) sleep(cursor, awake.start);
    cursor = Math.max(cursor, awake.end);
  }
  // The rest follows, up to the next event. The usual sleep itself isn't cut by what comes after it.
  const limit = Math.min(wakeUp, Math.max(end, Math.min(latest, later[0]?.start ?? Infinity)));
  if (left > 0 && limit > cursor) sleep(cursor, limit);
  // Still some left: once more, in the next gap that is long enough.
  if (left > 0 && wakeUp === Infinity) {
    for (const [index, awake] of later.entries()) {
      const from = Math.max(awake.end, cursor);
      const to = Math.min(later[index + 1]?.start ?? Infinity, latest);
      if (to - from < shortestGap * MINUTE) continue;
      sleep(from, to, true);
      break;
    }
  }

  const main = pieces.filter((piece) => !piece.late);
  const slept = pieces.reduce((sum, piece) => sum + piece.end - piece.start, 0);
  const inPlace = pieces.reduce((sum, piece) => sum + Math.max(0, Math.min(piece.end, end) - piece.start), 0);
  const hours = slept / HOUR;
  return {
    key,
    start: main[0]?.start ?? start,
    end: main.at(-1)?.end ?? start,
    hours,
    /** The usual sleep, or the time set for that night, before anything cuts into it. */
    window: { start, end },
    pieces,
    cuts,
    cost: (end - start - inPlace) / MINUTE,
    missing: left / MINUTE,
    short: hours < CONFIG.minimumHours && (left > 0 || (own !== undefined && !own.auto)),
    placed: own !== undefined && !own.auto,
  };
}

export const planWeek = (keys, events, settings, placed) => keys.map((key) => planNight(key, events, settings, placed));

/** "6 AM" or "10:15 AM". */
function clock(ms, zone) {
  const minutes = minuteOfDay(ms, zone);
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60) % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""} ${minutes < 720 ? "AM" : "PM"}`;
}

/** "1h 15m" */
export function lengthLabel(minutes) {
  const total = Math.round(minutes);
  const parts = [Math.floor(total / 60) && `${Math.floor(total / 60)}h`, total % 60 && `${total % 60}m`].filter(Boolean);
  return parts.join(" ") || "0m";
}

/** What the meetings cost that night, and how to get it back. Null when nothing cuts into the sleep. */
export function nightSummary(night, zone) {
  if (!night.cuts.length || night.cost <= 0) return null;
  const times = night.cuts.map((item) => clock(item.start, zone));
  const one = times.length === 1;
  const names = one ? times[0] : `${times.slice(0, -1).join(", ")} and ${times.at(-1)}`;
  const kind = night.cuts.every((item) => item.commitment) ? "commitment" : "meeting";
  const total = `Total: ${lengthLabel(night.hours * 60)}`;
  const late = night.pieces.find((piece) => piece.late);
  const back = [
    night.pieces.some((piece) => !piece.late) && `Sleep until ${clock(night.end, zone)}`,
    late && `${night.end > night.start ? "then" : "Sleep"} ${clock(late.start, zone)} to ${clock(late.end, zone)}`,
  ].filter(Boolean).join(", ");
  const got = night.cost > night.missing;
  return [
    `Your ${names} ${kind}${one ? "" : "s"} cost ${lengthLabel(night.cost)}.`,
    back && `${back}${got ? ` to get ${night.missing ? "some of " : ""}it back` : ""}.`,
    night.missing > 0 ? `${total}, ${lengthLabel(night.missing)} missing.` : `${total}.`,
  ].filter(Boolean).join(" ");
}

// Why a block can't go there, or null if it can. Each block belongs to one
// night, so it has to stay near it: from noon to noon.
export function placementProblem(block, { start, end }, now, zone) {
  if (!(end > start)) return "The end has to be after the start.";
  if (start <= now) return "Choose a time that hasn't passed yet.";
  if (start < wallTime(block.nightDate, 720, zone) || start >= wallTime(block.nightDate, 720 + 1440, zone)) {
    return "Keep it in the same night, between noon and noon.";
  }
  return null;
}

// Clock times for a block, in minutes after midnight, as real times. The block's
// night decides the date, so 11pm is that evening and 1am is after midnight.
export function clockTimes(block, start, end, zone) {
  const from = start < 720 ? start + 1440 : start;
  const to = from + (((end - start) % 1440) + 1440) % 1440;
  return { start: wallTime(block.nightDate, from, zone), end: wallTime(block.nightDate, to, zone) };
}

export function summarize(nights) {
  const total = nights.reduce((sum, night) => sum + night.hours, 0);
  return {
    average: nights.length ? total / nights.length : 0,
    short: nights.filter((night) => night.short).length,
  };
}

// Every block the app wants in the calendar, as far as it isn't over yet.
export function desiredBlocks(nights, events, settings, now, placed = {}) {
  const blocks = [];
  for (const night of nights) {
    for (const [index, piece] of night.pieces.entries()) {
      if (piece.end <= now) continue;
      const title = index ? "Back to sleep" : "Sleep";
      blocks.push({ type: "sleep", ...(index && { part: index + 1 }), nightDate: night.key, title, start: piece.start, end: piece.end, description: "" });
    }
    if (!night.pieces.length) continue;

    const ownList = placed[`${night.key}:wind-down`];
    const start = ownList?.start ?? night.start - CONFIG.windDownBefore * MINUTE;
    const end = ownList?.end ?? start + CONFIG.windDownMinutes * MINUTE;
    if (start > now && (ownList || !events.some((event) => event.start < end && event.end > start))) {
      const next = events
        .filter((event) => event.start >= night.end && event.start < night.end + 16 * HOUR)
        .map((event) => `- ${event.title}`);
      blocks.push({
        type: "wind-down",
        nightDate: night.key,
        title: "Write tomorrow's to-do list",
        start,
        end,
        description: next.length ? `Already on tomorrow's calendar:\n${next.join("\n")}` : "",
      });
    }
  }
  return blocks;
}

export const blockId = (block) => `${block.nightDate}:${block.type}${(block.part ?? 1) > 1 ? `:${block.part}` : ""}`;

/**
 * The smallest set of changes that turns the blocks in the calendar into the wanted ones.
 * Sleep that has started keeps its start, and only its end can change. What is over is left alone.
 */
export function blockChanges(desired, existing, now) {
  const open = existing.filter((block) => (block.type === "sleep" ? block.end : block.start) > now);
  const left = new Map();
  const remove = [];
  for (const block of open) {
    if (left.has(blockId(block))) remove.push(block);
    else left.set(blockId(block), block);
  }
  const create = [];
  const update = [];
  for (const block of desired) {
    const begun = block.start <= now;
    const match =
      left.get(blockId(block)) ??
      (begun ? [...left.values()].find((one) => one.type === "sleep" && one.nightDate === block.nightDate && one.start <= now) : undefined);
    if (match) left.delete(blockId(match));
    // Nothing can be planned in the past, so a night under way without a block stays that way.
    if (!match && begun) continue;
    const start = begun && match.start <= now ? match.start : block.start;
    if (!match) create.push(block);
    else if (match.start !== start || match.end !== block.end || blockId(match) !== blockId(block)) update.push({ id: match.id, block: { ...block, start } });
  }
  return { create, update, remove: [...remove, ...left.values()] };
}

export function blocksDiffer(desired, existing, now) {
  const { create, update, remove } = blockChanges(desired, existing, now);
  return create.length + update.length + remove.length > 0;
}
