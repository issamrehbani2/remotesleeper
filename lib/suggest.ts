// What may go to the AI and what may come back. Used by the browser, the server and the tests.
export type OptionType = "coffee" | "gym" | "walk" | "focus" | "break" | "wind-down";
export type DayOption = { n: number; type: OptionType; start: number; end: number };
export type Pick = DayOption & { reason: string };
export type DayRequest = {
  busy: { start: number; end: number }[];
  sleep: { start: number; end: number };
  options: DayOption[];
};
/** One call covers today and tomorrow. The options are numbered through, so each number is one choice. */
export type SuggestRequest = { zone: string; days: DayRequest[] };

/** For one day. */
export const MAX_PICKS = 5;
export const MAX_DAYS = 2;
const MAX_BUSY = 60;
const MAX_OPTIONS = 20;
const HOUR = 3_600_000;

// Our own words, used when the AI is unavailable or says something it shouldn't.
export const REASONS: Record<OptionType, string> = {
  coffee: "Early enough to be 9 hours before your sleep.",
  gym: "A free spot that ends well before your sleep.",
  walk: "Some fresh air right before your meeting.",
  focus: "A long gap with no meetings.",
  break: "You just had meetings back to back.",
  "wind-down": "A quiet half hour as your day ends.",
};
export const isOptionType = (value: unknown): value is OptionType => typeof value === "string" && Object.hasOwn(REASONS, value);

// The order our own code picks in.
const ORDER: OptionType[] = ["wind-down", "coffee", "walk", "break", "gym", "focus"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => key in value);

/** The request if every part is as expected, or null. Anything extra, such as a title, is refused. */
export function readSuggestRequest(value: unknown, now: number): SuggestRequest | null {
  if (!isRecord(value) || !hasOnly(value, ["zone", "days"])) return null;
  const { zone, days } = value;
  if (typeof zone !== "string" || zone.length > 60) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    return null;
  }
  const times = (item: Record<string, unknown>) =>
    Number.isSafeInteger(item.start) &&
    Number.isSafeInteger(item.end) &&
    (item.start as number) > now - 48 * HOUR &&
    (item.end as number) < now + 14 * 24 * HOUR &&
    (item.end as number) > (item.start as number);
  const span = (item: unknown) => isRecord(item) && hasOnly(item, ["start", "end"]) && times(item);
  if (!Array.isArray(days) || !days.length || days.length > MAX_DAYS) return null;
  let count = 0;
  const good = days.every((day) => {
    if (!isRecord(day) || !hasOnly(day, ["busy", "sleep", "options"])) return false;
    const { busy, sleep, options } = day;
    if (!span(sleep) || !Array.isArray(busy) || busy.length > MAX_BUSY || !busy.every(span)) return false;
    if (!Array.isArray(options) || !options.length || options.length > MAX_OPTIONS) return false;
    return options.every(
      (item) => isRecord(item) && hasOnly(item, ["n", "type", "start", "end"]) && item.n === ++count && isOptionType(item.type) && times(item),
    );
  });
  return good ? ({ zone, days } as SuggestRequest) : null;
}

const MEDICAL =
  /\b(cur(e|es|ing)|treat(s|ment|ing)?|heal(s|th|thy|ing)?|medic\w*|diseas\w*|insomnia|anxi\w*|depress\w*|disorder|blood|heart|hormon\w*|melatonin|cortisol|metabol\w*|immun\w*|prevents?|clinical\w*|doctor|therap\w*|diagnos\w*|symptoms?|brain|pain)\b/i;

/** Advice to change nothing is no suggestion. */
const LEAVE_IT = /\b(leave|keep)\s+(it|this|that|things|everything|your\s+\w+)\s+(as|like|where|the same|unchanged)\b|\bno changes?\b|\bdo nothing\b/i;

/** The reason in plain text, or ours if it is too long, empty, sounds medical or changes nothing. */
function cleanReason(value: unknown, type: OptionType) {
  if (typeof value !== "string") return REASONS[type];
  const text = value.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim();
  const fine = text && text.length <= 120 && text.split(" ").length < 15 && !MEDICAL.test(text) && !LEAVE_IT.test(text) && !/https?:|www\./i.test(text);
  return fine ? text : REASONS[type];
}

/** Keeps the choices that are in the list, at most once each, and never two at the same time. */
/** Some room between two suggestions, so the day stays doable and both can be read. */
const ROOM = 15 * 60_000;
const tooClose = (a: DayOption, b: DayOption) => a.start < b.end + ROOM && b.start < a.end + ROOM;

export function cleanPicks(value: unknown, options: DayOption[]): Pick[] {
  const picks: Pick[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (picks.length === MAX_PICKS) break;
    const option = isRecord(item) && options.find((one) => one.n === item.n);
    if (!option || picks.some((other) => tooClose(option, other))) continue;
    // One coffee, one workout and one wind-down are enough.
    if (["coffee", "gym", "wind-down"].includes(option.type) && picks.some((other) => other.type === option.type)) continue;
    picks.push({ ...option, reason: cleanReason((item as Record<string, unknown>).reason, option.type) });
  }
  return picks.sort((a, b) => a.start - b.start);
}

/** Sensible choices without any AI: one of each kind, as long as they fit together. */
export function ownPicks(options: DayOption[]): Pick[] {
  const chosen: DayOption[] = [];
  for (const type of ORDER) {
    const fit = options.find((one) => one.type === type && !chosen.some((other) => tooClose(one, other)));
    if (fit) chosen.push(fit);
  }
  return cleanPicks(chosen.map(({ n, type }) => ({ n, reason: REASONS[type] })), options);
}
