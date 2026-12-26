import { CONFIG } from "./config.js";
import { MINUTE, HOUR, addDays, parseClock, wallTime, weekday } from "./time.js";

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

// Fits one night around its meetings. A full-length stretch closest to the
// usual window wins. If none exists, the longest unbroken stretch wins.
export function planNight(key, target, events, settings) {
  const length = sleepLength(settings) * MINUTE;
  const wanted = wallTime(key, target, settings.zone);
  const from = wanted - CONFIG.maxEarlier * MINUTE;
  const to = wanted + length + CONFIG.maxLater * MINUTE;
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

// A night the user placed by hand. It counts as full, so its length isn't questioned.
function placedNight(key, { start, end }) {
  const hours = (end - start) / HOUR;
  return { key, start, end, hours, full: true, short: hours < CONFIG.minimumHours, moved: true, placed: true, before: null, after: null };
}

// `placed` holds the blocks the user moved, by block id. Those stay where they are.
export function planWeek(keys, target, events, settings, placed = {}) {
  return keys.map((key) => {
    const own = placed[`${key}:sleep`];
    return own ? placedNight(key, own) : planNight(key, target, events, settings);
  });
}

// Why a block can't go there, or null if it can. Each block belongs to one
// night, so it has to stay near it: sleep and the to-do list from noon to noon,
// a nap on the day after.
export function placementProblem(block, { start, end }, now, zone) {
  if (!(end > start)) return "The end has to be after the start.";
  if (start <= now) return "Choose a time that hasn't passed yet.";
  const from = block.type === "nap" ? 1440 : 720;
  if (start < wallTime(block.nightDate, from, zone) || start >= wallTime(block.nightDate, from + 1440, zone)) {
    return block.type === "nap" ? "Keep the nap on the same day." : "Keep it in the same night, between noon and noon.";
  }
  return null;
}

// Clock times for a block, in minutes after midnight, as real times. The block's
// night decides the date, so 11pm is that evening and 1am is after midnight.
export function clockTimes(block, start, end, zone) {
  const from = block.type === "nap" || start < 720 ? start + 1440 : start;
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
function moveAfter(meeting, wake, events) {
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
  const day = addDays(night.key, 1);
  const latest = wallTime(day, CONFIG.napEndsBy, settings.zone);
  const length = CONFIG.napMinutes * MINUTE;
  let start = night.end + CONFIG.napAfterWaking * MINUTE;
  for (const event of [...events].sort((a, b) => a.start - b.start)) {
    if (event.start < start + length && event.end > start) start = event.end;
  }
  return start + length <= latest ? { start, end: start + length } : null;
}

// Every event the app wants in the calendar. Nights already under way are left alone.
export function desiredBlocks(nights, events, settings, now, placed = {}) {
  const blocks = [];
  for (const night of nights) {
    if (night.start <= now || night.hours <= 0) continue;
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
    const wantsNap = settings.naps?.includes(night.key) && (!night.full || night.placed);
    const nap = wantsNap ? (placed[`${night.key}:nap`] ?? napTime(night, events, settings)) : null;
    if (nap) blocks.push({ type: "nap", nightDate: night.key, title: "Short nap", start: nap.start, end: nap.end, description: "" });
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

