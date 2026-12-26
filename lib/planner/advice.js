// Works out what the panel says: how the week stands, and what needs a decision.
// Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { HOUR, MINUTE, addDays, clockLabel, dateKey, dayLabel, hoursLabel, minuteOfDay, nightKeys, parseClock, plural, timeLabel, tonight, wallTime } from "./time.js";
import {
  blocksDiffer, desiredBlocks, findWindow, isImportant, moveAfter, moveSuggestion, movesForWindow, napTime, partsOf, planNight, planWeek, sleepLength, splitNight, stretchNight, summarize, usualStart, wakeTime,
} from "./plan.js";
import { isActivity, supportOptions } from "./support.js";

const spans = (parts) => parts.map((part) => `${part.start}-${part.end}`).join("+");
const signature = (night) => spans(partsOf(night));

function groupMoves(moves) {
  const groups = new Map();
  for (const move of moves.filter(Boolean)) {
    const id = move.meeting.seriesId ?? move.meeting.id;
    const group = groups.get(id) ?? { title: move.meeting.title, canMove: true, others: move.meeting.others, link: move.meeting.link, moves: [] };
    group.canMove &&= move.meeting.canMove;
    group.moves.push({ id: move.meeting.id, start: move.start, end: move.end, from: { start: move.meeting.start, end: move.meeting.end } });
    groups.set(id, group);
  }
  return [...groups.values()];
}

const cityName = (zone) => zone.split("/").pop().replaceAll("_", " ");
const firstNames = (people) =>
  people.map((person) => (person.name || person.email.split("@")[0]).split(" (")[0]).slice(0, 3).join(", ") || "there";
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

function askMessage(group, zone) {
  const [first] = group.moves;
  const days = [...new Set(group.moves.map((move) => dayLabel(move.start, zone)))].join(", ");
  return `Hi ${firstNames(group.others)}, could we move "${group.title}" on ${days} from ${timeLabel(first.from.start, zone)} to ${timeLabel(first.start, zone)} (${cityName(zone)} time)? Thanks!`;
}

function moveActions(group, zone, label, primary = true) {
  if (group.canMove) return [{ do: "move", label, primary, groups: [group] }];
  const actions = [{ do: "copy", kind: "ask", label: `Copy a message asking to move ${group.title}`, primary, text: askMessage(group, zone) }];
  if (group.link) actions.push({ do: "open", label: "Open it in Google Calendar", url: group.link });
  return actions;
}

// What the calendar draws for a card: `fix` marks events to look at, `moves` is
// where they would go, and `sleep` is the sleep that would follow.
function previewOf({ fix = [], groups = [], sleep = [] }, now) {
  const moves = groups.flatMap((group) => group.moves.map((move) => ({ ...move, title: group.title })));
  return {
    fix: [...new Set([...fix, ...moves.map((move) => move.id)])],
    moves,
    sleep: sleep.filter((night) => night.start > now && night.hours > 0).map(({ key, start, end, second }) => ({ key, start, end, ...(second && { second }) })),
  };
}

function afterMoves(events, groups) {
  const moved = new Map(groups.flatMap((group) => group.moves).map((move) => [move.id, move]));
  return events.map((event) => (moved.has(event.id) ? { ...event, start: moved.get(event.id).start, end: moved.get(event.id).end } : event));
}

// Nights the user has asked us to protect. Without a list, that's all of them.
export function isProtected(state, key) {
  return state.window !== null && state.window !== undefined && (!state.only || state.only.includes(key));
}

// True when this morning's check-in says last night was short.
export function sleptShort(state, today) {
  return state.checkIn?.date === today && state.checkIn.hours < CONFIG.minimumHours;
}

// The latest a new call may end on a day, in minutes after its midnight.
export function lastCallEnd(state, key, today) {
  let end = parseClock(state.settings.cutoff);
  if (end < 12 * 60) end += 1440;
  return key === today && sleptShort(state, today) ? end - CONFIG.shortNightEarlierEnd : end;
}

// Always looks at the whole plan, whatever days the calendar is showing.
export function advise({ state, data }) {
  const { settings, window: chosen } = state;
  const { zone } = settings;
  const { now } = data;
  const today = tonight(now, zone);
  const allKeys = nightKeys(now, zone, data.nights);
  const keys = allKeys.filter((key) => isProtected(state, key));
  const openKeys = allKeys.filter((key) => !keys.includes(key));
  const placed = state.placed ?? {};
  // Walks and the like belong to the user, so the plan doesn't check them.
  const activities = data.blocks.filter(isActivity);
  const blocks = data.blocks.filter((block) => keys.includes(block.nightDate) && !isActivity(block));
  const events = data.events.filter((event) => event.status === "fixed");
  const pending = data.events.filter((event) => event.status === "pending");
  const length = sleepLength(settings);
  const at = (ms) => timeLabel(ms, zone);
  const range = (night) => partsOf(night).map((part) => `${at(part.start)} to ${at(part.end)}`).join(" and ");
  const dayName = (key) => dayLabel(wallTime(key, 720, zone), zone);
  const nightName = (night) => `${dayName(night.key)} night`;
  const hours = (night) => `${hoursLabel(night.hours)} hours`;
  const window = (start) => `${clockLabel(start)} to ${clockLabel(start + length)}`;

  const sleepBlock = (night, type = "sleep") => blocks.find((block) => block.type === type && block.nightDate === night.key);
  // Where the calendar has the night now, which is not always where the plan would put it.
  // A meeting may have moved since, and sleep only follows once the user agrees.
  function savedParts(night) {
    if (night.placed) return partsOf(night);
    const main = sleepBlock(night);
    return main ? [main, sleepBlock(night, "second-sleep")].filter(Boolean).map(({ start, end }) => ({ start, end })) : [];
  }
  const during = (parts) => events.filter((event) => parts.some((part) => event.start < part.end && event.end > part.start));
  // The second part of the night is where the plan has it, or there is none on either side.
  function secondSaved(night) {
    const block = sleepBlock(night, "second-sleep");
    return block?.start === night.second?.start && block?.end === night.second?.end;
  }
  // Only what is really in the calendar, and long enough, counts as protected.
  function stateOf(night) {
    if (night.short) return "short";
    if (night.start > now && during(savedParts(night)).length) return "clash";
    const block = sleepBlock(night);
    // A night under way is left alone, so it counts if its block is there.
    if (night.start <= now) return block ? "protected" : "open";
    return block && block.start === night.start && block.end === night.end && secondSaved(night) ? "protected" : "unsaved";
  }

  const guarded = keys.length ? planWeek(keys, chosen, events, settings, placed) : [];
  const unguarded = planWeek(openKeys, usualStart(settings), events, settings);
  const nights = [
    ...guarded.map((night) => ({ ...night, state: stateOf(night) })),
    ...unguarded.map((night) => ({ ...night, state: night.short ? "short" : "open" })),
  ].sort((a, b) => a.key.localeCompare(b.key));
  const upcoming = nights.filter((night) => keys.includes(night.key) && night.start > now);
  const decisions = [];

  // The hours a night still misses, spread over the nights after it.
  function makeUp(night, got) {
    let left = Math.round(length - got * 60);
    const extra = [];
    if (left < 15) return extra;
    for (const next of upcoming.filter((one) => one.key > night.key && one.full && !one.placed).slice(0, CONFIG.makeUpNights)) {
      const longer = left > 0 && stretchNight(next, Math.min(left, CONFIG.makeUpMinutes), events, settings, now);
      if (!longer) continue;
      extra.push(longer);
      left -= longer.gained;
    }
    return extra;
  }
  const gainedBy = (extra) => extra.reduce((sum, night) => sum + night.gained, 0);
  // "1 hour more on Friday night"
  function moreSleep(extra) {
    const total = gainedBy(extra) / 60;
    return `${hoursLabel(total)} ${total === 1 ? "hour" : "hours"} more ${extra.length === 1 ? `on ${dayName(extra[0].key)} night` : `over ${list(extra.map((night) => dayName(night.key)))} nights`}`;
  }

  // Two sleeps around a meeting, when that beats the one on offer. If the hours don't fit, the
  // user's own morning meetings move, and later nights make up what is left.
  // `event` is an invite to accept first.
  function splitAction(night, current, around, { event, moveOwn = true } = {}) {
    let split = splitNight(night.key, chosen, around, settings, now);
    let groups = [];
    const middle = wallTime(night.key, chosen + length / 2, zone);
    const own = around.filter((one) => one.canMove && !isImportant(one, settings) && one.start > middle && one.start < wallTime(night.key, 2160, zone));
    if (moveOwn && own.length && (!split || split.hours * 60 < length)) {
      const freed = splitNight(night.key, chosen, around.filter((one) => !own.includes(one)), settings, now);
      if (freed && freed.hours * 60 >= (split?.hours ?? 0) * 60 + CONFIG.splitGain) {
        let rest = around;
        const moves = [];
        for (const meeting of own.filter((one) => one.start < wakeTime(freed) + CONFIG.gapAfterWaking * MINUTE)) {
          const move = moveAfter(meeting, wakeTime(freed), rest);
          moves.push(move);
          if (move) rest = afterMoves(rest, groupMoves([move]));
        }
        if (moves.every(Boolean)) [split, groups] = [freed, groupMoves(moves)];
      }
    }
    if (!split || split.hours * 60 < current.hours * 60 + CONFIG.splitGain) return [];
    const extra = makeUp(night, split.hours);
    const usual = wallTime(night.key, chosen, zone);
    const anchored = partsOf(split).some((part) => Math.min(part.end, usual + length * MINUTE) - Math.max(part.start, usual) >= 4 * HOUR);
    const moved = groups.map((group) => `move ${group.title} to ${at(group.moves[0].start)}`);
    const before = [event && "accept", ...moved].filter(Boolean).join(", ");
    const label = `${before ? `${before}, then sleep` : "sleep in two parts:"} ${range(split)}${extra.length ? `, plus ${moreSleep(extra)}` : ""}`;
    return [{
      do: "split", kind: "split", night: night.key, parts: partsOf(split), hours: split.hours, signature: signature(split), event, extra,
      ...(groups.length && { groups }),
      label: `${label[0].toUpperCase()}${label.slice(1)}`,
      evidence: ["split", ...(anchored ? ["anchor"] : []), ...(extra.length ? ["makeup", "regular"] : [])],
      preview: previewOf({ groups, sleep: [split, ...extra] }, now),
    }];
  }

  // Leaves the calendar exactly as it is, even where the plan would change it. It holds
  // until the night or the meetings in it change.
  function keepAction(night) {
    const parts = savedParts(night);
    const differs = parts.length > 0 && signature(night) !== spans(parts);
    const kept = parts.length ? parts : partsOf(night);
    return {
      do: "keep", label: "Keep as is", quiet: true, night: night.key,
      signature: [spans(kept), ...during(kept).map((event) => `${event.id}@${event.start}`)].join("|"),
      ...(differs && { hold: [{ key: night.key, parts }] }),
    };
  }

  // A meeting is in the middle of the sleep that is in the calendar. Nothing moves until
  // the user picks a way out.
  function overlapDecision(night, hits, keep) {
    const [clash] = hits;
    const plan = night.placed ? planNight(night.key, chosen, events, settings) : night;
    const groups = groupMoves([moveSuggestion(plan, events, settings)]);
    const after = groups.length ? planNight(night.key, chosen, afterMoves(events, groups), settings) : null;
    const whole = after !== null && groups[0].canMove && after.hours * 60 >= length;
    const actions = [];
    if (after && after.hours > plan.hours) {
      const [group] = groups;
      const [move, ...others] = moveActions(group, zone, `Move ${group.title} to ${at(group.moves[0].start)} and sleep ${range(after)}`);
      actions.push({ kind: "move", ...move, hours: after.hours, evidence: ["duration"], preview: previewOf({ groups, sleep: [after] }, now) }, ...others);
    }
    const split = splitAction(night, plan, events, { moveOwn: !whole });
    actions.push(...split);
    // One short stretch is no use next to two that add up to more.
    if (plan.hours > 0 && (!plan.short || !split.length)) {
      actions.push({ do: "release", kind: "refit", label: `Sleep ${range(plan)}`, primary: !actions.length, hours: plan.hours, signature: signature(plan), evidence: ["duration"], preview: previewOf({ sleep: [plan] }, now) });
    }
    if (plan.short && plan.hours > 0) actions.push(...catchUpActions(plan, whole || split.some((action) => action.hours >= CONFIG.minimumHours), true));
    return {
      id: `clash:${night.key}`,
      focus: night.key,
      title: `A meeting overlaps ${night.key === today ? "tonight's sleep" : nightName(night)}`,
      detail: `${clash.title} is ${at(clash.start)} to ${at(clash.end)}, and sleep is ${savedParts(night).map((part) => `${at(part.start)} to ${at(part.end)}`).join(" and ")}.`,
      body: "Nothing changes until you choose.",
      // Whatever is chosen replaces the times that are in the way.
      actions: [...actions.map((action) => ({ ...action, night: night.key, ...(action.do !== "split" && { whole: true }) })), keep],
      preview: previewOf({ fix: hits.map((event) => event.id) }, now),
    };
  }

  // The meeting that cut the night in two is gone, so there is no reason left to get up.
  function wholeAgain(night) {
    const [first, second] = savedParts(night).sort((a, b) => a.start - b.start);
    if (events.some((event) => event.start < second.start && event.end > first.end)) return null;
    const plan = planNight(night.key, chosen, events, settings);
    const asked = `${signature(night)}|whole`;
    if (plan.hours < night.hours || state.kept?.[night.key] === asked) return null;
    return {
      id: `whole:${night.key}`,
      focus: night.key,
      title: `${night.key === today ? "Tonight" : nightName(night)} can be one stretch again`,
      detail: `Nothing is left between ${range(night)}.`,
      body: "",
      actions: [
        { do: "release", kind: "refit", label: `Sleep ${range(plan)}`, primary: true, night: night.key, hours: plan.hours, evidence: ["duration"] },
        { do: "keep", label: "Keep as is", quiet: true, night: night.key, signature: asked },
      ],
      preview: previewOf({ sleep: [plan] }, now),
    };
  }

  // A meeting landed on a walk or a coffee. Only offered when there is another time for it.
  function activityOverlaps() {
    const sleeps = data.blocks.filter((block) => block.type === "sleep" || block.type === "second-sleep");
    return activities.flatMap((block) => {
      const clash = block.id && block.start > now && [...events, ...sleeps].find((item) => item.start < block.end && item.end > block.start);
      const key = clash && `overlap:${block.id}:${block.start}:${clash.start}`;
      if (!clash || state.dismissed?.[key]) return [];
      const day = block.nightDate;
      const before = nights.find((night) => night.key === addDays(day, -1) && night.hours > 0);
      const next = nights.find((night) => night.key === day && night.hours > 0);
      const [spot] = supportOptions({
        wake: before ? wakeTime(before) : wallTime(day, (chosen ?? usualStart(settings)) - 1440 + length, zone),
        bedtime: next?.start ?? wallTime(day, chosen ?? usualStart(settings), zone),
        busy: [...events, ...sleeps, ...activities.filter((one) => one !== block)],
        meetings: events,
        zone,
        now,
      }).filter((option) => option.type === block.type).sort((a, b) => Math.abs(a.start - block.start) - Math.abs(b.start - block.start));
      if (!spot) return [];
      const groups = [{ title: block.title, canMove: true, others: [], link: null, moves: [{ id: block.id, start: spot.start, end: spot.end, from: { start: block.start, end: block.end } }] }];
      return [{
        id: `overlap:${block.id}`,
        title: `${clash.type ? "Sleep" : clash.title} overlaps ${block.title}`,
        detail: `${block.title} is ${at(block.start)} to ${at(block.end)} on ${dayLabel(block.start, zone)}.`,
        body: "",
        actions: [
          { do: "move", label: `Move ${block.title} to ${at(spot.start)}`, primary: true, groups },
          { do: "dismiss", label: "Keep as is", quiet: true, key },
        ],
        preview: previewOf({ groups }, now),
      }];
    });
  }

  // The short night stays, and later nights make up for it. A nap is the last resort.
  // `fits` when the night in the calendar still has to be cut to this length first.
  function catchUpActions(night, enough, fits = false) {
    const first = fits ? `Sleep ${range(night)}` : `Keep ${hours(night)}`;
    const own = fits ? [night] : [];
    const base = { night: night.key, signature: signature(night), hours: night.hours };
    const extra = makeUp(night, night.hours);
    if (gainedBy(extra) >= Math.min(60, length - night.hours * 60)) {
      return [{
        ...base, do: "makeup", kind: "makeup", extra, evidence: ["makeup", "regular"],
        label: `${first}, then ${fits ? "" : "sleep "}${moreSleep(extra)}`,
        preview: previewOf({ sleep: [...own, ...extra] }, now),
      }];
    }
    const nap = !enough && napTime(night, events, settings);
    if (!nap) return [];
    return [{ ...base, do: "nap", kind: "nap", evidence: ["nap"], label: `${first} and nap at ${at(nap.start)}`, preview: { ...previewOf({ sleep: own }, now), nap } }];
  }

  // Sleep already fits around the meeting, in two parts. Is there a way to the whole goal?
  function improveSplit(night) {
    if (night.hours * 60 >= length) return null;
    const actions = [];
    const whole = planNight(night.key, chosen, events, settings);
    const groups = groupMoves([moveSuggestion(whole, events, settings)]);
    const after = groups.length ? planNight(night.key, chosen, afterMoves(events, groups), settings) : null;
    let full = false;
    if (after && after.hours > night.hours) {
      const [group] = groups;
      const [move, ...others] = moveActions(group, zone, `Move ${group.title} to ${at(group.moves[0].start)} and sleep ${range(after)}`, false);
      // The night goes back to one stretch, so its two parts are let go.
      actions.push({ kind: "move", ...move, night: night.key, whole: true, hours: after.hours, evidence: ["duration"], preview: previewOf({ groups, sleep: [after] }, now) }, ...others);
      full = group.canMove && after.hours * 60 >= length;
    }
    const split = splitAction(night, night, events, { moveOwn: !full });
    actions.push(...split);
    if (!full && !split.some((action) => action.hours * 60 >= length)) actions.push(...catchUpActions(night, true));
    if (!actions.length) return null;
    const between = events.find((event) => event.start < night.second.start && event.end > night.end);
    return {
      id: `short:${night.key}`,
      focus: night.key,
      title: `${night.key === today ? "Tonight" : nightName(night)}: ${hoursLabel(night.hours)} of ${hoursLabel(length / 60)} hours`,
      detail: `Sleep is ${range(night)}${between ? `, around ${between.title}` : ""}.`,
      body: "",
      actions: [...actions, keepAction(night)],
    };
  }

  function offerToProtect(open) {
    // One steady bedtime for the week, even when only some nights are left.
    const target = chosen ?? findWindow(allKeys, events, settings);
    const groups = groupMoves(movesForWindow(open, target, events, settings));
    const canMoveAll = groups.every((group) => group.canMove);
    const moved = planWeek(open, target, afterMoves(events, groups), settings);
    const steady = moved.filter((night) => night.full && !night.moved);
    const actions = [];
    // What protecting does when nothing else moves.
    const unmoved = planWeek(open, target, events, settings);
    const asIs = previewOf({ sleep: unmoved }, now);

    // Don't promise "every night" when meetings push some nights elsewhere.
    let title = `Sleep ${window(target)} on ${steady.length} of ${open.length} nights`;
    if (!steady.length) title = `Aim to sleep ${window(target)}`;
    else if (open.length === 1) title = `Sleep ${window(target)} on ${nightName(moved[0])}`;
    else if (steady.length === allKeys.length) title = `Sleep ${window(target)} every night`;
    else if (steady.length === open.length) title = `Sleep ${window(target)} on ${plural(open.length, "more night")}`;
    const off = moved.filter((night) => !steady.includes(night));
    const detail = off.length
      ? `Meetings get in the way on ${list(off.map((night) => `${dayName(night.key)} (${hours(night)})`))}.`
      : "One steady bedtime that fits around your meetings.";

    const saves = { do: "protect", window: target, preview: asIs };
    if (groups.length && canMoveAll) {
      const what = groups.length > 1 ? "the meetings" : groups[0].title;
      actions.push({ do: "move", label: `Move ${what} and save my sleep`, primary: true, groups, window: target });
      actions.push({ ...saves, label: `Move nothing, sleep ${hoursLabel(summarize(unmoved).average)} hours a night` });
    } else {
      actions.push({ ...saves, label: "Save my sleep", primary: true });
      if (groups.length) actions.push(...moveActions(groups.find((g) => !g.canMove), zone, "", false));
    }
    decisions.push({
      id: "start",
      title,
      detail,
      body: "",
      changes: [
        ...groups.flatMap(moveChanges),
        `Sleep goes in your calendar as private events, with a ${CONFIG.windDownMinutes}-minute to-do list before bed`,
      ],
      actions,
      // Meetings we can't move ourselves stay put until someone agrees to it.
      preview: previewOf({ groups, sleep: canMoveAll ? moved : planWeek(open, target, events, settings) }, now),
    });
  }

  // "Standup moves from 8am to 10am on 5 days", split up if the times differ.
  function moveChanges(group) {
    const days = new Map();
    for (const move of group.moves) {
      const times = `from ${at(move.from.start)} to ${at(move.start)}`;
      days.set(times, [...(days.get(times) ?? []), dayLabel(move.start, zone)]);
    }
    return [...days].map(([times, on]) =>
      `${group.canMove ? `${group.title} moves` : `Ask to move ${group.title}`} ${times} on ${on.length > 2 ? `${on.length} days` : list(on)}`);
  }

  if (keys.length) {
    const alternative = findWindow(keys, events, settings);
    const other = planWeek(keys, alternative, events, settings);
    if (!openKeys.length && upcoming.filter((night) => night.short).length >= CONFIG.shiftWeekNights && alternative !== chosen &&
        summarize(other).average > summarize(guarded).average + 0.25 && state.dismissed?.[`shift:${alternative}`] === undefined) {
      decisions.push({
        id: "shift",
        title: `Shift your week to ${window(alternative)}`,
        detail: `${plural(upcoming.filter((night) => night.short).length, "night")} have under ${CONFIG.minimumHours} hours. A new bedtime fits your meetings better.`,
        body: "",
        actions: [
          { do: "protect", label: "Use these times all week", primary: true, window: alternative },
          { do: "dismiss", label: "Keep my current times", key: `shift:${alternative}` },
        ],
        preview: previewOf({ sleep: other }, now),
      });
    }

    for (const night of upcoming) {
      const keep = keepAction(night);
      const settled = state.kept?.[night.key] === keep.signature;
      const hits = during(savedParts(night));
      if (hits.length) {
        if (!settled) decisions.push(overlapDecision(night, hits, keep));
        continue;
      }
      const again = night.second && wholeAgain(night);
      if (again) {
        decisions.push(again);
        continue;
      }
      if (night.second && !settled) {
        const better = improveSplit(night);
        if (better) decisions.push(better);
        if (better || !night.short) continue;
      }
      if (!night.short || settled) continue;

      if (night.placed) {
        const refit = planNight(night.key, chosen, events, settings);
        const better = refit.hours > night.hours;
        decisions.push({
          id: `short:${night.key}`,
          focus: night.key,
          title: `${night.key === today ? "Tonight" : nightName(night)} is only ${hours(night)}`,
          detail: `You set sleep to ${range(night)}.`,
          body: better ? `The suggested time, ${range(refit)}, gives you ${hours(refit)}.` : "Your meetings leave no longer stretch that night.",
          actions: [
            ...(better ? [{ do: "release", kind: "refit", label: "Use the suggested time", primary: true, night: night.key, hours: refit.hours, evidence: ["duration"] }] : []),
            ...splitAction(night, better ? refit : night, events),
            ...catchUpActions(night, better && !refit.short),
            keep,
          ],
          preview: better ? previewOf({ sleep: [refit] }, now) : undefined,
        });
        continue;
      }

      const groups = groupMoves([moveSuggestion(night, events, settings)]);
      const actions = [];
      const after = groups.length ? planNight(night.key, chosen, afterMoves(events, groups), settings) : null;
      if (groups.length) {
        const [group] = groups;
        const [move, ...others] = moveActions(group, zone, `Move ${group.title} to ${at(group.moves[0].start)}`);
        actions.push({ kind: "move", ...move, hours: after.hours, evidence: ["duration"] }, ...others);
      }
      // Moving one meeting may already give the full night, unbroken.
      const whole = after !== null && groups[0].canMove && after.hours * 60 >= length;
      const split = splitAction(night, night, events, { moveOwn: !whole });
      actions.push(...split, ...catchUpActions(night, whole || split.some((action) => action.hours >= CONFIG.minimumHours), keep.hold !== undefined), keep);
      const why = [];
      if (night.before?.event) why.push(`${night.before.event.title} ends at ${at(night.before.event.end)}`);
      if (night.after?.event) why.push(`${night.after.event.title} starts at ${at(night.after.event.start)}`);
      if (night.after?.commitment) why.push(`you need to be up by ${clockLabel(parseClock(night.after.commitment.time))}`);
      const reason = why.join(", and ");
      decisions.push({
        id: `short:${night.key}`,
        focus: night.key,
        title: `${night.key === today ? "Tonight" : nightName(night)} is only ${hours(night)}`,
        detail: reason ? `${reason[0].toUpperCase()}${reason.slice(1)}.` : "Your meetings leave no full stretch for sleep.",
        body: after ? `Moving ${groups[0].title} to ${at(groups[0].moves[0].start)} gives you ${hours(after)}.` : split.length ? `Sleeping in two parts gives you ${hours(split[0])}.` : "Nothing can move to make this night longer.",
        actions,
        preview: after
          ? previewOf({ groups, sleep: [after] }, now)
          : previewOf({ fix: [night.before?.event?.id, night.after?.event?.id].filter(Boolean) }, now),
      });
    }

    // Any answer above updates the blocks too, so only ask when nothing else will.
    const asked = decisions.map((decision) => decision.focus);
    const stale = upcoming.filter((night) => {
      const block = sleepBlock(night);
      return night.hours > 0 && !asked.includes(night.key) && (!block || block.start !== night.start || block.end !== night.end || !secondSaved(night));
    });
    const outdated = blocksDiffer(desiredBlocks(guarded, events, settings, now, placed), blocks, now);
    if (outdated && (stale.length || !decisions.length)) {
      const fresh = stale.length > 0 && stale.every((night) => !sleepBlock(night));
      const names = list(stale.map(nightName));
      decisions.push({
        id: "outdated",
        focus: stale[0]?.key,
        title: fresh ? `Add ${stale.length === 1 ? names : plural(stale.length, "night")} to your calendar` : "Your calendar changed",
        detail: stale.length === 1 ? `Sleep on ${names} fits at ${range(stale[0])}.`
          : stale.length ? `${names} need ${fresh ? "sleep times" : "new times"}.` : "Your to-do list or nap needs a small update.",
        body: fresh ? "Your bedtime stays the same." : "Your sleep times should move to match.",
        // No bedtime here, as this only brings the calendar in line with the plan.
        actions: [
          { do: "protect", label: fresh ? "Add sleep to my calendar" : "Update my sleep times", primary: true },
          ...(fresh || !stale.length ? [] : [{ do: "keep", label: "Keep as is", quiet: true, hold: stale.flatMap((night) => keepAction(night).hold ?? []) }]),
        ],
        preview: previewOf({ sleep: stale }, now),
      });
    }
    decisions.push(...activityOverlaps());

    for (const invite of pending) {
      if (invite.start < now || state.dismissed?.[`invite:${invite.id}`]) continue;
      const key = tonight(invite.start, zone);
      for (const night of upcoming.filter((n) => n.key === key || n.key === addDays(key, 1))) {
        const after = night.placed ? night : planNight(night.key, chosen, [...events, invite], settings);
        const overlaps = night.placed && invite.start < night.end && invite.end > night.start;
        if (!overlaps && after.hours >= night.hours && after.start === night.start) continue;
        const harmful = overlaps || after.short;
        const actions = [];
        // The sleep-friendly answer leads. The message doesn't mention sleep.
        if (harmful) {
          actions.push({
            do: "copy",
            kind: "ask",
            hours: night.hours,
            evidence: ["duration"],
            label: "Copy a message asking for another time",
            primary: true,
            text: `Hi ${firstNames(invite.others)}, ${at(invite.start)} on ${dayLabel(invite.start, zone)} doesn't work for me. Could we find a time for "${invite.title}" between ${clockLabel(chosen + length + CONFIG.gapAfterWaking)} and ${clockLabel(chosen - CONFIG.gapBeforeSleep)} (${cityName(zone)} time)? Thanks!`,
          });
        }
        if (data.sample && harmful) {
          // Saying yes can still leave a full night, if one of the user's own meetings makes room.
          const all = [...events, invite];
          const groups = night.placed ? [] : groupMoves([moveSuggestion(after, all, settings)]).filter((group) => group.canMove);
          const fitted = groups.length ? planNight(night.key, chosen, afterMoves(all, groups), settings) : null;
          const whole = fitted !== null && fitted.hours * 60 >= length;
          if (whole) {
            actions.push({
              do: "accept", kind: "move", event: invite.id, night: night.key, groups, hours: fitted.hours, evidence: ["duration"],
              label: `Accept, move ${groups[0].title} to ${at(groups[0].moves[0].start)} and sleep ${range(fitted)}`,
              preview: previewOf({ groups, sleep: [fitted] }, now),
            });
          }
          actions.push(...splitAction(night, after, all, { event: invite.id, moveOwn: !whole }));
        }
        // Just accepting leaves the sleep alone. What to do about it is the next question.
        if (data.sample && harmful) actions.push({ do: "accept", label: "Just accept it", quiet: true, event: invite.id, preview: previewOf({ fix: [invite.id] }, now) });
        else if (data.sample) actions.push({ do: "accept", label: `Accept, sleep ${range(after)}`, primary: true, event: invite.id, night: night.key, preview: previewOf({ sleep: [after] }, now) });
        else if (invite.link) actions.push({ do: "open", label: "Open the invite", primary: !harmful, url: invite.link });
        actions.push({ do: "dismiss", label: "Decide later", quiet: true, key: `invite:${invite.id}` });
        decisions.push({
          id: `invite:${invite.id}`,
          focus: night.key,
          title: `A new invite ${overlaps ? "overlaps" : after.hours < night.hours ? "would shorten" : "would shift"} ${nightName(night)}`,
          detail: `${invite.title}, ${dayLabel(invite.start, zone)} at ${at(invite.start)}.`,
          body: overlaps ? "It overlaps the sleep you moved." : after.hours < night.hours
            ? `If you accept, you'd have ${hours(after)} for sleep instead of ${hoursLabel(night.hours)}.${harmful && !data.sample ? " Then we'll help you get the hours back." : ""}`
            : `If you accept, sleep moves to ${range(after)}, still ${hours(after)}.`,
          actions,
          preview: previewOf({ fix: [invite.id] }, now),
          outcome: overlaps ? undefined : { label: "If you accept", ...previewOf({ sleep: [after] }, now) },
        });
        break;
      }
    }

    if (settings.moveLate) {
      let cutoff = parseClock(settings.cutoff);
      if (cutoff < 12 * 60) cutoff += 1440;
      const late = events.find((event) => {
        const key = tonight(event.end, zone);
        const end = minuteOfDay(event.end, zone) + (dateKey(event.end, zone) === key ? 0 : 1440);
        return event.start > now && keys.includes(key) && end > cutoff && !state.dismissed?.[`late:${event.seriesId ?? event.id}`];
      });
      if (late) {
        const actions = late.link ? [{ do: "open", label: "Open it in Google Calendar", primary: true, url: late.link }] : [];
        actions.push({ do: "dismiss", label: "Keep it where it is", quiet: true, key: `late:${late.seriesId ?? late.id}` });
        decisions.push({
          id: `late:${late.id}`,
          title: `${late.title} runs late`,
          detail: `${late.title} ends at ${at(late.end)} on ${dayLabel(late.start, zone)}. You wanted calls to end by ${clockLabel(cutoff)}.`,
          body: "Could it start earlier?",
          actions,
          preview: previewOf({ fix: [late.id] }, now),
        });
      }
    }
  }

  const open = unguarded.filter((night) => night.start > now).map((night) => night.key);
  if (open.length) offerToProtect(open);

  decisions.push(...dayIdeas());
  if (sleptShort(state, today) && !state.dismissed?.[`checkin:${today}`]) decisions.unshift(afterShortNight(today));

  return { nights, status: statusOf(), decisions, tonight: planTonight(), around: aroundSleep() };

  // What could help each day ahead, once the sleep before it is settled. Days after a short
  // or split night come first, as they need it most.
  function dayIdeas() {
    const days = [];
    if (sleptShort(state, today)) {
      days.push({ key: addDays(today, -1), wake: Math.max(now, wallTime(today, 6 * 60, zone)), name: "today", rough: true, why: `You slept ${hoursLabel(state.checkIn.hours)} hours last night.` });
    }
    const open = decisions.map((decision) => decision.focus);
    for (const night of upcoming) {
      const accepted = night.short && state.kept?.[night.key] === signature(night);
      if (open.includes(night.key) || (night.state !== "protected" && !accepted)) continue;
      const day = dayName(addDays(night.key, 1));
      const rough = night.short || night.second !== undefined;
      days.push({ key: night.key, focus: night.key, wake: wakeTime(night), name: day, rough, why: `You'll have ${hours(night)} of sleep${night.second ? " in two parts" : ""} before ${day}.` });
    }
    return days.sort((a, b) => Number(b.rough) - Number(a.rough)).flatMap(({ key, focus, wake, name, rough, why }) => {
      if (state.dismissed?.[`support:${key}`]) return [];
      const day = dateKey(wake, zone);
      const next = nights.find((night) => night.key === day && night.hours > 0);
      const meetings = [...events, ...pending];
      const options = supportOptions({
        wake,
        bedtime: next?.start ?? wallTime(day, chosen ?? usualStart(settings), zone),
        busy: [...meetings, ...nights.flatMap(partsOf), ...data.blocks],
        meetings,
        zone,
        now,
      // Not a second walk on a day that already has one.
      }).filter((option) => !activities.some((block) => block.type === option.type && block.nightDate === day))
        // The study of tired walkers says nothing about a day after a full night.
        .map((option) => ({ ...option, evidence: option.type === "walk" && !rough ? "daylight" : option.type }));
      if (!options.length) return [];
      return [{
        id: `support:${key}`,
        focus,
        title: rough ? `Make ${name} easier` : `Plan a good ${name}`,
        detail: why,
        body: "Nothing is added until you say so.",
        actions: [{ do: "dismiss", label: "No thanks", quiet: true, key: `support:${key}` }],
        support: { day, options, version: [wake, next?.start, ...meetings.filter((event) => dateKey(event.start, zone) === day).map((event) => `${event.start}-${event.end}`)].join() },
      }];
    });
  }

  function statusOf() {
    // A night that began without a block can't be protected any more.
    const counted = nights.filter((night) => night.start > now || sleepBlock(night));
    const named = (state) => counted.filter((night) => night.state === state).map((night) => (night.key === today ? "Tonight" : dayName(night.key)));
    const short = named("short");
    if (!keys.length) {
      return {
        safe: false,
        title: short.length
          ? `${short.length} of your next ${counted.length} nights ${short.length === 1 ? "is" : "are"} too short`
          : "Your sleep time isn't saved yet",
        detail: short.length
          ? `Your meetings leave under ${CONFIG.minimumHours} hours for sleep.`
          : `Every night has at least ${CONFIG.minimumHours} hours free, but a meeting could still take that time.`,
      };
    }
    const safe = named("protected").length;
    if (safe === counted.length) {
      const off = guarded.filter((night) => night.moved).map((night) => dayName(night.key));
      return { safe: true, title: safe === 1 ? "Your next night is set" : `All ${safe} nights are set`, detail: `Sleep is ${window(chosen)}${off.length ? `, except ${list(off)}` : ""}.` };
    }
    const parts = [];
    const say = (names, one, many) => names.length && parts.push(`${list(names)} ${names.length === 1 ? one : many}.`);
    say(short, "is too short", "are too short");
    say(named("clash"), "has a meeting during sleep", "have meetings during sleep");
    say(named("unsaved"), "isn't up to date in your calendar", "aren't up to date in your calendar");
    say(named("open"), "isn't saved yet", "aren't saved yet");
    return { safe: false, title: `${safe} of ${counted.length} nights ${safe === 1 ? "is" : "are"} set`, detail: parts.join(" ") };
  }

  // This morning's answer comes first: keep tonight free and deal with late calls.
  function afterShortNight(today) {
    const end = lastCallEnd(state, today, today);
    const limit = wallTime(today, end, zone);
    const late = events.find((event) => event.end > limit && event.start > now && event.start < wallTime(today, 28 * 60, zone));
    const night = nights.find((one) => one.key === today);
    const actions = [];
    const slept = `You slept ${hoursLabel(state.checkIn.hours)} hours`;
    const booking = `Clients can't book calls that end after ${clockLabel(end)} today`;
    let title = slept;
    let detail = night?.state === "protected" ? `Tonight is already set: ${range(night)}, ${hours(night)}.` : "";
    let changes;
    let preview = previewOf({ fix: late ? [late.id] : [] }, now);
    if (night && night.start > now && night.state !== "protected") {
      const bedtime = chosen ?? findWindow(allKeys, events, settings);
      const planned = planNight(today, bedtime, events, settings);
      // Saving a time that is already there, or a shorter one, would look like nothing happened.
      const stuck = sleepBlock(night) && night.state === "short" && planned.hours <= night.hours;
      if (!stuck && planned.start > now && planned.hours > 0) {
        title = `Sleep ${range(planned)} tonight`;
        detail = `${slept} last night. This keeps ${hours(planned)} free for you, and no meetings move.${planned.short ? " That is still short." : ""}`;
        changes = [`Sleep goes in your calendar for tonight${keys.length ? "" : " only"}, with a ${CONFIG.windDownMinutes}-minute to-do list before bed`, booking];
        preview = previewOf({ fix: late ? [late.id] : [], sleep: [planned] }, now);
        // Saving settles it, unless there is still a late call to deal with.
        actions.push({ do: "tonight", label: `Save ${range(planned)}`, primary: true, bedtime, night: today, preview, key: late ? undefined : `checkin:${today}` });
      }
    }
    // Tonight is saved and still short, so offer what would really lengthen it, once.
    const short = !changes && decisions.findIndex((one) => one.id === `short:${today}`);
    let fix;
    if (short !== false && short >= 0) {
      [fix] = decisions.splice(short, 1);
      title = `Tonight is only ${hours(night)}`;
      detail = `${slept} last night. ${fix.detail}`;
      preview = previewOf({ fix: late ? [late.id] : [] }, now);
      if (fix.preview) preview = fix.preview;
      actions.push(...fix.actions.filter((action) => action.do !== "keep").map((action) => ({ ...action, key: late ? undefined : `checkin:${today}` })));
    }
    if (late?.others.length) {
      actions.push({
        do: "copy",
        label: `Copy a message asking to move ${late.title}`,
        primary: !actions.length,
        text: `Hi ${firstNames(late.others)}, could we move "${late.title}" on ${dayName(today)} from ${at(late.start)} (${cityName(zone)} time) to earlier, or to another day? Thanks!`,
      });
    }
    actions.push({ do: "dismiss", label: actions.some((action) => action.do !== "copy") ? "Not now" : "Got it", quiet: true, key: `checkin:${today}` });
    return {
      id: "checkin",
      focus: night ? today : undefined,
      title,
      detail,
      body: [
        fix?.body,
        changes ? "" : `${booking}.`,
        late && `${late.title} is still booked until ${at(late.end)}.${late.others.length ? "" : " You can drag it earlier in the calendar."}`,
      ].filter(Boolean).join(" "),
      changes,
      actions,
      preview,
    };
  }

  // Tonight, step by step. Until there is a plan it follows the suggested bedtime,
  // so the screen never names two different ones.
  function planTonight() {
    const night = nights.find((one) => one.key === today);
    if (!night || night.hours <= 0) return null;
    // After a short night, that suggestion comes first.
    const offers = decisions.filter((one) => one.id === "checkin" || (one.id === "start" && !keys.includes(today)));
    const offer = offers.flatMap((one) => one.preview.sleep).find((one) => one.key === today);
    const plan = offer ?? night;
    const { start, end, second } = plan;
    const todo = blocks.find((block) => block.type === "wind-down" && block.nightDate === today);
    const coffee = start - CONFIG.coffeeBefore * MINUTE;
    const steps = [
      coffee > now
        ? { id: "coffee", at: coffee, label: "Last coffee", note: "About 9 hours before bed." }
        : { id: "coffee", at: coffee, label: "No more coffee today", note: "Bed is under 9 hours away." },
      { id: "calls", at: start - CONFIG.gapBeforeSleep * MINUTE, label: "Finish calls, dim the lights" },
      { id: "list", at: todo?.start ?? start - CONFIG.windDownBefore * MINUTE, label: "Write tomorrow's to-do list", note: "5 minutes, so it's off your mind." },
      { id: "sleep", at: start, label: "Go to sleep" },
      ...(second ? [
        { id: "up", at: end, label: "Get up for your meeting" },
        { id: "sleep-again", at: second.start, label: "Go back to sleep" },
      ] : []),
      { id: "wake", at: wakeTime(plan), label: "Wake up, get some daylight" },
    ];
    return {
      start, end, second, hours: offer ? partsOf(offer).reduce((sum, part) => sum + part.end - part.start, 0) / HOUR : night.hours, suggested: offer !== undefined, state: night.state,
      // The coffee step still matters once its time has passed.
      steps: steps.filter((step) => step.at > now || (step.id === "coffee" && start > now)).sort((a, b) => a.at - b.at),
    };
  }

  // Small habits around the sleep itself. Other health suggestions can join here.
  function aroundSleep() {
    const next = blocks.filter((block) => block.start > now).sort((a, b) => a.start - b.start);
    return next.filter((block) => block.type === "nap").map((nap) => ({
      id: `nap:${nap.nightDate}`, label: "Short nap after a short night", time: `${dayLabel(nap.start, zone, "short")} ${at(nap.start)}`,
    }));
  }
}
