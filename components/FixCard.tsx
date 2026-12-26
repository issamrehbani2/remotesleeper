"use client";

import { useState } from "react";
import { dayLabel, lengthLabel, timeLabel, wallTime, type Fix, type PlannerEvent } from "../lib/sleepPlanner";

const focusRing = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#FFC44D]";
const button = `min-h-11 rounded-full border-2 px-5 py-1.5 font-bold disabled:opacity-50 ${focusRing}`;
const gold = `${button} border-[#FFC44D] bg-[#FFC44D] text-[#1D060B] hover:border-[#FFD98A] hover:bg-[#FFD98A]`;
const plain = `${button} border-[#8A5560] hover:border-white`;
const card = "mx-4 mb-3 rounded-2xl bg-[#1D060B] px-4 py-3";
const label = "font-bold text-[#FFC44D]";

/** Offered when the calendar doesn't say where the other person is. */
const ZONES = [
  "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "America/Sao_Paulo", "Europe/London", "Europe/Paris", "Europe/Athens",
  "Africa/Lagos", "Asia/Dubai", "Asia/Kolkata", "Asia/Bangkok", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland",
];
const city = (zone: string) => zone.split("/").pop()!.replaceAll("_", " ");

/** "Tue 11pm" */
const when = (ms: number, zone: string) => `${dayLabel(ms, zone, "short")} ${timeLabel(ms, zone)}`;

type Props = {
  fix: Fix | null;
  events: PlannerEvent[];
  zone: string;
  busy: boolean;
  onFix: () => void;
  /** Shows the new times in the calendar while the button is pointed at. */
  onTry: (on: boolean) => void;
  onZone: (mark: string, zone: string) => void;
};

/** The one card at the top: what gets better, every new time, and one button to do it. */
export default function FixCard({ fix, events, zone, busy, onFix, onTry, onZone }: Props) {
  const [copied, setCopied] = useState("");
  if (!fix) {
    return (
      <section aria-label="Fix my day" className={`${card} py-2`}>
        <p className="font-bold">
          <span aria-hidden="true" className="text-[#FFC44D]">✓</span> Your day already works
        </p>
      </section>
    );
  }

  const { ask, before, after, better, moves, pieces } = fix;
  const night = `${dayLabel(wallTime(fix.key, 720, zone), zone)} night`;
  // With only a question left, this is how it looks once that meeting has moved.
  const then = better || !ask ? after : ask.after;
  const change = (from: string, to: string) => (from === to ? from : `${from} → ${to}`);
  const title = (id: string) => events.find((event) => event.id === id)?.title ?? "";
  // Copying again after the times change says "Copy" again.
  const isCopied = copied !== "" && copied === ask?.text;

  return (
    <section aria-label="Fix my day" className={`${card} max-h-[42svh] overflow-y-auto`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-60 flex-1">
          <p className={label}>{better ? `Fix my day: ${night}` : `Fix my day: ${night}, once this meeting moves`}</p>
          <h2 className="text-xl font-bold tabular-nums">
            Sleep: {change(lengthLabel(before.minutes), lengthLabel(then.minutes))}. Clashes: {change(String(before.clashes), String(then.clashes))}.
          </h2>
        </div>
        {better && (
          <button
            type="button"
            disabled={busy}
            onClick={onFix}
            onPointerEnter={(event) => event.pointerType !== "touch" && onTry(true)}
            onPointerLeave={() => onTry(false)}
            onFocus={(event) => event.currentTarget.matches(":focus-visible") && onTry(true)}
            onBlur={() => onTry(false)}
            className={`${gold} max-md:w-full`}
          >
            Fix my day
          </button>
        )}
      </div>

      {better && (
        <ul className="mt-2 flex flex-col gap-1 text-[16px]">
          {pieces.length > 0 && (
            <li>
              <b>Sleep</b> {pieces.map((piece) => `${timeLabel(piece.start, zone)} – ${timeLabel(piece.end, zone)}`).join(", then ")}
            </li>
          )}
          {moves.map((move) => (
            <li key={move.id}>
              <b>{title(move.id)}</b> {when(move.from.start, zone)} → {when(move.start, zone)} – {timeLabel(move.end, zone)}
            </li>
          ))}
        </ul>
      )}

      {ask && (
        <div className={better ? "mt-3 border-t border-[#6A3742] pt-3" : "mt-2"}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-60 flex-1 text-[16px]">
              <p>
                <b>Ask to move &quot;{ask.title}&quot;</b> to one of these times:
              </p>
              <ul className="list-disc pl-5">
                {ask.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(ask.text).then(() => setCopied(ask.text), () => setCopied(""))}
              className={`${better ? plain : gold} max-md:w-full`}
            >
              {isCopied ? "Copied" : "Copy message"}
            </button>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-6 text-[15px] text-[#EBD9DC]">
            <label className="flex min-h-11 items-center gap-2">
              Their time zone
              <select value={ask.zone ?? ""} onChange={(event) => onZone(ask.mark, event.target.value)} className={`min-h-9 rounded-lg bg-white px-2 text-[#1D060B] [color-scheme:light] ${focusRing}`}>
                {!ask.zone && <option value="">Choose</option>}
                {[...new Set([...(ask.zone ? [ask.zone] : []), ...ZONES])].map((item) => (
                  <option key={item} value={item}>
                    {city(item)}
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary className={`flex min-h-11 cursor-pointer items-center underline underline-offset-4 ${focusRing}`}>See the message</summary>
              <p className="pb-2 whitespace-pre-wrap text-white select-all">{ask.text}</p>
            </details>
          </div>
        </div>
      )}
      {fix.more > 0 && <p className="mt-2 text-[15px] text-[#C9AEB3]">{fix.more === 1 ? "1 more night comes" : `${fix.more} more nights come`} after this.</p>}
    </section>
  );
}
