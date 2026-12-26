// Typed entry point to the plain JavaScript planner in ./planner.
import { advise as adviseJs, isProtected as isProtectedJs } from "./planner/advice.js";
import { CONFIG } from "./planner/config.js";
import { applyFollowUp as applyJs, describeHistory as describeJs, followUps as followUpsJs } from "./planner/followups.js";
import { blockId as blockIdJs, clockTimes as clockTimesJs, placementProblem as placementProblemJs, desiredBlocks as desiredJs, planWeek as planWeekJs, sleepLength as sleepLengthJs, summarize as summarizeJs } from "./planner/plan.js";
import { makeSample as makeSampleJs, sampleSource as sampleSourceJs, SAMPLE_SETTINGS as SAMPLE } from "./planner/sample.js";
import { RESEARCH } from "./planner/research.js";
import { freeSlots as freeSlotsJs } from "./planner/slots.js";
import { isActivity as isActivityJs } from "./planner/support.js";
import * as time from "./planner/time.js";

export type PlannerEvent = {
  id: string;
  seriesId: string | null;
  title: string;
  start: number;
  end: number;
  status: "fixed" | "pending";
  others: { email: string; name: string }[];
  canMove: boolean;
  /** Yours to change. Unlike canMove, it may have guests. */
  canEdit: boolean;
  private: boolean;
  link: string | null;
};

/** Added to a day because the user agreed to it. The sleep plan leaves these alone. */
export type ActivityType = "walk" | "coffee" | "focus" | "break";

export type Block = {
  id?: string;
  type: "sleep" | "second-sleep" | "wind-down" | "nap" | ActivityType;
  /** For an activity, simply the day it is on. */
  nightDate: string;
  title?: string;
  description?: string;
  start: number;
  end: number;
};

export type Commitment = { type: string; time: string; days: number[] };

export type Settings = {
  usualStart: string;
  usualEnd: string;
  consistency: "consistent" | "varies" | "unpredictable";
  preference: "early" | "middle" | "late" | "flexible";
  sleepHours: number | null;
  commitments: Commitment[];
  lateMeetings: "avoid" | "important" | "some";
  cutoff: string;
  obstacle: string;
  important: string[];
  marks: Record<string, "movable" | "fixed">;
  zone: string;
  naps?: string[];
  moveLate?: boolean;
  otherCalendar?: boolean;
};

export type Times = { start: number; end: number };
export type Placed = Record<string, Times>;

export type PlanState = {
  settings: Settings;
  /** Chosen bedtime, in minutes after the evening's midnight. Null until accepted. */
  window: number | null;
  kept?: Record<string, string>;
  dismissed?: Record<string, true>;
  /** Blocks the user moved by hand, by block id. */
  placed?: Placed;
  /** The nights to protect, when it isn't all of them. */
  only?: string[];
  /** This morning's answer to "how long did you sleep?". Stays in the browser. */
  checkIn?: { date: string; hours: number };
};

export type CalendarData = {
  now: number;
  nights: number;
  zone?: string | null;
  events: PlannerEvent[];
  history: PlannerEvent[];
  blocks: Block[];
  /** Everything that takes up time, including all-day events the planner skips. */
  busy?: { start: number; end: number }[];
};

/** A new event when there is no id. Otherwise only the given parts change. */
export type EventChange = {
  id?: string;
  title?: string;
  times?: { start: number; end: number };
  /** Email the guests about it. */
  notify: boolean;
};

export type Source = {
  sample: boolean;
  load(options?: { history?: boolean }): Promise<CalendarData>;
  /** Events in another stretch of time, for showing other weeks. */
  range?(from: number, to: number): Promise<PlannerEvent[]>;
  sync(desired: Block[]): Promise<void>;
  /** Puts activities in the calendar. Resolves to their ids. */
  add(blocks: Block[]): Promise<string[]>;
  move(id: string, start: number, end: number): Promise<void>;
  saveEvent(change: EventChange): Promise<void>;
  deleteEvent(id: string, notify: boolean): Promise<void>;
  accept?(id: string): Promise<void>;
  remove(): Promise<number>;
};

export type Night = {
  key: string;
  start: number;
  end: number;
  /** The rest of the sleep, when the night is in two parts. */
  second?: Times;
  /** Both parts together. */
  hours: number;
  full: boolean;
  short: boolean;
  moved: boolean;
  /** Only "protected" is long enough, clear of meetings and saved in the calendar. */
  state: "protected" | "short" | "clash" | "unsaved" | "open";
};

export type Move = { id: string; start: number; end: number; from: { start: number; end: number } };

export type AdviceAction = {
  do: "protect" | "move" | "split" | "makeup" | "nap" | "keep" | "copy" | "open" | "dismiss" | "accept" | "release" | "tonight";
  label: string;
  primary?: boolean;
  quiet?: boolean;
  window?: number;
  /** The bedtime to use when protecting a single night. */
  bedtime?: number;
  groups?: { title: string; moves: Move[] }[];
  night?: string;
  signature?: string;
  text?: string;
  url?: string;
  key?: string;
  event?: string;
  /** Set on the choices that fix a night: what it is, the sleep it gives, and the research behind it. */
  kind?: "move" | "ask" | "split" | "refit" | "makeup" | "nap";
  hours?: number;
  evidence?: ResearchId[];
  /** The night goes back to one stretch. */
  whole?: boolean;
  /** The two sleeps of a split night. */
  parts?: Times[];
  /** Nights to leave where the calendar has them now. */
  hold?: { key: string; parts: Times[] }[];
  /** Later nights that get longer to make up lost sleep, and by how many minutes. */
  extra?: { key: string; start: number; end: number; gained: number }[];
  /** What this choice would do, when it differs from the decision's own preview. */
  preview?: Preview;
};

/** What the calendar draws to show the advice. */
export type Preview = {
  /** Events to look at. */
  fix: string[];
  /** Where they would go. */
  moves: (Move & { title: string })[];
  /** The sleep that would follow. */
  sleep: { key: string; start: number; end: number; second?: Times }[];
  /** Events that would leave their time, for one that isn't known yet. */
  away?: string[];
  /** A nap that would be added. */
  nap?: Times;
  /** Activities that would be added. */
  add?: Block[];
};

/** Something only the user can settle. The open one is drawn in the calendar. */
export type Decision = {
  id: string;
  /** The night it is about. */
  focus?: string;
  title: string;
  detail: string;
  body: string;
  /** Exactly what the main choice does, one line each. */
  changes?: string[];
  actions: AdviceAction[];
  preview?: Preview;
  /** What happens to your sleep, when that isn't what the preview suggests. */
  outcome?: Preview & { label: string };
  /** Things that could be added to a day, for the user to choose from. */
  support?: { day: string; options: { type: ActivityType; start: number; end: number; evidence: ResearchId }[]; version: string };
};

/** Tonight's sleep, and the steps that lead up to it. */
export type Tonight = {
  start: number;
  end: number;
  second?: Times;
  hours: number;
  /** These are the suggested times. Nothing is saved yet. */
  suggested: boolean;
  state: Night["state"];
  steps: { id: "coffee" | "calls" | "list" | "sleep" | "up" | "sleep-again" | "wake"; at: number; label: string; note?: string }[];
};

export type Advice = {
  status: { safe: boolean; title: string; detail: string };
  nights: Night[];
  decisions: Decision[];
  tonight: Tonight | null;
  /** Habits around the sleep itself, such as a nap. */
  around: { id: string; label: string; time: string }[];
};

export type FollowUp = {
  id: "zone" | "quiet" | "people" | "repeating" | "bedtime" | "late";
  text: string;
  hint?: string;
  kind: "one" | "many";
  options: { value: string; label: string }[];
  series?: string;
  after?: number;
};

export const advise = adviseJs as unknown as (input: {
  state: PlanState;
  data: CalendarData & { sample?: boolean };
}) => Advice;

export const isProtected = isProtectedJs as unknown as (state: PlanState, key: string) => boolean;

export const followUps = followUpsJs as unknown as (input: {
  history: PlannerEvent[];
  upcoming: PlannerEvent[];
  settings: Settings;
  calendarZone: string | null | undefined;
  deviceZone: string;
  now: number;
}) => FollowUp[];

export const applyFollowUp = applyJs as unknown as (
  settings: Settings,
  question: FollowUp,
  answer: string | string[],
) => Settings;

export const describeHistory = describeJs as unknown as (history: PlannerEvent[], settings: Settings) => string;

export const planWeek = planWeekJs as unknown as (
  keys: string[],
  target: number,
  events: PlannerEvent[],
  settings: Settings,
  placed?: Placed,
) => Omit<Night, "state">[];

export const desiredBlocks = desiredJs as unknown as (
  nights: Omit<Night, "state">[],
  events: PlannerEvent[],
  settings: Settings,
  now: number,
  placed?: Placed,
) => Block[];

/** Start times of the free half hours a client can book. */
export const freeSlots = freeSlotsJs as unknown as (input: {
  busy: { start: number; end: number }[];
  events: PlannerEvent[];
  state: PlanState;
  now: number;
}) => number[];

export type ResearchId = keyof typeof RESEARCH;
export { RESEARCH };
export const isActivity = isActivityJs as (block: Pick<Block, "type">) => boolean;

export const blockId = blockIdJs as (block: Pick<Block, "nightDate" | "type">) => string;
export const clockTimes = clockTimesJs as unknown as (block: Block, start: number, end: number, zone: string) => Times;
export const placementProblem = placementProblemJs as unknown as (
  block: Block,
  times: Times,
  now: number,
  zone: string,
) => string | null;

/** Under this, a night is too short. */
export const MINIMUM_HOURS = CONFIG.minimumHours;

export const summarize = summarizeJs as (nights: Pick<Night, "hours" | "short">[]) => { average: number; short: number };
export const sleepLength = sleepLengthJs as unknown as (settings: Settings) => number;

export const SAMPLE_SETTINGS = SAMPLE as unknown as Settings;
export const createSampleSource = (): Source => {
  const store = { sample: (makeSampleJs as (now: number) => object)(Date.now()) };
  const source = (sampleSourceJs as unknown as (state: object, save: () => Promise<void>) => Source)(store, async () => {});
  // The sample calendar edits its events in place, so hand out copies.
  return {
    ...source,
    async load() {
      const data = await source.load();
      return {
        ...data,
        events: data.events.map((event) => ({ ...event })),
        blocks: data.blocks.map((block) => ({ ...block })),
      };
    },
  };
};

export const clockLabel = time.clockLabel as (minutes: number) => string;
export const dateKey = time.dateKey as (ms: number, zone: string) => string;
export const minuteOfDay = time.minuteOfDay as (ms: number, zone: string) => number;
export const tonight = time.tonight as (now: number, zone: string) => string;
export const nightKeys = time.nightKeys as (now: number, zone: string, count: number) => string[];
export const wallTime = time.wallTime as (key: string, minutes: number, zone: string) => number;
export const timeLabel = time.timeLabel as (ms: number, zone: string) => string;
export const hoursLabel = time.hoursLabel as (hours: number) => string;
export const dayLabel = time.dayLabel as (ms: number, zone: string, style?: "long" | "short") => string;
export const parseClock = time.parseClock as (value: string) => number;
