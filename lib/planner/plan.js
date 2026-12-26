import { CONFIG } from "./config.js";
import { isActivity } from "./support.js";
import { MINUTE, HOUR, addDays, dateKey, parseClock, wallTime, weekday } from "./time.js";

export function sleepLength(settings) {
  return Math.max(CONFIG.minimumHours, settings.sleepHours ?? 0) * 60;
}

// The bedtime we try to stay close to, in minutes after the evening's midnight.
export function anchorStart(settings) {
  let usual = parseClock(settings.usualStart);
  if (usual < 12 * 60) usual += 1440;
  const prefers = CONFIG.preferenceStart[settings.preference];
  return settings.consistency === "consistent" || prefers === undefined ? usual : prefers;
}

export function usualStart(settings) {
  const usual = parseClock(settings.usualStart);
  return usual < 12 * 60 ? usual + 1440 : usual;
}

// Stretches in which the user can't be asleep, including the gaps around them.
function blockedTimes(key, events, settings) {
  const blocked = events.map((event) => ({
    start: event.start - CONFIG.gapAfterWaking * MINUTE,
    end: event.end + CONFIG.gapBeforeSleep * MINUTE,
    event,
  }));
  for (const day of [key, addDays(key, 1)]) {
    for (const item of settings.commitments ?? []) {
      if (!item.days.includes(weekday(day))) continue;
      const at = wallTime(day, parseClock(item.time), settings.zone);
      blocked.push({ start: at, end: at + HOUR, commitment: item });
    }
  }
  return blocked.sort((a, b) => a.start - b.start);
}

// The free stretches between `from` and `to`, and what each is squeezed between.
function freeStretches(key, wanted, from, to, events, settings) {
  const blocked = blockedTimes(key, events, settings)
    // A morning commitment ends the night: no going back to bed after it.
    .map((b) => (b.commitment && b.start > wanted ? { ...b, end: Math.max(b.end, to) } : b))
    .filter((b) => b.end > from && b.start < to);

  const gaps = [];
  let cursor = from;
  let before = null;
  for (const block of blocked) {
    if (block.start > cursor) gaps.push({ start: cursor, end: block.start, before, after: block });
    if (block.end > cursor) {
      cursor = block.end;
      before = block;
    }
  }
  if (cursor < to) gaps.push({ start: cursor, end: to, before, after: null });
  return gaps;
}

// Fits one night around its meetings. A full-length stretch closest to the
// usual window wins. If none exists, the longest unbroken stretch wins.
export function planNight(key, target, events, settings) {
  const length = sleepLength(settings) * MINUTE;
  const wanted = wallTime(key, target, settings.zone);
  const from = wanted - CONFIG.maxEarlier * MINUTE;
  const to = wanted + length + CONFIG.maxLater * MINUTE;
  const gaps = freeStretches(key, wanted, from, to, events, settings);

  let best = null;
  for (const gap of gaps) {
    const full = gap.end - gap.start >= length;
    const start = full ? Math.min(Math.max(wanted, gap.start), gap.end - length) : gap.start;
    const end = full ? start + length : gap.end;
    const option = { ...gap, start, end, full, shift: Math.abs(start - wanted) };
    const better =
      !best ||
      (option.full && !best.full) ||
      (option.full && best.full && option.shift < best.shift) ||
      (!option.full && !best.full && option.end - option.start > best.end - best.start);
    if (better) best = option;
  }
  if (!best) best = { start: wanted, end: wanted, full: false, shift: 0, before: null, after: null };

  const hours = (best.end - best.start) / HOUR;
  return {
    key,
    start: best.start,
    end: best.end,
    hours,
    full: best.full,
    short: hours < CONFIG.minimumHours,
    moved: best.full && best.shift > 0,
    // What the night is squeezed between, when it is.
    before: best.before && best.start === best.before.end ? best.before : null,
    after: best.after && best.end === best.after.start ? best.after : null,
  };
}

// A little more sleep on one night, up to `minutes`: an earlier bedtime first, so the
// wake-up time stays regular, then a later morning. Null if there is no room.
export function stretchNight(night, minutes, events, settings, now) {
  const extra = minutes * MINUTE;
  const [from, to] = [Math.max(night.start - extra, now + 15 * MINUTE), night.end + extra];
  const room = freeStretches(night.key, night.start, from, to, events, settings).find((gap) => gap.start <= night.start && gap.end >= night.end);
  if (!room) return null;
  const earlier = Math.min(extra, night.start - room.start);
  const later = Math.min(extra - earlier, room.end - night.end);
  const gained = Math.floor((earlier + later) / MINUTE);
  return gained >= 15 ? { key: night.key, start: night.start - earlier, end: night.end + later, gained } : null;
}

// A night the user placed by hand. It counts as full, so its length isn't questioned.
// It may be in two parts, which count together.
function placedNight(key, { start, end }, second) {
  const shared = second ? Math.max(0, Math.min(end, second.end) - Math.max(start, second.start)) : 0;
  const hours = (end - start + (second ? second.end - second.start - shared : 0)) / HOUR;
  return {
    key, start, end, ...(second && { second }), hours,
    full: true, short: hours < CONFIG.minimumHours, moved: true, placed: true, before: null, after: null,
  };
}

/** Every stretch of sleep in a night. Usually one. */
export const partsOf = (night) => [{ start: night.start, end: night.end }, ...(night.second ? [night.second] : [])];
/** When the last sleep of the night ends. */
export const wakeTime = (night) => Math.max(...partsOf(night).map((part) => part.end));

// The night in two parts, around whatever cuts it: as many hours as needed, as near to
// the usual night as they fit. Null if two parts don't fit.
export function splitNight(key, target, events, settings, now = -Infinity) {
  const length = sleepLength(settings) * MINUTE;
  const [core, least] = [CONFIG.splitCore * MINUTE, CONFIG.splitPart * MINUTE];
  const wanted = wallTime(key, target, settings.zone);
  const step = 15 * MINUTE;
  const from = Math.max(wanted - CONFIG.maxEarlier * MINUTE, Math.ceil((now + step) / step) * step);
  // Not so late that the next night suffers.
  const to = wanted + 16 * HOUR;
  const noon = wallTime(key, 2160, settings.zone);
  const gaps = freeStretches(key, wanted, from, to, events, settings).filter((gap) => gap.end - gap.start >= least && gap.start < noon);

  // Sleep outside the usual night is harder to get, and lost hours cost more than that.
  // Going under the minimum costs the most.
  const night = { start: wanted - CONFIG.maxEarlier * MINUTE, end: wanted + length };
  const outside = (part) => part.end - part.start - Math.max(0, Math.min(part.end, night.end) - Math.max(part.start, night.start));
  let best = null;
  for (const main of gaps) {
    for (const rest of gaps) {
      if (rest === main) continue;
      for (let long = core; long <= Math.min(main.end - main.start, length - least); long += step) {
        const short = Math.min(rest.end - rest.start, length - long);
        if (short < least || short > long) continue;
        // Both as close to the meeting between them as it allows.
        const place = (gap, size) => (gap.start < main.start || gap.start < rest.start
          ? { start: gap.end - size, end: gap.end }
          : { start: gap.start, end: gap.start + size });
        const parts = [place(main, long), place(rest, short)];
        const missing = length - long - short;
        const under = Math.max(0, CONFIG.minimumHours * HOUR - long - short);
        const cost = outside(parts[0]) + outside(parts[1]) + 2 * missing + 10 * under;
        if (!best || cost < best.cost || (cost === best.cost && long > best.long)) best = { parts, cost, long };
      }
    }
  }
  if (!best) return null;
  const [first, second] = best.parts.sort((a, b) => a.start - b.start);
  return placedNight(key, first, second);
}

// `placed` holds the blocks the user moved, by block id. Those stay where they are.
export function planWeek(keys, target, events, settings, placed = {}) {
  return keys.map((key) => {
    const own = placed[`${key}:sleep`];
    return own ? placedNight(key, own, placed[`${key}:second-sleep`]) : planNight(key, target, events, settings);
  });
}

// Why a block can't go there, or null if it can. Each block belongs to one
// night, so it has to stay near it: sleep and the to-do list from noon to noon,
// a nap on the day after.
export function placementProblem(block, { start, end }, now, zone) {
  if (!(end > start)) return "The end has to be after the start.";
  if (start <= now) return "Choose a time that hasn't passed yet.";
  if (isActivity(block)) return dateKey(start, zone) === block.nightDate ? null : "Keep it on the same day.";
  const from = block.type === "nap" ? 1440 : 720;
  if (start < wallTime(block.nightDate, from, zone) || start >= wallTime(block.nightDate, from + 1440, zone)) {
    return block.type === "nap" ? "Keep the nap on the same day." : "Keep it in the same night, between noon and noon.";
  }
  return null;
}

// Clock times for a block, in minutes after midnight, as real times. The block's
// night decides the date, so 11pm is that evening and 1am is after midnight.
export function clockTimes(block, start, end, zone) {
  const from = isActivity(block) ? start : block.type === "nap" || start < 720 ? start + 1440 : start;
  const to = from + (((end - start) % 1440) + 1440) % 1440;
  return { start: wallTime(block.nightDate, from, zone), end: wallTime(block.nightDate, to, zone) };
}

export function isImportant(event, settings) {
  const mark = settings.marks?.[event.seriesId ?? event.id];
  if (mark === "fixed") return true;
  if (mark === "movable") return false;
  return event.others.some((person) => settings.important?.includes(person.email));
}

// One steady window for the whole week: fewest clashes with important meetings,
// then fewest clashes with other meetings, then closest to the usual bedtime.
export function findWindow(keys, events, settings) {
  const length = sleepLength(settings);
  const anchor = anchorStart(settings);
  const { from, to, step } = CONFIG.windowSearch;
  let best = null;
  for (let start = from; start <= to; start += step) {
    let important = 0;
    let other = 0;
    for (const key of keys) {
      const open = wallTime(key, start, settings.zone);
      const close = open + length * MINUTE;
      for (const block of blockedTimes(key, events, settings)) {
        if (block.end <= open || block.start >= close) continue;
        if (block.commitment || isImportant(block.event, settings)) important += 1;
        else other += 1;
      }
    }
    const score = [important, other, Math.abs(start - anchor)];
    const wins = !best || score[0] < best.score[0] ||
      (score[0] === best.score[0] && (score[1] < best.score[1] ||
        (score[1] === best.score[1] && score[2] < best.score[2])));
    if (wins) best = { start, score };
  }
  return best.start;
}

export function summarize(nights) {
  const total = nights.reduce((sum, night) => sum + night.hours, 0);
  return {
    average: nights.length ? total / nights.length : 0,
    short: nights.filter((night) => night.short).length,
  };
}

// The first free time on the same day that is clear of sleep and its gap.
export function moveAfter(meeting, wake, events) {
  const half = 30 * MINUTE;
  const length = meeting.end - meeting.start;
  let start = Math.ceil((wake + CONFIG.gapAfterWaking * MINUTE) / half) * half;
  const others = events.filter((e) => e.id !== meeting.id).sort((a, b) => a.start - b.start);
  for (const other of others) {
    if (other.start < start + length && other.end > start) start = Math.ceil(other.end / half) * half;
  }
  if (start - meeting.start > 10 * HOUR) return null;
  return { meeting, start, end: start + length };
}

export function moveSuggestion(night, events, settings) {
  const meeting = night.after?.event;
  if (night.full || !meeting) return null;
  return moveAfter(meeting, night.start + sleepLength(settings) * MINUTE, events);
}

// Meetings that would have to start later for one steady window to work all week.
export function movesForWindow(keys, target, events, settings) {
  const moves = [];
  for (const key of keys) {
    const open = wallTime(key, target, settings.zone);
    const close = open + sleepLength(settings) * MINUTE;
    for (const event of events) {
      const inMorning = event.start > (open + close) / 2 && event.start < close + CONFIG.gapAfterWaking * MINUTE;
      if (!inMorning || isImportant(event, settings)) continue;
      const move = moveAfter(event, close, events);
      if (move) moves.push(move);
    }
  }
  return moves;
}

export function napTime(night, events, settings) {
  if (night.second) return null;
  const day = addDays(night.key, 1);
  const latest = wallTime(day, CONFIG.napEndsBy, settings.zone);
  const length = CONFIG.napMinutes * MINUTE;
  let start = Math.max(night.end + CONFIG.napAfterWaking * MINUTE, wallTime(day, CONFIG.napFrom, settings.zone));
  for (const event of [...events].sort((a, b) => a.start - b.start)) {
    if (event.start < start + length && event.end > start) start = event.end;
  }
  return start + length <= latest ? { start, end: start + length } : null;
}

// Every event the app wants in the calendar. Sleep already under way is left alone.
export function desiredBlocks(nights, events, settings, now, placed = {}) {
  const blocks = [];
  for (const night of nights) {
    if (night.hours <= 0) continue;
    // What comes later in a night still counts once its first sleep has begun.
    if (night.second?.start > now) {
      blocks.push({ type: "second-sleep", nightDate: night.key, title: "Sleep, second part", ...night.second, description: "" });
    }
    const wantsNap = settings.naps?.includes(night.key) && (!night.full || night.placed);
    const nap = wantsNap ? (placed[`${night.key}:nap`] ?? napTime(night, events, settings)) : null;
    if (nap?.start > now) blocks.push({ type: "nap", nightDate: night.key, title: "Short nap", start: nap.start, end: nap.end, description: "" });

    if (night.start <= now) continue;
    blocks.push({ type: "sleep", nightDate: night.key, title: "Sleep", start: night.start, end: night.end, description: "" });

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

export const blockId = (block) => `${block.nightDate}:${block.type}`;

// True when the calendar no longer matches the plan.
export function blocksDiffer(desired, existing, now) {
  const upcoming = existing.filter((block) => block.start > now);
  const found = new Map(upcoming.map((block) => [blockId(block), block]));
  if (desired.some((block) => {
    const match = found.get(blockId(block));
    return !match || match.start !== block.start || match.end !== block.end;
  })) return true;
  const wanted = new Set(desired.map(blockId));
  return upcoming.some((block) => !wanted.has(blockId(block)));
}

