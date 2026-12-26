"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MINIMUM_HOURS, dateKey, dayLabel, hoursLabel, timeLabel } from "../lib/sleepPlanner";
import { SLOT_MS, cleanName, isEmail, isLinkId, isLinkKey } from "../lib/bookingLink";

// Each Google account has its own link, even in the same browser.
const storageKey = (account: string) => `rs-host:${account}`;
// Even when nothing changes, say now and then that the times are current.
const REPEAT_MS = 120_000;

/** `key` is this browser's secret for changing the link. `id` is the public part. */
type Host = { name: string; email: string; key: string; id: string | null };

function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function readHost(account: string): Host | null {
  try {
    const host = JSON.parse(window.localStorage.getItem(storageKey(account)) ?? "null");
    if (typeof host?.name === "string" && typeof host.email === "string" && cleanName(host.name) && isEmail(host.email)) {
      return {
        name: host.name,
        email: host.email,
        key: isLinkKey(host.key) ? host.key : newKey(),
        id: isLinkKey(host.key) && isLinkId(host.id) ? host.id : null,
      };
    }
  } catch {
    // Unreadable or blocked storage means asking again.
  }
  return null;
}

function writeHost(account: string, host: Host) {
  try {
    window.localStorage.setItem(storageKey(account), JSON.stringify(host));
  } catch {
    // The link works until this page is closed.
  }
}

/** True once a link is in use, so the calendar should be watched in the background too. */
export const hasBookingLink = (account: string) => Boolean(readHost(account)?.id);

const linkStyle =
  "min-h-11 font-bold underline decoration-[#8A5560] decoration-2 underline-offset-4 hover:decoration-[#FFC44D] focus-visible:outline-3 focus-visible:outline-[#FFC44D]";
const inputStyle = "mt-1 block min-h-12 w-full rounded-[10px] bg-white px-3 text-[#340C14] [color-scheme:light]";

type OpenTimesProps = {
  /** Free start times, recalculated each time the calendar is read. */
  slots: number[];
  zone: string;
  now: number;
  /** Hours slept last night, if they said. A short night closes today earlier. */
  slept?: number;
};

/** What the link is for, and the times clients can pick, as "5pm – 8pm" for each day. */
export function OpenTimes({ slots, zone, now, slept }: OpenTimesProps) {
  const today = dateKey(now, zone);
  const days = new Map<string, { start: number; end: number }[]>();
  for (const start of slots) {
    const key = dateKey(start, zone);
    const ranges = days.get(key) ?? [];
    const last = ranges.at(-1);
    if (last?.end === start) last.end = start + SLOT_MS;
    else ranges.push({ start, end: start + SLOT_MS });
    days.set(key, ranges);
  }

  return (
    <>
      <h2 className="pr-10 font-[family-name:var(--font-outfit)] text-2xl leading-tight font-extrabold tracking-[-0.02em]">
        Let clients book you
      </h2>
      <p className="mt-1.5 text-[#EBD9DC]">
        Send clients one link. They pick a time that suits them, and your sleep is never on offer.
      </p>
      <div className="mt-4 rounded-[14px] bg-[#1D060B] px-4 py-3">
        <h3 className="text-[15px] text-[#C9AEB3]">Times they can pick, in your time</h3>
        {days.size === 0 && <p className="mt-1">Nothing open in the next 3 days.</p>}
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
          {[...days].map(([key, ranges]) => (
            <div key={key} className="contents">
              <dt className="font-bold">{key === today ? "Today" : dayLabel(ranges[0].start, zone)}</dt>
              <dd>
                {ranges.map((range) => (
                  <span key={range.start} className="mr-3 inline-block whitespace-nowrap">
                    {timeLabel(range.start, zone)} – {timeLabel(range.end, zone)}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        {slept !== undefined && slept < MINIMUM_HOURS && days.has(today) && (
          <p className="mt-2 text-[15px] text-[#FFC44D]">Today closes 2 hours earlier, because you slept {hoursLabel(slept)} hours.</p>
        )}
      </div>
    </>
  );
}

type BookingLinkProps = OpenTimesProps & { account: string; busy: boolean };

export default function BookingLink({ account, busy, ...times }: BookingLinkProps) {
  const { slots } = times;
  const [host, setHost] = useState<Host | null>(() => readHost(account));
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState(false);
  const [link, setLink] = useState("");
  const sent = useRef({ body: "", at: 0 });

  // Puts the latest times online and returns the link's public id.
  const publish = useCallback(async (from: Host, times: number[]): Promise<string> => {
    const body = JSON.stringify({ key: from.key, name: from.name, email: from.email, slots: times });
    if (from.id && body === sent.current.body && Date.now() - sent.current.at < REPEAT_MS) return from.id;
    const response = await fetch("/api/booking", { method: "PUT", headers: { "Content-Type": "application/json" }, body });
    const result = response.ok ? await response.json() : null;
    if (!isLinkId(result?.id)) throw new Error("The link could not be updated.");
    sent.current = { body, at: Date.now() };
    return result.id;
  }, []);

  // The calendar was read again: keep an existing link in step with it.
  useEffect(() => {
    if (!host?.id || busy) return;
    publish(host, slots).then(
      () => setProblem(false),
      () => setProblem(true),
    );
  }, [host, slots, busy, publish]);

  async function copy(from: Host) {
    setLink("");
    let id: string;
    try {
      id = await publish(from, slots);
    } catch {
      setMessage("Couldn't put your free times online. Please try again.");
      return;
    }
    if (id !== from.id) {
      const next = { ...from, id };
      writeHost(account, next);
      setHost(next);
    }
    const url = `${window.location.origin}/book#${id}`;
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied. It stays the same, and its times update while this page is open.");
    } catch {
      setLink(url);
      setMessage("Couldn't copy it for you. Copy the link below.");
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = cleanName(String(form.get("name")));
    const email = String(form.get("email")).trim();
    if (!name || !isEmail(email)) {
      setMessage("Please enter your name and a full email address.");
      return;
    }
    // A new name or email keeps the same link.
    const next = { name, email, key: host?.key ?? newKey(), id: host?.id ?? null };
    writeHost(account, next);
    setHost(next);
    setAsking(false);
    void copy(next);
  }

  return (
    <section aria-label="Booking link" >
      {!asking && (
        <div className="mb-4">
          <OpenTimes {...times} />
        </div>
      )}
      {asking ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <p className="pr-8 text-[16px]">
            Clients who open your link will see your name and email. Both are saved online with your free times, so the
            link stays up to date. Your meetings and sleep times are not.
          </p>
          <label>
            Your name
            <input name="name" required maxLength={60} autoComplete="name" defaultValue={host?.name} className={inputStyle} />
          </label>
          <label>
            Your email
            <input name="email" type="email" required maxLength={254} autoComplete="email" defaultValue={host?.email} className={inputStyle} />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="min-h-12 rounded-full bg-[#FFC44D] px-4 font-bold text-[#1D060B] hover:bg-white disabled:opacity-50"
          >
            Save and copy link
          </button>
          <button type="button" onClick={() => setAsking(false)} className={linkStyle}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMessage("");
              // Links from the first version need the new explanation once.
              if (host?.id) void copy(host);
              else setAsking(true);
            }}
            className="block min-h-12 w-full rounded-full border-2 border-[#FFC44D] bg-[#FFC44D] px-4 py-2 font-bold text-[#1D060B] hover:border-[#FFD98A] hover:bg-[#FFD98A] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#FFC44D] disabled:opacity-50"
          >
            {host?.id ? "Copy my link" : "Make my link"}
          </button>
          {host?.id && (
            <p className="mt-1 flex flex-wrap justify-between gap-x-4">
              <a href={`/book#${host.id}`} target="_blank" rel="noreferrer" className={`${linkStyle} flex items-center`}>
                See what clients see
              </a>
              <button type="button" onClick={() => setAsking(true)} className={linkStyle}>
                Change my details
              </button>
            </p>
          )}
        </>
      )}
      <p role="status" className="mt-2 text-[16px] text-[#EBD9DC] empty:hidden">
        {message}
      </p>
      {problem && (
        <p role="alert" className="mt-2 text-[16px] text-[#FFA58C]">
          Your booking link couldn&apos;t be updated. We&apos;ll keep trying.
        </p>
      )}
      {link && (
        <input
          readOnly
          aria-label="Booking link"
          value={link}
          onFocus={(event) => event.currentTarget.select()}
          className={inputStyle}
        />
      )}
    </section>
  );
}
