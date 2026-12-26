"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  clockLabel,
  dayLabel,
  hoursLabel,
  timeLabel,
  wallTime,
  type Block,
  type Night,
  type PlannerEvent,
  type Times,
} from "../lib/sleepPlanner";

const HOUR = 3_600_000;
const STEP = HOUR / 4;
const HOUR_WIDTH = 18;
const EDGE = 8;

export const STATES: Record<Night["state"], string> = {
  protected: "Protected",
  short: "Short",
  clash: "Meeting overlaps",
  unsaved: "Not in your calendar yet",
  open: "Not protected yet",
};

// Solid once it's protected, coral when it needs care, outlined until then.
function barStyle({ state }: Night) {
  if (state === "short" || state === "clash") return { backgroundColor: "#e08a78", color: "#2a0f0a" };
  if (state === "protected") return { backgroundColor: "#5c6bc0", color: "#fff" };
  return { boxShadow: "inset 0 0 0 2px #8c9eff", color: "#dfe5ff" };
}

type Drag = { key: string; x: number; part: "all" | "start" | "end"; from: Times; latest: Times };

type WeekStripProps = {
  nights: Night[];
  /** The events in the way of sleep. Others aren't drawn. */
  events: PlannerEvent[];
  blocks: Block[];
  zone: string;
  now: number;
  busy: boolean;
  /** The night to highlight. */
  focus?: string;
  /** The chosen bedtime. The strip scrolls back to the nights when it changes. */
  bedtime: number | null;
  onNight: (night: Night) => void;
  onEdit: (item: { event: PlannerEvent } | { block: Block }) => void;
  onMoveBlock: (block: Block, times: Times) => Promise<string | null>;
};

/** Each night from noon to noon. Drag the background to look around, or a bar to change the sleep. */
export default function WeekStrip({
  nights,
  events,
  blocks,
  zone,
  now,
  busy,
  focus,
  bedtime,
  onNight,
  onEdit,
  onMoveBlock,
}: WeekStripProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; left: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const [draft, setDraft] = useState<(Times & { key: string }) | null>(null);

  const hourOf = (night: Night, ms: number) => (ms - wallTime(night.key, 0, zone)) / HOUR;
  const from = 12;
  const to = Math.max(36, ...nights.map((night) => Math.ceil(hourOf(night, night.end)) + 1));
  const x = (hour: number) => (hour - from) * HOUR_WIDTH;
  const first = Math.min(...nights.map((night) => hourOf(night, night.start)));

  // Only when the plan changes, so it doesn't jump after a bar is dragged.
  const firstRef = useRef(first);
  useEffect(() => {
    firstRef.current = first;
  });
  useEffect(() => {
    scroller.current?.scrollTo({ left: (firstRef.current - 1 - from) * HOUR_WIDTH });
  }, [bedtime]);

  function startPan(event: PointerEvent<HTMLDivElement>) {
    // Fingers already scroll it.
    if (event.pointerType === "touch" || event.button !== 0 || (event.target as Element).closest("button")) return;
    pan.current = { x: event.clientX, left: event.currentTarget.scrollLeft };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function movePan(event: PointerEvent<HTMLDivElement>) {
    if (pan.current) event.currentTarget.scrollLeft = pan.current.left - (event.clientX - pan.current.x);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, night: Night) {
    dragged.current = false;
    // On a touch screen a drag scrolls, and a tap opens the times instead.
    if (event.pointerType === "touch" || event.button !== 0 || busy) return;
    const box = event.currentTarget.getBoundingClientRect();
    const part = event.clientX - box.left < EDGE ? "start" : box.right - event.clientX < EDGE ? "end" : "all";
    const from = { start: night.start, end: night.end };
    drag.current = { key: night.key, x: event.clientX, part, from, latest: from };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current) return;
    const by = Math.round(((event.clientX - current.x) / HOUR_WIDTH) * (HOUR / STEP)) * STEP;
    if (by !== 0) dragged.current = true;
    if (!dragged.current) return;
    let { start, end } = current.from;
    if (current.part !== "end") start += by;
    if (current.part !== "start") end += by;
    // Never shorter than an hour.
    if (current.part === "start") start = Math.min(start, end - HOUR);
    if (current.part === "end") end = Math.max(end, start + HOUR);
    // Kept here too, as the drop can come before the next render.
    current.latest = { start, end };
    setDraft({ key: current.key, start, end });
  }

  async function endDrag(event: PointerEvent<HTMLButtonElement>, block: Block) {
    moveDrag(event);
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    const { from, latest } = current;
    if (latest.start !== from.start || latest.end !== from.end) await onMoveBlock(block, latest);
    setDraft(null);
  }

  const sticky = "sticky left-0 z-20 w-[68px] shrink-0 pl-3 bg-[#1a2947]";

  return (
    <div
      ref={scroller}
      role="region"
      aria-label="Nights, noon to noon"
      tabIndex={0}
      onPointerDown={startPan}
      onPointerMove={movePan}
      onPointerUp={() => (pan.current = null)}
      onPointerCancel={() => (pan.current = null)}
      className="mt-2 cursor-grab select-none overflow-x-auto rounded-2xl bg-[#1a2947] py-2 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-[#a8c7fa] active:cursor-grabbing"
    >
      <div style={{ width: 68 + x(to) }}>
        <div aria-hidden="true" className="flex h-5 text-[10px] leading-5 text-[#a9b5ca]">
          <span className={sticky} />
          <div className="relative flex-1">
            {Array.from({ length: Math.ceil((to - from) / 3) - 1 }, (_, index) => from + 3 * (index + 1)).map((hour) => (
              <span key={hour} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: x(hour) }}>
                {clockLabel(hour * 60)}
              </span>
            ))}
          </div>
        </div>
        {nights.map((night) => {
          const block = blocks.find((item) => item.type === "sleep" && item.nightDate === night.key);
          const canEdit = block !== undefined && block.start > now;
          const times = draft?.key === night.key ? draft : night;
          const hours = (times.end - times.start) / HOUR;
          const spoken = `Sleep ${timeLabel(times.start, zone)} to ${timeLabel(times.end, zone)}, ${hoursLabel(hours)} hours. ${STATES[night.state]}.`;
          // A night spans two dates, so name both: a 1am call on Wednesday is in "Tue–Wed".
          const days = [12, 36].map((hour) => dayLabel(wallTime(night.key, hour * 60, zone), zone, "short")).join("–");
          return (
            <div key={night.key} className={`flex h-9 border-t border-white/10 ${night.key === focus ? "bg-white/5" : ""}`}>
              <button
                type="button"
                title="Show in the calendar"
                onClick={() => onNight(night)}
                className={`${sticky} text-left text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#a8c7fa] ${night.key === focus ? "text-white" : "text-[#a9b5ca]"}`}
              >
                {days}
              </button>
              <div className="relative flex-1">
                <button
                  type="button"
                  aria-label={`${days}. ${spoken}${canEdit ? " Edit." : ""}`}
                  title={spoken}
                  onPointerDown={canEdit ? (event) => startDrag(event, night) : undefined}
                  onPointerMove={moveDrag}
                  onPointerUp={canEdit ? (event) => void endDrag(event, block) : undefined}
                  onPointerCancel={() => {
                    drag.current = null;
                    setDraft(null);
                  }}
                  onClick={() => {
                    // The end of a drag also counts as a click.
                    if (dragged.current) dragged.current = false;
                    else if (canEdit) onEdit({ block });
                    else onNight(night);
                  }}
                  className={`${draft ? "" : "night-bar"} absolute top-1.5 h-6 overflow-hidden whitespace-nowrap rounded-full text-center text-xs font-semibold focus-visible:outline-2 focus-visible:outline-white`}
                  style={{ left: x(hourOf(night, times.start)), width: hours * HOUR_WIDTH, ...barStyle(night) }}
                >
                  {canEdit && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-2 cursor-ew-resize" />}
                  {draft?.key === night.key
                    ? `${timeLabel(times.start, zone)} – ${timeLabel(times.end, zone)}`
                    : `${hoursLabel(hours)} h`}
                  {canEdit && <span aria-hidden="true" className="absolute inset-y-0 right-0 w-2 cursor-ew-resize" />}
                </button>
                {events
                  .filter((event) => hourOf(night, event.start) >= from && hourOf(night, event.start) < 36)
                  .map((event) => {
                    const label = `${event.title}, ${timeLabel(event.start, zone)} to ${timeLabel(event.end, zone)}`;
                    return (
                      <button
                        key={event.id}
                        type="button"
                        aria-label={`${label}. Open.`}
                        title={label}
                        onClick={() => onEdit({ event })}
                        className="absolute top-1.5 z-10 h-6 whitespace-nowrap rounded border border-white/70 bg-[#c5221f] px-0.5 text-[10px] font-semibold text-white hover:brightness-125 focus-visible:outline-2 focus-visible:outline-white"
                        style={{
                          left: x(hourOf(night, event.start)),
                          minWidth: Math.max(28, ((event.end - event.start) / HOUR) * HOUR_WIDTH),
                        }}
                      >
                        {timeLabel(event.start, zone)}
                      </button>
                    );
                  })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
