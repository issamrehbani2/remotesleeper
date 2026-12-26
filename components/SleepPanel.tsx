"use client";

import {
  hoursLabel,
  summarize,
  timeLabel,
  type Advice,
  type AdviceAction,
  type Block,
  type Decision,
  type Night,
  type PlannerEvent,
  type Preview,
  type Times,
} from "../lib/sleepPlanner";
import WeekStrip, { STATES } from "./WeekStrip";

/** What a choice would do to the calendar. Some, like keeping a night, change nothing. */
function previewFor(decision: Decision, action: AdviceAction) {
  if (action.preview) return action.preview;
  const { preview } = decision;
  if (action.do === "copy") return preview?.moves.length ? preview : undefined;
  return ["move", "protect", "release"].includes(action.do) ? preview : undefined;
}

type SleepPanelProps = {
  advice: Advice;
  /** The decision that is open, and drawn in the calendar. */
  openId?: string;
  onOpen: (id: string) => void;
  /** The night the panel is pointing at. */
  focus?: string;
  /** Only the events in the way of sleep. */
  events: PlannerEvent[];
  blocks: Block[];
  now: number;
  bedtime: number | null;
  onNight: (night: Night) => void;
  onEditItem: (item: { event: PlannerEvent } | { block: Block }) => void;
  onMoveBlock: (block: Block, times: Times) => Promise<string | null>;
  zone: string;
  /** Hours slept last night, once this morning's check-in is answered. */
  slept?: number;
  onCheckIn: (hours: number | null) => void;
  sample: boolean;
  busy: boolean;
  notice: string;
  error: string;
  copied: boolean;
  onAction: (action: AdviceAction) => void;
  /** Acts a choice out in the calendar, without making it. */
  onPreview: (preview: Preview | undefined) => void;
  onUndo?: () => void;
  onRemove?: () => void;
  onEdit?: () => void;
  onReset?: () => void;
  /** The booking link button, when there is a real calendar behind it. */
  booking?: React.ReactNode;
};

const linkStyle =
  "min-h-9 text-sm font-medium text-[#a8c7fa] hover:underline focus-visible:outline-2 focus-visible:outline-[#a8c7fa] disabled:opacity-50";

export default function SleepPanel({
  advice,
  openId,
  onOpen,
  focus,
  events,
  blocks,
  now,
  bedtime,
  onNight,
  onEditItem,
  onMoveBlock,
  zone,
  slept,
  onCheckIn,
  sample,
  busy,
  notice,
  error,
  copied,
  onAction,
  onPreview,
  onUndo,
  onRemove,
  onEdit,
  onReset,
  booking,
}: SleepPanelProps) {
  const { average } = summarize(advice.nights);
  const { status, decisions, around, nights } = advice;
  const [tonight] = nights;
  const planned = nights.some((night) => night.state === "protected");

  const openDecision = (decision: Decision) => (
    <div className="px-4 py-3">
      <h3 className="text-base font-medium leading-6">{decision.title}</h3>
      <p className="mt-1 text-sm leading-5">{decision.detail}</p>
      <p className="mt-1 text-sm leading-5 text-[#a9b5ca]">{decision.body}</p>
      {decision.actions.some((action) => previewFor(decision, action)) && (
        <p className="mt-1 text-sm leading-5 text-[#a9b5ca]">
          <span className="[@media(hover:none)]:hidden">Point at an option to see what it does. </span>
          Nothing changes until you choose.
        </p>
      )}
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
          className={`mt-2 block min-h-10 w-full rounded-full px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a8c7fa] disabled:opacity-50 ${
            action.primary
              ? "bg-[#a8c7fa] text-[#062e6f] hover:bg-[#c2d7fc]"
              : action.quiet
                ? "text-[#a8c7fa] hover:bg-white/10"
                : "border border-[#7f8fae] text-[#a8c7fa] hover:bg-white/10"
          }`}
        >
          {action.do === "copy" && copied ? "Copied" : action.label}
        </button>
      ))}
    </div>
  );

  return (
    <aside
      aria-label="Your sleep plan"
      className="mx-2 mb-3 flex shrink-0 flex-col gap-4 rounded-3xl bg-[#0d1830] p-4 text-[#eef2fa] [color-scheme:dark] md:mx-3 md:w-[320px] md:overflow-y-auto"
    >
      <header className="flex items-center justify-between">
        <p className="text-base font-medium">Sleep plan</p>
        {sample && (
          <p className="flex items-center gap-3">
            <span className="rounded-md bg-[#3d3014] px-2 py-0.5 text-xs font-medium text-[#f7d58d]">
              Sample data
            </span>
            <button type="button" onClick={onReset} className={linkStyle}>
              Start over
            </button>
          </p>
        )}
      </header>

      <div aria-live="polite">
        <h1 className="flex items-start gap-2 text-balance text-[22px] leading-7">
          <span
            aria-hidden="true"
            className={`mt-2 h-3 w-3 shrink-0 rounded-full ${status.safe ? "bg-[#7fd1a5]" : "bg-[#e08a78]"}`}
          />
          {status.title}
        </h1>
        <p className="mt-1 text-sm leading-5 text-[#a9b5ca]">{status.detail}</p>
      </div>

      <section aria-label="Morning check-in" className="rounded-2xl bg-[#1a2947] px-4 py-3">
        {slept === undefined ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const hours = Number(new FormData(event.currentTarget).get("hours"));
              if (hours >= 0 && hours <= 16) onCheckIn(hours);
            }}
          >
            <label htmlFor="slept" className="text-sm">
              How many hours did you sleep last night?
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id="slept"
                name="hours"
                type="number"
                min={0}
                max={16}
                step={0.5}
                required
                inputMode="decimal"
                className="min-h-10 w-24 rounded-lg border border-[#7f8fae] bg-transparent px-3 text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-full border border-[#7f8fae] px-4 text-sm font-medium text-[#a8c7fa] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a8c7fa] disabled:opacity-50"
              >
                Check in
              </button>
            </div>
          </form>
        ) : (
          <p className="flex items-center justify-between gap-2 text-sm">
            Last night: {hoursLabel(slept)} hours
            <button type="button" onClick={() => onCheckIn(null)} className={linkStyle}>
              Change
            </button>
          </p>
        )}
      </section>

      {tonight && (
        <section aria-label="Tonight" className="rounded-2xl bg-[#1a2947] px-4 py-3">
          <p className="flex justify-between gap-2 text-xs text-[#a9b5ca]">
            <span>Tonight</span>
            <span>{STATES[tonight.state]}</span>
          </p>
          <p className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg">
              {timeLabel(tonight.start, zone)} to {timeLabel(tonight.end, zone)}
            </span>
            <span className="text-sm">{hoursLabel(tonight.hours)} hours</span>
          </p>
        </section>
      )}

      <section aria-live="polite" aria-label="Your decisions">
        <h2 className="text-sm font-medium">
          {decisions.length ? `Needs your decision (${decisions.length})` : "Nothing to decide right now"}
        </h2>
        {!decisions.length && (
          <p className="mt-1 text-sm leading-5 text-[#a9b5ca]">Open Remote Sleeper to check for new clashes.</p>
        )}
        <ul className="mt-2 flex flex-col gap-2">
          {decisions.map((decision) => (
            <li key={decision.id} className="rounded-2xl bg-[#1a2947]">
              {decision.id === openId ? (
                openDecision(decision)
              ) : (
                <button
                  type="button"
                  aria-expanded={false}
                  onClick={() => onOpen(decision.id)}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-2xl px-4 py-2 text-left text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#a8c7fa]"
                >
                  {decision.title}
                  <span aria-hidden="true">›</span>
                </button>
              )}
            </li>
          ))}
        </ul>
        {busy && <p role="status" className="mt-2 text-sm text-[#a9b5ca]">Saving…</p>}
        {notice && (
          <p role="status" className="mt-2 text-sm text-[#a9b5ca]">
            {notice}{" "}
            {onUndo && (
              <button type="button" onClick={onUndo} disabled={busy} className={linkStyle}>
                Undo
              </button>
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-[#f2b8b5]">
            {error}
          </p>
        )}
      </section>

      <section aria-label="Your week">
        <h2 className="flex items-baseline justify-between gap-2 text-sm font-medium">
          {planned ? "Your week" : "Your week now"}
          <span className="text-xs font-normal text-[#a9b5ca]">{hoursLabel(average)} hours a night on average</span>
        </h2>
        <WeekStrip
          nights={nights}
          events={events}
          blocks={blocks}
          zone={zone}
          now={now}
          busy={busy}
          focus={focus}
          bedtime={bedtime}
          onNight={onNight}
          onEdit={onEditItem}
          onMoveBlock={onMoveBlock}
        />
        {planned && <p className="mt-1 text-xs leading-5 text-[#a9b5ca]">Drag a bar to change your sleep.</p>}
      </section>

      {around.length > 0 && (
        <section aria-label="Around your sleep">
          <h2 className="text-sm font-medium">Around your sleep</h2>
          <ul className="mt-1 text-sm text-[#a9b5ca]">
            {around.map((item) => (
              <li key={item.id} className="flex justify-between gap-2 py-1">
                <span>{item.label}</span>
                <span className="shrink-0">{item.time}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {booking}

      <footer className="mt-auto border-t border-white/15 pt-2 text-xs leading-5 text-[#a9b5ca]">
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
        <p>Planned time for sleep, not measured sleep. Not medical advice.</p>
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
