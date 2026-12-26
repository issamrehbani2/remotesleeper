import test from "node:test";
import assert from "node:assert/strict";
import { betterTimes, overlap } from "../better.js";
import { findFix, kindOf, measure } from "../fix.js";
import { savedPlan } from "../follow.js";
import { planNight } from "../plan.js";
import { DAY, HOUR, MINUTE, minuteOfDay, wallTime } from "../time.js";
import { REAL_NOW, TUESDAY, ZONE, event, settings, wall } from "./helpers.js";

const WEDNESDAY = "2026-12-30";
const GUEST = [{ email: "alex@client.example", name: "Alex" }];
const NEW_YORK = "America/New_York";
const task = (title, from, length, day = WEDNESDAY) => ({ seriesId: null, ...event(title, day, from, length) });
const meeting = (title, from, length, day = WEDNESDAY) => ({ ...task(title, from, length, day), canMove: false, others: GUEST, zone: NEW_YORK });
const activity = (type, from, length, day = WEDNESDAY) => ({ ...task(type, from, length, day), activity: type });
// 11 PM to 7 AM.
function setup(events = [], activities = [], { saved = false, now = REAL_NOW, ...changes } = {}) {
  const state = { settings: settings({ usualEnd: "07:00", ...changes }), window: null };
  const data = { now, nights: 7, events, activities, blocks: [], history: [], busy: [...events, ...activities.map((item) => ({ ...item, ours: true }))] };
  if (saved) {
    state.window = 1380;
    data.blocks = savedPlan(state, data);
  }
  return { state, data };
}
const line = (fix) => fix.moves.map((move) => `${move.title} ${wall(move.start)}`);
const sleep = (fix) => fix.pieces.map((piece) => `${wall(piece.start).slice(4)}-${wall(piece.end).slice(4)}`);
const score = (fix) => [fix.before.minutes, fix.after.minutes, fix.before.clashes, fix.after.clashes];

test("events are sorted into fixed, flexible and ours", () => {
  assert.equal(kindOf(meeting("Lunch", 12, 60)), "fixed");
  assert.equal(kindOf({ ...task("Lunch", 12, 60), place: true }), "fixed");
  for (const title of ["Client catch-up", "Call mom", "Team meeting", "Weekly SYNC", "Design review", "Calls"]) assert.equal(kindOf(task(title, 12, 60)), "fixed", title);
  for (const title of ["Write report", "Recall notes", "Laundry", "Preview slides"]) assert.equal(kindOf(task(title, 12, 60)), "flexible", title);
  assert.equal(kindOf(activity("gym", 12, 60)), "ours");
});

test("the user can change their own events, but never one with guests", () => {
  assert.equal(kindOf(task("Call mom", 12, 60), { "Call mom": "movable" }), "flexible");
  assert.equal(kindOf(task("Laundry", 12, 60), { Laundry: "fixed" }), "fixed");
  assert.equal(kindOf(meeting("Lunch", 12, 60), { Lunch: "movable" }), "fixed");
});

test("a day without problems needs no fix", () => {
  assert.equal(findFix(setup()), null);
  assert.equal(findFix(setup([meeting("Client call", 14, 60), task("Laundry", 16, 60)], [activity("gym", 17, 45)])), null);
});

test("a) an activity in the usual sleep moves into the day, and never cuts sleep", () => {
  const input = setup([], [activity("gym", 2, 45)], { saved: true });
  assert.equal(measure(input, TUESDAY).minutes, 480);
  const fix = findFix(input);
  assert.deepEqual(line(fix), ["gym Wed 08:00"]);
  assert.deepEqual(score(fix), [480, 480, 1, 0]);
});

test("b) the user's own task moves out of the sleep, and the sleep is whole again", () => {
  const fix = findFix(setup([task("Write report", 1, 300)]));
  assert.deepEqual(line(fix), ["Write report Wed 08:00"]);
  assert.deepEqual(sleep(fix), ["23:00-07:00"]);
  assert.equal(fix.after.minutes, 480);
  assert.ok(fix.before.minutes < 200);
  assert.deepEqual([fix.before.clashes, fix.after.clashes], [1, 0]);
});

test("c) after a client call, sleep goes on later, and tasks and activities make room", () => {
  const fix = findFix(setup([meeting("Client call", 1, 60), task("Plan the day", 8, 30)], [activity("coffee", 7.5, 15)]));
  assert.deepEqual(sleep(fix), ["23:00-00:45", "02:30-08:45"]);
  assert.deepEqual(line(fix).sort(), ["Plan the day Wed 09:15", "coffee Wed 09:45"]);
  assert.deepEqual(fix.moves.some((move) => move.id === "Client call"), false);
  assert.equal(fix.after.minutes, 480);
  assert.equal(fix.ask, null);
});

test("d) when the morning is taken by meetings, sleep starts earlier", () => {
  const fix = findFix(setup([meeting("Client call", 1, 60), meeting("Standup", 7.25, 240)]));
  assert.deepEqual(sleep(fix), ["21:15-00:45", "02:30-07:00"]);
  assert.equal(fix.after.minutes, 480);
});

test("e) and when the evening is taken too, the next free gap is used", () => {
  const fix = findFix(setup([meeting("Dinner", 21, 120, TUESDAY), meeting("Client call", 1, 60), meeting("Standup", 7.25, 60)]));
  assert.deepEqual(sleep(fix), ["23:00-00:45", "02:30-07:00", "08:45-10:30"]);
  assert.equal(fix.after.minutes, 480);
});

test("an earlier bedtime goes back by itself once it isn't needed", () => {
  const events = [meeting("Client call", 1, 60), meeting("Standup", 7.25, 240)];
  const input = setup(events);
  const { placed } = findFix(input);
  assert.equal(planNight(TUESDAY, events, input.state.settings, placed).hours, 8);
  assert.equal(wall(planNight(TUESDAY, [], input.state.settings, placed).start), "Tue 23:00");
});

test("overlapping events: only the one that may move moves", () => {
  const fix = findFix(setup([meeting("Client call", 14, 60), task("Laundry", 14.5, 60)]));
  assert.deepEqual(line(fix), ["Laundry Wed 15:00"]);
  assert.deepEqual(score(fix).slice(2), [1, 0]);
});

test("a full day sends it to the next day", () => {
  const fix = findFix(setup([meeting("Workshop", 8, 13 * 60), task("Laundry", 14.5, 60)]));
  assert.deepEqual(line(fix), ["Laundry Thu 14:30"]);
});

test("two client meetings at once: two better times for both zones, and a polite message", () => {
  const input = setup([meeting("Kickoff", 20, 60), meeting("Demo", 20.5, 60)]);
  const fix = findFix(input);
  assert.equal(fix.better, false);
  assert.deepEqual(fix.moves, []);
  assert.equal(fix.ask.times.length, 2);
  for (const time of fix.ask.times) {
    for (const [zone, first, last] of [[ZONE, 8, 21], [NEW_YORK, 8, 20]]) {
      assert.ok(minuteOfDay(time.start, zone) >= first * 60 && minuteOfDay(time.start, zone) + 60 <= last * 60);
    }
    assert.ok(!input.data.events.some((other) => other.id !== fix.ask.id && overlap(other, time)));
  }
  assert.match(fix.ask.text, /^Hi Alex,\n\nCould we move "Demo" from .* Bangkok \(.* New York\)\?/);
  assert.equal(fix.ask.text.match(/^- .*Bangkok.*New York/gm).length, 2);
  assert.doesNotMatch(fix.ask.text, /sleep|night|tired|bed|rest\b/i);
});

test("a meeting that costs sleep nobody can give back is asked about", () => {
  const events = [meeting("Dinner", 20, 180, TUESDAY), meeting("Client call", 1, 60), meeting("Trip", 7.25, 12 * 60)];
  const fix = findFix(setup(events, [], { saved: true }));
  assert.equal(fix.ask.title, "Client call");
  assert.ok(fix.after.minutes < fix.goal);
});

test("a chosen time zone counts for the times", () => {
  const input = setup([{ ...meeting("Kickoff", 15, 60), zone: null }]);
  input.state.zones = { Kickoff: "Europe/London" };
  for (const time of betterTimes(input.data.events[0], input)) assert.ok(minuteOfDay(time.start, "Europe/London") >= 8 * 60);
});

test("a night set too short by hand goes back to the usual sleep", () => {
  const input = setup([], []);
  input.state.placed = { [`${TUESDAY}:sleep`]: { start: wallTime(WEDNESDAY, 60, ZONE), end: wallTime(WEDNESDAY, 240, ZONE) } };
  assert.deepEqual(sleep(findFix(input)), ["23:00-07:00"]);
  input.state.placed = { [`${TUESDAY}:sleep`]: { start: wallTime(WEDNESDAY, 60, ZONE), end: wallTime(WEDNESDAY, 480, ZONE) } };
  assert.equal(findFix(input), null);
});

test("in thousands of random weeks, a fix is always better, real and leaves meetings alone", () => {
  let seed = 11;
  const random = (max) => (seed = (seed * 16807) % 2147483647) % max;
  const seen = { fixes: 0, asks: 0, shifts: 0, days: 0 };
  for (let round = 0; round < 500; round += 1) {
    const events = Array.from({ length: random(9) }, (_, index) => {
      const make = random(2) ? meeting : task;
      return { ...make(`${make === task ? "Task" : "Client"} ${index}`, random(192) / 4, 15 * (1 + random(10)), TUESDAY), id: `e${index}` };
    });
    const activities = Array.from({ length: random(3) }, (_, index) => ({ ...activity(["gym", "walk", "coffee"][index], random(192) / 4, 30, TUESDAY), id: `a${index}` }));
    let input = setup(events, activities, { saved: random(2) === 1, now: REAL_NOW + random(4 * 24) * HOUR });
    for (let day = 0; day < 12; day += 1) {
      const { state, data } = input;
      const fix = findFix(input);
      if (fix?.ask) {
        seen.asks += 1;
        assert.doesNotMatch(fix.ask.text, /sleep/i);
        assert.ok(fix.ask.times.length >= 1);
      }
      if (!fix?.better) break;
      seen.fixes += 1;
      const [minutes, then, clashes, left] = score(fix);
      assert.ok(then >= minutes && left <= clashes && (then > minutes || left < clashes));
      const all = [...data.events, ...data.activities];
      for (const move of fix.moves) {
        const item = all.find((one) => one.id === move.id);
        assert.notEqual(kindOf(item), "fixed");
        assert.equal(move.end - move.start, item.end - item.start);
        assert.ok(move.start > data.now);
        assert.ok(minuteOfDay(move.start, ZONE) >= 480 && minuteOfDay(move.end, ZONE) <= 1260);
        assert.ok(move.start - item.start < 2 * DAY);
      }
      const to = new Map(fix.moves.map((move) => [move.id, move]));
      const apply = (item) => ({ ...item, ...(to.has(item.id) && { start: to.get(item.id).start, end: to.get(item.id).end }) });
      const next = { ...state, placed: fix.placed, ...(fix.save && { window: fix.window, only: state.window === null ? [fix.key] : state.only && [...state.only, fix.key] }) };
      const moved = { ...data, events: data.events.map(apply), activities: data.activities.map(apply) };
      moved.busy = [...moved.events, ...moved.activities.map((item) => ({ ...item, ours: true }))];
      for (const move of fix.moves) for (const item of [...moved.events, ...moved.activities]) assert.ok(item.id === move.id || !overlap(item, move), "moved onto something");
      moved.blocks = savedPlan(next, moved);
      input = { state: next, data: moved };
      // What the card promised is what the calendar has now.
      const real = measure(input, fix.key);
      assert.deepEqual([real.minutes, real.clashes], [then, left]);
      for (const piece of fix.pieces) for (const move of fix.moves) assert.ok(!overlap(piece, move));
      for (const piece of fix.pieces) assert.ok(!moved.events.some((item) => overlap(item, { start: piece.start - 14 * MINUTE, end: piece.end }) && item.start >= piece.start), "sleep runs into an event");
      if (fix.placed[`${fix.key}:sleep`]) seen.shifts += 1;
      assert.ok(day < 11, "never finishes");
      seen.days += 1;
    }
  }
  assert.ok(seen.fixes > 500 && seen.asks > 20 && seen.shifts > 5, JSON.stringify(seen));
});
