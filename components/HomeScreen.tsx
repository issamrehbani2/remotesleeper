"use client";

import type {
  CalendarEvent,
  CalendarPageStatus,
} from "../lib/useGoogleCalendar";

type HomeScreenProps = {
  events: CalendarEvent[];
  status: CalendarPageStatus;
  message: string;
  canSignIn: boolean;
  busy: boolean;
  onSignIn: () => void;
};

function localDateFromCalendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatLocalTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatAllDayRange(startValue: string, endValue: string) {
  const start = localDateFromCalendarDate(startValue);
  const end = localDateFromCalendarDate(endValue);
  end.setDate(end.getDate() - 1);

  const formatter = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  });
  const startLabel = formatter.format(start);
  const endLabel = formatter.format(end);

  return startLabel === endLabel
    ? `All day · ${startLabel}`
    : `All day · ${startLabel} – ${endLabel}`;
}

function StatusNotice({
  status,
  message,
}: Pick<HomeScreenProps, "status" | "message">) {
  if (!message && status !== "loading-script") {
    return null;
  }

  return (
    <p
      role={status === "error" ? "alert" : "status"}
      aria-live="polite"
      className={`mt-4 text-sm leading-6 ${
        status === "error"
          ? "text-[#e6a49b]"
          : status === "popup-closed"
            ? "text-[#d2b88e]"
            : "text-[#a2b0a8]"
      }`}
    >
      {message ||
        (status === "loading-script" ? "Preparing Google sign-in…" : "")}
    </p>
  );
}

export default function HomeScreen({
  events,
  status,
  message,
  canSignIn,
  busy,
  onSignIn,
}: HomeScreenProps) {
  return (
    <main className="min-h-screen bg-[#0b1110] px-5 py-10 text-[#f1f5f2] sm:px-8 sm:py-14">
      <div className="mx-auto flex w-full max-w-lg flex-col gap-8">
        <header className="space-y-2">
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
            Remote Sleeper
          </h1>
          <p className="text-base text-[#a2b0a8]">Book. Rest.</p>
        </header>

        <section className="rounded-3xl border border-white/10 bg-[#151e1b] p-6 shadow-[0_24px_70px_-38px_rgba(115,170,139,0.35)] sm:p-8">
          <p className="mb-2 text-xs font-medium tracking-[0.2em] text-[#85ab94] uppercase">
            Your calendar
          </p>
          <h2 className="text-2xl font-medium tracking-tight">
            Upcoming events
          </h2>
          <p className="mt-2 text-sm leading-6 text-[#a2b0a8]">
            Connect your Google Calendar to see the next 7 days.
          </p>

          <button
            type="button"
            onClick={onSignIn}
            disabled={!canSignIn || busy}
            className="mt-6 flex h-14 w-full items-center justify-center rounded-2xl bg-[#b8d5c2] px-5 text-base font-semibold text-[#132019] transition hover:bg-[#c9e2d1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8d5c2] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Continue with Google
          </button>

          <StatusNotice status={status} message={message} />

          {events.length > 0 && (
            <ul className="mt-6 space-y-3">
              {events.map((event) => (
                <li
                  key={event.id}
                  className="rounded-2xl border border-white/10 bg-[#0d1512] p-4"
                >
                  <p className="font-medium text-[#f1f5f2]">{event.title}</p>
                  <p className="mt-1 text-sm text-[#a2b0a8]">
                    {event.allDay
                      ? formatAllDayRange(event.start, event.end)
                      : `${formatLocalTime(event.start)} – ${formatLocalTime(event.end)}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
