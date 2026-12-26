import test from "node:test";
import assert from "node:assert/strict";
import { advise } from "../advice.js";
import { sampleSource } from "../sample.js";
import { HOUR, nightKeys, tonight, wallTime } from "../time.js";
import { desiredBlocks, placementProblem, planWeek } from "../plan.js";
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
const invited = `invite:invite`;

test("the whole story, from no plan to a settled week", async () => {
  const app = start();
  let { advice } = await app.view();
  assert.deepEqual(ids(advice), ["start"]);
  assert.equal(advice.status.title, "Your sleep isn't protected yet");
  assert.match(advice.decisions[0].detail, /1am to 9am every night\. It works if your 8am Morning planning moves to 10am\./);
  await app.move(advice.decisions[0].actions[0]);

  ({ advice } = await app.view());
  assert.equal(advice.status.title, "All 5 nights protected");
  assert.deepEqual(ids(advice), [invited]);
  assert.match(advice.decisions[0].body, /5\.5 hours/);
  await app.source.accept(advice.decisions[0].actions.find((action) => action.do === "accept").event);

  ({ advice } = await app.view());
  const [short] = advice.decisions;
  assert.equal(advice.status.title, "4 of 5 nights protected");
  assert.equal(advice.status.detail, "Tuesday is short.");
  assert.equal(short.title, "Tuesday night has 5.5 hours");
  assert.equal(short.detail, "Important client call ends at 2:30am, and Morning planning starts at 10am.");
  assert.equal(short.body, "Moving Morning planning to 12:30pm gives you 8 hours.");
  await app.move(short.actions[0]);

  ({ advice } = await app.view());
  assert.equal(advice.status.title, "All 5 nights protected");
  assert.equal(advice.status.detail, "Sleep is 1am to 9am, except Tuesday.");
  assert.deepEqual(advice.decisions, []);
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
  await app.source.accept("invite");
  const { advice } = await app.view();
  const nap = advice.decisions[0].actions.find((action) => action.do === "nap");
  app.state.settings.naps = [nap.night];
  app.state.kept = { [nap.night]: nap.signature };
  await app.sync();
  const after = await app.view();
  assert.deepEqual(after.advice.decisions, []);
  assert.ok(after.data.blocks.some((block) => block.type === "nap"));
  assert.ok(after.advice.around.some((item) => item.id.startsWith("nap:")));
  // Settled isn't the same as protected.
  assert.equal(after.advice.status.safe, false);
  assert.equal(after.advice.status.title, "4 of 5 nights protected");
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
  assert.deepEqual(advice.decisions, []);
  assert.equal(advice.status.safe, true);
  assert.equal(blockOf(data, "sleep").start, own.start);
  assert.equal(blockOf(data, "sleep").end, own.end);
  assert.equal(blockOf(data, "wind-down").start, own.start - HOUR / 2);

  await app.source.saveEvent({ title: "Clash", times: { start: from + HOUR, end: from + 2 * HOUR } });
  ({ advice } = await app.view());
  assert.deepEqual(ids(advice), [`clash:${TUESDAY}`]);
  assert.equal(advice.decisions[0].detail, "Clash is 3am to 4am, and you moved sleep to 2am to 9am.");
  app.state.dismissed[advice.decisions[0].actions[1].key] = true;
  ({ advice } = await app.view());
  assert.deepEqual(advice.decisions, []);
  assert.equal(advice.status.detail, "Tuesday has a meeting during sleep.");
});

test("a night the user cut to 3 hours is never called protected", async () => {
  const app = start();
  app.state.sample.events = [];
  app.state.window = 23 * 60;
  const from = wallTime(TUESDAY, 25 * 60, ZONE);
  app.state.placed = { [`${TUESDAY}:sleep`]: { start: from, end: from + 3 * HOUR } };
  await app.sync();
  const { advice } = await app.view();
  assert.equal(advice.status.title, "4 of 5 nights protected");
  assert.equal(advice.decisions[0].title, "Tuesday night has 3 hours");
  assert.equal(advice.decisions[0].actions[0].do, "release");
});

test("a night counts as protected only once it is in the calendar", async () => {
  const app = start();
  app.state.sample.events = [];
  app.state.window = 23 * 60;
  assert.equal((await app.view()).advice.status.title, "0 of 5 nights protected");
  await app.sync();
  assert.equal((await app.view()).advice.status.safe, true);
  // A day later there is one new night, and nothing else has changed.
  app.state.sample.now += 24 * HOUR;
  const { advice } = await app.view();
  assert.equal(advice.status.title, "4 of 5 nights protected");
  assert.equal(advice.decisions[0].title, "Add Friday night to your calendar");
  assert.equal(advice.decisions[0].actions[0].window, undefined);
});

test("every night is only promised when every night fits", async () => {
  const app = start();
  const { events } = app.state.sample;
  const early = { ...events[0], id: "early", seriesId: null, title: "Early call", canMove: false, others: [{ email: "alex@newyork-client.example", name: "Alex" }] };
  events.push({ ...early, start: wallTime(TUESDAY, 30 * 60, ZONE), end: wallTime(TUESDAY, 31 * 60, ZONE) });
  const { detail } = (await app.view()).advice.decisions[0];
  assert.doesNotMatch(detail, /every night/);
  assert.match(detail, /on 4 of 5 nights\. Meetings get in the way on Tuesday \(6 hours\)\./);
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
  assert.equal(offer.title, "Protect 4 more nights");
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
  assert.deepEqual((await app.view()).advice.decisions, []);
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
  assert.equal(first.title, "You slept 4.5 hours");
  assert.match(first.detail, /after 8pm/);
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
