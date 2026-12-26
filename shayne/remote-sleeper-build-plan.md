# Remote Sleeper: build plan

**Tagline:** Book. Rest.

**Pitch:** Plan your working day around your sleep. Remote Sleeper is for remote workers who are out of rhythm with the world around them: night owls one week, early risers the next, depending on their clients. It helps them sleep enough and work well on their own schedule. Booking is the first proof and the demo.

**Sleep window rule:** the user's sleep block can sit at any hour (night owl or early bird), chosen to suit where their clients are. Keep it as steady as possible from day to day, and when it has to move, flag it. The healthy day table below is one example, counted from wake time, not from the clock.

**One line:** Wherever you live and wherever your clients are, Remote Sleeper keeps your booking link in step with your sleep, so clients can book you at any hour of their day without breaking your night.

**Track:** Longevity (Physical and Cognitive directions). One project, one main track.
**Deadline:** submit on Devfolio by 08:00 Sunday Dec 27. Demo on the Longevity stage: 3 min demo + 2 min Q&A.

---

## The problem and what it does (paste into Devfolio)

**The problem:** Remote workers have clients all over the world, so calls get booked at any hour. They want a healthy life, but they also need the money, so they say yes to the 2 AM call and their sleep gets cut to pieces.

**What Remote Sleeper does:** it connects to Google Calendar and gives clients a booking link that only shows times that still leave you a full night's sleep. After a short night or a run of late calls, the late slots close by themselves, and for the calls that do land it plans your sleep window, meals, a nap and a coffee cutoff. You keep every client and still sleep well.

---

## 1. What the judges score, and how Remote Sleeper answers it

| Criterion | Weight | Remote Sleeper's answer |
|---|---|---|
| Problem and real-world value | 30% | Nomads with clients in many time zones get calls booked across their night. Sleep gets what is left. Talk to 3 to 5 nomads at the venue today and quote them. |
| Implementation and usability | 30% | A working booking link whose open slots change with your sleep, plus a nightly plan. Real data, no mock features. |
| Innovation | 20% | Remote Sleeper is most useful when there is a big time gap between you and your clients, because their working day is your night. ChronoCal also adjusts to poor sleep and offers booking links, but its home page focuses on peak daytime performance. ChronoCal protects your best working hours. We protect your night from clients in other time zones. |
| Sustainability | 15% | Pilot with Chiang Mai coworking spaces and nomad groups. Free for one link, paid for several clients or teams. |
| Presentation | 5% | Clear and honest. No polished slides needed. |

**Pass or fail first:**
- Health claims must match evidence. Say "based on published sleep and caffeine research", label numbers as estimates, and add "not medical advice".
- No fake data or features. Use your own real calendar and sleep from this weekend, or clearly label sample data.
- Label it an unvalidated prototype.
- Only work done this weekend counts. Disclose any code or template you started from.

---

## 2. The product (keep it to this)

**A. Sleep profile (setup, 1 minute)**
- Home time zone (auto from phone), usual sleep need (default 7 to 8 hours), earliest and latest you will take a call.
- Last night's sleep: start and end time, entered by hand or read from the phone's health data if time allows.

**B. Google Calendar (everything hangs off this)**
- Sign in with Google and read the user's calendars, so every call, in every client's time zone, is already there.
- Show the week on one timeline in your local time, with each client's local time beside each call.
- When a client books through the link, the call is written straight into Google Calendar with a Meet link if possible.
- Scope: calendar.events (read events to plan, write the booked call). Ask for no more.
- Keep the Google project in Testing mode for the hackathon, with your own account as a test user. The refresh token expires after 7 days in this mode, which covers the demo.

**C. The rules engine (the core)**
- Protect one unbroken core sleep block each night (default 7 hours). The user can lower it to 6, labelled as an emergency floor.
- Rule 1: never offer a slot inside the core sleep block.
- Rule 2: after a short night (under the user's need), shrink the next day's late slots so the next night is protected.
- Rule 3: no more than N late calls in a row (default 2).
- Rule 4: keep a buffer before the sleep block (default 60 minutes, wind-down).
- Output: tonight's sleep window, meal windows and last-meal time, a nap suggestion before a late call (20 minutes), and one caffeine cutoff (about 9 hours before the sleep window, labelled as a general guide). Suggest coffee with a nap only if the planned sleep is at least that far away. Otherwise suggest the nap alone.

**D. The booking link**
- A public page that shows clients open slots in THEIR time zone.
- Slots open and close from the rules engine. Clients never see why.
- Booking goes through a server route: check the slot is still free, write the call to Google Calendar, remove the slot, then re-run the plan.

**E. Privacy (say it in the demo)**
- Sleep data stays in the user's own browser storage. The browser works out the open slots and sends the server only that list.
- Calendar reads and writes go through the server, so do not claim calendar data never touches a server.
- The public link only ever receives the list of open slots, nothing about sleep. Say: "Your sleep data never leaves your device. Clients only see open times."

---

**F. Travel (nomads move often)**
- Keep the sleep block in the local time of wherever the user will be on that date, not their home time zone.
- Minimum for the weekend: a "Where are you?" time zone setting, filled from the device, that recalculates open slots when changed.
- When the time zone changes, flag calls already booked that now fall inside the sleep block, so the user can ask the client to move them. Never move or cancel a call automatically.
- Later, not this weekend: a "travelling" block for travel days, a future location by date, reading flights from the calendar, and easing the sleep block toward the new time zone over several days.

---

**G. Meeting outcomes**
- After each call, a 3 question check, under 15 seconds:
  1. Was it productive? (1 to 5)
  2. What came of it? (new client, sale, follow-up, nothing yet)
  3. Money from it, if any? (amount and currency, can be skipped or added later)
- Store each answer with the call time, the client time zone and the sleep before it.
- Show simple totals: calls, clients closed and money, split by late or daytime calls and short or full nights. With few calls, show counts only and claim no cause.
- Keep the answers on the device. Clients never see them.

**H. Notes and recording (after the weekend)**
- Use an existing note taker (Google Meet notes, Granola, Fireflies, Otter) before building one.
- Tell everyone on the call and get their agreement before recording. Some places require consent from all parties.
- Recordings and notes go to a third party service, so say so in the privacy note.

**I. Assistant helper (after the weekend, name to be chosen)**
- A voice or chat helper that runs the rest of the app.
- Morning: "You slept four and a half hours. I've closed tonight's late slots."
- After a call: asks the 3 outcome questions out loud.
- Before a late call: suggests a nap, and coffee only if the caffeine cutoff allows.
- After travel: flags calls that now fall in sleep time and drafts messages to those clients.
- It suggests and drafts. It never sends, moves or cancels anything without the user's OK.
- Do not call it Jarvis (a Marvel character name).
- Before feeding wearable data to an AI model, check each provider's API terms. Some restrict it.
- Pitch line only this weekend: "Next, an assistant that runs this for you."

**Weekend priority:** G only after the bad night demo works. H is a plan, not a feature.

---

## 2b. The healthy day the app plans toward

The order matters: sleep and exercise go in first, then meals and caffeine, then work and calls fill the gaps. For a nomad the whole day shifts so client calls land in the free slots.

**Default template (local time, shifts with the sleep block)**

| Time | Block |
|---|---|
| 6:30 AM | Wake at the same time daily, 10 to 15 minutes of daylight |
| 7:00 AM | Exercise 30 to 45 minutes, then breakfast |
| 8:30 AM to 12:00 PM | Deep work in about 90 minute blocks, first coffee here |
| 12:00 PM | Lunch and a short walk |
| 1:00 to 5:00 PM | Calls and lighter work, last coffee by about 1:30 PM |
| 5:00 to 7:00 PM | Free time, people, early dinner |
| 9:30 PM | Screens down, wind-down |
| 10:30 PM to 6:30 AM | 8 hours in bed (target at least 7 hours of sleep) |

**Eating**
- Meals at about the same times each day, eaten while awake and active.
- Last big meal 2 to 3 hours before bed.
- Before a late call: a light snack and water, not a full meal.

**Caffeine**
- Up to about 400 mg a day for most adults (FDA figure), roughly two to three 12 oz cups of coffee.
- First cup after being up a while; last cup about 9 hours before bed. A review of 24 studies estimated at least 8.8 hours for one cup. A small lab study (12 people) found 400 mg taken 6 hours before bed cut sleep by over an hour.
- Before a late call: a 20 minute nap. Add a small coffee just before it only if the planned sleep is at least 9 hours later.

**Evidence to quote (health claims)**
- Sleep: 7 or more hours a night for adults (American Academy of Sleep Medicine). https://aasm.org/advocacy/position-statements/adult-sleep-duration-health-advisory/
- Exercise: 150 to 300 minutes of moderate activity a week (WHO). https://www.who.int/europe/news-room/fact-sheets/item/physical-activity
- Caffeine and shift work: improved performance in trials, but the trials had a high risk of bias (Cochrane review). https://pubmed.ncbi.nlm.nih.gov/20464765/
- Caffeine limit: https://www.fda.gov/consumers/consumer-updates/spilling-beans-how-much-caffeine-too-much
- Caffeine timing: https://www.pubmed.gov/36870101/
- Meal timing (2 to 3 hours before bed) is common advice. We found no official guideline, so do not cite one.
- Label all numbers in the app as general guidance and estimates, not medical advice.

**Essential daily habits:** fixed wake time, morning daylight, daily movement, regular meals, a coffee cutoff, time with people.

**Design idea: Covey's 7 Habits of Highly Effective People** (framing for the pitch, not a health claim)
1. Be proactive: set your sleep rules once instead of reacting to whatever gets booked.
2. Begin with the end in mind: the goal is a long healthy career, not one more 2 AM call.
3. Put first things first: sleep and exercise go in the calendar first, work fills the rest.
4. Think win-win: clients still get a slot in their own day, you stay rested and sharp for them.
5. Seek first to understand: the app learns your real sleep before it suggests anything.
6. Synergize: calendar, sleep, food and coffee work as one plan instead of four apps.
7. Sharpen the saw: rest and renewal are scheduled, not left over.

---

## 3. Demo script (3 minutes)

The current script is in `presentation/demo-script.md`. Only say and show what works.

---

## 4. Q&A prep

- **"Can't I just set working hours in Calendly?"** Fixed hours don't move after a bad night or a run of late calls. Ours do.
- **"Do other tools do this?"** ChronoCal also lightens meetings after poor sleep. ChronoCal protects your best working hours. We protect your night from clients in other time zones.
- **"Is the health advice proven?"** It is general guidance from published research. The numbers are estimates and we have not tested our own app's effect.
- **"What about privacy?"** Sleep data stays on the device. Clients only see open times.
- **"Who pays?"** Freelancers and remote workers with several clients; later, remote teams that want people rested.
- **"What did you build this weekend?"** List it plainly.

---

## 5. Timeline to 08:00 Sunday

| When (Sat Dec 26) | What |
|---|---|
| 10:30 to 11:30 | Talk to 3 to 5 nomads at the venue. Ask: how often are calls booked in your night, what do you do now? Write down quotes. Register the team and project on Devfolio. |
| 11:30 to 13:00 | Set up the Google Cloud project, OAuth consent screen in Testing mode, and Calendar API. Get your real week showing on the timeline. |
| 13:00 to 16:00 | Build the rules engine and tonight's plan. Test with your real week. |
| 16:00 to 19:00 | Build the public booking link with client time zones. |
| 19:00 to 21:00 | Connect it: entering a bad night closes slots, booking re-runs the plan. |
| 21:00 to 23:00 | Fix bugs, add the evidence and prototype labels, privacy note. |
| 23:00 to 01:00 | Record a backup demo video. Write the Devfolio description. |
| Sun 06:00 to 07:30 | Rehearse the 3-minute demo twice. Final check. |
| Before 08:00 | Submit on Devfolio. |

---

## 6. Stack (simplest that works)

- One Next.js web app (the repo started from create-next-app), works on a phone browser.
- Server routes hold the owner's Google refresh token and do all calendar reads and writes, so clients can book from their own device. Scope: calendar.events. Keep secrets in environment variables.
- The owner's page is protected (a password is enough for the demo).
- Calendar events plus your sleep rules decide the open slots; a small server store keeps the open-slot list for the public link.
- Data in the browser's local storage for the user side.
- The public booking page reads only the open-slot list.
- Time zones handled with the browser's built-in Intl API.
- Skip user accounts, payments and health-app integration unless everything else is done.

---

## 7. Devfolio submission checklist

- [ ] Project name: Remote Sleeper
- [ ] Tagline: Book. Rest.
- [ ] Track: Longevity
- [ ] One-line description (top of this file)
- [ ] Problem, with quotes from nomads interviewed today
- [ ] What works now, and what is not validated yet
- [ ] Evidence note and "not medical advice"
- [ ] What was built this weekend, and anything reused (including the create-next-app template)
- [ ] Link to the working app and the demo video
- [ ] Plan after the hackathon (coworking pilot)

---

## 8. Recovery protocol

**Be a remote sleeper.** Recover from work, sleep better as a remote worker.

**Challenge:** ongoing rumination, work thoughts and emotional arousal can make falling asleep harder.
**Solution:** lower mental and physical arousal with pre-meeting sleep protection and post-meeting recovery.

### What the app asks
- When does your last meeting end?
- When do you intend to sleep?
- Do you have an early meeting next day?
- What is your normal sleep and wake pattern?

Then it makes a 5, 15 or 30 minute recovery routine.

### Three stages
1. **Pre-meeting sleep protection** (before work)
2. **Post-meeting brain recovery** (straight after work)
3. **Body clock routine** (long term): personalised sleep and wake schedule, light timing, caffeine and meal timing, sleep duration tracking, recovery trends and consistency scores

Tools across the stages: meeting preparation, digital shutdown, 3 minute brain dump, 5 minute guided breathing, lying body scan, personal wind-down routine, reminders for caffeine, meals and light.

### Before the meeting
| Step | Why |
|---|---|
| No caffeine within about 9 hours of planned sleep | Less leftover stimulation |
| Eat the main meal earlier, no heavy meal just before bed | Comfort |
| Avoid bright light if close to bedtime | Protects the body clock |
| Write meeting goals and open tasks | Less to carry in your head |
| 5 to 10 minutes of gentle walking or stretching | Less physical tension |
| Prepare a cool, dark bedroom | Nothing left to do after the call |

### Brain dump
- Before the call: "What must I get done in this meeting?"
- After the call: "What is the first thing I'll do when I wake up?", plus a short to-do list.
- Then the 3 question meeting check (section G), if the user wants it.

### Example: meeting ends 2:00 AM, bed at 2:45 AM
This is the full 45 minute version. The 5, 15 and 30 minute versions drop steps from the end of this list, keeping shutdown and brain dump.

| Time | Step | What to do |
|---|---|---|
| 02:00 to 02:05 | Digital shutdown | Close work apps, silence notifications, shut the laptop |
| 02:05 to 02:10 | Brain dump | Write unfinished tasks, thoughts and tomorrow's priorities |
| 02:10 to 02:15 | Calm down | Guided slow breathing and progressive muscle relaxation |
| 02:15 to 02:30 | Physical wind-down | Gentle stretching, dim light, optional warm shower |
| 02:30 to 02:45 | Mental wind-down | Reading, body scan or guided relaxation, nothing about work |
| 02:45 | Sleep | Cool, dark, quiet room |

### How we would measure it
| Measure | What it shows | How |
|---|---|---|
| Total sleep time | Enough recovery | Entered, later from a wearable |
| Sleep regularity | Body clock consistency | Bed and wake times |
| Time to fall asleep | Difficulty switching off | Self-estimate |
| Time awake after falling asleep | Broken sleep | Self-estimate |
| Sleep debt | Missed sleep building up | Need minus actual |

These measure sleep. They do not show a longevity effect.

### Evidence check
| Part | What we found |
|---|---|
| Brain dump | Small lab study (57 young adults): writing a to-do list meant falling asleep about 9 minutes faster than writing about finished tasks. https://pmc.ncbi.nlm.nih.gov/articles/PMC5758411 |
| Rumination | Linked to taking longer to fall asleep, evidence mixed. https://pubmed.ncbi.nlm.nih.gov/19622710/ |
| Warm shower | Helps in a review of studies, best about 1 to 2 hours before bed, so less certain 30 minutes before. https://pubmed.ncbi.nlm.nih.gov/31102877/ |
| Breathing, muscle relaxation, body scan | Not yet checked. Do not claim an effect. |

Do not say the routine resets the nervous system or raises melatonin.

**Build priority:** after the bad night demo. If there is time, the smallest version is the brain dump plus a 5 minute timer.
