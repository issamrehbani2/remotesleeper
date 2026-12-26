"use client";

import DaysView from "./DaysView";
import type {
  CalendarEvent,
  CalendarPageStatus,
} from "../lib/useGoogleCalendar";

type HomeScreenProps = {
  events: CalendarEvent[];
  status: CalendarPageStatus;
  message: string;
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
            : "text-[#aab6ca]"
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
}: HomeScreenProps) {
  return (
    <main className="min-h-screen bg-[#080f1d] px-4 py-6 text-[#eef2fa] sm:px-8 sm:py-8">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <header className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-[0.28em] text-[#a9b5ca] uppercase sm:text-sm">
              Remote Sleeper
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
              Your week
            </h1>
          </div>
          <p className="pb-1 text-sm text-[#a9b5ca]">Book. Rest.</p>
        </header>

        <StatusNotice status={status} message={message} />
        <DaysView events={events} />
      </div>
    </main>
  );
}
