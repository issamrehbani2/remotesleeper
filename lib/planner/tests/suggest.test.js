import test from "node:test";
import assert from "node:assert/strict";
import { REASONS, cleanPicks, describe, ownPicks, readSuggestRequest, requestFor } from "../../suggest.ts";
import { advise } from "../advice.js";
import { CONFIG } from "../config.js";
import { clockTimes, desiredBlocks, napTime, placementProblem, planNight, planWeek, splitNight, stretchNight } from "../plan.js";
import { RESEARCH } from "../research.js";
import { sampleSource } from "../sample.js";
import { freeSlots } from "../slots.js";
import { supportOptions } from "../support.js";
import { DAY, HOUR, MINUTE, wallTime } from "../time.js";
import { REAL_NOW, TUESDAY, ZONE, event, sample, settings, wall } from "./helpers.js";

const ELEVEN = 23 * 60;
const WEDNESDAY = "2026-12-30";
const parts = (night) => [night, night.second].map((part) => `${wall(part.start)} to ${wall(part.end)}`);
const at = (hours, key = WEDNESDAY) => wallTime(key, hours * 60, ZONE);

test("a 2am call splits the night into 4 hours and 4 hours around it", () => {
  const split = splitNight(TUESDAY, ELEVEN, [event("Call", WEDNESDAY, 2, 60)], settings());
  assert.deepEqual(parts(split), ["Tue 21:00 to Wed 01:00", "Wed 04:00 to Wed 08:00"]);
  assert.equal(split.hours, 8);
  assert.equal(split.short, false);
});

test("a split keeps clear of every meeting, and stays in the night when it can", () => {
  const events = [event("Call", WEDNESDAY, 1.5, 60), event("Planning", WEDNESDAY, 10, 30)];
  const split = splitNight(TUESDAY, 25 * 60, events, settings());
  // 2.5 more hours were free at midday, but 7 hours at night come first.
  assert.deepEqual(parts(split), ["Tue 23:00 to Wed 00:30", "Wed 03:30 to Wed 09:00"]);
  for (const part of [split, split.second]) {
    for (const item of events) assert.ok(part.end <= item.start - HOUR || part.start >= item.end + HOUR);
  }
});

test("no split without room for two real sleeps, after a morning commitment, or in the past", () => {
  assert.equal(splitNight(TUESDAY, ELEVEN, [], settings()), null);
  const school = settings({ commitments: [{ type: "school", time: "06:00", days: [3] }] });
  assert.equal(splitNight(TUESDAY, ELEVEN, [event("Call", TUESDAY, 23, 60)], school), null);
  const late = splitNight(TUESDAY, ELEVEN, [event("Call", WEDNESDAY, 2, 60)], settings(), at(23, TUESDAY));
  assert.ok(late === null || late.start > at(23, TUESDAY));
});

test("both parts are saved, count together and close booking times", () => {
  const call = event("Call", WEDNESDAY, 2, 60);
  const split = splitNight(TUESDAY, ELEVEN, [call], settings());
  const placed = { [`${TUESDAY}:sleep`]: { start: split.start, end: split.end }, [`${TUESDAY}:second-sleep`]: split.second };
  const nights = planWeek([TUESDAY], ELEVEN, [call], settings(), placed);
  assert.equal(nights[0].hours, 8);
  const types = (now) => desiredBlocks(nights, [call], settings(), now, placed).map((block) => block.type);
  assert.deepEqual(types(REAL_NOW).sort(), ["second-sleep", "sleep", "wind-down"]);
  // Mid-night, a sync must not delete the sleep still to come.
  assert.deepEqual(types(at(1.5)), ["second-sleep"]);
  const now = at(12, TUESDAY);
  const slots = freeSlots({ busy: [call], events: [call], state: { settings: settings({ cutoff: "03:59" }), window: ELEVEN, placed }, now });
  assert.ok(!slots.some((slot) => slot < split.second.end + HOUR && slot + 30 * MINUTE > split.second.start - HOUR));
});

const DAY_PLAN = {
  wake: at(8), bedtime: at(23), zone: ZONE, now: REAL_NOW,
  meetings: [event("A", WEDNESDAY, 9, 60), event("B", WEDNESDAY, 10, 90)],
};

test("ideas for the day avoid what is there, and coffee stays 9 hours from bed", () => {
  const options = supportOptions({ ...DAY_PLAN, busy: DAY_PLAN.meetings });
  assert.deepEqual([...new Set(options.map((one) => one.type))].sort(), ["break", "coffee", "focus", "walk"]);
  for (const one of options) {
    assert.ok(one.start >= DAY_PLAN.wake);
    assert.ok(!DAY_PLAN.meetings.some((item) => item.start < one.end && item.end > one.start), one.type);
    if (one.type === "coffee") assert.ok(one.end <= DAY_PLAN.bedtime - CONFIG.coffeeBefore * MINUTE);
    if (one.type === "walk") assert.ok(one.end <= at(17));
  }
  assert.equal(options.find((one) => one.type === "break").start, at(11.5));
  // Whichever focus time is chosen, a coffee still fits around it.
  for (const focus of options.filter((one) => one.type === "focus")) {
    assert.ok(options.some((one) => one.type === "coffee" && (one.start >= focus.end + 15 * MINUTE || one.end + 15 * MINUTE <= focus.start)));
  }
  assert.deepEqual(supportOptions({ ...DAY_PLAN, busy: DAY_PLAN.meetings, now: at(22) }), []);
  assert.deepEqual(supportOptions({ ...DAY_PLAN, busy: [{ start: at(0), end: at(24) }] }), []);
});

test("an activity stays on its own day, morning or evening", () => {
  const walk = { type: "walk", nightDate: WEDNESDAY };
  assert.equal(clockTimes(walk, 9 * 60, 9 * 60 + 20, ZONE).start, at(9));
  assert.equal(placementProblem(walk, { start: at(9), end: at(9.5) }, REAL_NOW, ZONE), null);
  assert.match(placementProblem(walk, { start: at(9) + DAY, end: at(10) + DAY }, REAL_NOW, ZONE), /same day/);
});

/** The sample week, planned, with the 1:30am invite accepted. */
async function cutNight() {
  const state = { settings: settings(), window: null, sample: sample() };
  const source = sampleSource(state, async () => {});
  const view = async () => {
    const data = { ...(await source.load()), sample: true };
    return { data, advice: advise({ state, data }) };
  };
  const [start] = (await view()).advice.decisions;
  for (const group of start.actions[0].groups) for (const move of group.moves) await source.move(move.id, move.start, move.end);
  state.window = start.actions[0].window;
  const sync = async () => {
    const { data, advice } = await view();
    const events = data.events.filter((one) => one.status === "fixed");
    const nights = planWeek(advice.nights.map((night) => night.key), state.window, events, state.settings, state.placed);
    await source.sync(desiredBlocks(nights, events, state.settings, data.now, state.placed));
  };
  await sync();
  await source.accept("invite");
  return { state, source, view, sync };
}

test("choosing a split settles the night, then the day after gets ideas that survive a sync", async () => {
  const app = await cutNight();
  let { advice } = await app.view();
  const split = advice.decisions[0].actions.find((action) => action.do === "split");
  assert.equal(split.hours, 7);
  app.state.placed = { [`${split.night}:sleep`]: split.parts[0], [`${split.night}:second-sleep`]: split.parts[1] };
  app.state.kept = { [split.night]: split.signature };
  await app.sync();

  let data;
  ({ data, advice } = await app.view());
  assert.equal(advice.status.title, "All 5 nights are set");
  const [easier] = advice.decisions;
  assert.equal(easier.title, "Make Wednesday easier");
  assert.equal(easier.support.day, WEDNESDAY);
  const [option] = easier.support.options;
  const ids = await app.source.add([{ ...option, nightDate: WEDNESDAY, title: "Walk" }]);
  await app.sync();
  ({ data, advice } = await app.view());
  assert.ok(data.blocks.some((block) => block.id === ids[0]));
  assert.equal(advice.status.title, "All 5 nights are set", "an activity isn't a problem with the plan");
  assert.ok(!advice.decisions[0].support.options.some((one) => one.type === option.type));
  await app.source.deleteEvent(ids[0]);
  assert.ok(!(await app.view()).data.blocks.some((block) => block.id === ids[0]));
});

test("only times go to the AI, and the server accepts exactly that", async () => {
  const { data, advice } = await (await cutNight()).view();
  const request = requestFor(advice.decisions[0], advice.nights, data.events, ZONE, 8);
  assert.equal(request.kind, "night");
  const sent = JSON.stringify(request);
  for (const item of data.events) assert.ok(!sent.includes(item.title) && item.others.every((one) => !sent.includes(one.email)));
  assert.deepEqual(readSuggestRequest(JSON.parse(sent), data.now), request);
  assert.equal(readSuggestRequest({ ...request, title: "Secret" }, data.now), null);
  assert.equal(readSuggestRequest({ ...request, busy: [{ ...request.busy[0], title: "Secret" }] }, data.now), null);
  assert.equal(readSuggestRequest({ ...request, kind: "day" }, data.now), null);
  assert.equal(readSuggestRequest({ ...request, options: [] }, data.now), null);
});

const span = (from, to) => ({ start: at(from), end: at(to) });
const night = (...options) => ({
  zone: ZONE, kind: "night", goal: 8, busy: [span(2, 3)], sleep: [span(4, 8)],
  options: options.map(([type, hours, later = 0], index) => ({ n: index + 1, type, hours, later, spans: [span(4, 8)] })),
});

test("the AI can't settle for a short night when a full one is certain", () => {
  const request = night(["nap", 4], ["split", 8], ["ask", 8]);
  assert.deepEqual(cleanPicks([{ n: 1, reason: "Nap it off." }], request), []);
  assert.equal(cleanPicks([{ n: 2, reason: "Two sleeps give you 8 hours." }], request)[0].reason, "Two sleeps give you 8 hours.");
  assert.equal(cleanPicks([{ n: 2, reason: "a" }, { n: 3, reason: "b" }], request).length, 1);
  assert.equal(ownPicks(request)[0].n, 2);
  const pick = (n, ...options) => cleanPicks([{ n, reason: "Good." }], night(...options)).length;
  // The goal itself, not just the minimum, when it can be reached.
  assert.equal(pick(1, ["split", 7], ["move", 8]), 0);
  assert.equal(pick(1, ["split", 7], ["split", 7, 1]), 0, "making up the last hour counts");
  assert.equal(pick(1, ["nap", 4], ["split", 6]), 0, "a nap is the last resort");
  assert.equal(pick(1, ["nap", 4], ["makeup", 4, 2]), 0);
  assert.equal(pick(1, ["nap", 4], ["ask", 8]), 1);
  assert.equal(pick(1, ["ask", 8], ["split", 8]), 0, "a sure 8 hours beats asking");
  assert.equal(pick(1, ["ask", 8], ["split", 7]), 1);
  assert.equal(ownPicks(night(["nap", 5], ["makeup", 5, 3], ["split", 6.5]))[0].n, 3);
});

test("made-up numbers, sources, health claims and links fall back to our own words", () => {
  const request = night(["split", 8], ["ask", 8]);
  for (const reason of [
    "Boosts focus by 37 percent.", "Studies show this works.", "This cures insomnia.", "A coffee you can safely enjoy.", "See https://example.com", "", 5,
    "word ".repeat(40), "Your brain needs this.", "Keep it as it is.", "Before your noon meeting.", "You sleep well tonight.",
  ]) assert.equal(cleanPicks([{ n: 1, reason }], request)[0].reason, REASONS.split, String(reason));
  for (const bad of [null, "text", [{ n: 9 }], [null], {}]) assert.deepEqual(cleanPicks(bad, request), []);
});

test("a reason that isn't true of its choice is replaced", () => {
  const request = night(["ask", 8], ["split", 7]);
  const said = (n, reason) => cleanPicks([{ n, reason }], request)[0].reason;
  assert.equal(said(1, "You get a full night without asking anyone else to change anything."), REASONS.ask);
  assert.equal(said(1, "You get eight hours in one go."), REASONS.ask, "it depends on them");
  assert.equal(said(1, "They might agree, and then you get eight hours."), "They might agree, and then you get eight hours.");
  assert.equal(said(2, "One unbroken stretch of sleep."), REASONS.split);
  assert.equal(said(2, "You get nine hours."), REASONS.split);
  assert.equal(said(2, "You still get eight hours, in two parts."), "You still get eight hours, in two parts.");
  const day = { zone: ZONE, kind: "day", goal: 8, busy: [], sleep: [], options: [{ n: 1, type: "focus", spans: [span(10, 11)] }] };
  assert.equal(cleanPicks([{ n: 1, reason: "Right after your morning walk." }], day)[0].reason, REASONS.focus);
});

/** What is offered for a 4am call on Wednesday, with a 10am meeting after it and a free week. */
function offers(extra, changes) {
  const call = event("Call", WEDNESDAY, 4, 60, { id: "call", canMove: false, others: [{ email: "a@b.example", name: "A" }] });
  const events = [call, event("Planning", WEDNESDAY, 10, 30, { seriesId: "planning", ...extra })];
  const data = { now: at(17, "2026-12-27"), nights: 7, events, history: [], blocks: [], sample: true };
  const state = { settings: settings(changes), window: 25 * 60 };
  return { events, night: advise({ state, data }).decisions.find((one) => one.id === `short:${TUESDAY}`) };
}

test("a cut night still reaches the full goal: 4 and 4 hours, with your own meeting out of the way", () => {
  const { night: short } = offers();
  const split = short.actions.find((action) => action.do === "split");
  assert.equal(split.hours, 8);
  assert.deepEqual(split.parts.map((part) => [wall(part.start), wall(part.end)]), [["Tue 23:00", "Wed 03:00"], ["Wed 06:00", "Wed 10:00"]]);
  assert.equal(split.label, "Move Planning to 11am, then sleep 11pm to 3am and 6am to 10am");
  assert.ok(!short.actions.some((action) => action.do === "nap"));
});

test("when the night can't hold the goal, later nights make up the rest, an hour at most", () => {
  // Someone else's meeting stays put, so the night holds 7 of 8 hours.
  const { night: short } = offers({ canMove: false });
  const split = short.actions.find((action) => action.do === "split");
  assert.equal(split.hours, 7);
  assert.deepEqual(split.extra.map((one) => one.gained), [60]);
  assert.equal(split.label, "Sleep in two parts: 11pm to 3am and 6am to 9am, plus 1 hour more on Wednesday night");
  assert.equal(wall(split.extra[0].end), "Thu 09:00", "the wake-up time stays regular");

  const makeup = short.actions.find((action) => action.do === "makeup");
  assert.ok(makeup.extra.length > 1 && makeup.extra.every((one) => one.gained <= CONFIG.makeUpMinutes));
  assert.deepEqual(makeup.extra.map((one) => one.key), [...makeup.extra.map((one) => one.key)].sort());
  assert.ok(!short.actions.some((action) => action.do === "nap"));
});

test("a night is only stretched into free time", () => {
  const plan = planNight(TUESDAY, ELEVEN, [], settings());
  const stretch = (events) => stretchNight(plan, 60, events, settings(), REAL_NOW);
  assert.deepEqual([wall(stretch([]).start), wall(stretch([]).end)], ["Tue 22:00", "Wed 07:00"]);
  const evening = event("Late", TUESDAY, 21, 60);
  assert.deepEqual([wall(stretch([evening]).start), wall(stretch([evening]).end)], ["Tue 23:00", "Wed 08:00"]);
  assert.equal(stretch([evening, event("Early", WEDNESDAY, 8, 30)]), null);
});

test("every settled day gets ideas, and only tired days quote the study of tired people", async () => {
  const app = await cutNight();
  const { advice } = await app.view();
  const days = advice.decisions.filter((one) => one.support);
  // Tuesday night is still open, so the day after it waits.
  assert.deepEqual(days.map((one) => one.title), ["Monday", "Tuesday", "Thursday", "Friday"].map((day) => `Plan a good ${day}`));
  for (const day of days) {
    assert.ok(day.support.options.every((one) => RESEARCH[one.evidence]));
    assert.ok(day.support.options.some((one) => one.evidence === "daylight") && !day.support.options.some((one) => one.evidence === "walk"));
  }
});

test("saying yes to the invite can still give the full night", async () => {
  const state = { settings: settings(), window: 25 * 60, sample: sample() };
  for (const one of state.sample.events) if (one.seriesId === "planning") Object.assign(one, { start: one.start + 2 * HOUR, end: one.end + 2 * HOUR });
  const data = { ...(await sampleSource(state, async () => {}).load()), sample: true };
  const invite = advise({ state, data }).decisions.find((one) => one.id === "invite:invite");
  const accept = invite.actions.find((action) => action.do === "accept" && action.groups);
  assert.equal(accept.hours, 8);
  assert.equal(accept.label, "Accept, move Morning planning to 12:30pm and sleep 3:30am to 11:30am");
  assert.ok(invite.actions.find((action) => action.label === "Just accept it").quiet);
});

test("a day gets at most one of each kind, never on top of each other", () => {
  const options = [["walk", 9, 9.5], ["coffee", 9.25, 9.5], ["coffee", 11, 11.25], ["walk", 14, 14.5], ["focus", 12, 13.5]]
    .map(([type, from, to], index) => ({ n: index + 1, type, spans: [span(from, to)] }));
  const request = { zone: ZONE, kind: "day", goal: 8, busy: [], sleep: [span(1, 8)], options };
  const numbers = (picks) => picks.map((pick) => pick.n);
  assert.deepEqual(numbers(cleanPicks([5, 4, 3, 2, 1].map((n) => ({ n, reason: "Good." })), request)), [3, 5, 4]);
  assert.deepEqual(numbers(ownPicks(request)), [1, 3, 5]);
  // What the AI skipped is filled in around its choice, but nothing is made of an empty answer.
  assert.deepEqual(numbers(cleanPicks([{ n: 5, reason: "Good." }], request)), [1, 3, 5]);
  assert.deepEqual(cleanPicks([], request), []);
});

test("every claim has a source, and the AI is told the facts it may lean on", () => {
  for (const { claim, source, url } of Object.values(RESEARCH)) {
    assert.ok(claim && source);
    assert.match(url, /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$/);
  }
  const told = describe(night(["split", 8], ["nap", 4]));
  assert.ok(told.includes(RESEARCH.split.claim));
  assert.ok(!told.includes("nap"), "a choice it may not make isn't mentioned");
});

test("a nap is never in the middle of the night", () => {
  const call = event("Call", WEDNESDAY, 4, 60);
  const nap = napTime(planNight(TUESDAY, ELEVEN, [call], settings()), [call], settings());
  assert.ok(nap.start >= at(9) && nap.end <= at(13));
});

test("a night that has room for a full sleep never needs splitting", () => {
  assert.equal(planNight(TUESDAY, ELEVEN, [], settings()).hours, 8);
});
