// What may go to the AI and what may come back. Used by the browser, the server and the tests.
// Our code finds every option and checks that it fits. The AI only chooses and explains.
import { CONFIG } from "./planner/config.js";
import { RESEARCH } from "./planner/research.js";
import { hoursLabel, timeLabel } from "./planner/time.js";
import type { AdviceAction, Decision, Night } from "./sleepPlanner";

export type NightType = "move" | "ask" | "split" | "refit" | "makeup" | "nap";
export type DayType = "walk" | "coffee" | "focus" | "break";
export type OptionType = NightType | DayType;
export type Span = { start: number; end: number };
/** For a night, `spans` is the sleep it leads to, or the nap, and `later` the hours made up on later nights. For a day, the time it takes. */
export type Option = { n: number; type: OptionType; spans: Span[]; hours?: number; later?: number };
export type Pick = { n: number; reason: string };
/** Either how to fix a night, where one option wins, or what to add to a day. Times only: no titles or names. */
/** `goal` is the hours of sleep they aim for. */
export type SuggestRequest = { zone: string; kind: "night" | "day"; goal: number; busy: Span[]; sleep: Span[]; options: Option[] };

const NIGHT: NightType[] = ["move", "ask", "split", "refit", "makeup", "nap"];
// The order our own code picks in.
const DAY: DayType[] = ["walk", "coffee", "focus", "break"];
/** Choices that work without waiting for someone else's answer. */
const CERTAIN: OptionType[] = ["move", "split", "refit"];

export const MAX_PICKS = 4;
const MAX_SPANS = 60;
const MAX_OPTIONS = 12;
const HOUR = 3_600_000;

// Our own words, used when the AI is unavailable or says something it shouldn't.
export const REASONS: Record<OptionType, string> = {
  move: "Frees up one long stretch of sleep.",
  ask: "If they agree, you get one long stretch of sleep.",
  split: "Fits your sleep around the meeting, in two parts.",
  refit: "Gives your sleep one clear stretch.",
  makeup: "Gets lost sleep back over the next nights, and nothing has to move.",
  nap: "Adds a short rest the next day, and nothing has to move.",
  walk: "A free moment to get outside and move.",
  coffee: "Early enough to be 9 hours before your next sleep.",
  focus: "A long gap with no meetings, once you're properly awake.",
  break: "Right after a long run of meetings.",
};

const NAMES: Record<OptionType, string> = {
  move: "Move one of your own daytime meetings, which nobody else is in, to make room",
  ask: "Ask the other people for another time. This only works if they agree",
  split: "Keep the meeting and sleep in two parts around it",
  refit: "Keep the meeting and move the sleep to one stretch",
  makeup: "Accept the short night and sleep longer on the nights after it",
  nap: "Accept the short night and take a nap the next day",
  walk: "Walk outside",
  coffee: "Coffee",
  focus: "Focus time for demanding work",
  break: "Short break after a long run of meetings",
};

const FACTS: Record<OptionType, string> = {
  move: RESEARCH.duration.claim,
  ask: RESEARCH.duration.claim,
  split: RESEARCH.split.claim,
  refit: RESEARCH.duration.claim,
  makeup: `${RESEARCH.makeup.claim} ${RESEARCH.regular.claim}`,
  nap: RESEARCH.nap.claim,
  walk: `${RESEARCH.daylight.claim} ${RESEARCH.walk.claim}`,
  coffee: `${RESEARCH.coffee.claim} These times are at least 9 hours before.`,
  focus: RESEARCH.focus.claim,
  break: RESEARCH.break.claim,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => key in value);

/** The request if every part is as expected, or null. Anything extra, such as a title, is refused. */
export function readSuggestRequest(value: unknown, now: number): SuggestRequest | null {
  if (!isRecord(value) || !hasOnly(value, ["zone", "kind", "goal", "busy", "sleep", "options"])) return null;
  const { zone, kind, goal, busy, sleep, options } = value;
  if (typeof zone !== "string" || zone.length > 60 || (kind !== "night" && kind !== "day")) return null;
  if (typeof goal !== "number" || !(goal >= CONFIG.minimumHours && goal <= 14)) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    return null;
  }
  const span = (item: unknown) =>
    isRecord(item) && hasOnly(item, ["start", "end"]) &&
    Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end) &&
    (item.start as number) > now - 48 * HOUR && (item.end as number) < now + 14 * 24 * HOUR &&
    (item.end as number) > (item.start as number);
  const spans = (list: unknown, most: number) => Array.isArray(list) && list.length <= most && list.every(span);
  if (!spans(busy, MAX_SPANS) || !spans(sleep, 6)) return null;
  if (!Array.isArray(options) || !options.length || options.length > MAX_OPTIONS) return null;
  const types: unknown[] = kind === "night" ? NIGHT : DAY;
  const good = options.every((item, index) =>
    isRecord(item) && item.n === index + 1 && types.includes(item.type) && spans(item.spans, 2) && (item.spans as unknown[]).length > 0 &&
    hasOnly(item, kind === "night" ? ["n", "type", "spans", "hours", "later"] : ["n", "type", "spans"]) &&
    (kind === "day" || [item.hours, item.later].every((hours) => typeof hours === "number" && hours >= 0 && hours <= 24)));
  return good ? (value as SuggestRequest) : null;
}

const near = (item: Span, around: Span[]) => {
  const from = Math.min(...around.map((one) => one.start)) - 12 * HOUR;
  return item.end > from && item.start < Math.max(...around.map((one) => one.end)) + 12 * HOUR;
};
const only = ({ start, end }: Span): Span => ({ start, end });

/** The question to put to the AI about a suggestion, or null when there is nothing to choose between. */
export function requestFor(decision: Decision, nights: Night[], events: Span[], zone: string, goal: number): SuggestRequest | null {
  const parts = (night: { start: number; end: number; second?: Span }) => [only(night), ...(night.second ? [only(night.second)] : [])];
  if (decision.support) {
    const options = decision.support.options.map(({ type, start, end }, index) => ({ n: index + 1, type, spans: [{ start, end }] }));
    const around = options.flatMap((option) => option.spans);
    return {
      zone, kind: "day", goal, options,
      busy: events.filter((event) => near(event, around)).map(only).slice(0, MAX_SPANS),
      sleep: nights.filter((night) => night.hours > 0).flatMap(parts).filter((part) => near(part, around)).slice(0, 6),
    };
  }
  const night = nights.find((item) => item.key === decision.focus);
  const choices = nightChoices(decision);
  if (!night || night.hours <= 0 || choices.length < 2) return null;
  return {
    zone, kind: "night", goal,
    busy: events.filter((event) => near(event, [night])).map(only).slice(0, MAX_SPANS),
    sleep: parts(night),
    options: choices.map((action, index) => {
      const change = action.preview ?? decision.preview;
      const after = change?.sleep.find((item) => item.key === night.key);
      return { n: index + 1, type: action.kind!, spans: change?.nap ? [only(change.nap)] : parts(after ?? night), hours: action.hours!, later: laterHours(action) };
    }),
  };
}

const laterHours = ({ extra = [] }: AdviceAction) => extra.reduce((sum, night) => sum + night.gained, 0) / 60;

/** The choices the AI may weigh up. Each option's number is its place in this list, from 1. */
export const nightChoices = (decision: Decision) => decision.actions.filter((action) => action.kind && action.hours !== undefined);

/** The request in words, as the AI reads it. It only sees the choices it may make. */
export function describe(request: SuggestRequest) {
  const { zone, kind, goal, busy, sleep } = request;
  const options = kind === "night" ? worthy(request) : request.options;
  const range = ({ start, end }: Span) => `${timeLabel(start, zone)} to ${timeLabel(end, zone)}`;
  const all = (spans: Span[]) => (spans.length ? spans.map(range).join(", ") : "none");
  return [
    `Meetings: ${all(busy)}.`,
    `${kind === "night" ? "Sleep if nothing changes" : "Planned sleep"}: ${all(sleep)}.`,
    `Goal: ${hoursLabel(goal)} hours of sleep, and never under ${CONFIG.minimumHours} if it can be helped.`,
    "Options:",
    ...options.map(({ n, type, spans, hours, later }) => {
      const when = hours === undefined || type === "nap" ? `${NAMES[type]}, ${all(spans)}` : `${NAMES[type]}. Sleep would be ${all(spans)}`;
      return `${n}. ${when}${hours === undefined ? "" : `. ${hoursLabel(hours)} hours of sleep that night`}${later ? `, and ${hoursLabel(later)} more over the next nights` : ""}`;
    }),
    "Known facts:",
    ...[...new Set(options.map(({ type }) => FACTS[type]))].map((fact) => `- ${fact}`),
  ].join("\n");
}

const MEDICAL =
  /\b(cur(e|es|ing)|treat(s|ment|ing)?|heal(s|th|thy|ing)?|medic\w*|diseas\w*|insomnia|anxi\w*|depress\w*|disorder|blood|heart|hormon\w*|melatonin|cortisol|metabol\w*|immun\w*|prevents?|clinical\w*|doctor|therap\w*|diagnos\w*|symptoms?|brain|pain|safe\w*)\b/i;
/** Sources come from our own list, so the AI's words may not claim any. */
const SOURCES = /\b(stud(y|ies)|research\w*|proven|scien\w*|experts?|evidence|guarantee\w*)\b/i;
/** Too loose for a schedule: a 12:30 meeting isn't at noon, and the night may not be tonight. */
const LOOSE = /\b(noon|midday|midnight|tonight|today|tomorrow)\b/i;
/** Advice to change nothing is no suggestion. */
const LEAVE_IT = /\b(leave|keep)\s+(it|this|that|things|everything|your\s+\w+)\s+(as|like|where|the same|unchanged)\b|\bno changes?\b|\bdo nothing\b/i;
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
// "One long stretch" and "two parts" are ways of speaking. From three up, it's a figure.
const numbers = (text: string) =>
  text.replace(/[a-z]+/gi, (word) => (WORDS.indexOf(word.toLowerCase()) > 2 ? String(WORDS.indexOf(word.toLowerCase())) : word)).match(/\d+(?:[:.]\d+)?/g) ?? [];

/** Words that would be untrue of a choice, or that lean on another one the user may not make. */
const UNTRUE: Record<OptionType, RegExp> = {
  move: /\bwithout (moving|changing)\b|\b(late|early|night)\b|\bkeep(ing)? the (meeting|call)\b|\btwo\b/i,
  ask: /\bwithout\b|\bright away\b|\bimmediate|\bno need\b|\bdon't (need|have) to\b|\btwo\b/i,
  split: /\b(un|non-?)(broken|interrupted)\b|\buninterrupted\b|\bone (long |full |single )?(stretch|block|sleep)\b|\bcontinuous\b/i,
  refit: /\btwo\b|\bmov(e|ing) the (meeting|call)\b/i,
  makeup: /\b(full|whole|complete) night\b|\bunbroken\b|\buninterrupted\b|\bnap\b/i,
  nap: /\b(full|whole|complete) night\b|\bunbroken\b|\buninterrupted\b/i,
  walk: /\bcoffee\b|\bcaffeine\b|\bnap\b/i,
  coffee: /\bwalk|\bnap\b/i,
  focus: /\bwalk|\bcoffee\b|\bcaffeine\b|\bnap\b/i,
  break: /\bwalk|\bcoffee\b|\bcaffeine\b|\bnap\b/i,
};

/** Someone else decides, so the words have to leave that open. */
const OPEN = /\b(if|could|may|might|would|try|hope)\b/i;

/** The reason in plain text, or ours if it is too long, empty, medical, untrue of the choice or names a number we never gave. */
function cleanReason(value: unknown, type: OptionType, given: Set<string>) {
  if (typeof value !== "string") return REASONS[type];
  const text = value.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim();
  const fine = text && text.length <= 140 && text.split(" ").length <= 20 &&
    ![MEDICAL, SOURCES, LOOSE, LEAVE_IT, UNTRUE[type], /https?:|www\./i].some((bad) => bad.test(text)) &&
    (type !== "ask" || OPEN.test(text)) &&
    numbers(text).every((number) => given.has(number));
  return fine ? text : REASONS[type];
}

/** Some room between two suggestions, so the day stays doable and both can be read. */
const ROOM = 15 * 60_000;
const tooClose = ([a]: Span[], [b]: Span[]) => a.start < b.end + ROOM && b.start < a.end + ROOM;

/** The sleep a choice gives in all, up to the goal. */
const reach = (option: Option, goal: number) => Math.min(goal, option.hours! + option.later!);

/** When something certain reaches the goal, or else the minimum, a choice that gives less isn't good advice. */
function worthy({ options, goal }: SuggestRequest) {
  const levels = [
    // Waiting for someone's answer is no better than a sure way to the same hours.
    (option: Option) => option.hours! >= goal && option.type !== "ask",
    (option: Option) => option.hours! >= CONFIG.minimumHours && reach(option, goal) >= goal,
    (option: Option) => option.hours! >= CONFIG.minimumHours,
    // A nap is for when nothing else helps.
    (option: Option) => option.type !== "nap",
  ];
  const enough = levels.find((level) => options.some((option) => (CERTAIN.includes(option.type) || option.type === "makeup") && level(option)));
  return enough ? options.filter(enough) : options;
}

/** Keeps the choices that are in the list and fit together: one for a night, one of each kind for a day. */
export function cleanPicks(value: unknown, request: SuggestRequest): Pick[] {
  const night = request.kind === "night";
  const allowed = night ? worthy(request) : request.options;
  const given = new Set(numbers(describe(request)));
  const chosen: { option: Option; reason: string }[] = [];
  const fits = (option: Option) => !chosen.some((other) => other.option.type === option.type || tooClose(option.spans, other.option.spans));
  for (const item of Array.isArray(value) ? value : []) {
    if (chosen.length === (night ? 1 : MAX_PICKS)) break;
    const option = isRecord(item) && allowed.find((one) => one.n === item.n);
    if (!option || !fits(option)) continue;
    chosen.push({ option, reason: cleanReason((item as Record<string, unknown>).reason, option.type, given) });
  }
  // An idea that still fits is worth showing, even if the AI left it out. The user has the last word.
  if (!night && chosen.length) {
    for (const type of DAY) {
      const option = allowed.find((one) => one.type === type && fits(one));
      if (option) chosen.push({ option, reason: REASONS[type] });
    }
  }
  return chosen.sort((a, b) => a.option.spans[0].start - b.option.spans[0].start).map(({ option, reason }) => ({ n: option.n, reason }));
}

/** Sensible choices without any AI. */
export function ownPicks(request: SuggestRequest): Pick[] {
  if (request.kind === "night") {
    // What works for certain, then the most sleep that night and after it, then the order they are listed in.
    const sure = (option: Option) => Number(option.type !== "ask");
    const [best] = worthy(request).sort((a, b) =>
      sure(b) - sure(a) || b.hours! - a.hours! || reach(b, request.goal) - reach(a, request.goal) || a.n - b.n);
    return [{ n: best.n, reason: REASONS[best.type] }];
  }
  const inOrder = DAY.flatMap((type) => request.options.filter((option) => option.type === type));
  return cleanPicks(inOrder.map(({ n, type }) => ({ n, reason: REASONS[type] })), request);
}
