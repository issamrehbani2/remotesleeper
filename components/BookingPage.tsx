"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { googleEventLink, isLinkId, readBooking, type Booking } from "../lib/bookingLink";

const REFRESH_MS = 10_000;

const heading = "font-[family-name:var(--font-outfit)] font-extrabold tracking-[-0.02em] text-balance";
const focus = "focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#FFC44D]";

function watchHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

// Null while the page is still being prepared, since servers never see the hash.
const useHash = () => useSyncExternalStore(watchHash, () => window.location.hash.slice(1), () => null);

const format = (ms: number, zone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone }).format(ms);

const dayName = (ms: number, zone: string) => format(ms, zone, { weekday: "long", month: "long", day: "numeric" });
const clock = (ms: number, zone: string) => format(ms, zone, { hour: "numeric", minute: "2-digit" });

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <h1 className={`${heading} text-4xl leading-none sm:text-6xl`}>{title}</h1>
      <p className="mt-5 max-w-xl text-xl text-[#EBD9DC]">{children}</p>
    </>
  );
}

function Slots({ booking }: { booking: Booking }) {
  const [now, setNow] = useState(() => Date.now());
  const [detected] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [zone, setZone] = useState(detected);
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 15_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const zones = useMemo(
    () => [...new Set([detected, "UTC", ...Intl.supportedValuesOf("timeZone")])].sort(),
    [detected],
  );

  const open = booking.slots.filter((slot) => slot > now);
  const chosen = picked !== null && open.includes(picked) ? picked : null;
  const days = new Map<string, number[]>();
  for (const slot of open) {
    const day = dayName(slot, zone);
    days.set(day, [...(days.get(day) ?? []), slot]);
  }
  const updated = `${dayName(booking.updatedAt, zone)} at ${clock(booking.updatedAt, zone)}`;

  if (!open.length) {
    return (
      <Message title="No times right now">
        {booking.name} has no open times at the moment. Last updated {updated}. New times will show up here.
      </Message>
    );
  }

  return (
    <>
      <h1 className={`${heading} text-4xl leading-none break-words sm:text-6xl`}>Book a call with {booking.name}</h1>
      <p className="mt-4 text-xl text-[#EBD9DC]">30 minutes. Pick a time that suits you.</p>

      <label htmlFor="zone" className="mt-8 block font-bold">
        Your time zone
      </label>
      <select
        id="zone"
        value={zone}
        onChange={(event) => setZone(event.target.value)}
        className={`mt-2 min-h-12 w-full max-w-sm rounded-[10px] border-2 border-white bg-white px-3 font-bold text-[#340C14] ${focus}`}
      >
        {zones.map((name) => (
          <option key={name} value={name}>
            {name.replaceAll("_", " ")}
          </option>
        ))}
      </select>

      {[...days].map(([day, slots]) => (
        <section key={day} aria-label={day} className="mt-9 border-t border-[#6A3742] pt-5">
          <h2 className={`${heading} text-2xl`}>{day}</h2>
          <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">
            {slots.map((slot) => (
              <button
                key={slot}
                type="button"
                aria-pressed={slot === chosen}
                onClick={() => setPicked(slot)}
                className={`min-h-12 cursor-pointer rounded-full border-2 font-bold tabular-nums ${focus} ${
                  slot === chosen
                    ? "border-[#FFC44D] bg-[#FFC44D] text-[#1D060B]"
                    : "border-[#8A5560] bg-[#1D060B] hover:border-white"
                }`}
              >
                {clock(slot, zone)}
              </button>
            ))}
          </div>
        </section>
      ))}

      <p className="mt-9 text-[17px] text-[#EBD9DC]">
        Times last updated {updated}.
      </p>

      <div role="status" className={picked === null ? "" : "sticky bottom-3 mt-6"}>
        {picked !== null && chosen === null && (
          <p className="rounded-[18px] border-2 border-[#FFC44D] bg-[#1D060B] p-5 font-bold">
            That time is no longer open. Please pick another.
          </p>
        )}
        {chosen !== null && (
          <div className="rounded-[18px] border-2 border-[#FFC44D] bg-[#1D060B] p-5 shadow-[0_20px_50px_rgba(29,6,11,.8)]">
            <p className="text-xl font-bold">
              {dayName(chosen, zone)}, {clock(chosen, zone)} to {clock(chosen + 30 * 60_000, zone)}
            </p>
            <a
              href={googleEventLink(booking, chosen)}
              target="_blank"
              rel="noopener noreferrer"
              className={`mt-3 flex min-h-[54px] w-full items-center justify-center rounded-full bg-[#FFC44D] px-6 text-center font-bold text-[#1D060B] hover:bg-white sm:w-auto sm:max-w-sm ${focus}`}
            >
              Confirm in Google Calendar
            </a>
            <p className="mt-3 font-bold text-[#FFC44D]">Save it and send the invitation to finish booking.</p>
            <p className="mt-1 text-[17px] break-words text-[#EBD9DC]">The invitation goes to {booking.email}.</p>
          </div>
        )}
      </div>
    </>
  );
}

type Result = Booking | "loading" | "missing" | "offline";

// Reads the host's current times, then keeps checking for changes.
function useBooking(id: string | null): Result {
  const [loaded, setLoaded] = useState<{ id: string; result: Result } | null>(null);

  useEffect(() => {
    if (!isLinkId(id)) return;
    let stopped = false;
    const load = async () => {
      let result: Result = "offline";
      try {
        const response = await fetch(`/api/booking?id=${id}`, { cache: "no-store" });
        if (response.ok) result = readBooking(await response.json()) ?? "missing";
        else if (response.status === 404) result = "missing";
      } catch {
        // No connection. The next check may work.
      }
      if (stopped) return;
      // A short hiccup shouldn't take away times that are already on screen.
      setLoaded((last) => (result === "offline" && last?.id === id && typeof last.result === "object" ? last : { id, result }));
    };
    const check = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    const timer = window.setInterval(check, REFRESH_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [id]);

  if (id === null) return "loading";
  if (!isLinkId(id)) return "missing";
  return loaded?.id === id ? loaded.result : "loading";
}

export default function BookingPage() {
  const hash = useHash();
  const result = useBooking(hash);

  return (
    <main className="min-h-[100svh] bg-[#340C14] px-5 py-10 font-[family-name:var(--font-source-sans)] text-[19px] leading-snug text-white sm:px-10 sm:py-16">
      <div className="mx-auto max-w-3xl">
        {result === "loading" ? (
          <p role="status">Loading times…</p>
        ) : result === "offline" ? (
          <Message title="Times won’t load right now">Check your connection. We’ll keep trying.</Message>
        ) : result !== "missing" ? (
          <Slots key={hash} booking={result} />
        ) : (
          <Message title="This link didn’t work">
            Part of it may be missing. Try copying the whole link again, or ask the person who sent it for a new one.
          </Message>
        )}
      </div>
    </main>
  );
}
