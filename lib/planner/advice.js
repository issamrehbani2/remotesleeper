// Works out what the panel says: how the week stands, and what needs a decision.
// Pure, so it can be tested.
import { askToMove } from "./better.js";
import { CONFIG } from "./config.js";
import { MINUTE, clockLabel, dateKey, dayLabel, hoursLabel, minuteOfDay, nightKeys, parseClock, plural, timeLabel, tonight, wallTime } from "./time.js";
import { blocksDiffer, desiredBlocks, lengthLabel, nightSummary, planNight, planWeek, sleepLength, usualStart } from "./plan.js";

const signature = (night) => night.pieces.map((piece) => `${piece.start}-${piece.end}`).join();

const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

/** What the calendar draws for a card: `fix` marks events to look at, and `sleep` is the sleep that would follow. */
function previewOf({ fix = [], sleep = [] }, now) {
  return {
    fix: [...new Set(fix)],
    moves: [],
    sleep: sleep.flatMap(({ key, pieces }) =>
      pieces.map(({ start, end }, index) => ({ key, start, end, ...(index && { part: index + 1 }) })).filter((piece) => piece.start > now)),
  };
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
  const { settings } = state;
  const { zone } = settings;
  const { now } = data;
  const today = tonight(now, zone);
  const allKeys = nightKeys(now, zone, data.nights);
  const keys = allKeys.filter((key) => isProtected(state, key));
  const placed = state.placed ?? {};
  const blocks = data.blocks.filter((block) => keys.includes(block.nightDate));
  const events = data.events.filter((event) => event.status === "fixed");
  const pending = data.events.filter((event) => event.status === "pending");
  const length = sleepLength(settings);
  const usual = usualStart(settings);
  const at = (ms) => timeLabel(ms, zone);
  const range = (night) => night.pieces.map((piece) => `${at(piece.start)} to ${at(piece.end)}`).join(" and ") || "no time";
  const dayName = (key) => dayLabel(wallTime(key, 720, zone), zone);
  const nightName = (night) => `${dayName(night.key)} night`;
  const hours = (night) => lengthLabel(night.hours * 60);
  const window = (start) => `${clockLabel(start)} to ${clockLabel(start + length)}`;

  const sleepBlocks = (night) => blocks.filter((block) => block.type === "sleep" && block.nightDate === night.key);
  const differs = (night) => blocksDiffer(
    desiredBlocks([night], events, settings, now, placed).filter((block) => block.type === "sleep"), sleepBlocks(night), now);
  // Only what is really in the calendar, and long enough, counts as protected.
  function stateOf(night) {
    if (night.short) return "short";
    if (!sleepBlocks(night).length) return "open";
    return differs(night) ? "unsaved" : "protected";
  }

  const nights = planWeek(allKeys, events, settings, placed).map((night) => ({
    ...night,
    summary: nightSummary(night, zone),
    state: keys.includes(night.key) ? stateOf(night) : night.short ? "short" : "open",
  }));
  const guarded = nights.filter((night) => keys.includes(night.key));
  const upcoming = guarded.filter((night) => night.start > now);
  const decisions = [];

  function offerToProtect(open) {
    const cut = open.filter((night) => night.cost > 0);
    const every = open.length === allKeys.length;
    decisions.push({
      id: "start",
      title: `Sleep ${window(usual)}${open.length === 1 ? ` on ${nightName(open[0])}` : every ? " every night" : ` on ${plural(open.length, "more night")}`}`,
      detail: cut.length ? `Meetings cut into ${list(cut.map((night) => dayName(night.key)))}. You sleep later there to get the time back.` : "Your usual sleep, around your meetings.",
      body: "",
      changes: [
        `Sleep goes in your calendar as private events, with a ${CONFIG.windDownMinutes}-minute to-do list before bed`,
        "When a meeting changes, we update these sleep times for you",
      ],
      actions: [{ do: "protect", label: "Save my sleep", primary: true, window: usual }],
      preview: previewOf({ sleep: open }, now),
    });
  }

  if (keys.length) {
    // Saved sleep that nobody touched follows the meetings by itself. This is about the rest.
    const stale = guarded.filter((night) => night.pieces.some((piece) => piece.start > now) && differs(night));
    if (stale.length) {
      const fresh = stale.every((night) => !sleepBlocks(night).length);
      const names = list(stale.map(nightName));
      decisions.push({
        id: "outdated",
        focus: stale[0].key,
        title: fresh ? `Add ${stale.length === 1 ? names : plural(stale.length, "night")} to your calendar` : "Your sleep doesn't match the plan",
        detail: stale.length === 1 ? `Sleep on ${names} is ${range(stale[0])}.` : stale.length > 3 ? (firstCut() ?? "Your usual sleep, around your meetings.") : `${names} need ${fresh ? "sleep times" : "new times"}.`,
        body: "",
        // No bedtime here, as this only brings the calendar in line with the plan.
        actions: [{ do: "protect", label: fresh ? "Add sleep to my calendar" : "Update my sleep times", primary: true }],
        preview: previewOf({ sleep: stale }, now),
      });
    }

    for (const invite of pending) {
      if (invite.start < now || state.dismissed?.[`invite:${invite.id}`]) continue;
      const night = upcoming.find((one) => {
        const after = planNight(one.key, [...events, invite], settings, placed);
        return signature(after) !== signature(one);
      });
      if (!night) continue;
      const after = planNight(night.key, [...events, invite], settings, placed);
      const harmful = after.missing > night.missing;
      const actions = [];
      // The sleep-friendly answer leads. The message doesn't mention sleep.
      const ask = harmful && askToMove(invite, { state, data }, { invite: true });
      if (ask) {
        actions.push({
          do: "copy",
          label: "Copy a message asking for another time",
          primary: true,
          text: ask.text,
        });
      }
      if (data.sample) actions.push({ do: "accept", label: harmful ? "Accept it anyway" : `Accept the ${at(invite.start)} call`, primary: !ask, event: invite.id, preview: previewOf({ sleep: [after] }, now) });
      else if (invite.link) actions.push({ do: "open", label: "Open the invite", primary: !ask, url: invite.link });
      actions.push({ do: "dismiss", label: "Decide later", quiet: true, key: `invite:${invite.id}` });
      decisions.push({
        id: `invite:${invite.id}`,
        focus: night.key,
        title: `A new invite would cut into ${nightName(night)}`,
        detail: `${invite.title}, ${dayLabel(invite.start, zone)} at ${at(invite.start)}.`,
        body: `If you accept, you'd sleep ${range(after)}. ${after.missing ? `${lengthLabel(after.missing)} would be missing.` : `Still ${hours(after)}.`}`,
        actions,
        preview: previewOf({ fix: [invite.id] }, now),
        outcome: { label: "If you accept", ...previewOf({ sleep: [after] }, now) },
      });
    }

    if (settings.moveLate) {
      let cutoff = parseClock(settings.cutoff);
      if (cutoff < 12 * 60) cutoff += 1440;
      const late = events.find((event) => {
        const key = tonight(event.end, zone);
        const end = minuteOfDay(event.end, zone) + (dateKey(event.end, zone) === key ? 0 : 1440);
        return event.start > now && event.others.length > 0 && keys.includes(key) && end > cutoff && !state.dismissed?.[`late:${event.seriesId ?? event.id}`];
      });
      const ask = late && askToMove(late, { state, data });
      if (ask) {
        decisions.push({
          id: `late:${late.id}`,
          title: `Move ${late.title} to a better time`,
          detail: `It ends at ${at(late.end)} on ${dayLabel(late.start, zone)}. These times are free: ${ask.lines.join(" or ")}.`,
          body: "",
          actions: [
            { do: "copy", label: "Copy a message with these times", primary: true, text: ask.text },
            { do: "dismiss", label: "Not now", quiet: true, key: `late:${late.seriesId ?? late.id}` },
          ],
          preview: previewOf({ fix: [late.id] }, now),
        });
      }
    }
  }

  const open = nights.filter((night) => !keys.includes(night.key) && night.start > now);
  if (open.length) offerToProtect(open);

  if (sleptShort(state, today) && !state.dismissed?.[`checkin:${today}`]) decisions.unshift(afterShortNight(today));

  return { nights, status: statusOf(), decisions, tonight: planTonight() };

  function statusOf() {
    // A night that began without a block can't be protected any more.
    const counted = nights.filter((night) => night.start > now || sleepBlocks(night).length);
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
          : firstCut() ?? "Every night fits your usual sleep, but a meeting could still take that time.",
      };
    }
    const safe = named("protected").length;
    if (safe === counted.length) {
      return { safe: true, title: safe === 1 ? "Your next night is set" : `All ${safe} nights are set`, detail: firstCut() ?? `Sleep is ${window(usual)}.` };
    }
    const parts = [];
    const say = (names, one, many) => names.length && parts.push(`${list(names)} ${names.length === 1 ? one : many}.`);
    say(short, "is too short", "are too short");
    say(named("unsaved"), "isn't up to date in your calendar", "aren't up to date in your calendar");
    say(named("open"), "isn't saved yet", "aren't saved yet");
    return { safe: false, title: `${safe} of ${counted.length} nights ${safe === 1 ? "is" : "are"} set`, detail: parts.join(" ") };
  }

  /** The next night a meeting cuts into, in full. */
  function firstCut() {
    const night = nights.find((one) => one.summary && one.pieces.some((piece) => piece.end > now));
    return night && `${night.key === today ? "" : `${nightName(night)}: `}${night.summary}`;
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
    if (night && night.start > now && night.hours > 0 && night.state !== "protected" && !(sleepBlocks(night).length && !differs(night))) {
      title = `Sleep ${range(night)} tonight`;
      detail = `${slept} last night. This keeps ${hours(night)} free for you, and no meetings move.${night.missing ? ` ${lengthLabel(night.missing)} is still missing.` : ""}`;
      changes = [`Sleep goes in your calendar for tonight${keys.length ? "" : " only"}, with a ${CONFIG.windDownMinutes}-minute to-do list before bed`, booking];
      preview = previewOf({ fix: late ? [late.id] : [], sleep: [night] }, now);
      // Saving settles it, unless there is still a late call to deal with.
      actions.push({ do: "tonight", label: `Save ${range(night)}`, primary: true, bedtime: usual, night: today, preview, key: late ? undefined : `checkin:${today}` });
    }
    const ask = late?.others.length ? askToMove(late, { state, data }) : null;
    if (ask) actions.push({ do: "copy", label: `Copy a message asking to move ${late.title}`, primary: !actions.length, text: ask.text });
    actions.push({ do: "dismiss", label: actions.some((action) => action.do !== "copy") ? "Not now" : "Got it", quiet: true, key: `checkin:${today}` });
    return {
      id: "checkin",
      focus: night ? today : undefined,
      title,
      detail,
      body: [
        changes ? "" : `${booking}.`,
        late && `${late.title} is still booked until ${at(late.end)}.${ask ? ` Better times: ${ask.lines.join(" or ")}.` : ""}`,
      ].filter(Boolean).join(" "),
      changes,
      actions,
      preview,
    };
  }

  // Tonight, step by step.
  function planTonight() {
    const night = nights.find((one) => one.key === today);
    if (!night || night.hours <= 0) return null;
    const { start, end } = night;
    const todo = blocks.find((block) => block.type === "wind-down" && block.nightDate === today);
    const coffee = start - CONFIG.coffeeBefore * MINUTE;
    const steps = [
      coffee > now
        ? { id: "coffee", at: coffee, label: "Last coffee", note: "About 9 hours before bed." }
        : { id: "coffee", at: coffee, label: "No more coffee today", note: "Bed is under 9 hours away." },
      { id: "calls", at: start - CONFIG.gapBeforeSleep * MINUTE, label: "Finish calls, dim the lights" },
      { id: "list", at: todo?.start ?? start - CONFIG.windDownBefore * MINUTE, label: "Write tomorrow's to-do list", note: "5 minutes, so it's off your mind." },
      ...night.pieces.map((piece, index) => ({ id: index ? `sleep-${index + 1}` : "sleep", at: piece.start, label: index ? "Back to sleep" : "Go to sleep" })),
      { id: "wake", at: end, label: "Wake up, get some daylight" },
    ];
    return {
      start, end, hours: night.hours, suggested: !sleepBlocks(night).length, state: night.state, summary: night.summary,
      // The coffee step still matters once its time has passed.
      steps: steps.filter((step) => step.at > now || (step.id === "coffee" && start > now)).sort((a, b) => a.at - b.at),
    };
  }
}
