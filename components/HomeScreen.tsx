"use client";

import SleepCalendar from "./SleepCalendar";
import type {
  CalendarEvent,
  CalendarPageStatus,
} from "../lib/useGoogleCalendar";

type HomeScreenProps = {
  events: CalendarEvent[];
  status: CalendarPageStatus;
  message: string;
  eventsLoaded: boolean;
  onRangeChange: (start: Date, end: Date) => void;
};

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
      className={`text-sm leading-6 ${
        status === "error"
          ? "text-[#e6a49b]"
          : status === "popup-closed"
            ? "text-[#d2b88e]"
              : "text-[#6b7280]"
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
  eventsLoaded,
  onRangeChange,
}: HomeScreenProps) {
  return (
    <main className="min-h-screen bg-white px-4 py-6 text-[#1f2937] sm:px-8 sm:py-8">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <header className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-[0.28em] text-[#6b7280] uppercase sm:text-sm">
              Remote Sleeper
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#1f2937] sm:text-3xl">
              Sleep calendar
            </h1>
          </div>
          <p className="pb-1 text-sm text-[#6b7280]">Book. Rest.</p>
        </header>

        <StatusNotice status={status} message={message} />
        <SleepCalendar
          events={events}
          eventsLoaded={eventsLoaded}
          onRangeChange={onRangeChange}
        />
      </div>
    </main>
  );
}
