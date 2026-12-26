// Typed entry point to the plain JavaScript planner in ./planner.
import { advise as adviseJs } from "./planner/advice.js";
import { applyFollowUp as applyJs, describeHistory as describeJs, followUps as followUpsJs } from "./planner/followups.js";
import { desiredBlocks as desiredJs, planWeek as planWeekJs, sleepLength as sleepLengthJs, summarize as summarizeJs } from "./planner/plan.js";
import { makeSample as makeSampleJs, sampleSource as sampleSourceJs, SAMPLE_SETTINGS as SAMPLE } from "./planner/sample.js";
import { freeSlots as freeSlotsJs } from "./planner/slots.js";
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
  private: boolean;
  link: string | null;
};

export type Block = {
  id?: string;
  type: "sleep" | "wind-down" | "nap";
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

export type PlanState = {
  settings: Settings;
  /** Chosen bedtime, in minutes after the evening's midnight. Null until accepted. */
  window: number | null;
  kept?: Record<string, string>;
  dismissed?: Record<string, true>;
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

export type Source = {
  sample: boolean;
  load(options?: { history?: boolean }): Promise<CalendarData>;
  /** Events in another stretch of time, for showing other weeks. */
  range?(from: number, to: number): Promise<PlannerEvent[]>;
  sync(desired: Block[]): Promise<void>;
  move(id: string, start: number, end: number): Promise<void>;
  accept?(id: string): Promise<void>;
  remove(): Promise<number>;
};

export type Night = {
  key: string;
  start: number;
  end: number;
  hours: number;
  full: boolean;
  short: boolean;
  moved: boolean;
};

export type Move = { id: string; start: number; end: number; from: { start: number; end: number } };

export type AdviceAction = {
  do: "protect" | "move" | "nap" | "keep" | "copy" | "open" | "dismiss" | "accept";
  label: string;
  primary?: boolean;
  quiet?: boolean;
  window?: number;
  groups?: { title: string; moves: Move[] }[];
  night?: string;
  signature?: string;
  text?: string;
  url?: string;
  key?: string;
  event?: string;
};

export type Advice = {
  id: string;
  nights: Night[];
  focus?: string;
  title: string;
  detail: string;
  body: string;
  actions: AdviceAction[];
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
) => Night[];

export const desiredBlocks = desiredJs as unknown as (
  nights: Night[],
  events: PlannerEvent[],
  settings: Settings,
  now: number,
) => Block[];

/** Start times of the free half hours a client can book. */
export const freeSlots = freeSlotsJs as unknown as (input: {
  busy: { start: number; end: number }[];
  events: PlannerEvent[];
  state: PlanState;
  now: number;
}) => number[];

export const summarize = summarizeJs as (nights: Night[]) => { average: number; short: number };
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
export const nightKeys = time.nightKeys as (now: number, zone: string, count: number) => string[];
export const wallTime = time.wallTime as (key: string, minutes: number, zone: string) => number;
export const timeLabel = time.timeLabel as (ms: number, zone: string) => string;
export const hoursLabel = time.hoursLabel as (hours: number) => string;
export const dayLabel = time.dayLabel as (ms: number, zone: string, style?: "long" | "short") => string;
export const parseClock = time.parseClock as (value: string) => number;
