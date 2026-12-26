"use client";

import { SUGGESTION_TITLES, timeLabel } from "../lib/sleepPlanner";
import type { OptionType } from "../lib/suggest";
import type { Idea } from "../lib/useDayIdeas";

/** In the middle of a sentence. */
export const ACTIVITY_NAMES: Record<OptionType, string> = {
  coffee: "coffee",
  gym: "gym",
  walk: "walk",
  focus: "focus time",
  break: "break",
  "wind-down": "wind-down",
};

const heading = "font-[family-name:var(--font-outfit)] text-2xl font-extrabold tracking-[-0.02em]";
const focusRing = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#FFC44D]";
const button = `min-h-11 rounded-full border-2 px-5 py-1.5 font-bold disabled:opacity-50 ${focusRing}`;
const gold = `${button} border-[#FFC44D] bg-[#FFC44D] text-[#1D060B] hover:border-[#FFD98A] hover:bg-[#FFD98A]`;
const plain = `${button} border-[#8A5560] hover:border-white`;
const bar = "mx-4 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-[#1D060B] px-4 py-3";

const Privacy = () => (
  <a href="/privacy.html" target="_blank" className="underline underline-offset-4 hover:text-white">
    Privacy
  </a>
);

/** Asked once. Nothing goes to the AI before a yes. */
export function ConsentBar({ onAnswer }: { onAnswer: (on: boolean) => void }) {
  return (
    <section aria-label="AI suggestions" className={bar}>
      <p className="min-w-60 flex-1">
        <b>Let AI plan around your schedule?</b>{" "}
        <span className="text-[#EBD9DC]">
          Only your busy times and sleep plan are sent to Google Gemini, never titles or names. <Privacy />
        </span>
      </p>
      <span className="flex gap-2">
        <button type="button" onClick={() => onAnswer(true)} className={gold}>
          Yes, turn on
        </button>
        <button type="button" onClick={() => onAnswer(false)} className={plain}>
          No thanks
        </button>
      </span>
    </section>
  );
}

/** One suggestion, with all its words. On the calendar, a short one only has room for a few. */
export function IdeaCard({ idea, zone, busy, onAccept, onReject }: { idea: Idea; zone: string; busy: boolean; onAccept: () => void; onReject: () => void }) {
  return (
    <section aria-label="Suggestion">
      <p className="pr-10 font-bold text-[#FFC44D]">{idea.ai ? "AI suggestion" : "Our suggestion"}</p>
      <h2 className={`${heading} mt-1`}>
        {SUGGESTION_TITLES[idea.type]}, {timeLabel(idea.start, zone)} to {timeLabel(idea.end, zone)}
      </h2>
      <p className="mt-1.5 text-[#EBD9DC]">{idea.reason}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={onAccept} className={gold}>
          Accept
        </button>
        <button type="button" disabled={busy} onClick={onReject} className={plain}>
          Reject
        </button>
      </div>
      <p className="mt-3 text-[15px] text-[#C9AEB3]">Accept adds it to Google Calendar with a reminder. You choose. Not medical advice.</p>
    </section>
  );
}

type AiProps = { on: boolean; status: "asking" | "ready"; count: number; usesAi: boolean; onSwitch: (on: boolean) => void };

/** The switch, and what it does. */
export function AiCard({ on, status, count, usesAi, onSwitch }: AiProps) {
  const found = count === 1 ? "1 suggestion is" : `${count} suggestions are`;
  return (
    <section aria-label="AI suggestions">
      <h2 className={`${heading} pr-10`}>AI suggestions</h2>
      <button type="button" role="switch" aria-checked={on} onClick={() => onSwitch(!on)} className={`mt-3 flex min-h-11 w-full items-center gap-3 rounded-lg text-left font-bold ${focusRing}`}>
        <span aria-hidden="true" className={`flex h-7 w-12 shrink-0 items-center rounded-full p-1 ${on ? "justify-end bg-[#FFC44D]" : "bg-[#6A3742]"}`}>
          <span className={`h-5 w-5 rounded-full ${on ? "bg-[#1D060B]" : "bg-white"}`} />
        </span>
        Plan today and tomorrow for me
      </button>
      {on && (
        <div role="status" className="mt-2 text-[#EBD9DC]">
          <p>
            {count ? `${found} on your calendar, in dashed boxes.` : status === "asking" ? "Looking at your day…" : "Nothing to suggest right now."}
          </p>
          {count > 0 && !usesAi && <p>{status === "asking" ? "These come from our own rules. The AI's will replace them soon." : "The AI isn't available right now, so these come from our own rules."}</p>}
        </div>
      )}
      <p className="mt-3 text-[15px] text-[#C9AEB3]">
        {count > 0 && usesAi ? "AI suggestions. " : ""}You choose. Not medical advice. When this is on, your busy times and sleep plan go to Google Gemini, never titles or names. <Privacy />
      </p>
    </section>
  );
}
