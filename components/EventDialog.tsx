"use client";

import { useEffect, useState } from "react";
import { clockTimes, dateKey, dayLabel, hoursLabel, minuteOfDay, parseClock, timeLabel, wallTime, type Block, type EventChange } from "../lib/sleepPlanner";

export type OpenEvent = {
  /** Missing for an event that doesn't exist yet. */
  id?: string;
  /** Set for a sleep or to-do list block. Only its times can change. */
  block?: Block;
  /** The user has moved this block from its suggested time. */
  placed?: boolean;
  title: string;
  start: number;
  end: number;
  /** Where the event is now, when a drag has suggested new times. */
  saved?: { start: number; end: number };
  canEdit: boolean;
  repeats: boolean;
  guests: number;
  link: string | null;
  note?: string;
  /** Whether "Fix my day" may move it. Missing when the user can't choose. */
  flexible?: boolean;
  /** What that choice is saved under. */
  mark?: string;
};

type EventDialogProps = {
  event: OpenEvent;
  zone: string;
  busy: boolean;
  /** A real calendar emails guests about changes. The sample one doesn't. */
  emailsGuests: boolean;
  /** Both resolve to an error message, or null once saved. */
  onSave: (change: EventChange) => Promise<string | null>;
  onDelete: (id: string, notify: boolean) => Promise<string | null>;
  /** Puts a moved block back at its suggested time. */
  onReset?: () => Promise<string | null>;
  /** "Can move" or "Can't move" was chosen. */
  onMark?: (mark: string, flexible: boolean) => void;
  onClose: () => void;
};

// The value of a datetime-local input, as clock time in the plan's zone.
function toInput(ms: number, zone: string) {
  const minutes = minuteOfDay(ms, zone);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${dateKey(ms, zone)}T${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

// Null while a date is empty or its year is half typed.
function fromInput(value: string, zone: string) {
  if (!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d/.test(value)) return null;
  const [key, time] = value.split("T");
  return wallTime(key, parseClock(time), zone);
}

const LONGEST = 16 * 3_600_000;

const pill =
  "inline-flex min-h-9 items-center rounded-full px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b57d0] disabled:opacity-50";
const plain = `${pill} border border-[#747775] hover:bg-[#e9eef6]`;
const input =
  "min-h-11 w-full rounded-lg border border-[#747775] bg-white px-3 text-base text-[#1f1f1f] [color-scheme:light] focus-visible:outline-2 focus-visible:outline-[#0b57d0]";

export default function EventDialog({ event, zone, busy, emailsGuests, onSave, onDelete, onReset, onMark, onClose }: EventDialogProps) {
  const [title, setTitle] = useState(event.title);
  const { block } = event;
  // A block belongs to a night, so it only needs clock times. Its night gives the date.
  const show = (ms: number) => (block ? toInput(ms, zone).split("T")[1] : toInput(ms, zone));
  const [start, setStart] = useState(() => show(event.start));
  const [end, setEnd] = useState(() => show(event.end));
  const [length, setLength] = useState(event.end - event.start);
  const [confirming, setConfirming] = useState(false);
  const [flexible, setFlexible] = useState(event.flexible);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (key: KeyboardEvent) => key.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isNew = event.id === undefined;
  const notify = emailsGuests && event.guests > 0;

  /** The times typed so far. Null for a part that isn't complete. */
  function read(from: string, to: string) {
    if (!block) return { start: fromInput(from, zone), end: fromInput(to, zone) };
    if (!from || !to) return { start: null, end: null };
    return clockTimes(block, parseClock(from), parseClock(to), zone);
  }

  function changeStart(value: string) {
    setStart(value);
    const from = read(value, end).start;
    // The end follows the start, so the length stays the same.
    if (from !== null) setEnd(show(from + length));
  }

  function changeEnd(value: string) {
    setEnd(value);
    const { start: from, end: to } = read(start, value);
    if (from !== null && to !== null && to > from) setLength(to - from);
  }

  async function finish(work: Promise<string | null>) {
    setError("");
    const problem = await work;
    if (problem) setError(problem);
    else onClose();
  }

  function submit() {
    const { start: from, end: to } = read(start, end);
    if (from === null || to === null) return setError("Choose a start and an end.");
    if (to <= from) return setError("The end has to be after the start.");
    // An end just before the start would wrap around to nearly a whole day.
    if (block && to - from > LONGEST) return setError(`That is ${hoursLabel((to - from) / 3_600_000)} hours. Check the start and end.`);

    // Only send what changed, so the rest of the event is left as it was.
    const change: EventChange = { id: event.id, notify };
    const saved = event.saved ?? event;
    if (isNew || title.trim() !== event.title) change.title = title.trim();
    if (isNew || start !== show(saved.start) || end !== show(saved.end)) {
      change.times = { start: from, end: to };
    }
    if (change.title === undefined && !change.times) return onClose();
    void finish(onSave(change));
  }

  const typed = block ? read(start, end) : null;
  const typedHours = typed?.start && typed.end ? (typed.end - typed.start) / 3_600_000 : 0;
  const type = block ? "time" : "datetime-local";

  return (
    <div
      role="presentation"
      onMouseDown={(mouse) => mouse.target === mouse.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/20 p-4 sm:items-center"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? "New event" : event.title}
        className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl"
      >
        {event.canEdit ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(form) => {
              form.preventDefault();
              submit();
            }}
          >
            <h2 className="text-[22px]">{isNew ? "New event" : block ? `${event.title}, ${dayLabel(wallTime(block.nightDate, 720, zone), zone)} night` : "Edit event"}</h2>
            {!event.block && (
              <label className="flex flex-col gap-1 text-sm text-[#444746]">
                Title
                <input
                  autoFocus
                  value={title}
                  onChange={(field) => setTitle(field.target.value)}
                  placeholder="Untitled event"
                  className={input}
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm text-[#444746]">
              Starts
              <input type={type} autoFocus={!!block} required value={start} onChange={(field) => changeStart(field.target.value)} className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm text-[#444746]">
              Ends
              <input type={type} required value={end} onChange={(field) => changeEnd(field.target.value)} className={input} />
            </label>
            {block?.type === "sleep" && typedHours > 0 && typedHours * 3_600_000 <= LONGEST && (
              <p className="text-base font-medium">{hoursLabel(typedHours)} hours of sleep</p>
            )}
            <p className="text-xs leading-5 text-[#5e6266]">
              Times are in {zone.split("/").pop()!.replaceAll("_", " ")}.
              {event.repeats && " This event repeats. Only this one changes."}
              {notify && ` ${event.guests === 1 ? "1 guest" : `${event.guests} guests`} will get an email about any change.`}
            </p>
            {onMark && event.mark && flexible !== undefined && (
              <fieldset>
                <legend className="text-sm text-[#444746]">Fix my day</legend>
                <div className="mt-1 flex gap-2">
                  {[true, false].map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      aria-pressed={flexible === value}
                      onClick={() => {
                        setFlexible(value);
                        onMark(event.mark!, value);
                      }}
                      className={flexible === value ? `${pill} bg-[#d3e3fd] text-[#041e49]` : plain}
                    >
                      {value ? "Can move" : "Can't move"}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {error && (
              <p role="alert" className="text-sm text-[#b3261e]">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onReset && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void finish(onReset())}
                  className={`${pill} mr-auto text-[#0b57d0] hover:bg-[#f0f4f9]`}
                >
                  {block?.type === "sleep" ? "Use my usual sleep" : "Use suggested time"}
                </button>
              )}
              {!isNew && !event.block && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => (confirming ? void finish(onDelete(event.id!, notify)) : setConfirming(true))}
                  className={`${pill} mr-auto text-[#b3261e] hover:bg-[#fceeee]`}
                >
                  {!confirming ? "Delete" : notify ? "Delete and email guests?" : "Yes, delete it"}
                </button>
              )}
              <button type="button" onClick={onClose} className={plain}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className={`${pill} bg-[#0b57d0] text-white hover:bg-[#0e4eb5]`}>
                {busy ? "Saving…" : notify ? "Save and email guests" : "Save"}
              </button>
            </div>
          </form>
        ) : (
          <>
            <h2 className="text-[22px]">{event.title}</h2>
            <p className="mt-2 text-sm text-[#444746]">
              {timeLabel(event.start, zone)} to {timeLabel(event.end, zone)}
            </p>
            {event.note && <p className="mt-2 text-sm text-[#444746]">{event.note}</p>}
          </>
        )}
        {event.link && (
          <a
            href={event.link}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-block text-sm font-medium text-[#0b57d0] underline"
          >
            Open in Google Calendar ↗
          </a>
        )}
        {!event.canEdit && (
          <div className="mt-4 flex justify-end gap-2">
            {onReset && (
              <button type="button" disabled={busy} onClick={() => void finish(onReset())} className={`${pill} text-[#0b57d0] hover:bg-[#f0f4f9]`}>
                Use my usual sleep
              </button>
            )}
            <button type="button" autoFocus onClick={onClose} className={plain}>
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
