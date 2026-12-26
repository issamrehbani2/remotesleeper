"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cleanName, isEmail, isLinkId, isLinkKey } from "../lib/bookingLink";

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
  "min-h-9 text-sm font-medium text-[#a8c7fa] hover:underline focus-visible:outline-2 focus-visible:outline-[#a8c7fa]";
const inputStyle = "mt-1 block min-h-10 w-full rounded-lg border border-[#7f8fae] bg-transparent px-3 text-sm";

type BookingLinkProps = {
  account: string;
  /** Free start times, recalculated each time the calendar is read. */
  slots: number[];
  busy: boolean;
};

export default function BookingLink({ account, slots, busy }: BookingLinkProps) {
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
    <section aria-label="Booking link" className="border-t border-white/15 pt-3">
      {asking ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 text-sm">
          <p className="leading-5">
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
            className="min-h-10 rounded-full bg-[#a8c7fa] px-4 font-medium text-[#062e6f] hover:bg-[#c2d7fc] disabled:opacity-50"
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
            className="block min-h-10 w-full rounded-full border border-[#7f8fae] px-4 py-2 text-sm font-medium text-[#a8c7fa] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a8c7fa] disabled:opacity-50"
          >
            Copy booking link
          </button>
          {host?.id && (
            <button type="button" onClick={() => setAsking(true)} className={linkStyle}>
              Change my name or email
            </button>
          )}
        </>
      )}
      <p role="status" className="mt-1 text-sm leading-5 text-[#a9b5ca]">
        {message}
      </p>
      {problem && (
        <p role="alert" className="mt-1 text-sm leading-5 text-[#f2b8b5]">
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
