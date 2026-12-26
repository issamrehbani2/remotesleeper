// Decides the one thing the panel says right now. Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { MINUTE, addDays, clockLabel, dateKey, dayLabel, hoursLabel, minuteOfDay, nightKeys, parseClock, plural, timeLabel, tonight, wallTime } from "./time.js";
import {
  blocksDiffer, desiredBlocks, findWindow, moveSuggestion, movesForWindow, napTime, planNight, planWeek, sleepLength, summarize, usualStart,
} from "./plan.js";

const signature = (night) => `${night.start}-${night.end}`;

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

function askMessage(group, zone) {
  const [first] = group.moves;
  const names = group.others.map((person) => (person.name || person.email.split("@")[0]).split(" (")[0]).slice(0, 3).join(", ");
  const days = [...new Set(group.moves.map((move) => dayLabel(move.start, zone)))].join(", ");
  const city = zone.split("/").pop().replaceAll("_", " ");
  return `Hi ${names || "there"}, could we move "${group.title}" on ${days} from ${timeLabel(first.from.start, zone)} to ${timeLabel(first.start, zone)} (${city} time)? Thanks!`;
}

function moveActions(group, zone, label, primary = true) {
  if (group.canMove) return [{ do: "move", label, primary, groups: [group] }];
  const actions = [{ do: "copy", label: "Copy a message asking to move it", primary, text: askMessage(group, zone) }];
  if (group.link) actions.push({ do: "open", label: "Open it in Google Calendar", url: group.link });
  return actions;
}

// The plan's nights that are on screen. `view` holds the first day shown and the
// day after the last. A night belongs to the day its evening is on.
export function nightsInView(data, zone, view) {
  const all = nightKeys(data.now, zone, data.nights);
  if (!view) return all;
  const shown = (key) => key >= view.from && key < view.to;
  // After midnight, tonight is still yesterday's night, so show it with today.
  return all.filter((key, index) => shown(key) || (index === 0 && shown(dateKey(data.now, zone))));
}

// Nights the user has asked us to protect. Without a list, that's all of them.
export function isProtected(state, key) {
  return state.window !== null && state.window !== undefined && (!state.only || state.only.includes(key));
}

export function advise({ state, data, view }) {
  const { settings, window: chosen } = state;
  const { zone } = settings;
  const { now } = data;
  const allKeys = nightKeys(now, zone, data.nights);
  const viewKeys = nightsInView(data, zone, view);
  const whole = viewKeys.length === allKeys.length;
  // Advice on protected nights comes first, then an offer to protect the rest.
  const keys = viewKeys.filter((key) => isProtected(state, key));
  const blocks = data.blocks.filter((block) => keys.includes(block.nightDate));
  const events = data.events.filter((event) => event.status === "fixed");
  const pending = data.events.filter((event) => event.status === "pending");
  const at = (ms) => timeLabel(ms, zone);
  const range = (night) => `${at(night.start)} to ${at(night.end)}`;
  const nightName = (night) => `${dayLabel(wallTime(night.key, 720, zone), zone)} night`;
  const length = sleepLength(settings);

  if (!viewKeys.length) {
    const name = (key) => dayLabel(wallTime(key, 720, zone), zone);
    return {
      id: "outside",
      nights: [],
      title: "No sleep plan for these dates",
      detail: `Your plan covers the next ${allKeys.length} nights, ${name(allKeys[0])} to ${name(allKeys.at(-1))}.`,
      body: "Go back to those days to see suggestions.",
      actions: [],
    };
  }

  function startCard(open) {
    // One steady bedtime for the week, even when only some nights are on screen.
    const target = chosen ?? findWindow(allKeys, events, settings);
    const current = planWeek(open, usualStart(settings), events, settings);
    const guarded = keys.length ? planWeek(keys, chosen, events, settings, state.placed) : [];
    const shown = [...current, ...guarded].sort((a, b) => a.key.localeCompare(b.key));
    const single = open.length === 1 ? nightName(current[0]) : null;
    const groups = groupMoves(movesForWindow(open, target, events, settings));
    const spread = Math.max(...current.map((n) => n.start - wallTime(n.key, 0, zone))) - Math.min(...current.map((n) => n.start - wallTime(n.key, 0, zone)));
    const { short } = summarize(current);
    const actions = [];
    const times = `${clockLabel(target)} to ${clockLabel(target + length)}`;
    let body = single
      ? `Sleep ${times} on ${single}, the steadiest time for your whole week.`
      : `Sleep ${times} ${whole && !keys.length ? "every night" : "on these nights"}.`;
    if (groups.length) {
      const [group] = groups;
      const [first] = group.moves;
      const several = groups.length > 1 ? ` and ${plural(groups.length - 1, "other meeting")} can move too` : "";
      body += ` It works if your ${at(first.from.start)} ${group.title}${single ? ` on ${dayLabel(first.from.start, zone)}` : ""} moves to ${at(first.start)}${several}.`;
      if (groups.every((g) => g.canMove)) {
        actions.push({ do: "move", label: `Move ${groups.length > 1 ? "them" : "it"} and protect my sleep`, primary: true, groups, window: target });
        actions.push({ do: "protect", label: "Protect my sleep without moving anything", window: target });
      } else {
        actions.push({ do: "protect", label: "Protect my sleep", primary: true, window: target });
        const stuck = groups.find((g) => !g.canMove);
        actions.push(...moveActions(stuck, zone, "", false));
      }
    } else {
      // Don't promise "every night" when meetings push some nights elsewhere.
      const off = planWeek(open, target, events, settings).filter((n) => !n.full || n.moved).length;
      if (off) {
        body = `Aim for ${times}. Meetings get in the way on ${single ?? plural(off, "night")}, and we'll show you what to do.`;
      }
      actions.push({ do: "protect", label: "Protect my sleep", primary: true, window: target });
    }
    return {
      id: "start",
      nights: shown,
      title: single ? (short ? `${single} is cut short` : `Your sleep fits on ${single}`) : spread >= 60 * MINUTE ? "Your nights keep moving" : short ? `${plural(short, "night")} cut short` : "Your sleep fits this week",
      detail: single
        ? `Your meetings leave ${hoursLabel(current[0].hours)} hours for sleep.${short ? "" : " You can still block the time."}`
        : short
        ? `${whole && !keys.length ? `${plural(short, "night")} of the next ${open.length}` : `${short} of these ${open.length} nights`} ${short === 1 ? "has" : "have"} under ${CONFIG.minimumHours} hours for sleep.`
        : `Every night has at least ${CONFIG.minimumHours} hours for sleep. You can still block the time.`,
      body,
      actions,
    };
  }

  if (!keys.length) return startCard(viewKeys);

  const placed = state.placed ?? {};
  const nights = planWeek(keys, chosen, events, settings, placed);
  const desired = desiredBlocks(nights, events, settings, now, placed);
  const outdated = blocksDiffer(desired, blocks, now);
  const upcoming = nights.filter((night) => night.start > now);
  const shortNight = upcoming.find((night) => !night.full && state.kept?.[night.key] !== signature(night));

  const alternative = findWindow(keys, events, settings);
  const other = planWeek(keys, alternative, events, settings);
  // This changes every night, so only suggest it when every night is on screen.
  if (whole && keys.length === allKeys.length && upcoming.filter((n) => !n.full).length >= CONFIG.shiftWeekNights && alternative !== chosen &&
      summarize(other).average > summarize(nights).average + 0.25 && state.dismissed?.[`shift:${alternative}`] === undefined) {
    return {
      id: "shift",
      nights,
      title: "Late nights are becoming a pattern",
      detail: `${plural(upcoming.filter((n) => !n.full).length, "night")} can't fit your full sleep this week.`,
      body: `Moving the whole week to ${clockLabel(alternative)} to ${clockLabel(alternative + length)} gives you ${hoursLabel(summarize(other).average)} hours a night on average.`,
      actions: [
        { do: "protect", label: "Shift my week", primary: true, window: alternative },
        { do: "dismiss", label: "Keep my current times", key: `shift:${alternative}` },
      ],
    };
  }

  // Nights the user placed aren't refitted, so say when a meeting lands in one.
  for (const night of upcoming.filter((n) => n.placed)) {
    const clash = events.find((event) => event.start < night.end && event.end > night.start &&
      !state.dismissed?.[`clash:${signature(night)}:${event.id}:${event.start}`]);
    if (!clash) continue;
    return {
      id: "clash",
      nights,
      focus: night.key,
      title: "A meeting overlaps your sleep",
      detail: `${nightName(night)}: ${clash.title} is ${at(clash.start)} to ${at(clash.end)}, and you moved sleep to ${range(night)}.`,
      body: "Should we find a new time for that night?",
      actions: [
        { do: "release", label: "Fit my sleep around it", primary: true, night: night.key },
        { do: "dismiss", label: "Keep it where I put it", key: `clash:${signature(night)}:${clash.id}:${clash.start}` },
      ],
    };
  }

  if (shortNight) {
    const night = shortNight;
    const groups = groupMoves([moveSuggestion(night, events, settings)]);
    const nap = napTime(night, events, settings);
    const actions = [];
    if (groups.length) {
      const [group] = groups;
      actions.push(...moveActions(group, zone, `Move ${group.title} to ${at(group.moves[0].start)}`));
    }
    if (nap) actions.push({ do: "nap", label: `Keep it and nap at ${at(nap.start)}`, night: night.key, signature: signature(night) });
    actions.push({ do: "keep", label: nap ? "Just keep the shorter night" : "Keep the shorter night", quiet: true, night: night.key, signature: signature(night) });
    const why = [];
    if (night.before?.event) why.push(`${night.before.event.title} ends at ${at(night.before.event.end)}`);
    if (night.after?.event) why.push(`${night.after.event.title} starts at ${at(night.after.event.start)}`);
    if (night.after?.commitment) why.push(`you need to be up by ${clockLabel(parseClock(night.after.commitment.time))}`);
    const reason = why.join(", and ");
    return {
      id: "short",
      nights,
      focus: night.key,
      title: `That leaves ${hoursLabel(night.hours)} hours`,
      detail: `${nightName(night)}: ${reason ? `${reason}.` : "your meetings leave no full stretch for sleep."}`,
      body: "How would you like to fix it?",
      actions,
    };
  }

  if (outdated) {
    const changed = nights.find((night) => night.moved);
    return {
      id: "outdated",
      nights,
      focus: changed?.key,
      title: "Your calendar changed",
      detail: changed ? `Sleep on ${nightName(changed)} fits at ${range(changed)}.` : "Your sleep blocks need a small update.",
      body: "Update the blocks in your calendar to match?",
      actions: [{ do: "protect", label: "Update my sleep blocks", primary: true, window: chosen }],
    };
  }

  for (const invite of pending) {
    if (invite.start < now || state.dismissed?.[`invite:${invite.id}`]) continue;
    const key = tonight(invite.start, zone);
    for (const night of nights.filter((n) => n.key === key || n.key === addDays(key, 1))) {
      const after = night.placed ? night : planNight(night.key, chosen, [...events, invite], settings);
      const overlaps = night.placed && invite.start < night.end && invite.end > night.start;
      if (!overlaps && after.hours >= night.hours && after.start === night.start) continue;
      const actions = [];
      if (data.sample) actions.push({ do: "accept", label: `Accept the ${at(invite.start)} call`, primary: true, event: invite.id });
      else if (invite.link) actions.push({ do: "open", label: "Open the invite", primary: true, url: invite.link });
      actions.push({ do: "dismiss", label: "Not now", key: `invite:${invite.id}` });
      return {
        id: "invite",
        nights,
        focus: night.key,
        title: "An invite lands in your night",
        detail: `${invite.title}, ${dayLabel(invite.start, zone)} at ${at(invite.start)}.`,
        body: overlaps ? "It overlaps the sleep you moved." : after.hours < night.hours
          ? `If you accept, you'd have ${hoursLabel(after.hours)} hours for sleep.`
          : `If you accept, sleep moves to ${range(after)}, still ${hoursLabel(after.hours)} hours.`,
        actions,
      };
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
      actions.push({ do: "dismiss", label: "Keep it where it is", key: `late:${late.seriesId ?? late.id}` });
      return {
        id: "late",
        nights,
        title: "One late call to look at",
        detail: `${late.title} ends at ${at(late.end)} on ${dayLabel(late.start, zone)}. You wanted calls to end by ${clockLabel(cutoff)}.`,
        body: "Could it start earlier?",
        actions,
      };
    }
  }

  const open = planWeek(viewKeys.filter((key) => !keys.includes(key)), chosen, events, settings).filter((night) => night.start > now);
  if (open.length) return startCard(open.map((night) => night.key));

  const { short } = summarize(nights);
  const single = nights.length === 1 ? nightName(nights[0]) : null;
  const shifted = nights.filter((night) => night.moved);
  const nap = nights.find((night) => settings.naps?.includes(night.key) && !night.full);
  return {
    id: "good",
    nights,
    title: single ? `${single} is ${short ? "short" : "protected"}` : short ? `${plural(nights.length - short, "steady night")}, ${short} short` : shifted.length ? "Every night is protected" : `${nights.length} steady nights`,
    detail: shifted.length
      ? shifted.map((night) => `${nightName(night)} moves to ${range(night)}.`).join(" ")
      : nap ? `${nightName(nap)} is short, with a nap the next day.` : `Sleep is ${clockLabel(chosen)} to ${clockLabel(chosen + length)}.`,
    body: `Your sleep is protected ${single ? "that night" : whole ? "this week" : "on these nights"}. We'll speak up if a meeting lands in it.`,
    actions: [],
  };
}
