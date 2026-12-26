import test from "node:test";
import assert from "node:assert/strict";
import { advise } from "../advice.js";
import { sampleSource } from "../sample.js";
import { HOUR, clockLabel, minuteOfDay, nightKeys, tonight, wallTime } from "../time.js";
import { clockTimes, desiredBlocks, placementProblem, planWeek } from "../plan.js";
import { TUESDAY, ZONE, sample, settings } from "./helpers.js";

function start(changes) {
  const state = { mode: "sample", settings: settings(changes), window: null, sample: sample() };
  const source = sampleSource(state, async () => {});
  const view = async () => {
    const data = { ...(await source.load()), sample: true };
    return { data, advice: advise({ state, data }) };
  };
  const sync = async () => {
    const { data } = await view();
    const events = data.events.filter((e) => e.status === "fixed");
    const nights = planWeek(nightKeys(data.now, ZONE, 5), state.window, events, state.settings, state.placed);
    await source.sync(desiredBlocks(nights, events, state.settings, data.now, state.placed));
  };
  const move = async (action) => {
    for (const group of action.groups) for (const m of group.moves) await source.move(m.id, m.start, m.end);
    if (action.window) state.window = action.window;
    await sync();
  };
  return { state, source, view, move, sync };
}

const ids = (advice) => advice.decisions.map((decision) => decision.id);
// Every settled day also has ideas for it. These are the ones about sleep itself.
const sleepIds = (advice) => advice.decisions.filter((decision) => !decision.support).map((decision) => decision.id);
const invited = `invite:invite`;

test("the whole story, from no plan to a settled week", async () => {
  const app = start();
  let { advice } = await app.view();
  assert.deepEqual(ids(advice), ["start"]);
  assert.equal(advice.status.title, "3 of your next 5 nights are too short");
  assert.equal(advice.decisions[0].title, "Sleep 1am to 9am every night");
  assert.equal(advice.decisions[0].changes[0], "Morning planning moves from 8am to 10am on 5 days");
  await app.move(advice.decisions[0].actions[0]);

  ({ advice } = await app.view());
  assert.equal(advice.status.title, "All 5 nights are set");
  assert.deepEqual(sleepIds(advice), [invited]);
  assert.equal(advice.decisions[0].id, invited, "problems come before ideas");
  assert.match(advice.decisions[0].body, /5\.5 hours/);
  await app.source.accept(advice.decisions[0].actions.find((action) => action.do === "accept").event);

  ({ advice } = await app.view());
  const [short] = advice.decisions;
  assert.equal(advice.status.title, "4 of 5 nights are set");
  assert.equal(advice.status.detail, "Tuesday is too short.");
  // The sleep in the calendar hasn't moved, so the call is in the middle of it.
  assert.equal(short.title, "A meeting overlaps Tuesday night");
  assert.equal(short.detail, "Important client call is 1:30am to 2:30am, and sleep is 1am to 9am.");
  assert.equal(short.actions[0].label, "Move Morning planning to 12:30pm and sleep 3:30am to 11:30am");
  await app.move(short.actions[0]);

  ({ advice } = await app.view());
  assert.equal(advice.status.title, "All 5 nights are set");
  assert.equal(advice.status.detail, "Sleep is 1am to 9am, except Tuesday.");
  assert.deepEqual(sleepIds(advice), []);
  assert.deepEqual(advice.decisions.map((one) => one.title), ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day) => `Plan a good ${day}`));
});

test("a meeting with other people is never moved for the user", async () => {
  const app = start();
  for (const item of app.state.sample.events) assert.equal(item.canMove, item.others.length === 0);
  for (const item of app.state.sample.events) {
    if (item.seriesId === "planning") Object.assign(item, { canMove: false, others: [{ email: "sam@team.example", name: "Sam" }] });
  }
  const [{ actions }] = (await app.view()).advice.decisions;
  assert.ok(!actions.some((action) => action.do === "move"));
  assert.match(actions.find((a) => a.do === "copy").text, /^Hi Sam, could we move "Morning planning" on Monday, .* from 8am to 10am \(Bangkok time\)\?/);
});

test("an invite that cuts a night leads with asking for another time", async () => {
  const app = start();
  await app.move((await app.view()).advice.decisions[0].actions[0]);
  const { data, advice } = await app.view();
  const [primary, ...rest] = advice.decisions[0].actions;
  assert.equal(primary.do, "copy");
  assert.ok(primary.primary);
  assert.ok(!rest.some((action) => action.primary));
  assert.match(primary.text, /^Hi Jordan, 1:30am on Wednesday doesn't work for me\. .* between 10am and 12am \(Bangkok time\)/);
  assert.doesNotMatch(primary.text, /sleep|night/i);
  // A real calendar can't accept for you, so it offers the invite itself.
  data.events.find((event) => event.id === "invite").link = "https://calendar.example/invite";
  const real = advise({ state: app.state, data: { ...data, sample: false } }).decisions[0].actions;
  assert.deepEqual(real.map((action) => action.do), ["copy", "open", "dismiss"]);
});

test("keeping a short night with a nap silences the card and adds the nap", async () => {
  const app = start();
  await app.move((await app.view()).advice.decisions[0].actions[0]);
  app.state.dismissed = { "invite:invite": true };
  // A call until 3am and a full morning: no second sleep fits, and the next nights have late calls.
  const at = (hours) => wallTime(TUESDAY, hours * 60, ZONE);
  const others = [{ email: "sam@team.example", name: "Sam" }];
  for (const [title, from, to] of [["Launch", 22, 27], ["Review", 34.5, 36], ["Workshop", 37.5, 41]]) {
    app.state.sample.events.push({ id: title, seriesId: null, title, start: at(from), end: at(to), status: "fixed", others, canMove: false, canEdit: true, private: false, link: null });
  }
  for (const event of app.state.sample.events) if (event.seriesId === "planning") event.canMove = false;
  const { advice } = await app.view();
  const nap = advice.decisions[0].actions.find((action) => action.do === "nap");
  app.state.settings.naps = [nap.night];
  app.state.kept = { [nap.night]: nap.signature };
  await app.sync();
  const after = await app.view();
  // The night itself is settled. What's left is help for the day after.
  assert.deepEqual(sleepIds(after.advice), []);
  assert.equal(after.advice.decisions[0].title, "Make Wednesday easier", "the hardest day comes first");
  assert.ok(after.data.blocks.some((block) => block.type === "nap"));
  assert.ok(after.advice.around.some((item) => item.id.startsWith("nap:")));
  // Settled isn't the same as protected.
  assert.equal(after.advice.status.safe, false);
  assert.equal(after.advice.status.title, "4 of 5 nights are set");
});

test("an empty calendar still gets a plan", async () => {
  const app = start();
  app.state.sample.events = [];
  const { advice } = await app.view();
  assert.match(advice.status.detail, /^Every night has at least 7 hours free/);
  assert.equal(advice.decisions[0].actions[0].do, "protect");
});

test("a night moved by hand stays put until a meeting lands in it", async () => {
  const app = start();
  await app.move((await app.view()).advice.decisions[0].actions[0]);
  const blockOf = (data, type) => data.blocks.find((b) => b.nightDate === TUESDAY && b.type === type);
  const from = wallTime(TUESDAY, 26 * 60, ZONE);
  const own = { start: from, end: from + 7 * HOUR };
  app.state.placed = { [`${TUESDAY}:sleep`]: own };
  app.state.dismissed = { "invite:invite": true };
  await app.sync();

  let { data, advice } = await app.view();
  assert.deepEqual(sleepIds(advice), []);
  assert.equal(advice.status.safe, true);
  assert.equal(blockOf(data, "sleep").start, own.start);
  assert.equal(blockOf(data, "sleep").end, own.end);
  assert.equal(blockOf(data, "wind-down").start, own.start - HOUR / 2);

  await app.source.saveEvent({ title: "Clash", times: { start: from + HOUR, end: from + 2 * HOUR } });
  ({ advice } = await app.view());
  assert.deepEqual(sleepIds(advice), [`clash:${TUESDAY}`]);
  assert.equal(advice.decisions[0].detail, "Clash is 3am to 4am, and sleep is 2am to 9am.");
  // The meeting stays either way. Sleep moves out of its way, whole or in two parts.
  assert.deepEqual(advice.decisions[0].actions.map((action) => action.do), ["move", "split", "keep"]);
  delete app.state.placed[`${TUESDAY}:sleep`];
  await app.sync();
  ({ data, advice } = await app.view());
  // What is left is too short here, so that is raised next.
  assert.deepEqual(sleepIds(advice), [`short:${TUESDAY}`]);
  assert.ok(blockOf(data, "sleep").start >= from + 2 * HOUR || blockOf(data, "sleep").end <= from + HOUR);
});

test("a night the user cut to 3 hours is never called protected", async () => {
  const app = start();
  app.state.sample.events = [];
  app.state.window = 23 * 60;
  const from = wallTime(TUESDAY, 25 * 60, ZONE);
  app.state.placed = { [`${TUESDAY}:sleep`]: { start: from, end: from + 3 * HOUR } };
  await app.sync();
  const { advice } = await app.view();
  assert.equal(advice.status.title, "4 of 5 nights are set");
  assert.equal(advice.decisions[0].title, "Tuesday night is only 3 hours");
  assert.equal(advice.decisions[0].actions[0].do, "release");
});

test("a night counts as protected only once it is in the calendar", async () => {
  const app = start();
  app.state.sample.events = [];
  app.state.window = 23 * 60;
  assert.equal((await app.view()).advice.status.title, "0 of 5 nights are set");
  await app.sync();
  assert.equal((await app.view()).advice.status.safe, true);
  // A day later there is one new night, and nothing else has changed.
  app.state.sample.now += 24 * HOUR;
  const { advice } = await app.view();
  assert.equal(advice.status.title, "4 of 5 nights are set");
  assert.equal(advice.decisions[0].title, "Add Friday night to your calendar");
  assert.equal(advice.decisions[0].actions[0].window, undefined);
});

test("every night is only promised when every night fits", async () => {
  const app = start();
  const { events } = app.state.sample;
  const early = { ...events[0], id: "early", seriesId: null, title: "Early call", canMove: false, others: [{ email: "alex@newyork-client.example", name: "Alex" }] };
  events.push({ ...early, start: wallTime(TUESDAY, 30 * 60, ZONE), end: wallTime(TUESDAY, 31 * 60, ZONE) });
  const { title, detail } = (await app.view()).advice.decisions[0];
  assert.match(title, /on 4 of 5 nights$/);
  assert.equal(detail, "Meetings get in the way on Tuesday (6 hours).");
});

test("a moved to-do list and nap keep their times, and blocks stay near their night", async () => {
  const app = start({ naps: [TUESDAY] });
  await app.move((await app.view()).advice.decisions[0].actions[0]);
  const at = (minutes, length) => ({ start: wallTime(TUESDAY, minutes, ZONE), end: wallTime(TUESDAY, minutes + length, ZONE) });
  app.state.placed = { [`${TUESDAY}:sleep`]: at(1500, 300), [`${TUESDAY}:wind-down`]: at(1200, 5), [`${TUESDAY}:nap`]: at(1440 + 900, 20) };
  await app.sync();
  const { data } = await app.view();
  for (const type of ["sleep", "wind-down", "nap"]) {
    const block = data.blocks.find((b) => b.nightDate === TUESDAY && b.type === type);
    assert.deepEqual({ start: block.start, end: block.end }, app.state.placed[`${TUESDAY}:${type}`]);
  }

  const problem = (type, times, now = data.now) => placementProblem({ type, nightDate: TUESDAY }, times, now, ZONE);
  assert.equal(problem("sleep", at(1500, 300)), null);
  assert.match(problem("sleep", at(1500 + 1440, 300)), /same night/);
  assert.match(problem("nap", at(900, 20)), /same day/);
  assert.match(problem("sleep", at(1500, 300), at(1500, 0).start), /passed/);
});

test("protecting one night leaves the others to be offered", async () => {
  const app = start();
  const { advice } = await app.view();
  app.state.window = advice.decisions[0].actions[0].window;
  app.state.only = [TUESDAY];
  const later = (await app.view()).advice;
  const offer = later.decisions.find((decision) => decision.id === "start");
  assert.equal(offer.title, "Sleep 1am to 9am on 4 more nights");
  assert.equal(offer.actions[0].window, app.state.window);
  assert.equal(later.nights.length, 5);
});

test("after midnight, tonight is still the night that began yesterday", async () => {
  const app = start();
  const { data } = await app.view();
  const now = wallTime(TUESDAY, 60, ZONE);
  assert.equal(advise({ state: app.state, data: { ...data, now } }).nights[0].key, "2026-12-28");
});

test("the preview shows what moves, where to, and the sleep that follows", async () => {
  const app = start();
  const { data } = await app.view();
  const { preview } = advise({ state: app.state, data }).decisions[0];
  const at = (minutes) => wallTime(TUESDAY, minutes, ZONE);
  assert.equal(preview.fix.length, 5);
  const move = preview.moves.find((item) => item.id === `planning-${TUESDAY}`);
  assert.equal(move.from.start, at(8 * 60));
  assert.equal(move.start, at(10 * 60));
  assert.deepEqual(preview.sleep[1], { key: "2026-12-28", start: at(60), end: at(9 * 60) });
});

test("previewed sleep is what gets saved, and a settled week has no preview", async () => {
  const app = start();
  let { advice } = await app.view();
  const expected = advice.decisions[0].preview.sleep;
  await app.move(advice.decisions[0].actions[0]);
  let { data } = await app.view();
  const saved = data.blocks.filter((b) => b.type === "sleep").map((b) => ({ key: b.nightDate, start: b.start, end: b.end }));
  assert.deepEqual(saved, expected);
  ({ data, advice } = await app.view());
  assert.deepEqual(advice.decisions[0].preview.fix, ["invite"]);
  app.state.dismissed = { "invite:invite": true };
  const settled = (await app.view()).advice;
  assert.deepEqual(sleepIds(settled), []);
  assert.ok(settled.decisions.every((one) => one.preview === undefined));
});

test("a short night comes first: protect tonight and ask to move the late call", async () => {
  const app = start();
  let { data } = await app.view();
  const today = tonight(data.now, ZONE);
  const monday = wallTime(today, 23 * 60, ZONE);
  const call = { ...data.events.find((e) => e.seriesId === "client"), id: "late", title: "Late call", start: monday, end: monday + HOUR };
  app.state.checkIn = { date: today, hours: 4.5 };
  const advice = advise({ state: app.state, data: { ...data, events: [...data.events, call] } });

  const [first] = advice.decisions;
  assert.equal(first.id, "checkin");
  // It says when to sleep, and names the same time everywhere.
  const planned = first.preview.sleep[0];
  const times = `${clockLabel(minuteOfDay(planned.start, ZONE))} to ${clockLabel(minuteOfDay(planned.end, ZONE))}`;
  assert.equal(first.title, `Sleep ${times} tonight`);
  assert.equal(first.actions[0].label, `Save ${times}`);
  assert.equal(advice.tonight.start, planned.start);
  assert.match(first.detail, /^You slept 4\.5 hours last night\./);
  assert.match(first.changes[1], /after 8pm/);
  // The late call is still there after saving, so saving alone doesn't settle it.
  assert.equal(first.actions[0].key, undefined);
  assert.equal(advise({ state: app.state, data }).decisions[0].actions[0].key, `checkin:${today}`);
  assert.deepEqual(first.actions.map((a) => a.do), ["tonight", "copy", "dismiss"]);
  assert.match(first.actions[1].text, /Late call/);
  assert.doesNotMatch(first.actions[1].text, /sleep|slept/i, "the client is told nothing about sleep");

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

test("tonight follows the suggested bedtime until a plan is saved, then the plan", async () => {
  const app = start();
  let { advice } = await app.view();
  const at = (step) => clockLabel(minuteOfDay(advice.tonight.steps.find((one) => one.id === step).at, ZONE));
  assert.equal(advice.tonight.suggested, true);
  assert.equal(advice.tonight.start, advice.decisions[0].preview.sleep[0].start);
  // It's 5pm, and nine hours before 1am has passed.
  assert.equal(advice.tonight.steps[0].label, "No more coffee today");
  assert.deepEqual(["coffee", "calls", "list", "sleep", "wake"].map(at), ["4pm", "12am", "12:30am", "1am", "9am"]);

  await app.move(advice.decisions[0].actions[0]);
  ({ advice } = await app.view());
  assert.equal(advice.tonight.suggested, false);
  assert.equal(advice.tonight.state, "protected");
  assert.equal(at("sleep"), "1am");

  // Once the night is under way, only waking up is left.
  app.state.sample.now = wallTime(advice.nights[0].key, 26 * 60, ZONE);
  ({ advice } = await app.view());
  assert.deepEqual(advice.tonight.steps.map((step) => step.id), ["wake"]);
});

test("a new bedtime stays in its own night, on either side of midnight", () => {
  const at = (minutes) => wallTime(TUESDAY, minutes, ZONE);
  const times = (type, start, end) => clockTimes({ type, nightDate: TUESDAY }, start * 60, end * 60, ZONE);
  assert.deepEqual(times("sleep", 23.5, 7.5), { start: at(23.5 * 60), end: at(31.5 * 60) });
  assert.deepEqual(times("sleep", 1, 9), { start: at(25 * 60), end: at(33 * 60) });
  assert.deepEqual(times("sleep", 21, 23), { start: at(21 * 60), end: at(23 * 60) });
  assert.deepEqual(times("nap", 14, 14.5), { start: at(38 * 60), end: at(38.5 * 60) });
});

test("the morning question never offers to save a time that is already there", async () => {
  const app = start();
  let { advice, data } = await app.view();
  await app.move(advice.decisions[0].actions[0]);
  await app.source.accept("invite");
  await app.sync();

  ({ data } = await app.view());
  const now = wallTime(TUESDAY, 12 * 60, ZONE);
  app.state.checkIn = { date: TUESDAY, hours: 4 };
  const [first, ...rest] = advise({ state: app.state, data: { ...data, now } }).decisions;
  assert.equal(first.id, "checkin");
  assert.equal(first.title, "Tonight is only 5.5 hours");
  assert.ok(!first.actions.some((action) => action.do === "tonight"));
  assert.equal(first.actions[0].label, "Move Morning planning to 12:30pm");
  assert.ok(!rest.some((decision) => decision.id === `short:${TUESDAY}`));
});

test("after a short night, a time set by hand can be swapped for a longer one", async () => {
  const app = start();
  const { advice } = await app.view();
  await app.move(advice.decisions[0].actions[0]);
  app.state.placed = { [`${TUESDAY}:sleep`]: { start: wallTime(TUESDAY, 26 * 60, ZONE), end: wallTime(TUESDAY, 31 * 60, ZONE) } };
  await app.sync();
  const { data } = await app.view();
  app.state.checkIn = { date: TUESDAY, hours: 4 };
  const [first] = advise({ state: app.state, data: { ...data, now: wallTime(TUESDAY, 12 * 60, ZONE) } }).decisions;
  assert.equal(first.actions[0].do, "tonight");
  assert.equal(first.actions[0].label, "Save 1am to 9am");
});
