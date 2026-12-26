// Design choices. These are ours, not research findings, so they live in one place.
export const CONFIG = {
  minimumHours: 7, // Expert consensus for adults: pmc.ncbi.nlm.nih.gov/articles/PMC4434546
  gapBeforeSleep: 60, // minutes kept clear between the last meeting and sleep
  gapAfterWaking: 60, // minutes kept clear between waking and the first meeting
  maxEarlier: 120, // how far one night may start before the usual window
  maxLater: 240, // how far one night may end after the usual window
  windowSearch: { from: 20 * 60, to: 29 * 60, step: 15 }, // 8pm to 5am
  preferenceStart: { early: 22 * 60, middle: 23 * 60 + 30, late: 25 * 60 },
  coffeeBefore: 9 * 60, // minutes. A review of 24 studies says 8.8 hours: pubmed.ncbi.nlm.nih.gov/36870101
  windDownBefore: 30,
  windDownMinutes: 5,
  napMinutes: 20,
  napEndsBy: 13 * 60,
  napAfterWaking: 120,
  nights: 7,
  historyDays: 28,
  followUpLimit: 3,
  quietWeekMeetings: 3,
  bedtimeClashNights: 2,
  shiftWeekNights: 2,
  shortNightEarlierEnd: 120, // after a short night, new calls end this much earlier that day
};
