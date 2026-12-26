// Design choices. These are ours, not research findings, so they live in one place.
export const CONFIG = {
  minimumHours: 7, // Expert consensus for adults: pmc.ncbi.nlm.nih.gov/articles/PMC4434546
  // How sleep works around a meeting, in minutes.
  stopBefore: 15,
  startAfter: 30,
  shortestPiece: 45, // shorter sleep is skipped, and its time goes to the end
  shortestGap: 60, // a free gap later in the day has to be this long
  awakeBeforeSleep: 7 * 60, // and end this long before the next sleep
  // Where "Fix my day" may put things, and how much earlier sleep may start.
  movedFrom: 8 * 60,
  movedUntil: 21 * 60,
  earliestShift: 3 * 60,
  // Times to propose for a meeting, in minutes after midnight, in each person's own time zone.
  asked: { ours: [8 * 60, 21 * 60], theirs: [8 * 60, 20 * 60], office: [9 * 60, 18 * 60], notice: 3 * 60 },
  // Kept clear for new things we suggest or let clients book.
  gapBeforeSleep: 60,
  gapAfterWaking: 60,
  coffeeBefore: 9 * 60, // minutes. A review of 24 studies says 8.8 hours: pubmed.ncbi.nlm.nih.gov/36870101
  windDownBefore: 30,
  windDownMinutes: 5,
  nights: 7,
  historyDays: 28,
  followUpLimit: 3,
  quietWeekMeetings: 3,
  bedtimeClashNights: 2,
  shortNightEarlierEnd: 120, // after a short night, new calls end this much earlier that day
};
