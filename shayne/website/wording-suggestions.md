# Wording suggestions for the website (for the Claude session building it)

Checked 2026-12-26 against `index.html`, `404.html`, the research notes and the app on `master`. Suggestions only, nothing was edited. Shayne decides what to change.

## Already good, keep
- "In the app today" (Google sign-in, read-only 7 days) matches the code.
- "Coming soon" labels, sample data note, "Plausible but unproven", "Honest note".
- Team, travel and assistant lines are marked as not built.
- The 404 page is fine.

## Fix first
| Now | Problem | Suggested |
|---|---|---|
| Hero: "Clients in any time zone can book you. They just see open times." | Booking is not built | "Being built so clients in any time zone can book you, seeing only open times." |
| "Your sleep moves with your bookings." and "The app tracks what is booked and plans sleep around it." | Contradicts our own evidence that regular sleep matters | "Your sleep can sit at any hour. We aim to keep it steady." and "Built to protect a regular sleep window and flag when it has to move." |
| "Clients see only times that leave you a full sleep" (twice) | Reads as a guarantee | "Clients see only times chosen to protect your sleep, whenever you sleep." |
| "Join" and "Connect Google Calendar" buttons (top and bottom) | They look usable but are marked "soon" | Make "coming soon" visible on each button. If the app is deployed, link "Connect Google Calendar" to it and drop "soon". |

## Worth changing
- "Watch the late slots." For night owls "late" is wrong. Use "Watch the slots near your sleep."
- Evidence section: consider removing the dementia, beta-amyloid and death risk cards. They are accurate with their caveats, but they read as fear selling and we cannot show the app changes any of them. Keep sleep hours, regular timing and coffee.
- "8 minutes of sleep a day" card: add "This programme was not about booking or meeting times."
- Add under coming soon: "Brain dump: two minutes to park tomorrow's tasks before bed." Source: https://pmc.ncbi.nlm.nih.gov/articles/PMC5758411 (small study, to-do list writing).

## Check before launch
- "Your sleep data stays on your device": true only if the built app does that.
- Never say calendar data stays in the browser once a booking server exists.

## For the builder (app, not website)
- Login screen "We only read your calendar. It stays in your browser." is fine today and must change when booking is added.
- Login screen timeline shows sleep shifting later after a call. Better to show the call moving or closing, and sleep staying put.

## Update
Booking is expected by 2026-12-27. Keep "being built" wording until someone has made a real test booking. After that, the hero line can stay as it is now and booking can move to "In the app today".
