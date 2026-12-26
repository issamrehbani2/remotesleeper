"use client";

import { useEffect, useMemo, useState } from "react";
import Intake from "../../components/Intake";
import WeekScreen from "../../components/WeekScreen";
import { googleSource } from "../../lib/googleSource";
import { SAMPLE_SETTINGS, type PlanState, type Settings } from "../../lib/sleepPlanner";
import useGoogleCalendar from "../../lib/useGoogleCalendar";

const STORAGE_KEY = "rs-plan";

type Saved = PlanState & { done: boolean };

function firstSettings(): Settings {
  return {
    ...structuredClone(SAMPLE_SETTINGS),
    consistency: "varies",
    preference: "flexible",
    sleepHours: null,
    important: [],
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

// Answers stay in this browser. Nothing is sent to a server of ours.
function readSaved(): Saved {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved?.settings?.usualStart) return saved;
  } catch {
    // Unreadable or blocked storage means starting again.
  }
  return { settings: firstSettings(), window: null, done: false };
}

function writeSaved(saved: Saved) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // The plan still works for this visit.
  }
}

export default function Home() {
  const calendar = useGoogleCalendar();
  const [saved, setSaved] = useState<Saved | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSaved(readSaved()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const zone = saved?.settings.zone;
  const { accessToken, signedOut } = calendar;
  const source = useMemo(
    () => (accessToken && zone ? googleSource(accessToken, zone, signedOut) : null),
    [accessToken, zone, signedOut],
  );

  if (!source || !saved) {
    return (
      <main className="flex min-h-[100svh] items-center justify-center bg-[#080f1d] px-5 text-sm text-[#a9b5ca]">
        <p role="status">Loading your plan…</p>
      </main>
    );
  }

  function save(changes: Partial<Saved>) {
    const next = { ...saved!, ...changes };
    writeSaved(next);
    setSaved(next);
  }

  const banner =
    calendar.needsSignIn || !calendar.canEditCalendar ? (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-[#fff4e5] px-4 py-2 text-sm text-[#8a4b08]">
        {calendar.needsSignIn ? "Your Google sign-in has expired." : "Please allow calendar editing."}
        <button type="button" onClick={calendar.signInAgain} className="min-h-9 font-semibold underline">
          Sign in again
        </button>
        {calendar.status === "error" && <span>{calendar.message}</span>}
      </div>
    ) : null;

  if (!saved.done) {
    return (
      <>
        {banner}
        <Intake
          source={source}
          initial={saved.settings}
          onSave={(settings) => save({ settings })}
          // New answers mean a new suggestion, so the old window is cleared.
          onDone={(settings) => save({ settings, window: null, placed: {}, done: true })}
        />
      </>
    );
  }

  return (
    <WeekScreen
      // A new sign-in or time zone starts the screen afresh.
      key={`${accessToken}-${zone}`}
      source={source}
      initialState={saved}
      onStateChange={(state) => save(state)}
      onEdit={() => save({ done: false })}
      banner={banner}
    />
  );
}
