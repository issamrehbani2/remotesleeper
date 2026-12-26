// Maya's sample week. Always labeled as sample data on screen.
import { isActivity } from "./support.js";
import { MINUTE, addDays, dateKey, wallTime, weekday } from "./time.js";

const ZONE = "Asia/Bangkok";
const CLIENT = { email: "alex@newyork-client.example", name: "Alex (New York client)" };
const BIG_CLIENT = { email: "jordan@important-client.example", name: "Jordan (important client)" };

export const SAMPLE_SETTINGS = {
  usualStart: "23:00",
  usualEnd: "07:00",
  consistency: "consistent",
  preference: "middle",
  sleepHours: 8,
  commitments: [],
  lateMeetings: "important",
  cutoff: "22:00",
  obstacle: "calls",
  important: [CLIENT.email, BIG_CLIENT.email],
  marks: {},
  zone: ZONE,
};

function meeting(id, title, key, minutes, length, extra) {
  const start = wallTime(key, minutes, ZONE);
  const event = { id, title, start, end: start + length * MINUTE, status: "fixed", others: [], canEdit: true, private: false, link: null, ...extra };
  // The same rule as a real calendar: nothing with guests is moved for you.
  return { ...event, canMove: event.canEdit && event.others.length === 0 };
}

export function makeSample(realNow) {
  let sunday = dateKey(realNow, ZONE);
  while (weekday(sunday) !== 0) sunday = addDays(sunday, 1);

  const week = (first) => {
    const events = [];
    for (let day = 1; day <= 5; day += 1) {
      const key = addDays(first, day);
      events.push(meeting(`planning-${key}`, "Morning planning", key, 8 * 60, 30, { seriesId: "planning" }));
      if ([1, 3, 4].includes(day)) {
        events.push(meeting(`client-${key}`, "New York client call", key, 23 * 60, 60, { seriesId: "client", others: [CLIENT] }));
      }
    }
    return events;
  };

  return {
    now: wallTime(sunday, 17 * 60, ZONE),
    nights: 5,
    history: [4, 3, 2, 1].flatMap((ago) => week(addDays(sunday, -7 * ago))),
    events: [
      ...week(sunday),
      meeting("invite", "Important client call", addDays(sunday, 3), 90, 60, { status: "pending", canEdit: false, others: [BIG_CLIENT] }),
    ],
    blocks: [],
  };
}

// The sample calendar answers the same calls as the real one, in memory.
export function sampleSource(state, save) {
  const data = state.sample;
  return {
    sample: true,
    async load() {
      return { events: data.events, history: data.history, blocks: data.blocks, zone: ZONE, now: data.now, nights: data.nights };
    },
    async sync(desired) {
      data.blocks = [...data.blocks.filter(isActivity), ...desired];
      await save();
    },
    async add(blocks) {
      const added = blocks.map((block) => ({ ...block, id: crypto.randomUUID() }));
      data.blocks = [...data.blocks, ...added];
      await save();
      return added.map((block) => block.id);
    },
    async move(id, start, end) {
      const block = data.blocks.find((item) => item.id === id);
      if (block) Object.assign(block, { start, end });
      else Object.assign(data.events.find((event) => event.id === id), { start, end });
      await save();
    },
    async saveEvent({ id, title, times }) {
      if (id) {
        const event = data.events.find((item) => item.id === id);
        if (title !== undefined) event.title = title || "Untitled event";
        Object.assign(event, times);
      } else {
        data.events.push({ ...meeting(crypto.randomUUID(), title || "Untitled event", dateKey(times.start, ZONE), 0, 0), ...times });
      }
      await save();
    },
    async deleteEvent(id) {
      data.events = data.events.filter((event) => event.id !== id);
      data.blocks = data.blocks.filter((block) => block.id !== id);
      await save();
    },
    async accept(id) {
      data.events.find((event) => event.id === id).status = "fixed";
      await save();
    },
    async remove() {
      const count = data.blocks.length;
      data.blocks = [];
      await save();
      return count;
    },
  };
}

