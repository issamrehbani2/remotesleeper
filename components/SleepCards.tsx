"use client";

import { useEffect, useRef, useState } from "react";
import {
  MINIMUM_HOURS,
  RESEARCH,
  hoursLabel,
  summarize,
  timeLabel,
  type Advice,
  type AdviceAction,
  type Block,
  type Decision,
  type Night,
  type Preview,
  type ResearchId,
  type Tonight,
} from "../lib/sleepPlanner";
import { REASONS, nightChoices } from "../lib/suggest";
import type { Suggestion } from "../lib/useSuggestion";
import { BLOCK_TITLES } from "./SleepCalendar";

const HOUR = 3_600_000;

const heading = "font-[family-name:var(--font-outfit)] font-extrabold tracking-[-0.02em] text-balance";
const focusRing = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#FFC44D]";
const link = `min-h-11 text-left font-bold underline decoration-[#8A5560] decoration-2 underline-offset-4 hover:decoration-[#FFC44D] disabled:opacity-50 ${focusRing}`;
const button = `block min-h-11 w-full rounded-full border-2 px-5 py-2 font-bold disabled:opacity-50 ${focusRing}`;
const plain = `${button} border-[#8A5560] hover:border-white`;
const gold = `${button} border-[#FFC44D] bg-[#FFC44D] text-[#1D060B] hover:border-[#FFD98A] hover:bg-[#FFD98A]`;

/** What a choice would do to the calendar. Some, like keeping a night, change nothing. */
export function previewFor(decision: Decision, action: AdviceAction): Preview | undefined {
  if (action.preview) return action.preview;
  const { preview } = decision;
  if (action.do === "copy") {
    if (!preview || preview.moves.length) return preview;
    // No new time is known yet, only that the meeting would leave this one.
    return { ...preview, sleep: [], away: preview.fix };
  }
  return ["move", "protect", "release"].includes(action.do) ? preview : undefined;
}

/** "9pm to 12:30am and 3:30am to 7am" */
const timesOf = ({ start, end, second }: { start: number; end: number; second?: { start: number; end: number } }, zone: string) =>
  [{ start, end }, ...(second ? [second] : [])].map((part) => `${timeLabel(part.start, zone)} to ${timeLabel(part.end, zone)}`).join(" and ");

function Research({ id }: { id: ResearchId }) {
  const { claim, source, url } = RESEARCH[id];
  return (
    <p className="text-[15px] text-[#C9AEB3]">
      {claim}{" "}
      <a href={url} target="_blank" rel="noreferrer" className={`underline underline-offset-4 hover:text-white ${focusRing}`}>
        {source} ↗
      </a>
    </p>
  );
}

type Side = { hours: string; note: string; short: boolean };

/** The nights as they would be after a change. */
function nightsAfter(nights: Night[], change: Preview): Night[] {
  return nights.map((night) => {
    const next = change.sleep.find((item) => item.key === night.key);
    if (!next) return night;
    const { start, end, second } = next;
    const hours = (end - start + (second ? second.end - second.start : 0)) / HOUR;
    return { ...night, start, end, second, hours, short: hours < MINIMUM_HOURS };
  });
}

/** The sleep before and after, in two numbers. Null when the hours stay the same. */
function compare(nights: Night[], after: Night[], focus: string | undefined, zone: string): [Side, Side] | null {
  const side = (list: Night[]): Side => {
    const night = focus && list.find((item) => item.key === focus);
    if (night) {
      return { hours: hoursLabel(night.hours), note: timesOf(night, zone), short: night.short };
    }
    const { average, short } = summarize(list);
    return {
      hours: hoursLabel(average),
      note: `a night, ${short === 0 ? "none short" : `${short} too short`}`,
      short: short > 0,
    };
  };
  const [from, to] = [side(nights), side(after)];
  return from.hours === to.hours ? null : [from, to];
}

function Hours({ label, side }: { label: string; side: Side }) {
  return (
    <div className="flex-1">
      <p className="text-[15px] text-[#C9AEB3]">{label}</p>
      <p className={`${heading} text-3xl`}>
        {side.hours} <span className="text-lg">hours</span>
      </p>
      <p className={`text-[15px] ${side.short ? "text-[#FFA58C]" : "text-[#EBD9DC]"}`}>{side.note}</p>
    </div>
  );
}

/** Long enough to pass over a row without opening it, and to slip off one without losing it. */
const OPEN_MS = 80;
const CLOSE_MS = 200;

// A phone's sheet resizes the calendar with it, so there it changes in one go.
const fold = "overflow-hidden motion-safe:md:transition-[height,visibility] motion-safe:md:duration-200";

/**
 * Rows that open while the mouse is on them, one at a time. A tap or the keyboard opens them too.
 * Every row opens to the same height, and the last one stays open on the way to the links
 * below. Otherwise the rows and links would jump away from under the mouse.
 */
function useRows(ids: string[], busy: boolean) {
  const [row, setRow] = useState<string>();
  const [height, setHeight] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const hovered = useRef<string>(undefined);
  const timers = useRef<{ open?: number; close?: number; next?: string }>({});
  const open = row !== undefined && ids.includes(row) ? row : undefined;

  const key = ids.join("|");
  useEffect(() => {
    const parts = [...(list.current?.querySelectorAll<HTMLElement>("[data-content]") ?? [])];
    const observer = new ResizeObserver(() => setHeight(Math.max(0, ...parts.map((part) => part.offsetHeight))));
    parts.forEach((part) => observer.observe(part));
    return () => observer.disconnect();
  }, [key]);

  useEffect(() => {
    const pending = timers.current;
    return () => [pending.open, pending.close].forEach((timer) => window.clearTimeout(timer));
  }, []);

  const stay = () => window.clearTimeout(timers.current.close);
  const leave = () => {
    window.clearTimeout(timers.current.open);
    timers.current.next = undefined;
    // The saving message covers the card, which looks like leaving it.
    if (busy) return;
    stay();
    timers.current.close = window.setTimeout(() => {
      hovered.current = undefined;
      setRow(undefined);
    }, CLOSE_MS);
  };

  return {
    open,
    card: { onPointerEnter: stay, onPointerLeave: leave },
    list: {
      ref: list,
      "data-grow": height,
      onPointerEnter: stay,
      onPointerLeave: (event: React.PointerEvent) => {
        window.clearTimeout(timers.current.open);
        timers.current.next = undefined;
        // Nothing above the rows moves when one closes.
        if (event.clientY <= event.currentTarget.getBoundingClientRect().top) leave();
      },
    },
    row: (id: string) => ({
      open: open === id,
      height,
      // Not on enter, which also happens when a row slides under a mouse that is standing still.
      onPointerMove: (event: React.PointerEvent) => {
        if (event.pointerType === "touch" || timers.current.next === id || (hovered.current === id && open === id)) return;
        window.clearTimeout(timers.current.open);
        timers.current.next = id;
        timers.current.open = window.setTimeout(() => {
          timers.current.next = undefined;
          hovered.current = id;
          setRow(id);
        }, OPEN_MS);
      },
      onToggle: (event: React.MouseEvent) => {
        // Already open under the mouse, so a click must not shut it. The keyboard has no detail.
        if (event.detail !== 0 && hovered.current === id && open === id) return;
        setRow(open === id ? undefined : id);
      },
    }),
  };
}

/** One suggestion on one line. What it is about waits until it is opened. */
function Row({ title, meta, badge, open, height, onPointerMove, onToggle, children }: {
  title: string;
  meta: string;
  badge?: string;
  open: boolean;
  /** Of what is inside, the same for every row. */
  height: number;
  onPointerMove: (event: React.PointerEvent) => void;
  onToggle: (event: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <li onPointerMove={onPointerMove} className={`overflow-hidden rounded-[14px] bg-[#1D060B] ${open ? "ring-2 ring-[#FFC44D]" : ""}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={`flex min-h-13 w-full items-center gap-3 rounded-[14px] px-4 py-2 text-left hover:bg-[#2A0A11] ${focusRing}`}
      >
        <span className="font-bold">
          {title}
          {badge && <span className="block text-[14px] font-normal text-[#FFC44D]">{badge}</span>}
        </span>
        <span className="ml-auto shrink-0 text-[15px] text-[#C9AEB3]">{meta}</span>
        <span aria-hidden="true" className={`text-[#C9AEB3] motion-safe:transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      <div data-fold style={{ height: open ? height : 0 }} className={`${fold} ${open ? "visible" : "invisible"}`}>
        <div data-content className="flex flex-col gap-2.5 px-4 pt-1 pb-4">{children}</div>
      </div>
    </li>
  );
}

const ideaBlock = ({ type, start, end, evidence }: NonNullable<Decision["support"]>["options"][number], day: string): Block => ({
  type,
  nightDate: day,
  title: BLOCK_TITLES[type],
  start,
  end,
  description: `${RESEARCH[evidence].claim}\n${RESEARCH[evidence].source}: ${RESEARCH[evidence].url}`,
});

/** A few words for each way to fix a night. The full story is in its row. */
function shortTitle({ kind, groups, event }: AdviceAction) {
  const title = {
    move: groups ? `Move ${groups[0].title}` : "Move the meeting",
    ask: "Ask for another time",
    split: "Sleep in two parts",
    refit: "Sleep in one stretch",
    makeup: "Make it up later",
    nap: "Take a nap",
  }[kind!];
  return event ? `Accept, ${title[0].toLowerCase()}${title.slice(1)}` : title;
}

function shortMeta({ kind, hours = 0, extra = [] }: AdviceAction) {
  if (kind === "makeup") return `+${hoursLabel(extra.reduce((sum, night) => sum + night.gained, 0) / 60)} h later`;
  return `${kind === "ask" ? "maybe " : ""}${hoursLabel(hours)} h`;
}

type SuggestionProps = {
  decision: Decision;
  /** Which choice the AI, or else our own rules, would make. Null when there is nothing to choose between. */
  suggestion: Suggestion | null;
  /** Activities already in the calendar on the day it is about. */
  added: Block["type"][];
  /** `done` when nothing is left to add. */
  onAdd: (blocks: Block[], done: boolean) => void;
  advice: Advice;
  zone: string;
  busy: boolean;
  copied: boolean;
  onAction: (action: AdviceAction) => void;
  /** Acts a choice out in the calendar, without making it. */
  onPreview: (preview: Preview | undefined) => void;
  onOpen: (id: string) => void;
  /** Opens the meeting that was clicked, to change it by hand. */
  onEditEvent?: () => void;
  /** Set when a change brought this up by itself. */
  quick: boolean;
};

/** What is wrong and the ways to fix it, a line each. The reasons wait until one is opened. */
export function SuggestionCard({ decision, suggestion, added, onAdd, advice, zone, busy, copied, onAction, onPreview, onOpen, onEditEvent, quick }: SuggestionProps) {
  const [expanded, setExpanded] = useState(false);
  const { nights, decisions } = advice;
  const change = decision.outcome ?? (decision.preview?.sleep.length ? decision.preview : undefined);
  const sides = change ? compare(nights, nightsAfter(nights, change), decision.focus, zone) : null;
  const { support } = decision;
  const choices = nightChoices(decision);
  const pick = support ? undefined : suggestion?.picks?.[0];
  // With one way to go, a button says enough.
  const rows = !support && choices.length > 1 ? choices : [];
  const best = pick && choices[pick.n - 1];
  const hasPrimary = support !== undefined || rows.length > 0 || decision.actions.some((action) => action.primary);
  const ideas = (support && suggestion?.picks ? suggestion.picks : []).flatMap(({ n, reason }) => {
    const option = support!.options[n - 1];
    return option ? [{ ...option, reason }] : [];
  });
  const left = ideas.filter((idea) => !added.includes(idea.type));
  const menu = useRows(support ? left.map((idea) => idea.type) : rows.map((action) => action.label), busy);

  // The open row is acted out in the calendar.
  const openIdea = left.find((idea) => idea.type === menu.open);
  const openChoice = rows.find((action) => action.label === menu.open);
  const shown = JSON.stringify(
    openIdea ? { fix: [], moves: [], sleep: [], add: [ideaBlock(openIdea, support!.day)] } : ((openChoice && previewFor(decision, openChoice)) ?? null),
  );
  useEffect(() => {
    onPreview(JSON.parse(shown) ?? undefined);
    return () => onPreview(undefined);
  }, [shown, onPreview]);
  const rest = () => onPreview(JSON.parse(shown) ?? undefined);

  const kind = support ? "Our suggestion" : quick ? "Quick decision" : !hasPrimary ? "Good to know" : ["start", "shift", "checkin"].includes(decision.id) ? "Our suggestion" : "Needs your attention";
  const aboutMeeting = /^(invite|late|clash|short):/.test(decision.id);
  const at = decisions.findIndex((item) => item.id === decision.id);
  const next = decisions[(at + 1) % decisions.length];

  return (
    <section aria-label={kind} {...menu.card}>
      <p className={`pr-10 font-bold ${hasPrimary || quick ? "text-[#FFC44D]" : "text-[#C9AEB3]"}`}>
        {kind}
        {(!quick || support) && decisions.length > 1 && <span className="font-normal text-[#C9AEB3]"> · {at + 1} of {decisions.length}</span>}
      </p>
      <h2 className={`${heading} mt-1 text-2xl leading-tight`}>{decision.title}</h2>
      {support && <p className="mt-1 text-[#EBD9DC]">{decision.detail}</p>}
      {rows.length > 0 && (
        <ul {...menu.list} className="mt-4 flex flex-col gap-2">
          {rows.map((action) => (
            <Row
              key={action.label}
              title={shortTitle(action)}
              meta={shortMeta(action)}
              badge={action === best ? (suggestion?.ai ? "AI pick" : "Our pick") : undefined}
              {...menu.row(action.label)}
            >
              <p>{action.label}.</p>
              <p className="text-[16px] text-[#EBD9DC]">{action === best ? pick!.reason : REASONS[action.kind!]}</p>
              {action.evidence?.[0] && <Research id={action.evidence[0]} />}
              <button type="button" disabled={busy} onClick={() => onAction(action)} className={`${gold} mt-1`}>
                {action.do !== "copy" ? "Do this" : copied ? "Copied" : "Copy a message"}
              </button>
            </Row>
          ))}
        </ul>
      )}
      {ideas.length > 0 && (
        <ul {...menu.list} className="mt-4 flex flex-col gap-2">
          {ideas.map((idea) =>
            added.includes(idea.type) ? (
              <li key={idea.type} className="flex min-h-13 items-center justify-between rounded-[14px] border border-[#6A3742] px-4 text-[#C9AEB3]">
                {BLOCK_TITLES[idea.type]} <span className="text-[15px]">Added ✓</span>
              </li>
            ) : (
              <Row
                key={idea.type}
                title={BLOCK_TITLES[idea.type]}
                meta={timeLabel(idea.start, zone)}
                {...menu.row(idea.type)}
              >
                <p className="text-[16px] text-[#EBD9DC]">
                  {timeLabel(idea.start, zone)} to {timeLabel(idea.end, zone)}. {idea.reason}
                </p>
                <Research id={idea.evidence} />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAdd([ideaBlock(idea, support!.day)], left.length === 1)}
                  className={`${gold} mt-1`}
                >
                  Add to my calendar
                </button>
              </Row>
            ),
          )}
        </ul>
      )}
      {left.length > 1 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onAdd(left.map((idea) => ideaBlock(idea, support!.day)), true)}
          className={`${link} mt-2 block w-full !text-center`}
        >
          Add all {left.length}
        </button>
      )}
      <div className={`${support || rows.length ? "mt-1" : "mt-4"} flex flex-col gap-2`}>
        {decision.actions.filter((action) => !rows.includes(action)).map((action) => (
          <button
            key={`${action.do}-${action.label}`}
            type="button"
            disabled={busy}
            onClick={() => onAction(action)}
            // Not for a finger, as a tap already makes the choice.
            onPointerEnter={(event) => event.pointerType !== "touch" && onPreview(previewFor(decision, action))}
            onPointerLeave={rest}
            onFocus={(event) => event.currentTarget.matches(":focus-visible") && onPreview(previewFor(decision, action))}
            onBlur={rest}
            // "Leave it" is a link, so the fixes stand out.
            className={action.primary ? gold : action.quiet ? `${link} self-center` : plain}
          >
            {action.do === "copy" && copied ? "Copied" : action.label}
          </button>
        ))}
      </div>
      <p className="mt-2 flex justify-between gap-4">
        {!support && (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={link}>
            {expanded ? "Hide details" : aboutMeeting ? "Meeting details" : "Details"}
          </button>
        )}
        {(!quick || support) && decisions.length > 1 && (
          <button type="button" onClick={() => onOpen(next.id)} className={`${link} ml-auto`}>
            Next suggestion
          </button>
        )}
      </p>
      {expanded && (
        <div className="mt-2 border-t border-[#6A3742] pt-3">
          <p className="text-[#EBD9DC]">
            {decision.detail} {!(sides && decision.outcome) && decision.body}
          </p>
          {sides && (
            <div className="mt-4 flex items-start gap-3 rounded-[14px] bg-[#1D060B] px-4 py-3">
              <Hours label="Now" side={sides[0]} />
              <span aria-hidden="true" className="mt-6 text-xl text-[#C9AEB3]">
                →
              </span>
              <Hours label={decision.outcome?.label ?? "With this change"} side={sides[1]} />
            </div>
          )}
          {decision.changes && (
            <ul className="mt-3 list-disc pl-5 text-[16px] text-[#EBD9DC]">
              {decision.changes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {onEditEvent && (
            <button type="button" onClick={onEditEvent} className={`${link} mt-2`}>
              Open this meeting
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const STATES: Record<Night["state"], string> = {
  protected: "Saved in your calendar.",
  short: `Under the ${MINIMUM_HOURS} hours you need.`,
  clash: "A meeting overlaps it.",
  unsaved: "Not up to date in your calendar.",
  open: "Not saved in your calendar yet.",
};

type NightProps = {
  name: string;
  night: Night;
  /** Set when this is tonight. */
  tonight: Tonight | null;
  /** A nap planned for the day after. */
  nap?: { label: string; time: string };
  zone: string;
  now: number;
  /** Missing when there is nothing saved to change. */
  onEdit?: () => void;
};

/** One night: when, how long, and for tonight the steps that lead up to it. */
export function NightCard({ name, night, tonight, nap, zone, now, onEdit }: NightProps) {
  const times = tonight ?? night;
  return (
    <section aria-label={name}>
      <p className="font-bold text-[#C9AEB3]">{name}</p>
      <h2 className={`${heading} mt-1 text-2xl`}>
        Sleep {timesOf(times, zone)}
      </h2>
      <p className="mt-1 text-[#EBD9DC]">
        {hoursLabel(times.hours)} hours. {tonight?.suggested ? "Our suggestion, not saved yet." : STATES[night.state]}
      </p>
      {tonight && (
        <ol aria-label="Tonight, step by step" className="mt-4 rounded-[14px] bg-[#1D060B] p-4">
          {tonight.steps.map((step, index) => (
            <li key={step.id} className="relative grid grid-cols-[68px_1fr] gap-x-6 pb-3.5 last:pb-0">
              {index < tonight.steps.length - 1 && (
                <span aria-hidden="true" className="absolute top-3 -bottom-3 left-[78px] w-0.5 bg-[#6A3742]" />
              )}
              <span
                aria-hidden="true"
                className={`absolute top-1.5 left-[73px] h-3 w-3 rounded-full ring-4 ring-[#1D060B] ${step.id === "sleep" ? "bg-[#8088E6]" : "bg-[#C9AEB3]"}`}
              />
              <span className="text-right text-[#C9AEB3] tabular-nums">{step.at <= now ? "Now" : timeLabel(step.at, zone)}</span>
              <span>
                <span className="font-bold">{step.label}</span>
                {step.note && <span className="block text-[15px] text-[#C9AEB3]">{step.note}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {nap && (
        <p className="mt-3 text-[#EBD9DC]">
          <b>{nap.time}</b> {nap.label}
        </p>
      )}
      {onEdit && (
        <button type="button" onClick={onEdit} className={`${plain} mt-4`}>
          Change these times
        </button>
      )}
    </section>
  );
}

/** Hours slept last night, asked once a day. */
export function CheckInCard({ slept, busy, onCheckIn }: { slept?: number; busy: boolean; onCheckIn: (hours: number) => void }) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const hours = Number(new FormData(event.currentTarget).get("hours"));
        if (hours >= 0 && hours <= 16) onCheckIn(hours);
      }}
    >
      <label htmlFor="slept" className={`${heading} block pr-10 text-2xl leading-tight`}>
        How long did you sleep last night?
      </label>
      <p className="mt-1.5 text-[#EBD9DC]">After a short night, we help you keep tonight clear.</p>
      <div className="mt-4 flex items-center gap-3">
        <input
          id="slept"
          name="hours"
          type="number"
          min={0}
          max={16}
          step={0.5}
          required
          defaultValue={slept}
          inputMode="decimal"
          className={`min-h-12 w-20 rounded-[10px] bg-white px-3 font-bold text-[#340C14] [color-scheme:light] ${focusRing}`}
        />
        hours
        <button type="submit" disabled={busy} className={`${gold} ml-auto !w-auto`}>
          Save
        </button>
      </div>
    </form>
  );
}

const TODO_LIST = "https://pmc.ncbi.nlm.nih.gov/articles/PMC5758411/";

/** Settings, and where the advice comes from. */
export function MoreCard({ googleUrl, busy, onEdit, onRemove }: { googleUrl?: string; busy: boolean; onEdit?: () => void; onRemove?: () => void }) {
  return (
    <section aria-label="More">
      <h2 className={`${heading} text-2xl`}>More</h2>
      <div className="mt-2 flex flex-col items-start">
        {googleUrl && (
          <a href={googleUrl} target="_blank" rel="noreferrer" className={`${link} flex items-center`}>
            Open in Google Calendar ↗
          </a>
        )}
        {onEdit && (
          <button type="button" onClick={onEdit} disabled={busy} className={link}>
            Edit my answers
          </button>
        )}
        {onRemove && (
          <button type="button" onClick={onRemove} disabled={busy} className={link}>
            Remove my sleep from the calendar
          </button>
        )}
      </div>
      <p className="mt-3 text-[15px] text-[#C9AEB3]">
        These are planned times, not measured sleep, and not medical advice. If you sleep badly for weeks, talk to a
        doctor.
      </p>
      <p className="mt-2 flex flex-wrap gap-x-4 text-[15px] text-[#C9AEB3]">
        Why we suggest this:
        {[...Object.values(RESEARCH), { source: "To-do list", url: TODO_LIST, claim: "" }].map(({ source, url, claim }) => (
          <a key={url} href={url} title={claim || undefined} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-white">
            {source}
          </a>
        ))}
      </p>
    </section>
  );
}
