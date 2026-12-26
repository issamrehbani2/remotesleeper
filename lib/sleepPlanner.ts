// Typed entry point to the plain JavaScript planner in ./planner.
import { advise as adviseJs, isProtected as isProtectedJs } from "./planner/advice.js";
import { CONFIG } from "./planner/config.js";
import { dayOptions as dayOptionsJs, daySchedule as dayScheduleJs, stillFree as stillFreeJs, TITLES } from "./planner/dayoptions.js";
import { findFix as findFixJs, kindOf as kindOfJs } from "./planner/fix.js";
import { applyFollowUp as applyJs, describeHistory as describeJs, followUps as followUpsJs } from "./planner/followups.js";
import { followPlan as followPlanJs, savedPlan as savedPlanJs, withPlan as withPlanJs } from "./planner/follow.js";
import { blockChanges as blockChangesJs, blockId as blockIdJs, clockTimes as clockTimesJs, lengthLabel as lengthLabelJs, placementProblem as placementProblemJs, sleepLength as sleepLengthJs, summarize as summarizeJs } from "./planner/plan.js";
import { makeSample as makeSampleJs, sampleSource as sampleSourceJs, SAMPLE_SETTINGS as SAMPLE } from "./planner/sample.js";
import { freeSlots as freeSlotsJs } from "./planner/slots.js";
import * as time from "./planner/time.js";
import type { DayRequest, OptionType } from "./suggest";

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
  /** It has a location or a video link. */
  place?: boolean;
  /** The time zone it was made in. */
  zone?: string | null;
  /** Set for a suggestion the user accepted, or a workout and the like of their own. */
  activity?: OptionType;
};

export type Block = {
  id?: string;
  /** Naps are no longer planned. Old ones are read so they can be cleaned up. */
  type: "sleep" | "wind-down" | "nap";
  /** 2 and up for "Back to sleep", after a meeting. */
  part?: number;
  /** Still exactly where the app put it. */
  untouched?: boolean;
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
  moveLate?: boolean;
  otherCalendar?: boolean;
};

export type Times = { start: number; end: number };
/** `auto` is an earlier bedtime from "Fix my day", used only as long as it is needed. */
export type Placed = Record<string, Times & { auto?: boolean }>;

export type PlanState = {
  settings: Settings;
  /** Null until the user has saved their sleep. The times come from the usual sleep in the settings. */
  window: number | null;
  /** Where the other person in a meeting is, by event or series. */
  zones?: Record<string, string>;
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
  busy?: { start: number; end: number; ours?: boolean }[];
  /** Accepted suggestions. Kept apart from the events, so the sleep planner never sees them as meetings. */
  activities?: PlannerEvent[];
};

/** An accepted suggestion, to put in the calendar. */
export type Activity = { type: OptionType; title: string; start: number; end: number };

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
  move(id: string, start: number, end: number): Promise<void>;
  saveEvent(change: EventChange): Promise<void>;
  /** Adds it once: a second call for the same activity and time does nothing. */
  addActivity?(activity: Activity): Promise<void>;
  deleteEvent(id: string, notify: boolean): Promise<void>;
  accept?(id: string): Promise<void>;
  remove(): Promise<number>;
};

export type Night = {
  key: string;
  start: number;
  end: number;
  /** All pieces together. */
  hours: number;
  pieces: { start: number; end: number; late?: boolean }[];
  /** In minutes: what meetings took, and what couldn't be fitted in again. */
  cost: number;
  missing: number;
  summary: string | null;
  short: boolean;
  /** Only "protected" is long enough, clear of meetings and saved in the calendar. */
  state: "protected" | "short" | "unsaved" | "open";
};

export type Move = { id: string; start: number; end: number; from: { start: number; end: number } };

export type AdviceAction = {
  do: "protect" | "copy" | "open" | "dismiss" | "accept" | "tonight";
  label: string;
  primary?: boolean;
  quiet?: boolean;
  window?: number;
  /** The bedtime to use when protecting a single night. */
  bedtime?: number;
  night?: string;
  text?: string;
  url?: string;
  key?: string;
  event?: string;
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
  sleep: { key: string; start: number; end: number; part?: number }[];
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
};

/** Tonight's sleep, and the steps that lead up to it. */
export type Tonight = {
  start: number;
  end: number;
  hours: number;
  /** These are the suggested times. Nothing is saved yet. */
  suggested: boolean;
  state: Night["state"];
  summary: string | null;
  steps: { id: string; at: number; label: string; note?: string }[];
};

export type Advice = {
  status: { safe: boolean; title: string; detail: string };
  nights: Night[];
  decisions: Decision[];
  tonight: Tonight | null;
};

export type FollowUp = {
  id: "zone" | "quiet" | "bedtime" | "late";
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

/** One complete fix for one day. */
export type Fix = {
  /** The night it is about. */
  key: string;
  /** Minutes of sleep, and the number of clashes. */
  before: { minutes: number; clashes: number };
  after: { minutes: number; clashes: number };
  /** False when only asking someone is left. */
  better: boolean;
  moves: (Move & { title: string })[];
  /** The sleep that follows. Empty when it stays the same. */
  pieces: { start: number; end: number }[];
  placed: Placed;
  /** That night's sleep goes in the calendar too. */
  save: boolean;
  window: number;
  /** A meeting only other people can agree to move. */
  ask: { id: string; mark: string; title: string; name: string; zone: string | null; times: Times[]; lines: string[]; text: string; after: { minutes: number; clashes: number } } | null;
  /** Other days with something to fix. */
  more: number;
};
export const findFix = findFixJs as unknown as (input: DayInput) => Fix | null;
/** "fixed" never moves by itself, "flexible" is the user's own task, "ours" a gym, walk and so on. */
export const kindOf = kindOfJs as unknown as (event: PlannerEvent, marks?: Settings["marks"]) => "fixed" | "flexible" | "ours";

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

type Followed = Pick<CalendarData, "now" | "nights" | "events" | "blocks">;
/** What to write when the user saves the plan. */
export const savedPlan = savedPlanJs as unknown as (state: PlanState, data: Followed) => Block[];
/** What to write by itself after a change, or null when the calendar is up to date. */
export const followPlan = followPlanJs as unknown as (state: PlanState, data: Followed) => Block[] | null;
export const withPlan = withPlanJs as unknown as (data: CalendarData, plan: Block[] | null) => CalendarData;
export const blockChanges = blockChangesJs as unknown as (
  desired: Block[],
  existing: Block[],
  now: number,
) => { create: Block[]; update: { id?: string; block: Block }[]; remove: Block[] };
/** "1h 15m" */
export const lengthLabel = lengthLabelJs as (minutes: number) => string;

/** Start times of the free half hours a client can book. */
export const freeSlots = freeSlotsJs as unknown as (input: {
  busy: { start: number; end: number }[];
  events: PlannerEvent[];
  state: PlanState;
  now: number;
}) => number[];

export type DayInput = { state: PlanState; data: CalendarData };
/** The times a day suggestion may use, with what it was based on. */
export const dayOptions = dayOptionsJs as unknown as (input: DayInput & { day: string }) => DayRequest;
export const daySchedule = dayScheduleJs as unknown as (input: DayInput & { day: string }) => string;
export const stillFree = stillFreeJs as unknown as (item: Times, day: string, input: DayInput) => boolean;
export const SUGGESTION_TITLES = TITLES as Record<OptionType, string>;

export const blockId = blockIdJs as (block: Pick<Block, "nightDate" | "type" | "part">) => string;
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
