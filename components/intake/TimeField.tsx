"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { fieldClass, quietButtonClass } from "./ui";

type Mode = "hour" | "minute";

const SIZE = 240;
const CENTER = SIZE / 2;
const RADIUS = 94;

const pad = (value: number) => String(value).padStart(2, "0");
const hour12 = (hours: number) => hours % 12 || 12;

/** A point on the dial, where step 0 of 12 is at the top. */
function point(step: number) {
  const angle = (step * Math.PI) / 6;
  return {
    x: CENTER + RADIUS * Math.sin(angle),
    y: CENTER - RADIUS * Math.cos(angle),
  };
}

function Clock({
  label,
  initial,
  onCancel,
  onPick,
}: {
  label: string;
  initial: string;
  onCancel: () => void;
  onPick: (value: string) => void;
}) {
  const [start] = useState(() => (initial || "09:00").split(":").map(Number));
  const [hours, setHours] = useState(start[0]);
  const [minutes, setMinutes] = useState(start[1]);
  const [mode, setMode] = useState<Mode>("hour");
  const pm = hours >= 12;

  /** `step` is the position on the dial, 0 to 11, clockwise from the top. */
  function choose(step: number) {
    const wrapped = (step + 12) % 12;
    if (mode === "hour") setHours(wrapped + (pm ? 12 : 0));
    else setMinutes(wrapped * 5);
  }

  const step = mode === "hour" ? hours % 12 : minutes / 5;
  const hand = point(step);

  function fromPointer(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    choose(Math.round(Math.atan2(x, -y) / (Math.PI / 6)));
  }

  function fromKey(event: KeyboardEvent) {
    const change = {
      ArrowUp: 1,
      ArrowRight: 1,
      ArrowDown: -1,
      ArrowLeft: -1,
    }[event.key];
    if (!change) return;
    event.preventDefault();
    choose(Math.round(step) + change);
  }

  const part = (name: Mode, text: string) => (
    <button
      type="button"
      aria-label={`Choose ${name}`}
      aria-pressed={mode === name}
      onClick={() => setMode(name)}
      className={`rounded-lg px-2 focus-visible:outline-2 focus-visible:outline-[#72a9ed] ${
        mode === name ? "bg-[#d49a53]/15 text-[#e9b675]" : "text-[#a9b5ca]"
      }`}
    >
      {text}
    </button>
  );

  return (
    <dialog
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      aria-label={label}
      onClose={onCancel}
      className="m-auto rounded-3xl border border-white/10 bg-[#0f1a2e] p-6 text-[#eef2fa] backdrop:bg-black/60"
    >
      <p className="text-sm text-[#a9b5ca]">{label}</p>
      <div className="mt-3 flex items-center justify-center text-4xl font-medium tabular-nums">
        {part("hour", String(hour12(hours)))}
        <span aria-hidden="true">:</span>
        {part("minute", pad(minutes))}
        <div className="ml-3 flex flex-col gap-1 text-xs">
          {["AM", "PM"].map((period) => {
            const active = (period === "PM") === pm;
            return (
              <button
                key={period}
                type="button"
                aria-pressed={active}
                onClick={() => setHours((hours % 12) + (period === "PM" ? 12 : 0))}
                className={`rounded-md px-2 py-1 focus-visible:outline-2 focus-visible:outline-[#72a9ed] ${
                  active ? "bg-[#d49a53]/15 text-[#e9b675]" : "text-[#8492a9]"
                }`}
              >
                {period}
              </button>
            );
          })}
        </div>
      </div>

      <svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="slider"
        tabIndex={0}
        aria-label={mode === "hour" ? "Hour" : "Minutes"}
        aria-valuemin={mode === "hour" ? 1 : 0}
        aria-valuemax={mode === "hour" ? 12 : 55}
        aria-valuenow={mode === "hour" ? hour12(hours) : minutes}
        onKeyDown={fromKey}
        onPointerDown={(event) => {
          event.preventDefault(); // No focus ring for mouse or touch.
          event.currentTarget.setPointerCapture(event.pointerId);
          fromPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            fromPointer(event);
          }
        }}
        onPointerUp={() => setMode("minute")}
        className="mx-auto mt-5 cursor-pointer touch-none select-none rounded-full focus-visible:outline-2 focus-visible:outline-[#72a9ed]"
      >
        <circle cx={CENTER} cy={CENTER} r={CENTER} fill="#080f1d" />
        <line
          x1={CENTER}
          y1={CENTER}
          x2={hand.x}
          y2={hand.y}
          stroke="#d49a53"
          strokeWidth={2}
        />
        <circle cx={CENTER} cy={CENTER} r={3} fill="#d49a53" />
        <circle cx={hand.x} cy={hand.y} r={17} fill="#d49a53" />
        {Array.from({ length: 12 }, (_, index) => {
          const { x, y } = point(index);
          return (
            <text
              key={index}
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={14}
              fill={index === step ? "#24190e" : "#c5cde0"}
            >
              {mode === "hour" ? hour12(index) : pad(index * 5)}
            </text>
          );
        })}
      </svg>

      <div className="mt-5 flex items-center justify-end gap-5">
        <button type="button" onClick={onCancel} className={quietButtonClass}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onPick(`${pad(hours)}:${pad(minutes)}`)}
          className="h-10 rounded-full bg-[#eef2fa] px-6 text-sm font-medium text-[#10182a] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          Set time
        </button>
      </div>
    </dialog>
  );
}

export default function TimeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string; // HH:MM, or "" before one is chosen
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hours, minutes] = value.split(":").map(Number);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm text-[#a9b5ca]">
      <span>{label}</span>
      <button
        type="button"
        aria-label={`${label}: ${value ? `${hour12(hours)}:${pad(minutes)} ${hours < 12 ? "AM" : "PM"}` : "not set"}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={`${fieldClass} text-left text-[#eef2fa] tabular-nums`}
      >
        {value
          ? `${hour12(hours)}:${pad(minutes)} ${hours < 12 ? "AM" : "PM"}`
          : "Choose a time"}
      </button>
      {open && (
        <Clock
          label={label}
          initial={value}
          onCancel={() => setOpen(false)}
          onPick={(next) => {
            onChange(next);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
