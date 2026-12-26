import test from "node:test";
import assert from "node:assert/strict";
import { advise } from "../advice.js";
import { followPlan, savedPlan, withPlan } from "../follow.js";
import { sampleSource } from "../sample.js";
import { HOUR, MINUTE, clockLabel, minuteOfDay, tonight, wallTime } from "../time.js";
import { clockTimes, placementProblem } from "../plan.js";
import { TUESDAY, ZONE, event, sample, settings, wall } from "./helpers.js";

const WEDNESDAY = "2026-12-30";
function start(changes, events) {
  const state = { mode: "sample", settings: settings(changes), window: null, sample: sample() };
  if (events) state.sample.events = events;
  const source = sampleSource(state, async () => {});
  const view = async () => {
    const data = { ...(await source.load()), sample: true };
    return { data, advice: advise({ state, data }) };
  };
  const sync = async () => source.sync(savedPlan(state, await source.load()));
  const protect = async () => {
    state.window = 23 * 60;
    await sync();
  };
  // What the screen does by itself after every change.
  const follow = async () => {
    const plan = followPlan(state, await source.load());
    if (plan) await source.sync(plan);
    return plan !== null;
  };
  const sleep = async (key = TUESDAY) =>
    (await source.load()).blocks.filter((b) => b.type === "sleep" && b.nightDate === key).map((b) => `${wall(b.start).slice(4)}-${wall(b.end).slice(4)}`);
  return { state, source, view, sync, protect, follow, sleep };
}

const ids = (advice) => advice.decisions.map((decision) => decision.id);
const at = (minutes, length = 0) => ({ start: wallTime(TUESDAY, minutes, ZONE), end: wallTime(TUESDAY, minutes + length, ZONE) });

test("the whole story, from no plan to a settled week", async () => {
  const app = start();
  let { advice } = await app.view();
  assert.deepEqual(ids(advice), ["start"]);
  const [offer] = advice.decisions;
  assert.equal(offer.title, "Sleep 11pm to 7am every night");
  assert.match(offer.detail, /^Meetings cut into Monday, Wednesday and Thursday/);
  const promised = offer.preview.sleep.map(({ start, end }) => [start, end]);
  await app.protect();

  let data;
  ({ data, advice } = await app.view());
  assert.deepEqual(data.blocks.filter((b) => b.type === "sleep").map((b) => [b.start, b.end]), promised);
  assert.equal(advice.status.title, "All 5 nights are set");
  assert.match(advice.status.detail, /^Monday night: Your 11 PM meeting cost 1h 30m\. .* Total: 8h\.$/);
  assert.deepEqual(ids(advice), ["invite:invite"]);
  await app.source.accept("invite");
  assert.equal(await app.follow(), true);
  ({ advice } = await app.view());
  assert.equal(advice.status.safe, true);
  assert.deepEqual(advice.decisions, []);
});

test("saved sleep follows a meeting that is added, moved, resized and deleted", async () => {
  const app = start({ usualEnd: "09:00" }, []);
  await app.protect();
  assert.deepEqual(await app.sleep(), ["23:00-09:00"]);
  const early = event("Early", WEDNESDAY, 6, 30);
  await app.source.saveEvent({ title: "Early", times: early });
  await app.follow();
  assert.deepEqual(await app.sleep(), ["23:00-05:45", "07:00-10:15"]);
  const { id } = app.state.sample.events[0];
  await app.source.move(id, early.start, early.end + 30 * MINUTE);
  await app.follow();
  assert.deepEqual(await app.sleep(), ["23:00-05:45", "07:30-10:45"]);
  await app.source.move(id, early.start + 8 * HOUR, early.end + 8 * HOUR);
  await app.follow();
  assert.deepEqual(await app.sleep(), ["23:00-09:00"]);
  await app.source.move(id, early.start, early.end);
  await app.follow();
  await app.source.deleteEvent(id);
  await app.follow();
  assert.deepEqual(await app.sleep(), ["23:00-09:00"]);
  // Following once is enough: our own blocks never ask for another round.
  assert.equal(await app.follow(), false);
});

test("the new plan can be shown before Google has it", async () => {
  const app = start({ usualEnd: "09:00" }, []);
  await app.protect();
  await app.source.saveEvent({ title: "Early", times: event("Early", WEDNESDAY, 6, 30) });
  const data = await app.source.load();
  const shown = withPlan(data, followPlan(app.state, data));
  assert.equal(shown.blocks.filter((b) => b.nightDate === TUESDAY && b.type === "sleep").length, 2);
  assert.equal(followPlan(app.state, shown), null);
});

test("nothing is written by itself before the user saved, or after they moved or deleted a block", async () => {
  const app = start({ usualEnd: "09:00" }, []);
  await app.source.saveEvent({ title: "Early", times: event("Early", WEDNESDAY, 6, 30) });
  assert.equal(await app.follow(), false);
  await app.protect();
  const block = app.state.sample.blocks.find((b) => b.nightDate === TUESDAY && b.type === "sleep");
  Object.assign(block, { start: block.start + HOUR, untouched: false });
  assert.equal(await app.follow(), false);
  assert.ok(ids((await app.view()).advice).includes("outdated"));
  app.state.sample.blocks = app.state.sample.blocks.filter((b) => b.nightDate !== TUESDAY);
  assert.equal(await app.follow(), false);
  assert.deepEqual(await app.sleep(), []);
  assert.match((await app.view()).advice.decisions[0].title, /^Add Tuesday night/);
});

test("last night's late piece still follows after 4 AM", async () => {
  const app = start({ usualEnd: "09:00" }, [event("Early", WEDNESDAY, 6, 30)]);
  await app.protect();
  app.state.sample.now = wallTime(WEDNESDAY, 5 * 60, ZONE);
  assert.equal(await app.follow(), false);
  await app.source.saveEvent({ title: "Next", times: event("Next", WEDNESDAY, 10, 30) });
  await app.follow();
  assert.deepEqual(await app.sleep(), ["23:00-05:45", "07:00-09:45"]);
});

test("no card ever offers to change nothing", async () => {
  const others = [{ email: "sam@team.example", name: "Sam" }];
  const app = start({ usualEnd: "09:00", moveLate: true }, [event("Early", WEDNESDAY, 6, 30, { others }), event("Workshop", WEDNESDAY, 9.25, 600), event("Late", TUESDAY, 22, 30, { others, canMove: false })]);
  await app.protect();
  const { advice } = await app.view();
  const late = advice.decisions.find((one) => one.id.startsWith("late:"));
  // Exact times, and a message that says nothing about sleep.
  assert.match(late.detail, /free: \w+, Dec \d+, \d+:\d\d [AP]M Bangkok/);
  assert.doesNotMatch(late.actions[0].text, /sleep|night/i);
  assert.ok(!advice.decisions.some((one) => one.id.startsWith("short:")));
  assert.doesNotMatch(JSON.stringify(advice), /\bnap\b|leave it|keep it/i);
});

test("an invite that would leave sleep missing leads with asking for another time", async () => {
  const app = start({ usualEnd: "09:00" });
  app.state.sample.events.push(event("Workshop", WEDNESDAY, 9, 600));
  await app.protect();
  const { data, advice } = await app.view();
  const actions = advice.decisions.find((one) => one.id === "invite:invite").actions;
  assert.equal(actions[0].do, "copy");
  assert.match(actions[0].text, /^Hi Jordan,\n\nThanks for the invite .* Wed, Dec 30, 1:30 AM Bangkok \(Tue, Dec 29, 1:30 PM New York\) doesn't work for me\./);
  assert.doesNotMatch(actions[0].text, /sleep|night/i);
  data.events.find((one) => one.id === "invite").link = "https://calendar.example/invite";
  const real = advise({ state: app.state, data: { ...data, sample: false } }).decisions.find((one) => one.id === "invite:invite").actions;
  assert.deepEqual(real.map((action) => action.do), ["copy", "open", "dismiss"]);
});

test("an empty calendar still gets a plan", async () => {
  const { advice } = await start({}, []).view();
  assert.equal(advice.decisions[0].actions[0].do, "protect");
  assert.match(advice.status.detail, /^Every night fits/);
});

test("a night moved by hand stays put, and a meeting in it cuts it", async () => {
  const app = start({}, []);
  await app.protect();
  const own = at(26 * 60, 7 * 60);
  app.state.placed = { [`${TUESDAY}:sleep`]: own };
  await app.sync();
  assert.deepEqual(await app.sleep(), ["02:00-09:00"]);
  assert.equal((await app.view()).advice.status.safe, true);
  await app.source.saveEvent({ title: "New", times: at(29 * 60, 60) });
  await app.follow();
  assert.deepEqual(await app.sleep(), ["02:00-04:45", "06:30-10:45"]);
});

test("a night the user cut to 3 hours is never called protected", async () => {
  const app = start({}, []);
  app.state.placed = { [`${TUESDAY}:sleep`]: at(25 * 60, 3 * 60) };
  await app.protect();
  const { advice } = await app.view();
  assert.equal(advice.status.title, "4 of 5 nights are set");
  assert.equal(advice.nights.find((night) => night.key === TUESDAY).state, "short");
});

test("a night counts as protected only once it is in the calendar", async () => {
  const app = start({}, []);
  app.state.window = 23 * 60;
  assert.equal((await app.view()).advice.status.title, "0 of 5 nights are set");
  await app.sync();
  assert.equal((await app.view()).advice.status.safe, true);
  app.state.sample.now += 24 * HOUR;
  const { advice } = await app.view();
  assert.equal(advice.status.title, "4 of 5 nights are set");
  assert.equal(advice.decisions[0].title, "Add Friday night to your calendar");
});

test("a moved to-do list keeps its time, and blocks stay near their night", async () => {
  const app = start({}, []);
  app.state.placed = { [`${TUESDAY}:wind-down`]: at(1200, 5) };
  await app.protect();
  const { data } = await app.view();
  const list = data.blocks.find((b) => b.nightDate === TUESDAY && b.type === "wind-down");
  assert.equal(list.start, at(1200).start);
  const problem = (times, now = data.now) => placementProblem({ type: "sleep", nightDate: TUESDAY }, times, now, ZONE);
  assert.equal(problem(at(1500, 300)), null);
  assert.match(problem(at(1500 + 1440, 300)), /same night/);
  assert.match(problem(at(1500, 300), at(1500).start), /passed/);
});

test("protecting one night leaves the others to be offered", async () => {
  const app = start();
  app.state.only = [TUESDAY];
  await app.protect();
  const { data, advice } = await app.view();
  assert.ok(data.blocks.every((block) => block.nightDate === TUESDAY));
  assert.equal(advice.decisions.find((one) => one.id === "start").title, "Sleep 11pm to 7am on 4 more nights");
});

test("after midnight, tonight is still the night that began yesterday", async () => {
  const app = start();
  const { data } = await app.view();
  const now = wallTime(TUESDAY, 60, ZONE);
  assert.equal(advise({ state: app.state, data: { ...data, now } }).nights[0].key, "2026-12-28");
});

test("a short night comes first: protect tonight and ask to move the late call", async () => {
  const app = start();
  const { data } = await app.view();
  const today = tonight(data.now, ZONE);
  const late = wallTime(today, 23 * 60, ZONE);
  const call = { ...data.events.find((e) => e.seriesId === "client"), id: "late", title: "Late call", start: late, end: late + HOUR };
  app.state.checkIn = { date: today, hours: 4.5 };
  const [first] = advise({ state: app.state, data: { ...data, events: [...data.events, call] } }).decisions;
  assert.equal(first.id, "checkin");
  assert.match(first.title, /^Sleep 12:30am to .* tonight$/);
  assert.match(first.detail, /^You slept 4\.5 hours last night\./);
  assert.match(first.changes[1], /after 8pm/);
  assert.equal(first.actions[0].key, undefined);
  assert.deepEqual(first.actions.map((a) => a.do), ["tonight", "copy", "dismiss"]);
  assert.doesNotMatch(first.actions[1].text, /sleep|slept/i, "the client is told nothing about sleep");
  assert.equal(advise({ state: app.state, data }).decisions[0].actions[0].key, `checkin:${today}`);
  app.state.dismissed = { [`checkin:${today}`]: true };
  assert.ok(!ids(advise({ state: app.state, data })).includes("checkin"));
});

test("seven hours, or an old answer, changes nothing", async () => {
  const app = start();
  const { data } = await app.view();
  const today = tonight(data.now, ZONE);
  for (const checkIn of [{ date: today, hours: 7 }, { date: "2026-12-01", hours: 3 }]) {
    app.state.checkIn = checkIn;
    assert.ok(!ids(advise({ state: app.state, data })).includes("checkin"));
  }
});

test("tonight's steps follow the plan, with a step for going back to sleep", async () => {
  const app = start({ usualEnd: "09:00" }, [event("Early", "2026-12-28", 6, 30)]);
  let { advice } = await app.view();
  const time = (id) => clockLabel(minuteOfDay(advice.tonight.steps.find((step) => step.id === id).at, ZONE));
  assert.equal(advice.tonight.suggested, true);
  assert.deepEqual(["calls", "sleep", "sleep-2", "wake"].map(time), ["10pm", "11pm", "7am", "10:15am"]);
  await app.protect();
  ({ advice } = await app.view());
  assert.equal(advice.tonight.suggested, false);
  assert.equal(advice.tonight.state, "protected");
  app.state.sample.now = wallTime(advice.nights[0].key, 26 * 60, ZONE);
  ({ advice } = await app.view());
  assert.deepEqual(advice.tonight.steps.map((step) => step.id), ["sleep-2", "wake"]);
});

test("a new bedtime stays in its own night, on either side of midnight", () => {
  const at = (minutes) => wallTime(TUESDAY, minutes, ZONE);
  const times = (type, start, end) => clockTimes({ type, nightDate: TUESDAY }, start * 60, end * 60, ZONE);
  assert.deepEqual(times("sleep", 23.5, 7.5), { start: at(23.5 * 60), end: at(31.5 * 60) });
  assert.deepEqual(times("sleep", 1, 9), { start: at(25 * 60), end: at(33 * 60) });
  assert.deepEqual(times("sleep", 21, 23), { start: at(21 * 60), end: at(23 * 60) });
});

test("after a short night, the morning question still comes first", async () => {
  const app = start({}, []);
  app.state.placed = { [`${TUESDAY}:sleep`]: at(26 * 60, 5 * 60) };
  await app.protect();
  const { data } = await app.view();
  app.state.checkIn = { date: TUESDAY, hours: 4 };
  const [first] = advise({ state: app.state, data: { ...data, now: at(12 * 60).start } }).decisions;
  assert.equal(first.id, "checkin");
  assert.equal(first.actions[0].do, "dismiss");
});
