// Works out what the panel says: how the week stands, and what needs a decision.
// Pure, so it can be tested.
import { CONFIG } from "./config.js";
import { HOUR, MINUTE, addDays, clockLabel, dateKey, dayLabel, hoursLabel, minuteOfDay, nightKeys, parseClock, plural, timeLabel, tonight, wallTime } from "./time.js";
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
  const actions = [{ do: "copy", label: `Copy a message asking to move ${group.title}`, primary, text: askMessage(group, zone) }];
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
    sleep: sleep.filter((night) => night.start > now && night.hours > 0).map(({ key, start, end }) => ({ key, start, end })),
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
  const blocks = data.blocks.filter((block) => keys.includes(block.nightDate));
  const events = data.events.filter((event) => event.status === "fixed");
  const pending = data.events.filter((event) => event.status === "pending");
  const length = sleepLength(settings);
  const at = (ms) => timeLabel(ms, zone);
  const range = (night) => `${at(night.start)} to ${at(night.end)}`;
  const dayName = (key) => dayLabel(wallTime(key, 720, zone), zone);
  const nightName = (night) => `${dayName(night.key)} night`;
  const hours = (night) => `${hoursLabel(night.hours)} hours`;
  const window = (start) => `${clockLabel(start)} to ${clockLabel(start + length)}`;

  const overlapping = (night) => events.filter((event) => event.start < night.end && event.end > night.start);
  const sleepBlock = (night) => blocks.find((block) => block.type === "sleep" && block.nightDate === night.key);
  // Only what is really in the calendar, and long enough, counts as protected.
  function stateOf(night) {
    if (night.short) return "short";
    if (night.placed && overlapping(night).length) return "clash";
    const block = sleepBlock(night);
    // A night under way is left alone, so it counts if its block is there.
    if (night.start <= now) return block ? "protected" : "open";
    return block && block.start === night.start && block.end === night.end ? "protected" : "unsaved";
  }

  const guarded = keys.length ? planWeek(keys, chosen, events, settings, placed) : [];
  const unguarded = planWeek(openKeys, usualStart(settings), events, settings);
  const nights = [
    ...guarded.map((night) => ({ ...night, state: stateOf(night) })),
    ...unguarded.map((night) => ({ ...night, state: night.short ? "short" : "open" })),
  ].sort((a, b) => a.key.localeCompare(b.key));
  const upcoming = nights.filter((night) => keys.includes(night.key) && night.start > now);
  const decisions = [];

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
      // Nights the user placed aren't refitted, so say when a meeting lands in one.
      const clash = night.placed && overlapping(night).find((event) =>
        !state.dismissed?.[`clash:${signature(night)}:${event.id}:${event.start}`]);
      const refit = night.placed && planNight(night.key, chosen, events, settings);
      if (clash) {
        decisions.push({
          id: `clash:${night.key}`,
          focus: night.key,
          title: `A meeting overlaps ${nightName(night)}`,
          detail: `${clash.title} is ${at(clash.start)} to ${at(clash.end)}, and you moved sleep to ${range(night)}.`,
          body: `Fitting sleep around it gives you ${hours(refit)}.`,
          actions: [
            { do: "release", label: "Fit my sleep around it", primary: true, night: night.key },
            { do: "dismiss", label: "Keep it where I put it", quiet: true, key: `clash:${signature(night)}:${clash.id}:${clash.start}` },
          ],
          preview: previewOf({ fix: [clash.id], sleep: [refit] }, now),
        });
        continue;
      }
      if (!night.short || state.kept?.[night.key] === signature(night)) continue;

      const keep = { do: "keep", label: `Keep ${hours(night)}`, quiet: true, night: night.key, signature: signature(night) };
      if (night.placed) {
        const better = refit.hours > night.hours;
        decisions.push({
          id: `short:${night.key}`,
          focus: night.key,
          title: `${night.key === today ? "Tonight" : nightName(night)} is only ${hours(night)}`,
          detail: `You set sleep to ${range(night)}.`,
          body: better ? `The suggested time, ${range(refit)}, gives you ${hours(refit)}.` : "Your meetings leave no longer stretch that night.",
          actions: [
            ...(better ? [{ do: "release", label: "Use the suggested time", primary: true, night: night.key }] : []),
            keep,
          ],
          preview: better ? previewOf({ sleep: [refit] }, now) : undefined,
        });
        continue;
      }

      const groups = groupMoves([moveSuggestion(night, events, settings)]);
      const nap = napTime(night, events, settings);
      const actions = [];
      const after = groups.length ? planNight(night.key, chosen, afterMoves(events, groups), settings) : null;
      if (groups.length) {
        const [group] = groups;
        actions.push(...moveActions(group, zone, `Move ${group.title} to ${at(group.moves[0].start)}`));
      }
      if (nap) actions.push({ do: "nap", label: `Keep ${hours(night)} and nap at ${at(nap.start)}`, night: night.key, signature: signature(night), preview: { ...previewOf({}, now), nap } });
      actions.push(keep);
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
        body: after ? `Moving ${groups[0].title} to ${at(groups[0].moves[0].start)} gives you ${hours(after)}.` : "Nothing can move to make this night longer.",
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
      return night.hours > 0 && !asked.includes(night.key) && (!block || block.start !== night.start || block.end !== night.end);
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
        actions: [{ do: "protect", label: fresh ? "Add sleep to my calendar" : "Update my sleep times", primary: true }],
        preview: previewOf({ sleep: stale }, now),
      });
    }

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
            label: "Copy a message asking for another time",
            primary: true,
            text: `Hi ${firstNames(invite.others)}, ${at(invite.start)} on ${dayLabel(invite.start, zone)} doesn't work for me. Could we find a time for "${invite.title}" between ${clockLabel(chosen + length + CONFIG.gapAfterWaking)} and ${clockLabel(chosen - CONFIG.gapBeforeSleep)} (${cityName(zone)} time)? Thanks!`,
          });
        }
        if (data.sample) actions.push({ do: "accept", label: harmful ? "Accept it anyway" : `Accept the ${at(invite.start)} call`, primary: !harmful, event: invite.id, preview: night.placed ? undefined : previewOf({ sleep: [after] }, now) });
        else if (invite.link) actions.push({ do: "open", label: "Open the invite", primary: !harmful, url: invite.link });
        actions.push({ do: "dismiss", label: "Decide later", quiet: true, key: `invite:${invite.id}` });
        decisions.push({
          id: `invite:${invite.id}`,
          focus: night.key,
          title: `A new invite ${overlaps ? "overlaps" : after.hours < night.hours ? "would shorten" : "would shift"} ${nightName(night)}`,
          detail: `${invite.title}, ${dayLabel(invite.start, zone)} at ${at(invite.start)}.`,
          body: overlaps ? "It overlaps the sleep you moved." : after.hours < night.hours
            ? `If you accept, you'd have ${hours(after)} for sleep instead of ${hoursLabel(night.hours)}.`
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
          title: "One late call to look at",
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

  if (sleptShort(state, today) && !state.dismissed?.[`checkin:${today}`]) decisions.unshift(afterShortNight(today));

  return { nights, status: statusOf(), decisions, tonight: planTonight(), around: aroundSleep() };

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
    const { start, end } = offer ?? night;
    const todo = blocks.find((block) => block.type === "wind-down" && block.nightDate === today);
    const coffee = start - CONFIG.coffeeBefore * MINUTE;
    const steps = [
      coffee > now
        ? { id: "coffee", at: coffee, label: "Last coffee", note: "About 9 hours before bed." }
        : { id: "coffee", at: coffee, label: "No more coffee today", note: "Bed is under 9 hours away." },
      { id: "calls", at: start - CONFIG.gapBeforeSleep * MINUTE, label: "Finish calls, dim the lights" },
      { id: "list", at: todo?.start ?? start - CONFIG.windDownBefore * MINUTE, label: "Write tomorrow's to-do list", note: "5 minutes, so it's off your mind." },
      { id: "sleep", at: start, label: "Go to sleep" },
      { id: "wake", at: end, label: "Wake up, get some daylight" },
    ];
    return {
      start, end, hours: (end - start) / HOUR, suggested: offer !== undefined, state: night.state,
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
