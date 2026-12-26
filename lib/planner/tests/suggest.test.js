import test from "node:test";
import assert from "node:assert/strict";
import { MAX_PICKS, cleanPicks, ownPicks, readSuggestRequest } from "../../suggest.ts";
import { advise } from "../advice.js";
import { TITLES, dayOptions, daySchedule, overlaps, stillFree } from "../dayoptions.js";
import { planWeek } from "../plan.js";
import { HOUR, MINUTE, nightKeys, wallTime } from "../time.js";
import { REAL_NOW, TUESDAY, ZONE, event, settings } from "./helpers.js";

const WINDOW = 23 * 60;
function setup(events = [], { now = REAL_NOW, day = TUESDAY, busy = events, activities = [], ...changes } = {}) {
  const state = { settings: settings(changes), window: WINDOW };
  const data = { now, nights: 7, events, history: [], blocks: [], busy, activities };
  const input = { state, data, advice: advise({ state, data }) };
  return { ...input, day, ...dayOptions({ day, ...input }) };
}
const BUSY_DAY = [
  event("Standup", TUESDAY, 9, 30),
  event("Client A", TUESDAY, 9.5, 60),
  event("Review", TUESDAY, 13, 60),
  event("Client B", TUESDAY, 14, 60),
  event("New York call", TUESDAY, 21, 60),
];
const of = (options, type) => options.filter((item) => item.type === type);

test("options never overlap events or sleep, and are never in the past", () => {
  const cases = [setup(), setup(BUSY_DAY), setup(BUSY_DAY, { now: wallTime(TUESDAY, 13 * 60 + 7, ZONE) }), setup([event("Late", TUESDAY, 23, 60)])];
  for (const { options, sleep, data } of cases) {
    assert.ok(options.length > 0);
    options.forEach((item, index) => assert.equal(item.n, index + 1));
    for (const item of options) {
      assert.ok(item.start >= data.now);
      assert.ok(!data.events.some((other) => overlaps(item, other)));
      assert.ok(!overlaps(item, sleep));
    }
  }
});

test("each kind keeps its own rule", () => {
  for (const { options, sleep, data } of [setup(), setup(BUSY_DAY)]) {
    for (const item of of(options, "coffee")) assert.ok(item.end <= sleep.start - 9 * HOUR);
    for (const item of of(options, "gym")) {
      assert.equal(item.end - item.start, 45 * MINUTE);
      assert.ok(item.end <= sleep.start - 3 * HOUR);
    }
    for (const item of of(options, "walk")) assert.ok(data.events.some((one) => one.start === item.end));
    for (const item of of(options, "focus")) assert.ok([60, 90].includes((item.end - item.start) / MINUTE));
    for (const item of of(options, "wind-down")) assert.ok(item.end <= sleep.start);
  }
});

test("a break comes only after back-to-back meetings", () => {
  const breaks = of(setup(BUSY_DAY).options, "break").map((item) => item.start);
  assert.deepEqual(breaks, [wallTime(TUESDAY, 10.5 * 60, ZONE), wallTime(TUESDAY, 15 * 60, ZONE)]);
  assert.equal(of(setup([event("One", TUESDAY, 10, 60), event("Two", TUESDAY, 13, 60)]).options, "break").length, 0);
});

test("an empty day still has choices, but no walk or break", () => {
  const { options, busy } = setup();
  assert.deepEqual([...new Set(options.map((item) => item.type))].sort(), ["coffee", "focus", "gym", "wind-down"]);
  assert.deepEqual(busy, []);
});

test("a full day and a finished day have no choices", () => {
  assert.equal(setup([event("Trip", TUESDAY, 0, 24 * 60)]).options.length, 0);
  const all = { start: wallTime(TUESDAY, 0, ZONE), end: wallTime(TUESDAY, 1440, ZONE) };
  assert.equal(setup([], { busy: [all] }).options.length, 0);
  assert.equal(setup([], { now: wallTime(TUESDAY, 22.5 * 60, ZONE) }).options.length, 0);
});

test("adding any option never moves a night", () => {
  for (const events of [[], BUSY_DAY, [event("Late", TUESDAY, 23, 60)]]) {
    const { options, state } = setup(events);
    const plan = (list) => planWeek(nightKeys(REAL_NOW, ZONE, 7), list, state.settings).map((night) => night.pieces);
    for (const item of options) assert.deepEqual(plan([...events, { ...event("New", TUESDAY, 9, 30), ...item }]), plan(events));
  }
});

test("a day that already has a coffee gets no other one, and a new meeting takes its time", () => {
  assert.equal(of(setup([event(TITLES.coffee, TUESDAY, 9, 15)]).options, "coffee").length, 0);
  const before = setup();
  const [gym] = of(before.options, "gym");
  assert.ok(stillFree(gym, TUESDAY, before));
  assert.ok(!stillFree(gym, TUESDAY, { ...before, data: { ...before.data, events: [{ ...event("New", TUESDAY, 9, 30), start: gym.start, end: gym.end }] } }));
});

test("the commitments given in the questions are taken", () => {
  const { options } = setup([], { commitments: [{ type: "school", time: "15:00", days: [2] }] });
  const school = { start: wallTime(TUESDAY, 15 * 60, ZONE), end: wallTime(TUESDAY, 16 * 60, ZONE) };
  assert.ok(!options.some((item) => overlaps(item, school)));
});

test("the server refuses anything extra, broken or too big", () => {
  const { busy, sleep, options } = setup(BUSY_DAY);
  const day = { busy, sleep, options };
  const more = options.map((item) => ({ ...item, n: item.n + options.length }));
  const good = { zone: ZONE, days: [day] };
  const withDay = (changes) => ({ zone: ZONE, days: [{ ...day, ...changes }] });
  assert.ok(readSuggestRequest({ zone: ZONE, days: [day, { ...day, options: more }] }, REAL_NOW));
  assert.equal(readSuggestRequest({ zone: ZONE, days: [day, day] }, REAL_NOW), null);
  assert.equal(readSuggestRequest({ zone: ZONE, days: [day, day, day] }, REAL_NOW), null);
  assert.ok(readSuggestRequest(good, REAL_NOW));
  assert.ok(!JSON.stringify(good).includes("Client"));
  const bad = [
    null, [], {},
    { ...good, email: "a@b.c" },
    { ...good, zone: "Mars/Base" },
    withDay({ busy: [{ ...busy[0], title: "Secret" }] }),
    withDay({ busy: Array(61).fill(busy[0]) }),
    withDay({ sleep: { start: sleep.end, end: sleep.start } }),
    withDay({ options: [] }),
    withDay({ options: [{ ...options[0], type: "constructor" }] }),
    withDay({ options: [{ ...options[0], n: 7 }] }),
    withDay({ options: [{ ...options[0], start: "9am" }] }),
  ];
  for (const item of bad) assert.equal(readSuggestRequest(item, REAL_NOW), null);
});

test("only numbers from the list count, once, and never two at the same time", () => {
  const { options } = setup(BUSY_DAY);
  const picks = cleanPicks([{ n: 99, reason: "No" }, { n: "1", reason: "No" }, null, { n: 1, reason: "Nice" }, { n: 1, reason: "Again" }], options);
  assert.deepEqual(picks.map((item) => item.n), [1]);
  const all = cleanPicks(options.map(({ n }) => ({ n, reason: "Nice" })), options);
  assert.ok(all.length <= MAX_PICKS);
  all.forEach((item, index) => index && assert.ok(item.start >= all[index - 1].end));
  assert.deepEqual(cleanPicks("nonsense", options), []);
});

test("long, medical or odd reasons are replaced by ours", () => {
  const { options } = setup();
  const reason = (text) => cleanPicks([{ n: 1, reason: text }], options)[0].reason;
  assert.equal(reason("A calm start before your calls."), "A calm start before your calls.");
  const ours = reason("");
  for (const text of ["word ".repeat(15), "Best to leave it like this.", "Keep your day as it is.", "This cures insomnia.", "Good for your heart health.", "See https://x.example", 5]) assert.equal(reason(text), ours);
  assert.ok(!reason("<b>Hi</b> there").includes("<"));
});

test("our own choices fit together", () => {
  for (const events of [[], BUSY_DAY]) {
    const picks = ownPicks(setup(events).options);
    assert.ok(picks.length >= 3 && picks.length <= MAX_PICKS);
    picks.forEach((item, index) => index && assert.ok(item.start >= picks[index - 1].end));
  }
});

const accepted = (type, from, length) => ({ ...event(TITLES[type], TUESDAY, from, length), id: `my-${type}`, activity: type });
const ours = (item) => ({ start: item.start, end: item.end, ours: true });

test("the schedule only counts as changed when a meeting or the sleep changes", () => {
  const text = (events, changes) => {
    const input = setup(events, changes);
    return daySchedule(input);
  };
  const before = text(BUSY_DAY);
  assert.equal(text(BUSY_DAY, { now: wallTime(TUESDAY, 13 * 60, ZONE) }), before);
  const gym = accepted("gym", 17, 45);
  assert.equal(text(BUSY_DAY, { activities: [gym], busy: [...BUSY_DAY, ours(gym)] }), before);
  assert.notEqual(text([...BUSY_DAY, event("New", TUESDAY, 17, 30)]), before);
  assert.notEqual(text(BUSY_DAY.slice(1)), before);
});

test("an accepted activity is taken time, and never changes the sleep plan", () => {
  const gym = accepted("gym", 17, 45);
  const { options, advice } = setup(BUSY_DAY, { activities: [gym] });
  assert.equal(of(options, "gym").length, 0);
  assert.ok(!options.some((item) => overlaps(item, gym)));
  assert.deepEqual(advice, setup(BUSY_DAY).advice);
});

test("every kind of change to a meeting counts, whatever its title", () => {
  const print = (changes) => daySchedule(setup([{ ...event("One", TUESDAY, 13, 60), ...changes }]));
  const before = print();
  assert.equal(print({ title: "Renamed" }), before);
  assert.notEqual(print({ id: "other" }), before);
  assert.notEqual(print({ start: wallTime(TUESDAY, 12.5 * 60, ZONE) }), before);
  assert.notEqual(print({ end: wallTime(TUESDAY, 15 * 60, ZONE) }), before);
  assert.notEqual(print({ status: "pending" }), before);
  assert.notEqual(daySchedule(setup([])), before);
});

test("suggestions keep clear of sleep that is caught up in the afternoon", () => {
  const events = [event("Early", TUESDAY, 6, 30), event("Standup", TUESDAY, 9.25, 60)];
  const { options } = setup(events, { usualEnd: "09:00" });
  const late = { start: wallTime(TUESDAY, 10.75 * 60, ZONE), end: wallTime(TUESDAY, 12 * 60, ZONE) };
  assert.ok(options.length > 0);
  assert.ok(!options.some((item) => overlaps(item, late)));
});
