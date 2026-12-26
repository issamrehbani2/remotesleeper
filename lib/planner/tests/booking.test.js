import test from "node:test";
import assert from "node:assert/strict";
import { cleanName, decodeBooking, encodeBooking, googleEventLink } from "../../bookingLink.ts";
import { CONFIG } from "../config.js";
import { planWeek } from "../plan.js";
import { SLOT, freeSlots } from "../slots.js";
import { DAY, HOUR, MINUTE, nightKeys, wallTime } from "../time.js";
import { REAL_NOW, ZONE, event, settings } from "./helpers.js";

const WINDOW = 23 * 60;
const state = { settings: settings(), window: WINDOW };
const slotsFor = (events, changes = {}) => freeSlots({ busy: events, events, state, now: REAL_NOW, ...changes });
const overlaps = (slot, item) => item.start < slot + SLOT && item.end > slot;

test("slots are half hours in the next 3 days, never in the past", () => {
  const now = REAL_NOW + 7 * MINUTE;
  const slots = slotsFor([], { now });
  assert.equal(slots[0], REAL_NOW + 30 * MINUTE);
  assert.ok(slots.every((slot) => slot >= now && slot % SLOT === 0 && slot + SLOT <= now + 3 * DAY));
});

test("events, sleep and wind-down are never offered", () => {
  const events = [event("Client", "2026-12-28", 23, 60), event("Lunch", "2026-12-27", 12.25, 30)];
  const slots = slotsFor(events);
  const nights = planWeek(nightKeys(REAL_NOW, ZONE, 4), WINDOW, events, state.settings);
  assert.ok(slots.length > 0);
  for (const slot of slots) {
    assert.ok(!events.some((item) => overlaps(slot, item)));
    assert.ok(!nights.some((night) => overlaps(slot, { start: night.start - CONFIG.windDownBefore * MINUTE, end: night.end })));
  }
});

test("booking any one slot leaves every night as planned", () => {
  const events = [event("Client", "2026-12-28", 23, 60)];
  const keys = nightKeys(REAL_NOW, ZONE, 4);
  const times = (list) => planWeek(keys, WINDOW, list, state.settings).map((night) => [night.start, night.end]);
  const before = times(events);
  for (const slot of slotsFor(events)) {
    assert.deepEqual(times([...events, { ...events[0], id: "new", start: slot, end: slot + SLOT }]), before);
  }
});

test("invites and all-day events count as busy", () => {
  const invite = event("Invite", "2026-12-27", 14, 60, { status: "pending" });
  const away = { start: wallTime("2026-12-28", 0, ZONE), end: wallTime("2026-12-29", 0, ZONE) };
  const slots = slotsFor([invite], { busy: [invite, away] });
  assert.ok(!slots.some((slot) => overlaps(slot, invite) || overlaps(slot, away)));
});

test("a host who is asleep right now isn't offered until they've been up an hour", () => {
  const now = wallTime("2026-12-27", 5 * 60, ZONE);
  assert.equal(slotsFor([], { now })[0], wallTime("2026-12-27", 8 * 60, ZONE));
});

test("no accepted plan yet falls back to the usual bedtime", () => {
  assert.deepEqual(slotsFor([], { state: { ...state, window: null } }), slotsFor([]));
});

const booking = { name: "Zoë สมชาย", email: "zoe+work@example.com", madeAt: REAL_NOW, slots: [REAL_NOW + HOUR, REAL_NOW + 2 * HOUR] };
const raw = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const good = { name: "Zoe", email: "zoe@example.com", made: REAL_NOW / MINUTE, slots: [REAL_NOW / MINUTE + 60] };

test("a link carries only the name, email, start times and when it was made", () => {
  const text = encodeBooking(booking);
  assert.match(text, /^[\w-]+$/);
  assert.deepEqual(decodeBooking(text), booking);
  assert.deepEqual(Object.keys(JSON.parse(Buffer.from(text, "base64url"))).sort(), ["email", "made", "name", "slots"]);
});

test("broken or tampered links are refused", () => {
  assert.ok(decodeBooking(raw(good)));
  const bad = [
    { email: "a@b.com,evil@c.com" }, { email: "nope" }, { email: 5 }, { name: "" }, { name: "\u202e" }, { name: {} },
    { slots: "x" }, { slots: [null] }, { slots: [1.5] }, { slots: [1e300] }, { slots: Array(201).fill(good.slots[0]) },
    { made: "now" }, { made: 1e15, slots: [] },
  ];
  for (const change of bad) assert.equal(decodeBooking(raw({ ...good, ...change })), null, JSON.stringify(change));
  for (const text of ["", "%%%", "abc", raw(null), raw([]), "a".repeat(9000), encodeBooking(booking).slice(0, -9)]) {
    assert.equal(decodeBooking(text), null);
  }
});

test("names lose invisible characters and Google gets exactly one guest", () => {
  assert.equal(cleanName("  A\u202eB\n C  "), "AB C");
  const url = new URL(googleEventLink({ ...booking, name: "A&add=evil@x.com" }, REAL_NOW));
  assert.equal(url.origin, "https://calendar.google.com");
  assert.deepEqual(url.searchParams.getAll("add"), [booking.email]);
  assert.equal(url.searchParams.get("dates"), "20261226T090000Z/20261226T093000Z");
});
