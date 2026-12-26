import test from "node:test";
import assert from "node:assert/strict";
import { advise } from "../advice.js";
import { desiredBlocks, partsOf, planWeek } from "../plan.js";
import { HOUR, nightKeys, wallTime } from "../time.js";
import { TUESDAY, ZONE, event, settings, wall } from "./helpers.js";

const WEDNESDAY = "2026-12-30";
const at = (hours, key = WEDNESDAY) => wallTime(key, hours * 60, ZONE);
const NOW = at(17, "2026-12-27");
const KEYS = nightKeys(NOW, ZONE, 7);
const call = (hours) => event("Call", WEDNESDAY, hours, 60, { id: "call", canMove: false, others: [{ email: "a@b.example", name: "A" }] });
const planning = event("Planning", WEDNESDAY, 10, 30);
const state = (changes) => ({ settings: settings(), window: 25 * 60, ...changes });
/** The calendar as it was saved around `events`. */
const saved = (events, placed) => desiredBlocks(planWeek(KEYS, 25 * 60, events, settings(), placed), events, settings(), NOW, placed);
const look = (events, blocks, changes) => advise({ state: state(changes), data: { now: NOW, nights: 7, events, blocks, history: [], sample: true } });
const about = (advice) => advice.decisions.filter((one) => one.focus === TUESDAY && !one.support);
const clock = (parts) => parts.map((part) => `${wall(part.start)} to ${wall(part.end)}`);
/** What tapping "Keep as is" remembers. */
const keep = (action) => ({
  placed: Object.fromEntries((action.hold ?? []).flatMap(({ key, parts }) => parts.map((part, index) => [`${key}:${index ? "second-sleep" : "sleep"}`, part]))),
  kept: { [action.night]: action.signature },
});

test("a meeting moved into sleep asks, with ways out to choose from", () => {
  const events = [call(4), planning];
  const [card, ...more] = about(look(events, saved([call(15), planning])));
  assert.deepEqual(more, []);
  assert.equal(card.id, `clash:${TUESDAY}`);
  assert.equal(card.detail, "Call is 4am to 5am, and sleep is 1am to 9am.");
  assert.deepEqual(card.actions.map((action) => action.kind ?? action.do), ["ask", "split", "makeup", "keep"]);
  const split = card.actions[1];
  assert.equal(split.hours, 8);
  assert.deepEqual(clock(split.parts), ["Tue 23:00 to Wed 03:00", "Wed 06:00 to Wed 10:00"]);
  // Until one is pointed at, only the meeting is marked.
  assert.deepEqual(card.preview, { fix: ["call"], moves: [], sleep: [] });
  assert.ok(card.actions.slice(0, -1).every((action) => action.preview));
});

test("wherever a meeting lands in the sleep, there is a question about it", () => {
  const blocks = saved([call(15), planning]);
  for (let hour = 0.25; hour < 9; hour += 0.25) {
    const events = [call(hour), planning];
    const cards = about(look(events, blocks));
    assert.equal(cards.length, 1, `call at ${hour}`);
    assert.equal(cards[0].id, `clash:${TUESDAY}`, `call at ${hour}`);
    assert.equal(cards[0].actions.at(-1).label, "Keep as is");
    assert.ok(cards[0].actions.length > 1, `call at ${hour}`);
    // Everything on offer really gets the sleep out of the way.
    for (const { do: what, preview } of cards[0].actions) {
      if (what === "keep") continue;
      const moved = events.map((one) => ({ ...one, ...preview.moves.find((move) => move.id === one.id) }));
      const night = preview.sleep.find((one) => one.key === TUESDAY);
      assert.ok(night, `${what} at ${hour}`);
      for (const part of partsOf(night)) for (const one of moved) assert.ok(one.end <= part.start || one.start >= part.end, `${what} at ${hour}`);
    }
  }
});

test("keeping it as is leaves the calendar alone, until the meeting moves again", () => {
  const blocks = saved([call(15), planning]);
  const events = [call(4), planning];
  const kept = keep(about(look(events, blocks))[0].actions.at(-1));
  const advice = look(events, blocks, kept);
  assert.deepEqual(about(advice), []);
  assert.ok(!advice.decisions.some((one) => one.id === "outdated"));
  assert.deepEqual(clock(partsOf(planWeek([TUESDAY], 25 * 60, events, settings(), kept.placed)[0])), ["Wed 01:00 to Wed 09:00"]);
  // The calendar still tells the truth about it.
  assert.equal(advice.nights.find((night) => night.key === TUESDAY).state, "clash");
  assert.equal(about(look([call(5), planning], blocks, kept))[0].id, `clash:${TUESDAY}`);
});

test("a meeting that only comes close can be left alone too", () => {
  const blocks = saved([call(15), planning]);
  const events = [call(9), planning];
  const [card] = look(events, blocks).decisions;
  assert.equal(card.id, "outdated");
  const { hold } = card.actions.at(-1);
  assert.deepEqual(hold.map((one) => [one.key, ...clock(one.parts)]), [[TUESDAY, "Wed 01:00 to Wed 09:00"]]);
  assert.ok(!look(events, blocks, keep(card.actions.at(-1))).decisions.some((one) => one.id === "outdated"));
});

test("a night in two parts offers one stretch once its meeting is gone", () => {
  const events = [call(4), planning];
  const { parts, signature } = about(look(events, saved([planning])))[0].actions.find((action) => action.do === "split");
  const placed = { [`${TUESDAY}:sleep`]: parts[0], [`${TUESDAY}:second-sleep`]: parts[1] };
  const gone = [call(15), planning];
  const split = { placed, kept: { [TUESDAY]: signature } };
  assert.ok(!about(look([call(4), { ...planning, start: at(11), end: at(11.5) }], saved(events, placed), split)).length);
  const [card] = about(look([call(15), { ...planning, start: at(11), end: at(11.5) }], saved(gone, placed), split));
  assert.equal(card.title, "Tuesday night can be one stretch again");
  assert.deepEqual(card.actions.map((action) => action.label), ["Sleep 1am to 9am", "Keep as is"]);
  assert.ok(!about(look([call(15), { ...planning, start: at(11), end: at(11.5) }], saved(gone, placed), { placed, kept: { [TUESDAY]: card.actions[1].signature } })).some((one) => one.id.startsWith("whole")));
});

test("a meeting on top of a walk offers another time for the walk", () => {
  const walk = { id: "w", type: "walk", title: "Walk outside", nightDate: WEDNESDAY, start: at(13), end: at(13) + HOUR / 3 };
  const events = [call(13), planning];
  const find = (changes, all = events) => look(all, [...saved(all), walk], changes).decisions.find((one) => one.id === "overlap:w");
  const card = find();
  assert.equal(card.title, "Call overlaps Walk outside");
  const [move] = card.actions[0].groups[0].moves;
  assert.ok(move.start >= at(9) && move.end <= at(17) && (move.end <= at(13) || move.start >= at(14)));
  assert.equal(find({ dismissed: { [card.actions[1].key]: true } }), undefined);
  assert.equal(find({}, [call(18), planning]), undefined);
});
