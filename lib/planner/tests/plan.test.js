import test from "node:test";
import assert from "node:assert/strict";
import { blockChanges, blocksDiffer, desiredBlocks, lengthLabel, nightSummary, planNight, sleepLength } from "../plan.js";
import { HOUR, wallTime } from "../time.js";
import { TUESDAY, ZONE, event, settings, wall } from "./helpers.js";

const WEDNESDAY = "2026-12-30";
// 11 PM to 9 AM.
const usual = (changes) => settings({ usualEnd: "09:00", ...changes });
const night = (events = [], changes, placed) => planNight(TUESDAY, events, usual(changes), placed);
const times = (plan, zone) => plan.pieces.map((piece) => `${wall(piece.start, zone).slice(4)}-${wall(piece.end, zone).slice(4)}`);
const morning = (title, from, length, extra) => event(title, WEDNESDAY, from, length, extra);
const evening = (title, from, length) => event(title, TUESDAY, from, length);

test("no meetings: 11 PM to 9 AM, 10h", () => {
  assert.deepEqual(times(night()), ["23:00-09:00"]);
  assert.equal(night().hours, 10);
  assert.equal(nightSummary(night(), ZONE), null);
});

test("a 6:00 AM meeting: 11 PM to 5:45 AM and 7:00 to 10:15 AM, 10h", () => {
  const plan = night([morning("Early", 6, 30)]);
  assert.deepEqual(times(plan), ["23:00-05:45", "07:00-10:15"]);
  assert.equal(plan.hours, 10);
  assert.equal(nightSummary(plan, ZONE), "Your 6 AM meeting cost 1h 15m. Sleep until 10:15 AM to get it back. Total: 10h.");
});

test("a 1:00 AM call: 11 PM to 12:45 AM and 2:15 to 10:30 AM, 10h", () => {
  const plan = night([morning("Call", 1, 45)]);
  assert.deepEqual(times(plan), ["23:00-00:45", "02:15-10:30"]);
  assert.equal(plan.hours, 10);
});

test("an 11:00 PM call: 12:00 to 10:00 AM, 10h", () => {
  const plan = night([evening("Call", 23, 30)]);
  assert.deepEqual(times(plan), ["00:00-10:00"]);
  assert.equal(plan.hours, 10);
});

test("a meeting that moves to 2 PM leaves the usual sleep", () => {
  assert.deepEqual(times(night([morning("Early", 14, 30)])), ["23:00-09:00"]);
});

test("several meetings in one night all count", () => {
  const plan = night([morning("Early", 6, 30), morning("Call", 1, 45)]);
  assert.deepEqual(times(plan), ["23:00-00:45", "02:15-05:45", "07:00-11:45"]);
  assert.equal(plan.hours, 10);
  assert.equal(nightSummary(plan, ZONE), "Your 1 AM and 6 AM meetings cost 2h 45m. Sleep until 11:45 AM to get it back. Total: 10h.");
});

test("meetings that touch or overlap cut one hole", () => {
  assert.deepEqual(times(night([morning("A", 3, 60), morning("B", 3.5, 60), morning("C", 5, 30)])), ["23:00-02:45", "06:00-12:15"]);
});

test("when the next event blocks the morning, the rest goes in the next gap of an hour or more", () => {
  // 9:45 to 11:00 is awake, then 45 minutes of the lost 1h 15m are left.
  const plan = night([morning("Early", 6, 30), morning("Standup", 9.75, 30), morning("Gap too short", 11.5, 30)]);
  assert.deepEqual(times(plan), ["23:00-05:45", "07:00-09:30", "12:30-13:15"]);
  assert.equal(plan.hours, 10);
  assert.match(nightSummary(plan, ZONE), /Sleep until 9:30 AM, then 12:30 PM to 1:15 PM to get it back\. Total: 10h\./);
});

test("time that can't fit is shown as missing", () => {
  const plan = night([morning("Early", 6, 30), morning("Workshop", 9.25, 10 * 60)]);
  assert.deepEqual(times(plan), ["23:00-05:45", "07:00-09:00"]);
  assert.equal(plan.missing, 75);
  assert.equal(nightSummary(plan, ZONE), "Your 6 AM meeting cost 1h 15m. Sleep until 9 AM. Total: 8h 45m, 1h 15m missing.");
});

test("catching up ends 7 hours or more before the next sleep", () => {
  const free = (from) => night([morning("Early", 6, 30), morning("Long", 9.25, (from - 9.25) * 60)]);
  // Free from 2:30 PM, and 4 PM is the limit.
  assert.deepEqual(times(free(14)).at(-1), "14:30-15:45");
  assert.equal(free(15).missing, 75);
});

test("a piece under 45 minutes is skipped and goes to the end", () => {
  assert.deepEqual(times(night([evening("Call", 23.5, 30)])), ["00:30-10:30"]);
  assert.deepEqual(times(night([morning("A", 3, 30), morning("B", 4.5, 30)])), ["23:00-02:45", "05:30-11:45"]);
});

test("no night ever overlaps a meeting, holds a short piece, or sleeps too long", () => {
  let seed = 7;
  const random = (max) => (seed = (seed * 16807) % 2147483647) % max;
  for (let round = 0; round < 3000; round += 1) {
    const events = Array.from({ length: random(7) }, (_, index) => event(`E${index}`, TUESDAY, 20 + random(100) / 4, 15 * (1 + random(12))));
    const plan = night(events);
    const slept = plan.pieces.reduce((sum, piece) => sum + piece.end - piece.start, 0);
    assert.ok(slept <= 10 * HOUR && slept === plan.hours * HOUR);
    assert.equal(plan.missing, 600 - plan.hours * 60);
    for (const [index, piece] of plan.pieces.entries()) {
      assert.ok(piece.end - piece.start >= 45 * 60_000);
      assert.ok(!index || piece.start > plan.pieces[index - 1].end);
      assert.ok(piece.end <= wallTime(WEDNESDAY, 16 * 60, ZONE));
      assert.ok(!events.some((item) => item.start < piece.end && item.end > piece.start), JSON.stringify(times(plan)));
    }
  }
});

test("commitments cut like meetings, and a set wake-up time ends the sleep", () => {
  const plan = night([], { commitments: [{ type: "school", time: "07:00", days: [3] }] });
  assert.deepEqual(times(plan), ["23:00-06:45", "08:30-10:45"]);
  assert.match(nightSummary(plan, ZONE), /^Your 7 AM commitment cost/);
  const woken = night([], { commitments: [{ type: "wake", time: "07:00", days: [3] }] });
  assert.deepEqual(times(woken), ["23:00-07:00"]);
  assert.equal(woken.missing, 120);
});

test("a time set by hand replaces the usual sleep, and meetings cut into it too", () => {
  const own = { [`${TUESDAY}:sleep`]: { start: wallTime(WEDNESDAY, 60, ZONE), end: wallTime(WEDNESDAY, 540, ZONE) } };
  assert.deepEqual(times(night([], {}, own)), ["01:00-09:00"]);
  assert.deepEqual(times(night([morning("Early", 6, 30)], {}, own)), ["01:00-05:45", "07:00-10:15"]);
});

test("a night full of meetings gives zero hours, not a crash", () => {
  const plan = night([evening("All night", 20, 24 * 60)]);
  assert.equal(plan.hours, 0);
  assert.deepEqual(plan.pieces, []);
  assert.match(nightSummary(plan, ZONE), /10h missing/);
});

test("the length follows the usual times, also across midnight", () => {
  assert.equal(sleepLength(usual()), 600);
  assert.equal(sleepLength(settings({ usualStart: "02:00", usualEnd: "10:00" })), 480);
  assert.deepEqual(times(night([], { usualStart: "02:00", usualEnd: "10:00" })), ["02:00-10:00"]);
  assert.deepEqual([0, 45, 60, 75].map(lengthLabel), ["0m", "45m", "1h", "1h 15m"]);
});

test("clock changes keep the right number of hours", () => {
  const zone = "America/New_York";
  const plan = planNight("2027-03-13", [], usual({ zone }));
  assert.equal(wall(plan.start, zone), "Sat 23:00");
  assert.equal(plan.hours, 10);
});

// ---- what goes in the calendar

const early = morning("Early", 6, 30);
const NOW = wallTime(TUESDAY, 17 * 60, ZONE);
const blocks = (events, now = NOW) => desiredBlocks([night(events)], events, usual(), now).map((block, index) => ({ ...block, id: `b${index}` }));

test("blocks are called Sleep and Back to sleep, and there is never a nap", () => {
  const list = blocks([early]);
  assert.deepEqual(list.map((block) => block.title), ["Sleep", "Back to sleep", "Write tomorrow's to-do list"]);
  assert.ok(!list.some((block) => block.type === "nap"));
});

test("the same plan writes nothing, so our own changes can't start a loop", () => {
  assert.equal(blocksDiffer(blocks([early]), blocks([early]), NOW), false);
  assert.equal(blocksDiffer(blocks([]), blocks([early]), NOW), true);
});

test("a cancelled meeting stretches the first piece again and removes the second", () => {
  const { create, update, remove } = blockChanges(blocks([]), blocks([early]), NOW);
  assert.deepEqual(create, []);
  assert.deepEqual(update.map(({ id, block }) => [id, wall(block.end)]), [["b0", "Wed 09:00"]]);
  assert.deepEqual(remove.map((block) => block.title), ["Back to sleep"]);
});

test("old naps and doubles are cleaned up", () => {
  const saved = blocks([]);
  const nap = { ...saved[0], id: "nap", type: "nap" };
  const twin = { ...saved[0], id: "twin" };
  assert.deepEqual(blockChanges(blocks([]), [...saved, nap, twin], NOW).remove.map((block) => block.id).sort(), ["nap", "twin"]);
});

test("sleep that has started keeps its start, and only its end follows", () => {
  const now = wallTime(WEDNESDAY, 3 * 60, ZONE);
  const { create, update, remove } = blockChanges(blocks([early], now), blocks([]), now);
  assert.deepEqual(update.map(({ block }) => [wall(block.start), wall(block.end)]), [["Tue 23:00", "Wed 05:45"]]);
  assert.deepEqual(create.map((block) => wall(block.start)), ["Wed 07:00"]);
  assert.deepEqual(remove, []);
  assert.deepEqual(blockChanges(blocks([], now), [], now).create, []);
});
