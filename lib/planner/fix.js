// "Fix my day": sorts the events, finds what is wrong, and works out one complete fix. Pure, so it can be tested.
import { isProtected } from "./advice.js";
import { askToMove, overlap, takenBetween } from "./better.js";
import { CONFIG } from "./config.js";
import { planNight, sleepLength, usualStart } from "./plan.js";
import { DAY, MINUTE, addDays, dateKey, nightKeys, wallTime } from "./time.js";

const STEP = 15;
const MEETING = /\b(client|call|meeting|sync|review)s?\b/i;

/**
 * "ours": a gym, walk and so on. "fixed": never moved by the app. "flexible": the user's own task.
 * The user can change their own events either way. One with guests always stays fixed.
 */
export function kindOf(event, marks = {}) {
  if (event.activity) return "ours";
  if (!event.canMove) return "fixed";
  const mark = marks?.[event.seriesId ?? event.id];
  if (mark) return mark === "movable" ? "flexible" : "fixed";
  return event.place || MEETING.test(event.title) ? "fixed" : "flexible";
}

const planned = (data) => data.events.filter((event) => event.status === "fixed");
const hasSleep = (data, key) => data.blocks.some((block) => block.type === "sleep" && block.nightDate === key);

/** How a day stands: the sleep in minutes, and everything that is in the way of something else. */
export function measure({ state, data }, key, willSave = false) {
  const { settings, placed } = state;
  const events = planned(data);
  const night = planNight(key, events, settings, placed);
  const { window } = night;
  const saved = willSave || (isProtected(state, key) && hasSleep(data, key));
  // Without saved sleep there is no catching up yet, so only the usual hours that are left count.
  const minutes = saved ? night.hours * 60 : (window.end - window.start) / MINUTE - night.cost;
  const all = [...events, ...(data.activities ?? [])].filter((item) => item.end > data.now).sort((a, b) => a.start - b.start);
  const canMove = (item) => kindOf(item, settings.marks) !== "fixed" && item.start > data.now;
  const asleep = saved ? [window, ...night.pieces] : [window];
  const inSleep = all.filter((item) => canMove(item) && asleep.some((time) => overlap(time, item)));
  // From the end of the last usual sleep to the end of this one.
  const from = planNight(addDays(key, -1), [], settings, {}).window.end;
  const to = Math.max(window.end, planNight(key, [], settings, {}).window.end);
  const pairs = [];
  for (const [index, one] of all.entries()) {
    for (const other of all.slice(index + 1)) {
      if (other.start >= one.end) break;
      if (other.start >= from && other.start < to) pairs.push([one, other]);
    }
  }
  return { night, minutes, inSleep, pairs, clashes: inSleep.length + pairs.length };
}

/** The best sleep around these events: later in the morning, then an earlier start, then a later gap. */
function bestSleep(key, events, { state, data }, placed) {
  const { settings } = state;
  const usual = planNight(key, events, settings, placed);
  const clean = (night) => night.missing === 0 && !night.pieces.some((piece) => piece.late);
  // Times set by hand are the user's own, so they aren't shifted.
  if (clean(usual) || usual.placed) return { night: usual, placed };
  const { start, end } = usual.window;
  const before = planNight(addDays(key, -1), events, settings, placed);
  const rested = Math.max(before.window.end, before.pieces.at(-1)?.end ?? 0) + CONFIG.awakeBeforeSleep * MINUTE;
  const options = [{ night: usual, placed }];
  for (let early = STEP; early <= CONFIG.earliestShift; early += STEP) {
    const from = start - early * MINUTE;
    const quiet = { start: from - CONFIG.startAfter * MINUTE, end: start };
    if (from <= data.now || from < rested || events.some((event) => overlap(event, quiet))) break;
    const own = { ...placed, [`${key}:sleep`]: { start: from, end: end - early * MINUTE, auto: true } };
    const night = planNight(key, events, settings, own);
    if (clean(night)) return { night, placed: own };
    options.push({ night, placed: own });
  }
  // The first of the best ones, so the smallest change wins.
  return options.reduce((best, item) => (item.night.missing < best.night.missing ? item : best));
}

/** The free spot closest to the old time of day, the same day or the next. */
function findSpot(item, input, moving, taken) {
  const { state, data } = input;
  const { zone } = state.settings;
  const length = item.end - item.start;
  const free = { coffee: CONFIG.coffeeBefore, gym: 180 }[item.activity] ?? 0;
  const first = dateKey(item.start, zone);
  for (const [index, day] of [first, addDays(first, 1)].entries()) {
    const wanted = item.start + index * DAY;
    const bed = planNight(day, planned(data).filter((event) => !moving.has(event.id)), state.settings, state.placed).start;
    const until = Math.min(wallTime(day, CONFIG.movedUntil, zone), bed - free * MINUTE);
    const spots = [];
    for (let minutes = CONFIG.movedFrom; minutes < CONFIG.movedUntil; minutes += STEP) {
      const start = wallTime(day, minutes, zone);
      const spot = { start, end: start + length };
      if (start > data.now && spot.end <= until && !taken.some((other) => overlap(other, spot))) spots.push(spot);
    }
    if (spots.length) return spots.reduce((best, spot) => (Math.abs(spot.start - wanted) < Math.abs(best.start - wanted) ? spot : best));
  }
  return null;
}

/** The calendar with these moves made. */
function moved(data, moves) {
  const to = new Map(moves.map((move) => [move.id, move]));
  const apply = (item) => (to.has(item.id) ? { ...item, start: to.get(item.id).start, end: to.get(item.id).end } : item);
  const old = moves.map((move) => move.from);
  const stays = (item) => !old.some((from) => from.start === item.start && from.end === item.end);
  return {
    ...data,
    events: data.events.map(apply),
    activities: (data.activities ?? []).map(apply),
    ...(data.busy && { busy: [...data.busy.filter(stays), ...moves.map(({ start, end }) => ({ start, end }))] }),
  };
}

/** One try at the whole fix. `stay` holds events that had no free spot. Returns another one when that happens. */
function attempt(input, key, before, goal, stay) {
  const { state, data } = input;
  const { marks } = state.settings;
  const movable = (item) => !stay.has(item.id) && item.start > data.now && kindOf(item, marks) !== "fixed";
  const activities = (data.activities ?? []).filter(movable);
  const events = planned(data);
  const moving = new Map();
  const add = (item) => moving.set(item.id, item);

  // An earlier shift of ours is worked out again. A time set by hand only makes way when it is too short.
  const placed = { ...state.placed };
  const own = placed[`${key}:sleep`];
  if (own && (own.auto || before.minutes < goal)) delete placed[`${key}:sleep`];

  // What is in the way: our activities first, then the user's own tasks.
  const { window } = planNight(key, [], state.settings, placed);
  for (const item of [...before.inSleep, ...activities, ...events]) if (movable(item) && overlap(item, window)) add(item);
  const rank = (item) => (item.activity ? 0 : 1);
  for (const pair of before.pairs) {
    if (pair.some((item) => moving.has(item.id))) continue;
    const [pick] = pair.filter(movable).sort((a, b) => rank(a) - rank(b) || b.start - a.start);
    if (pick) add(pick);
  }

  // A night that began without a block can't be saved any more.
  const sleepable = hasSleep(data, key) || window.start > data.now;
  const left = () => events.filter((event) => !moving.has(event.id));
  let sleep = planNight(key, left(), state.settings, placed);
  if (sleep.missing > 0 || sleep.pieces.some((piece) => piece.late)) {
    // Tasks that keep the user from sleeping later in the morning.
    const blockers = left().filter((event) => movable(event) && event.start >= window.end && event.start < window.end + 6 * 60 * MINUTE).sort((a, b) => a.start - b.start);
    let best = { count: 0, night: sleep };
    const worth = (night) => night.pieces.filter((piece) => !piece.late).reduce((sum, piece) => sum + piece.end - piece.start, 0);
    for (let count = 1; count <= blockers.length; count += 1) {
      const gone = new Set(blockers.slice(0, count).map((event) => event.id));
      const night = planNight(key, left().filter((event) => !gone.has(event.id)), state.settings, placed);
      if (worth(night) > worth(best.night)) best = { count, night };
    }
    blockers.slice(0, best.count).forEach(add);
  }
  const chosen = sleepable ? bestSleep(key, left(), input, placed) : { night: sleep, placed: state.placed ?? {} };
  sleep = chosen.night;
  if (sleepable) for (const item of activities) if (sleep.pieces.some((piece) => overlap(piece, item))) add(item);

  const next = { ...state, placed: chosen.placed };
  const items = [...moving.values()].sort((a, b) => rank(b) - rank(a) || a.start - b.start);
  const days = items.map((item) => dateKey(item.start, state.settings.zone)).sort();
  const moves = [];
  if (items.length) {
    const taken = takenBetween({ state: next, data }, days[0], addDays(days.at(-1), 2), { without: items, before: CONFIG.stopBefore, after: CONFIG.startAfter });
    for (const item of items) {
      const spot = findSpot(item, { state: next, data }, moving, taken);
      if (!spot) return { again: item.id };
      taken.push(spot);
      moves.push({ id: item.id, title: item.title, ...spot, from: { start: item.start, end: item.end } });
    }
  }
  return { state: next, moves: moves.sort((a, b) => a.start - b.start), night: sleep, sleepable };
}

/** The complete fix for one day, or null when nothing would get better. */
export function fixDay(input, key) {
  const { state, data } = input;
  const before = measure(input, key);
  const own = state.placed?.[`${key}:sleep`];
  const usual = sleepLength(state.settings);
  // Someone who set a shorter night by hand is only helped below the minimum.
  const goal = own && !own.auto ? Math.min(usual, CONFIG.minimumHours * 60) : usual;
  if (before.minutes >= goal && !before.clashes) return null;

  const stay = new Set();
  let result = attempt(input, key, before, goal, stay);
  while (result.again) {
    stay.add(result.again);
    result = attempt(input, key, before, goal, stay);
  }
  const { moves, night, sleepable } = result;
  const save = sleepable && night.hours * 60 > before.minutes;
  const next = save || isProtected(state, key) ? result.state : { ...result.state, placed: state.placed };
  const changed = { state: next, data: moved(data, moves) };
  const after = measure(changed, key, save);
  const better = after.minutes >= before.minutes && after.clashes <= before.clashes && (after.minutes > before.minutes || after.clashes < before.clashes);

  const times = (one) => JSON.stringify(one.night.pieces.map((piece) => [piece.start, piece.end]));
  const saved = isProtected(state, key) && hasSleep(data, key);
  // What is left now can only be solved by asking someone.
  const now = better ? changed : input;
  const rest = better ? after : before;
  const ask = rest.minutes < goal || rest.clashes ? askAbout(now, key, rest, better && save) : null;
  if (!better && !ask) return null;
  return {
    key,
    goal,
    before: { minutes: before.minutes, clashes: before.clashes },
    after: { minutes: rest.minutes, clashes: rest.clashes },
    better,
    moves: better ? moves : [],
    pieces: better && (save || (saved && times(after) !== times(before))) ? after.night.pieces : [],
    placed: better ? (next.placed ?? {}) : (state.placed ?? {}),
    save: better && save,
    window: usualStart(state.settings),
    ask,
  };
}

/** The one meeting that helps most when it moves, with two better times and a message. */
function askAbout(input, key, rest, save) {
  const { state, data } = input;
  const fixed = planned(data).filter((event) => event.start > data.now && kindOf(event, state.settings.marks) === "fixed");
  const near = fixed.filter((event) => event.start < rest.night.window.end + DAY / 2 && event.end > rest.night.window.start - DAY);
  let best = null;
  for (const event of near) {
    const without = { state, data: { ...data, events: data.events.filter((one) => one.id !== event.id) } };
    const then = measure(without, key, save);
    const gain = [then.minutes - rest.minutes, rest.clashes - then.clashes];
    if (gain[0] < 0 || gain[1] < 0 || gain[0] + gain[1] <= 0) continue;
    // Someone else has to be asked. For a tie, the later one is easier to move.
    const score = [gain[0], gain[1], event.others.length ? 1 : 0, event.start];
    const wins = !best || score.find((value, index) => value !== best.score[index]) > best.score[score.findIndex((value, index) => value !== best.score[index])];
    if (!wins) continue;
    const ask = askToMove(event, input);
    if (ask) best = { score, ask: { ...ask, after: { minutes: then.minutes, clashes: then.clashes } } };
  }
  return best?.ask ?? null;
}

/** The first day with something to fix, or else the first where someone has to be asked. Null when every day works. */
export function findFix(input) {
  const { state, data } = input;
  const keys = nightKeys(data.now - DAY, state.settings.zone, data.nights + 1).filter(
    (key, index) => index > 0 || planNight(key, [], state.settings, state.placed).window.end > data.now,
  );
  const fixes = keys.map((key) => fixDay(input, key)).filter(Boolean);
  const first = fixes.find((fix) => fix.better) ?? fixes[0];
  return first ? { ...first, more: fixes.length - 1 } : null;
}
