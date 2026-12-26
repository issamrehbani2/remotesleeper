// Decides the one thing the panel says right now. Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { MINUTE, clockLabel, dateKey, dayLabel, hoursLabel, minuteOfDay, nightKeys, parseClock, plural, timeLabel, tonight, wallTime } from "./time.js";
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

export function advise({ state, data }) {
  const { settings, window: chosen } = state;
  const { zone } = settings;
  const { now, blocks } = data;
  const keys = nightKeys(now, zone, data.nights);
  const events = data.events.filter((event) => event.status === "fixed");
  const pending = data.events.filter((event) => event.status === "pending");
  const at = (ms) => timeLabel(ms, zone);
  const range = (night) => `${at(night.start)} to ${at(night.end)}`;
  const nightName = (night) => `${dayLabel(wallTime(night.key, 720, zone), zone)} night`;
  const length = sleepLength(settings);

  if (chosen === null || chosen === undefined) {
    const target = findWindow(keys, events, settings);
    const current = planWeek(keys, usualStart(settings), events, settings);
    const groups = groupMoves(movesForWindow(keys, target, events, settings));
    const spread = Math.max(...current.map((n) => n.start - wallTime(n.key, 0, zone))) - Math.min(...current.map((n) => n.start - wallTime(n.key, 0, zone)));
    const { short } = summarize(current);
    const actions = [];
    let body = `Sleep ${clockLabel(target)} to ${clockLabel(target + length)} every night.`;
    if (groups.length) {
      const [group] = groups;
      const [first] = group.moves;
      const several = groups.length > 1 ? ` and ${plural(groups.length - 1, "other meeting")} can move too` : "";
      body += ` It works if your ${at(first.from.start)} ${group.title} moves to ${at(first.start)}${several}.`;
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
      const off = planWeek(keys, target, events, settings).filter((n) => !n.full || n.moved).length;
      if (off) {
        body = `Aim for ${clockLabel(target)} to ${clockLabel(target + length)}. Meetings get in the way on ${plural(off, "night")}, and we'll show you what to do.`;
      }
      actions.push({ do: "protect", label: "Protect my sleep", primary: true, window: target });
    }
    return {
      id: "start",
      nights: current,
      title: spread >= 60 * MINUTE ? "Your nights keep moving" : short ? `${plural(short, "night")} cut short` : "Your sleep fits this week",
      detail: short
        ? `${plural(short, "night")} of the next ${keys.length} ${short === 1 ? "has" : "have"} under ${CONFIG.minimumHours} hours for sleep.`
        : `Every night has at least ${CONFIG.minimumHours} hours for sleep. You can still block the time.`,
      body,
      actions,
    };
  }

  const placed = state.placed ?? {};
  const nights = planWeek(keys, chosen, events, settings, placed);
  const desired = desiredBlocks(nights, events, settings, now, placed);
  const outdated = blocksDiffer(desired, blocks, now);
  const upcoming = nights.filter((night) => night.start > now);
  const shortNight = upcoming.find((night) => !night.full && state.kept?.[night.key] !== signature(night));

  const alternative = findWindow(keys, events, settings);
  const other = planWeek(keys, alternative, events, settings);
  if (upcoming.filter((n) => !n.full).length >= CONFIG.shiftWeekNights && alternative !== chosen &&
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
    const key = keys.find((k) => k === tonight(invite.start, zone)) ?? null;
    const index = keys.indexOf(key);
    for (const night of [nights[index], nights[index + 1]].filter(Boolean)) {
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

  const { short } = summarize(nights);
  const shifted = nights.filter((night) => night.moved);
  const nap = nights.find((night) => settings.naps?.includes(night.key) && !night.full);
  return {
    id: "good",
    nights,
    title: short ? `${plural(nights.length - short, "steady night")}, ${short} short` : shifted.length ? "Every night is protected" : `${nights.length} steady nights`,
    detail: shifted.length
      ? shifted.map((night) => `${nightName(night)} moves to ${range(night)}.`).join(" ")
      : nap ? `${nightName(nap)} is short, with a nap the next day.` : `Sleep is ${clockLabel(chosen)} to ${clockLabel(chosen + length)}.`,
    body: "Your sleep is protected this week. We'll speak up if a meeting lands in it.",
    actions: [],
  };
}
