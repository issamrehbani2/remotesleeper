# App recommendations for the builder

From reading the code on `master` on 2026-12-26 (commit 30d3b9c; the later calendar editing commit 7631a55 was not reviewed in full). Nothing was run or tested, and no app code was changed.

## What already works well (from the code)
One steady sleep window for the week, suggestions to move calls, a nap option, and a to-do list block before bed.

## Gaps
- No morning "how did you sleep?" check-in. The planner uses calendar events and intake answers only.
- No booking feature on `master`. Booking work is on the `issam` branch (commits "client page" and "Keep one booking link that updates with the calendar"). Not read or tested.
- The demo script (`presentation/demo-script.md`) depends on both.

## Before the 08:00 submission, in this order
1. **Morning check-in.** "How many hours did you sleep?" After a short night, offer to protect tonight and move late calls.
2. **Caffeine cutoff.** Add a calendar block about 9 hours before planned sleep ([review of 24 studies](https://www.pubmed.gov/36870101/), estimate 8.8 hours for one coffee). The landing page already mentions a last coffee time.
3. **Booking.** Merge the `issam` branch work into `master` and make a real test booking. If it is not working in time, demo the late invite: the app already shows what accepting it costs your sleep.

## After the hackathon
- **Limit the drift.** `maxEarlier` is 120 minutes and `maxLater` is 240. Try tighter limits and show a weekly regularity score ([study of 60,977 adults](https://pubmed.ncbi.nlm.nih.gov/37995126/)).
- **Learn from real nights.** Compare planned and actual sleep, then adjust.
- **Busy mind.** Intake asks about it, so offer the brain dump and wind-down to people who pick it.
- **Light.** When to get daylight and when to dim, matched to the sleep window.
- **Know the limit.** If poor sleep lasts for weeks, suggest a doctor or CBT-I, the usual first treatment for insomnia.
- **Travel.** Shift the window gradually after a time zone change.
- **Wearables.** Replace the typed check-in with Oura or WHOOP data.

## Claims
Do not say the app improves sleep until people have used it. A first test: a two week trial with interviewees, tracking hours and regularity.
