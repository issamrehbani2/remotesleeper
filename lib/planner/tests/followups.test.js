import test from "node:test";
import assert from "node:assert/strict";
import { applyFollowUp, describeHistory, followUps } from "../followups.js";
import { ZONE, event, sample, settings } from "./helpers.js";

const ask = (changes = {}) => {
  const data = sample();
  return followUps({
    history: data.history, upcoming: data.events, settings: settings(), calendarZone: ZONE, deviceZone: ZONE, now: data.now, ...changes,
  });
};

test("the sample calendar asks who matters, what can move and which bedtime is real", () => {
  const questions = ask();
  assert.deepEqual(questions.map((q) => q.id), ["people", "repeating", "bedtime"]);
  assert.match(questions[2].text, /asleep at 11pm, but meetings ran past that on 3 nights last week/);
});

test("a different time zone comes first, and there are never more than 3", () => {
  const questions = ask({ calendarZone: "America/New_York" });
  assert.equal(questions[0].id, "zone");
  assert.equal(questions.length, 3);
});

test("zones that share a clock don't trigger the question", () => {
  assert.notEqual(ask({ calendarZone: "Asia/Ho_Chi_Minh" })[0].id, "zone");
});

test("a nearly empty week asks about another calendar", () => {
  assert.deepEqual(ask({ history: [], upcoming: [] }).map((q) => q.id), ["quiet"]);
});

test("private events never appear in a question", () => {
  const data = sample();
  const hidden = (list) => list.map((e) => ({ ...e, private: true }));
  const text = JSON.stringify(ask({ history: hidden(data.history), upcoming: hidden(data.events) }));
  assert.ok(!text.includes("New York client"));
});

test("late calls that clash with the user's wishes are raised", () => {
  const upcoming = ["2026-12-28", "2026-12-29", "2026-12-30"].map((day) => event(`Call ${day}`, day, 21.5, 60));
  const [question] = ask({ history: [], upcoming, settings: settings({ lateMeetings: "avoid" }) });
  assert.equal(question.id, "late");
  assert.match(question.text, /3 nights this week run past 10pm/);
});

test("answers change the plan's settings", () => {
  const [people, repeating, bedtime] = ask();
  assert.deepEqual(applyFollowUp(settings(), people, ["a@b.example"]).important, ["a@b.example"]);
  assert.equal(applyFollowUp(settings(), repeating, "fixed").marks.client, "fixed");
  assert.equal(applyFollowUp(settings(), bedtime, "after").usualStart, "01:00");
  assert.equal(applyFollowUp(settings(), bedtime, "varies").consistency, "unpredictable");
});

test("the history line counts late meetings", () => {
  assert.equal(describeHistory(sample().history, settings()), "You had 32 meetings in the last 4 weeks. 12 ended after 11pm.");
});
