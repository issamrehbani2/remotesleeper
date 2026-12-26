"use client";

import { useState } from "react";
import {
  MINIMUM_HOURS,
  hoursLabel,
  lengthLabel,
  summarize,
  timeLabel,
  type Advice,
  type AdviceAction,
  type Decision,
  type Night,
  type Preview,
  type Tonight,
} from "../lib/sleepPlanner";

const HOUR = 3_600_000;

const heading = "font-[family-name:var(--font-outfit)] font-extrabold tracking-[-0.02em] text-balance";
const focusRing = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#FFC44D]";
const link = `min-h-11 text-left font-bold underline decoration-[#8A5560] decoration-2 underline-offset-4 hover:decoration-[#FFC44D] disabled:opacity-50 ${focusRing}`;
const button = `block min-h-11 w-full rounded-full border-2 px-5 py-2 font-bold disabled:opacity-50 ${focusRing}`;
const plain = `${button} border-[#8A5560] hover:border-white`;
const gold = `${button} border-[#FFC44D] bg-[#FFC44D] text-[#1D060B] hover:border-[#FFD98A] hover:bg-[#FFD98A]`;

/** What a choice would do to the calendar. Some, like keeping a night, change nothing. */
export function previewFor(decision: Decision, action: AdviceAction) {
  if (action.preview) return action.preview;
  return action.do === "protect" ? decision.preview : undefined;
}

type Side = { hours: string; note: string; short: boolean };

/** The nights as they would be after a change. */
function nightsAfter(nights: Night[], change: Preview): Night[] {
  return nights.map((night) => {
    const pieces = change.sleep.filter((item) => item.key === night.key);
    if (!pieces.length) return night;
    const hours = pieces.reduce((sum, item) => sum + item.end - item.start, 0) / HOUR;
    return { ...night, start: pieces[0].start, end: pieces.at(-1)!.end, hours, short: hours < MINIMUM_HOURS };
  });
}

/** The sleep before and after, in two numbers. Null when the hours stay the same. */
function compare(nights: Night[], after: Night[], focus: string | undefined, zone: string): [Side, Side] | null {
  const side = (list: Night[]): Side => {
    const night = focus && list.find((item) => item.key === focus);
    if (night) {
      return { hours: hoursLabel(night.hours), note: `${timeLabel(night.start, zone)} to ${timeLabel(night.end, zone)}`, short: night.short };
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

type SuggestionProps = {
  decision: Decision;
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

/** What is wrong and the buttons to fix it. The reasons wait behind a button. */
export function SuggestionCard({ decision, advice, zone, busy, copied, onAction, onPreview, onOpen, onEditEvent, quick }: SuggestionProps) {
  const [expanded, setExpanded] = useState(decision.id.startsWith("late:")); // its new times are in there
  const { nights, decisions } = advice;
  const change = decision.outcome ?? (decision.preview?.sleep.length ? decision.preview : undefined);
  const sides = change ? compare(nights, nightsAfter(nights, change), decision.focus, zone) : null;
  const hasPrimary = decision.actions.some((action) => action.primary);
  const kind = quick ? "Quick decision" : !hasPrimary ? "Good to know" : ["start", "shift", "checkin"].includes(decision.id) ? "Our suggestion" : "Needs your attention";
  const aboutMeeting = /^(invite|late|clash|short):/.test(decision.id);
  const at = decisions.indexOf(decision);
  const next = decisions[(at + 1) % decisions.length];

  return (
    <section aria-label={kind}>
      <p className={`pr-10 font-bold ${hasPrimary || quick ? "text-[#FFC44D]" : "text-[#C9AEB3]"}`}>
        {kind}
        {!quick && decisions.length > 1 && <span className="font-normal text-[#C9AEB3]"> · {at + 1} of {decisions.length}</span>}
      </p>
      <h2 className={`${heading} mt-1 text-2xl leading-tight`}>{decision.title}</h2>
      <div className="mt-4 flex flex-col gap-2">
        {decision.actions.map((action) => (
          <button
            key={`${action.do}-${action.label}`}
            type="button"
            disabled={busy}
            onClick={() => onAction(action)}
            // Not for a finger, as a tap already makes the choice.
            onPointerEnter={(event) => event.pointerType !== "touch" && onPreview(previewFor(decision, action))}
            onPointerLeave={() => onPreview(undefined)}
            onFocus={(event) => event.currentTarget.matches(":focus-visible") && onPreview(previewFor(decision, action))}
            onBlur={() => onPreview(undefined)}
            // "Not now" is a link, so the fixes stand out.
            className={action.primary ? gold : action.quiet ? `${link} self-center` : plain}
          >
            {action.do === "copy" && copied ? "Copied" : action.label}
          </button>
        ))}
      </div>
      <p className="mt-2 flex justify-between gap-4">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={link}>
          {expanded ? "Hide details" : aboutMeeting ? "Meeting details" : "Details"}
        </button>
        {!quick && decisions.length > 1 && (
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
  unsaved: "Not up to date in your calendar.",
  open: "Not saved in your calendar yet.",
};

type NightProps = {
  name: string;
  night: Night;
  /** Set when this is tonight. */
  tonight: Tonight | null;
  zone: string;
  now: number;
  /** Missing when there is nothing saved to change. */
  onEdit?: () => void;
};

/** One night: when, how long, and for tonight the steps that lead up to it. */
export function NightCard({ name, night, tonight, zone, now, onEdit }: NightProps) {
  return (
    <section aria-label={name}>
      <p className="font-bold text-[#C9AEB3]">{name}</p>
      <h2 className={`${heading} mt-1 text-2xl`}>
        {night.pieces.length === 0 && "No room for sleep"}
        {night.pieces.map((piece, index) => (
          <span key={piece.start} className="block">
            {index ? "Back to sleep" : "Sleep"} {timeLabel(piece.start, zone)} to {timeLabel(piece.end, zone)}
          </span>
        ))}
      </h2>
      {night.summary && <p className="mt-1.5 font-bold text-[#FFC44D]">{night.summary}</p>}
      <p className="mt-1 text-[#EBD9DC]">
        {lengthLabel(night.hours * 60)}. {tonight?.suggested ? "Our suggestion, not saved yet." : STATES[night.state]}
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
                className={`absolute top-1.5 left-[73px] h-3 w-3 rounded-full ring-4 ring-[#1D060B] ${step.id.startsWith("sleep") ? "bg-[#8088E6]" : "bg-[#C9AEB3]"}`}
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

const SOURCES = [
  ["At least 7 hours", "https://pmc.ncbi.nlm.nih.gov/articles/PMC4434546/"],
  ["Coffee", "https://pubmed.ncbi.nlm.nih.gov/36870101/"],
  ["To-do list", "https://pmc.ncbi.nlm.nih.gov/articles/PMC5758411/"],
];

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
        {SOURCES.map(([label, href]) => (
          <a key={href} href={href} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-white">
            {label}
          </a>
        ))}
      </p>
    </section>
  );
}
