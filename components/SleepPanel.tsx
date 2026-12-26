"use client";

import {
  dayLabel,
  hoursLabel,
  summarize,
  timeLabel,
  wallTime,
  clockLabel,
  type Advice,
  type AdviceAction,
  type PlannerEvent,
} from "../lib/sleepPlanner";

const HOUR = 3_600_000;

// The panel shows 9pm to 1:30pm the next day, wider if a night needs it.
function axisFor(advice: Advice, zone: string) {
  let from = 21;
  let to = 37.5;
  for (const night of advice.nights) {
    const midnight = wallTime(night.key, 0, zone);
    from = Math.min(from, Math.floor((night.start - midnight) / HOUR));
    to = Math.max(to, Math.ceil((night.end - midnight) / HOUR) + 1);
  }
  return { from, to };
}

function Lantern({ left, lit, label }: { left: number; lit: boolean; label: string }) {
  return (
    <svg
      viewBox="0 0 18 28"
      role="img"
      aria-label={label}
      className="night-lantern absolute top-2 -ml-2 h-7 w-4"
      style={{
        left: `${left}%`,
        opacity: lit ? 1 : 0.7,
        filter: lit ? "drop-shadow(0 0 6px rgba(240,169,79,.75))" : undefined,
      }}
    >
      <title>{label}</title>
      <path d="M4 6 Q9 1 14 6 L16 20 Q9 24 2 20 Z" fill="#f0a94f" />
      <path d="M7 7 Q9 5 11 7 L12 18 Q9 20 6 18 Z" fill="#ffe2a8" />
      <path d="M4 23 Q9 26 14 23" fill="none" stroke="#f0a94f" strokeWidth="1.5" />
    </svg>
  );
}

type SleepPanelProps = {
  advice: Advice;
  events: PlannerEvent[];
  zone: string;
  sample: boolean;
  busy: boolean;
  notice: string;
  error: string;
  copied: boolean;
  onAction: (action: AdviceAction) => void;
  onUndo?: () => void;
  onRemove?: () => void;
  onEdit?: () => void;
  onReset?: () => void;
};

const linkStyle =
  "min-h-9 text-sm font-medium text-[#0b57d0] hover:underline focus-visible:outline-2 focus-visible:outline-[#0b57d0] disabled:opacity-50";

export default function SleepPanel({
  advice,
  events,
  zone,
  sample,
  busy,
  notice,
  error,
  copied,
  onAction,
  onUndo,
  onRemove,
  onEdit,
  onReset,
}: SleepPanelProps) {
  const { from, to } = axisFor(advice, zone);
  const position = (hour: number) => ((hour - from) / (to - from)) * 100;
  const { average, short } = summarize(advice.nights);

  return (
    <aside
      aria-label="Your sleep plan"
      className="mx-2 mb-3 flex shrink-0 flex-col gap-4 rounded-3xl bg-white p-4 md:mx-3 md:w-[320px] md:overflow-y-auto"
    >
      <header className="flex items-center justify-between">
        <p className="text-base font-medium">Sleep plan</p>
        {sample && (
          <p className="flex items-center gap-3">
            <span className="rounded-md bg-[#fef7e0] px-2 py-0.5 text-xs font-medium text-[#8a4b08]">
              Sample data
            </span>
            <button type="button" onClick={onReset} className={linkStyle}>
              Start over
            </button>
          </p>
        )}
      </header>

      <div aria-live="polite">
        <h1 className="text-balance text-[22px] leading-7">{advice.title}</h1>
        <p className="mt-1 text-sm leading-5 text-[#444746]">{advice.detail}</p>
      </div>

      {advice.nights.length > 0 && <section aria-label="Your nights" className="rounded-2xl bg-[#0d1830] px-3 py-2 text-[#eef2fa]">
        <div aria-hidden="true" className="relative ml-10 h-5 text-[10px] leading-5 text-[#a9b5ca]">
          {[24, 27, 30, 33, 36].map((hour) => (
            <span key={hour} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${position(hour)}%` }}>
              {clockLabel(hour * 60)}
            </span>
          ))}
        </div>
        {advice.nights.map((night) => {
          const midnight = wallTime(night.key, 0, zone);
          const hourOf = (ms: number) => (ms - midnight) / HOUR;
          const meetings = events.filter(
            (event) => event.status === "fixed" && hourOf(event.end) > from && hourOf(event.start) < to && hourOf(event.start) >= 21,
          );
          const spoken = `Sleep ${timeLabel(night.start, zone)} to ${timeLabel(night.end, zone)}, ${hoursLabel(night.hours)} hours`;
          return (
            <div
              key={night.key}
              className={`grid h-11 grid-cols-[40px_1fr] items-center border-t border-white/10 ${night.key === advice.focus ? "bg-white/5" : ""}`}
            >
              <b className="text-xs font-medium text-[#a9b5ca]">{dayLabel(midnight + 12 * HOUR, zone, "short")}</b>
              <div className="relative h-full overflow-hidden">
                <div
                  role="img"
                  aria-label={spoken}
                  title={spoken}
                  className="night-bar absolute top-3 h-5 overflow-hidden whitespace-nowrap rounded-full text-center text-xs font-semibold leading-5"
                  style={{
                    left: `${position(hourOf(night.start))}%`,
                    width: `${(night.hours / (to - from)) * 100}%`,
                    backgroundColor: night.short ? "#e08a78" : "#5f86c9",
                    color: night.short ? "#2a0f0a" : "#fff",
                  }}
                >
                  {hoursLabel(night.hours)} h
                </div>
                {meetings.map((event) => (
                  <Lantern
                    key={event.id}
                    left={position(hourOf((event.start + event.end) / 2))}
                    lit={hourOf(event.start) < 29}
                    label={`${event.title}, ${timeLabel(event.start, zone)} to ${timeLabel(event.end, zone)}`}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </section>}

      {advice.nights.length > 0 && <dl className="grid auto-cols-fr grid-flow-col gap-2">
        <div className="flex flex-col-reverse rounded-xl bg-[#f0f4f9] px-3 py-2">
          <dt className="text-xs text-[#444746]">{advice.nights.length === 1 ? "time for sleep" : "average time for sleep"}</dt>
          <dd className="text-2xl">{hoursLabel(average)} h</dd>
        </div>
        {advice.nights.length > 1 && <div className="flex flex-col-reverse rounded-xl bg-[#f0f4f9] px-3 py-2">
          <dt className="text-xs text-[#444746]">nights under 7 hours</dt>
          <dd className="text-2xl">{short}</dd>
        </div>}
      </dl>}

      <section aria-live="polite">
        <p className="text-sm leading-6">{advice.body}</p>
        {advice.actions.map((action) => (
          <button
            key={`${action.do}-${action.label}`}
            type="button"
            disabled={busy}
            onClick={() => onAction(action)}
            className={`mt-2 block min-h-10 w-full rounded-full px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b57d0] disabled:opacity-50 ${
              action.primary
                ? "bg-[#0b57d0] text-white hover:bg-[#0e4eb5]"
                : action.quiet
                  ? "text-[#0b57d0] hover:bg-[#f0f4f9]"
                  : "border border-[#747775] text-[#0b57d0] hover:bg-[#f0f4f9]"
            }`}
          >
            {action.do === "copy" && copied ? "Copied" : action.label}
          </button>
        ))}
        {busy && <p role="status" className="mt-2 text-sm text-[#444746]">Saving…</p>}
        {notice && (
          <p role="status" className="mt-2 text-sm text-[#444746]">
            {notice}{" "}
            {onUndo && (
              <button type="button" onClick={onUndo} disabled={busy} className={linkStyle}>
                Undo
              </button>
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-[#b3261e]">
            {error}
          </p>
        )}
      </section>

      <footer className="mt-auto border-t border-[#dde3ea] pt-2 text-xs leading-5 text-[#5e6266]">
        {!sample && (
          <p className="flex flex-wrap gap-x-4">
            <button type="button" onClick={onEdit} disabled={busy} className={linkStyle}>
              Edit my answers
            </button>
            <button type="button" onClick={onRemove} disabled={busy} className={linkStyle}>
              Remove my sleep blocks
            </button>
          </p>
        )}
        {sample && <p>A made-up week for Maya, not your calendar.</p>}
        <p>Hours are time protected for sleep, not measured sleep. General suggestions, not medical advice.</p>
        <p>
          <a
            className="underline"
            href="https://pmc.ncbi.nlm.nih.gov/articles/PMC4434546/"
            target="_blank"
            rel="noreferrer"
          >
            Why at least 7 hours?
          </a>
        </p>
      </footer>
    </aside>
  );
}
