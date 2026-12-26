// Keeps saved sleep in step with the meetings. Pure, so it can be tested.
import { isProtected } from "./advice.js";
import { blockId, blocksDiffer, desiredBlocks, planWeek } from "./plan.js";
import { DAY, nightKeys } from "./time.js";

const isOpen = (block, now) => (block.type === "sleep" ? block.end : block.start) > now;

/** Protected nights, and last night too, as its sleep may still be going on. */
const protectedKeys = (state, data) => nightKeys(data.now - DAY, state.settings.zone, data.nights + 1).filter((key) => isProtected(state, key));

/**
 * Nights we may update without asking: their sleep was saved before, and it is still where we put it.
 * Sleep that was deleted or moved in Google Calendar is the user's own choice, so that needs a yes.
 */
function followedKeys(state, data) {
  return protectedKeys(state, data).filter((key) => {
    const saved = data.blocks.filter((block) => block.type === "sleep" && block.nightDate === key && isOpen(block, data.now));
    return saved.length > 0 && saved.every((block) => block.untouched);
  });
}

function wanted(state, data, keys) {
  const events = data.events.filter((event) => event.status === "fixed");
  return desiredBlocks(planWeek(keys, events, state.settings, state.placed), events, state.settings, data.now, state.placed);
}

/** The other nights' blocks as they are, because saving removes whatever it isn't given. */
function untouchedNights(data, keys) {
  const others = new Map();
  for (const block of data.blocks) {
    const id = blockId(block);
    if (isOpen(block, data.now) && !keys.includes(block.nightDate) && !others.has(id)) others.set(id, block);
  }
  return [...others.values()];
}

/** Everything to have in the calendar once the user saves the plan. */
export function savedPlan(state, data) {
  const [last, ...nights] = nightKeys(data.now - DAY, state.settings.zone, data.nights + 1);
  const keys = [...followedKeys(state, data).filter((key) => key === last), ...nights.filter((key) => isProtected(state, key))];
  return [...untouchedNights(data, keys), ...wanted(state, data, keys)];
}

/** The same, for only the nights we may update without asking. Null when they are up to date. */
export function followPlan(state, data) {
  const keys = followedKeys(state, data);
  if (!keys.length) return null;
  const lists = new Map(data.blocks.filter((block) => block.type === "wind-down" && isOpen(block, data.now)).map((block) => [block.nightDate, block]));
  const blocks = wanted(state, data, keys).flatMap((block) => {
    if (block.type !== "wind-down") return [block];
    // A to-do list that was deleted stays away, and one that was moved stays put.
    const own = lists.get(block.nightDate);
    return own ? [own.untouched ? block : own] : [];
  });
  const all = [...untouchedNights(data, keys), ...blocks];
  return blocksDiffer(all, data.blocks, data.now) ? all : null;
}

/** The calendar as it will be a moment from now, to show the new plan without waiting for Google. */
export function withPlan(data, plan) {
  return plan ? { ...data, blocks: [...data.blocks.filter((block) => !isOpen(block, data.now)), ...plan] } : data;
}
