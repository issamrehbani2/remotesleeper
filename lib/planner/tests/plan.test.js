import test from "node:test";
import assert from "node:assert/strict";
import { blocksDiffer, desiredBlocks, findWindow, moveSuggestion, napTime, planNight, planWeek, sleepLength, summarize } from "../plan.js";
import { nightKeys, wallTime } from "../time.js";
import { ZONE, TUESDAY, event, sample, settings, wall } from "./helpers.js";

const lateCall = event("Client", "2026-12-30", 1.5, 60);
const standup = (hour) => event("Standup", "2026-12-30", hour, 30);
const night = (events, changes) => planNight(TUESDAY, 25 * 60, events, settings(changes));

test("a late call with a 10am standup leaves 5.5 hours after the call", () => {
  const plan = night([lateCall, standup(10)]);
  assert.equal(wall(plan.start), "Wed 03:30");
  assert.equal(wall(plan.end), "Wed 09:00");
  assert.equal(plan.hours, 5.5);
  assert.equal(plan.before.event.title, "Client");
  assert.equal(plan.after.event.title, "Standup");
});

test("moving the standup to 12:30pm brings back 8 hours", () => {
  const move = moveSuggestion(night([lateCall, standup(10)]), [lateCall, standup(10)], settings());
  assert.equal(wall(move.start), "Wed 12:30");
  const plan = night([lateCall, standup(12.5)]);
  assert.equal(`${wall(plan.start)} ${wall(plan.end)}`, "Wed 03:30 Wed 11:30");
  assert.equal(plan.full, true);
  assert.equal(plan.moved, true);
});

test("a free morning moves the whole block after the call", () => {
  assert.equal(night([lateCall]).hours, 8);
});

test("a free night uses the chosen window exactly", () => {
  const plan = night([]);
  assert.equal(`${wall(plan.start)} ${wall(plan.end)}`, "Wed 01:00 Wed 09:00");
  assert.equal(plan.moved, false);
});

test("an early meeting moves bedtime earlier when there is room", () => {
  const plan = night([event("Early", "2026-12-30", 9, 30)]);
  assert.equal(`${wall(plan.start)} ${wall(plan.end)}`, "Wed 00:00 Wed 08:00");
});

test("a commitment is a hard wake-up time", () => {
  const plan = night([lateCall], { commitments: [{ type: "family", time: "07:00", days: [3] }] });
  assert.equal(wall(plan.end), "Wed 07:00");
  assert.equal(plan.hours, 3.5);
  assert.ok(plan.after.commitment);
});

test("a night full of meetings gives zero hours, not a crash", () => {
  const plan = night([event("All night", TUESDAY, 20, 20 * 60)]);
  assert.equal(plan.hours, 0);
});

test("sleep length never drops below 7 hours", () => {
  assert.equal(sleepLength(settings({ sleepHours: 5 })), 420);
  assert.equal(sleepLength(settings({ sleepHours: null })), 420);
  assert.equal(sleepLength(settings({ sleepHours: 9 })), 540);
});

test("the sample week goes from 6.8 hours and 3 short nights to 8 and none", () => {
  const data = sample();
  const events = data.events.filter((e) => e.status === "fixed");
  const keys = nightKeys(data.now, ZONE, 5);
  assert.deepEqual(keys, ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  const before = summarize(planWeek(keys, 23 * 60, events, settings()));
  assert.equal(before.average.toFixed(1), "6.8");
  assert.equal(before.short, 3);

  const target = findWindow(keys, events, settings());
  assert.equal(target, 25 * 60);
  const moved = events.map((e) => (e.title === "Morning planning" ? { ...e, start: e.start + 7_200_000, end: e.end + 7_200_000 } : e));
  assert.deepEqual(summarize(planWeek(keys, target, moved, settings())), { average: 8, short: 0 });
});

test("the window follows who is important", () => {
  const data = sample();
  const events = data.events.filter((e) => e.status === "fixed");
  const keys = nightKeys(data.now, ZONE, 5);
  const team = findWindow(keys, events, settings({ important: ["sam@team.example"] }));
  assert.ok(team + 480 <= 24 * 60 + 7 * 60, "sleep must end an hour before the 8am standup");
});

test("a nap lands before 1pm and avoids meetings", () => {
  const events = [lateCall, standup(10), event("Lunch talk", "2026-12-30", 11, 60)];
  const nap = napTime(night(events), events, settings());
  assert.equal(wall(nap.start), "Wed 12:00");
  assert.equal(napTime(night(events), [...events, event("Noon", "2026-12-30", 12, 60)], settings()), null);
});

test("blocks are stable, and a changed meeting makes them outdated", () => {
  const now = wallTime("2026-12-29", 17 * 60, ZONE);
  const plan = (events) => desiredBlocks([night(events)], events, settings(), now);
  const blocks = plan([standup(10)]);
  assert.deepEqual(blocks.map((b) => b.type), ["sleep", "wind-down"]);
  assert.match(blocks[1].description, /Standup/);
  assert.equal(blocksDiffer(plan([standup(10)]), blocks, now), false);
  assert.equal(blocksDiffer(plan([lateCall, standup(10)]), blocks, now), true);
});

test("a night already under way is left alone", () => {
  const now = wallTime("2026-12-30", 3 * 60, ZONE);
  assert.deepEqual(desiredBlocks([night([])], [], settings(), now), []);
});

test("clock changes keep wall times correct", () => {
  const zone = "America/New_York";
  const plan = planNight("2027-03-13", 23 * 60, [], settings({ zone }));
  assert.equal(wall(plan.start, zone), "Sat 23:00");
  assert.equal(plan.hours, 8);
  assert.equal(wall(plan.end, zone), "Sun 08:00");
});
