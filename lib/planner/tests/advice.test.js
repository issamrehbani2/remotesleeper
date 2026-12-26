import test from "node:test";
import assert from "node:assert/strict";
import { advise } from "../advice.js";
import { sampleSource } from "../sample.js";
import { HOUR, nightKeys, wallTime } from "../time.js";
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

test("the whole story plays out one card at a time", async () => {
  const app = start();
  let { advice } = await app.view();
  assert.equal(advice.id, "start");
  assert.equal(advice.title, "Your nights keep moving");
  assert.match(advice.body, /1am to 9am every night\. It works if your 8am Team standup moves to 10am\./);
  await app.move(advice.actions[0]);

  ({ advice } = await app.view());
  assert.equal(advice.id, "invite");
  assert.match(advice.body, /5\.5 hours/);
  await app.source.accept(advice.actions[0].event);

  ({ advice } = await app.view());
  assert.equal(advice.title, "That leaves 5.5 hours");
  assert.equal(advice.detail, "Tuesday night: Important client call ends at 2:30am, and Team standup starts at 10am.");
  assert.equal(advice.actions[0].label, "Move Team standup to 12:30pm");
  await app.move(advice.actions[0]);

  ({ advice } = await app.view());
  assert.equal(advice.title, "Every night is protected");
  assert.equal(advice.detail, "Tuesday night moves to 3:30am to 11:30am.");
});

test("a meeting with other people is never moved for the user", async () => {
  const app = start();
  for (const item of app.state.sample.events) item.canMove = false;
  const { advice } = await app.view();
  assert.ok(!advice.actions.some((action) => action.do === "move"));
  assert.match(advice.actions.find((a) => a.do === "copy").text, /^Hi Sam, could we move "Team standup" on Monday, .* from 8am to 10am \(Bangkok time\)\?/);
});

test("keeping a short night with a nap silences the card and adds the nap", async () => {
  const app = start();
  await app.move((await app.view()).advice.actions[0]);
  await app.source.accept("invite");
  const { advice } = await app.view();
  const nap = advice.actions.find((action) => action.do === "nap");
  app.state.settings.naps = [nap.night];
  app.state.kept = { [nap.night]: nap.signature };
  await app.sync();
  const after = await app.view();
  assert.equal(after.advice.id, "good");
  assert.ok(after.data.blocks.some((block) => block.type === "nap"));
});

test("an empty calendar still gets a plan", async () => {
  const app = start();
  app.state.sample.events = [];
  const { advice } = await app.view();
  assert.equal(advice.title, "Your sleep fits this week");
  assert.equal(advice.actions[0].do, "protect");
});

test("a night moved by hand stays put until a meeting lands in it", async () => {
  const app = start();
  await app.move((await app.view()).advice.actions[0]);
  const blockOf = (data, type) => data.blocks.find((b) => b.nightDate === TUESDAY && b.type === type);
  const from = wallTime(TUESDAY, 26 * 60, ZONE);
  const own = { start: from, end: from + 6 * HOUR };
  app.state.placed = { [`${TUESDAY}:sleep`]: own };
  app.state.dismissed = { "invite:invite": true };
  await app.sync();

  let { data, advice } = await app.view();
  assert.equal(advice.id, "good");
  assert.equal(blockOf(data, "sleep").start, own.start);
  assert.equal(blockOf(data, "sleep").end, own.end);
  assert.equal(blockOf(data, "wind-down").start, own.start - HOUR / 2);

  await app.source.saveEvent({ title: "Clash", times: { start: from + HOUR, end: from + 2 * HOUR } });
  ({ advice } = await app.view());
  assert.equal(advice.id, "clash");
  assert.match(advice.detail, /^Tuesday night: Clash is 3am to 4am, and you moved sleep to 2am to 8am\.$/);
  app.state.dismissed[advice.actions[1].key] = true;
  assert.equal((await app.view()).advice.id, "good");
});

test("a moved to-do list and nap keep their times, and blocks stay near their night", async () => {
  const app = start({ naps: [TUESDAY] });
  await app.move((await app.view()).advice.actions[0]);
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
