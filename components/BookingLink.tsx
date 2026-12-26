"use client";

import { useState } from "react";
import { cleanName, encodeBooking, isEmail } from "../lib/bookingLink";

const STORAGE_KEY = "rs-host";

type Host = { name: string; email: string };

function readHost(): Host | null {
  try {
    const host = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (typeof host?.name === "string" && typeof host.email === "string" && cleanName(host.name) && isEmail(host.email)) {
      return { name: host.name, email: host.email };
    }
  } catch {
    // Unreadable or blocked storage means asking again.
  }
  return null;
}

function writeHost(host: Host) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(host));
  } catch {
    // The link still works. We'll ask again next time.
  }
}

const linkStyle =
  "min-h-9 text-sm font-medium text-[#0b57d0] hover:underline focus-visible:outline-2 focus-visible:outline-[#0b57d0]";
const inputStyle = "mt-1 block min-h-10 w-full rounded-lg border border-[#747775] px-3 text-sm";

type BookingLinkProps = {
  /** Free start times, or null when the calendar isn't up to date. */
  getSlots: () => number[] | null;
  busy: boolean;
};

export default function BookingLink({ getSlots, busy }: BookingLinkProps) {
  const [host, setHost] = useState<Host | null>(readHost);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");

  async function copy(from: Host) {
    setLink("");
    const slots = getSlots();
    if (!slots) {
      setMessage("Your calendar isn't up to date yet. Try again in a moment.");
      return;
    }
    if (!slots.length) {
      setMessage("You have no free 30-minute times in the next 3 days.");
      return;
    }
    const url = `${window.location.origin}/book#${encodeBooking({ ...from, slots, madeAt: Date.now() })}`;
    try {
      await navigator.clipboard.writeText(url);
      setMessage(`Link copied, with ${slots.length} free ${slots.length === 1 ? "time" : "times"}. Copy a new one when your calendar changes.`);
    } catch {
      setLink(url);
      setMessage("Couldn't copy it for you. Copy the link below.");
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = { name: cleanName(String(form.get("name"))), email: String(form.get("email")).trim() };
    if (!next.name || !isEmail(next.email)) {
      setMessage("Please enter your name and a full email address.");
      return;
    }
    writeHost(next);
    setHost(next);
    setAsking(false);
    void copy(next);
  }

  return (
    <section aria-label="Booking link" className="border-t border-[#dde3ea] pt-3">
      {asking ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 text-sm">
          <p className="leading-5">Clients who open your link will see both of these. The invitation is sent to this email.</p>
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
            className="min-h-10 rounded-full bg-[#0b57d0] px-4 font-medium text-white hover:bg-[#0e4eb5] disabled:opacity-50"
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
              if (host) void copy(host);
              else setAsking(true);
            }}
            className="block min-h-10 w-full rounded-full border border-[#747775] px-4 py-2 text-sm font-medium text-[#0b57d0] hover:bg-[#f0f4f9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b57d0] disabled:opacity-50"
          >
            Copy booking link
          </button>
          {host && (
            <button type="button" onClick={() => setAsking(true)} className={linkStyle}>
              Change my name or email
            </button>
          )}
        </>
      )}
      <p role="status" className="mt-1 text-sm leading-5 text-[#444746]">
        {message}
      </p>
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
