import test from "node:test";
import assert from "node:assert/strict";
import { cleanName, googleEventLink, isLinkId, isLinkKey, readBooking } from "../../bookingLink.ts";
import { CONFIG } from "../config.js";
import { planWeek } from "../plan.js";
import { SLOT, freeSlots } from "../slots.js";
import { DAY, HOUR, MINUTE, nightKeys, wallTime } from "../time.js";
import { REAL_NOW, ZONE, event, settings } from "./helpers.js";

const WINDOW = 23 * 60;
// A late cutoff, so these tests are about sleep and meetings only.
const state = { settings: settings({ cutoff: "03:00" }), window: WINDOW };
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
  const nights = planWeek(nightKeys(REAL_NOW, ZONE, 4), events, state.settings);
  assert.ok(slots.length > 0);
  for (const slot of slots) {
    assert.ok(!events.some((item) => overlaps(slot, item)));
    assert.ok(!nights.some((night) => overlaps(slot, { start: night.start - CONFIG.windDownBefore * MINUTE, end: night.end })));
  }
});

test("booking any one slot leaves every night as planned", () => {
  const events = [event("Client", "2026-12-28", 23, 60)];
  const keys = nightKeys(REAL_NOW, ZONE, 4);
  const times = (list) => planWeek(keys, list, state.settings).map((night) => night.pieces);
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

test("sleep moved by hand is protected, and its old hours open up", () => {
  // A night call ends at 3am, so the user drags sleep to 4am until noon.
  const call = event("Night call", "2026-12-28", 2, 60);
  const sleep = { start: wallTime("2026-12-28", 4 * 60, ZONE), end: wallTime("2026-12-28", 12 * 60, ZONE) };
  const slots = slotsFor([call], { state: { ...state, placed: { "2026-12-27:sleep": sleep } } });
  assert.ok(!slots.some((slot) => overlaps(slot, call) || overlaps(slot, { start: sleep.start - HOUR, end: sleep.end + HOUR })));
  assert.ok(slots.includes(wallTime("2026-12-27", 23 * 60, ZONE)));
});

test("a night that isn't protected still keeps the usual bedtime free", () => {
  const slots = slotsFor([], { state: { ...state, only: ["2026-12-28"] } });
  assert.deepEqual(slots, slotsFor([]));
  assert.ok(!slots.includes(wallTime("2026-12-27", 23 * 60, ZONE)));
});

test("a 6 AM meeting closes the later morning that sleep moves into", () => {
  const ten = { state: { ...state, settings: settings({ cutoff: "03:00", usualEnd: "09:00" }) } };
  const at = (hour) => wallTime("2026-12-28", hour * 60, ZONE);
  assert.ok(slotsFor([], ten).includes(at(10)));
  // Sleep now lasts until 10:15 AM, and an hour to wake up is kept.
  const slots = slotsFor([event("Early", "2026-12-28", 6, 30)], ten);
  assert.ok(!slots.some((slot) => slot > at(0) && slot < at(11.25)));
  assert.ok(slots.includes(at(11.5)));
});

test("no accepted plan yet falls back to the usual bedtime", () => {
  assert.deepEqual(slotsFor([], { state: { ...state, window: null } }), slotsFor([]));
});

test("nothing is offered after the latest time a call should end", () => {
  const slots = slotsFor([], { state: { ...state, settings: settings({ cutoff: "22:00" }) } });
  assert.ok(slots.includes(wallTime("2026-12-27", 21.5 * 60, ZONE)));
  assert.ok(!slots.includes(wallTime("2026-12-27", 22 * 60, ZONE)));
});

test("fixed commitments are kept, on their own days", () => {
  // Family at 6pm on Mondays. December 28 is a Monday.
  const family = { type: "family", time: "18:00", days: [1] };
  const slots = slotsFor([], { state: { ...state, settings: settings({ cutoff: "22:00", commitments: [family] }) } });
  assert.ok(!slots.includes(wallTime("2026-12-28", 18 * 60, ZONE)));
  assert.ok(!slots.includes(wallTime("2026-12-28", 18.5 * 60, ZONE)));
  assert.ok(slots.includes(wallTime("2026-12-28", 19 * 60, ZONE)));
  assert.ok(slots.includes(wallTime("2026-12-27", 18 * 60, ZONE)));
});

test("a short night closes today's late times, and only today's", () => {
  const late = { ...state, settings: settings({ cutoff: "22:00" }) };
  const slept = (hours, date = "2026-12-26") => slotsFor([], { state: { ...late, checkIn: { date, hours } } });
  const tonightAt = (hour) => wallTime("2026-12-26", hour * 60, ZONE);
  const short = slept(4.5);
  assert.ok(short.includes(tonightAt(19.5)) && !short.includes(tonightAt(20)));
  assert.ok(short.includes(wallTime("2026-12-27", 21 * 60, ZONE)));
  assert.ok(slept(7).includes(tonightAt(21)), "seven hours isn't short");
  assert.ok(slept(4.5, "2026-12-25").includes(tonightAt(21)), "yesterday's answer has passed");
});

const booking = { name: "Zoë สมชาย", email: "zoe+work@example.com", updatedAt: REAL_NOW, slots: [REAL_NOW + HOUR, REAL_NOW + 2 * HOUR] };

test("only the name, email, start times and update time get through", () => {
  assert.deepEqual(readBooking({ ...booking, key: "secret", title: "Client call", sleep: "11pm" }), booking);
});

test("broken or tampered details are refused", () => {
  const bad = [
    { email: "a@b.com,evil@c.com" }, { email: "nope" }, { email: 5 }, { name: "" }, { name: "\u202e" }, { name: {} },
    { slots: "x" }, { slots: [null] }, { slots: [1.5] }, { slots: [1e300] }, { slots: Array(201).fill(REAL_NOW) },
    { updatedAt: "now" }, { updatedAt: 1e300, slots: [] },
  ];
  for (const change of bad) assert.equal(readBooking({ ...booking, ...change }), null, JSON.stringify(change));
  for (const value of [null, undefined, [], "text", 5]) assert.equal(readBooking(value), null);
});

test("link ids and keys have one exact shape", () => {
  assert.ok(isLinkId("a".repeat(22)) && isLinkKey("a".repeat(43)));
  for (const value of ["", null, "a".repeat(21), "a".repeat(43), "../".repeat(7) + "a", "a".repeat(21) + "\n"]) assert.ok(!isLinkId(value));
  assert.ok(!isLinkKey("a".repeat(22)));
});

test("names lose invisible characters and Google gets exactly one guest", () => {
  assert.equal(cleanName("  A\u202eB\n C  "), "AB C");
  const url = new URL(googleEventLink({ ...booking, name: "A&add=evil@x.com" }, REAL_NOW));
  assert.equal(url.origin, "https://calendar.google.com");
  assert.deepEqual(url.searchParams.getAll("add"), [booking.email]);
  assert.equal(url.searchParams.get("dates"), "20261226T090000Z/20261226T093000Z");
});
