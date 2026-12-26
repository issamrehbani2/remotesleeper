"use client";

import { useEffect, useMemo, useState } from "react";
import Intake from "../../components/Intake";
import WeekScreen from "../../components/WeekScreen";
import { CalendarError, googleAccount, googleSource } from "../../lib/googleSource";
import { SAMPLE_SETTINGS, type PlanState, type Settings } from "../../lib/sleepPlanner";
import useGoogleCalendar from "../../lib/useGoogleCalendar";

// Each Google account has its own answers, even in the same browser.
const storageKey = (account: string) => `rs-plan:${account}`;
// Saved before accounts were kept apart, so there's no telling whose they are.
const OLD_KEYS = ["rs-plan", "rs-host"];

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

// Answers stay in this browser. Suggestions send times, and nothing else, to /api/suggest.
function readSaved(account: string): Saved {
  try {
    for (const key of OLD_KEYS) window.localStorage.removeItem(key);
    const saved = JSON.parse(window.localStorage.getItem(storageKey(account)) ?? "null");
    if (saved?.settings?.usualStart) return saved;
  } catch {
    // Unreadable or blocked storage means starting again.
  }
  return { settings: firstSettings(), window: null, done: false };
}

function writeSaved(account: string, saved: Saved) {
  try {
    window.localStorage.setItem(storageKey(account), JSON.stringify(saved));
  } catch {
    // The plan still works for this visit.
  }
}

export default function Home() {
  const calendar = useGoogleCalendar();
  const { accessToken, signedOut } = calendar;
  const [session, setSession] = useState<{ token: string; account: string; saved: Saved } | null>(null);
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);

  // Signing in again can switch accounts, so every new sign-in is checked.
  useEffect(() => {
    if (!accessToken) return;
    let stopped = false;
    googleAccount(accessToken).then(
      (account) => {
        if (stopped) return;
        setProblem("");
        setSession({ token: accessToken, account, saved: readSaved(account) });
      },
      (error) => {
        if (stopped) return;
        if (error instanceof CalendarError && error.status === 401) signedOut();
        setProblem(error instanceof Error ? error.message : "Something went wrong. Please try again.");
      },
    );
    return () => {
      stopped = true;
    };
  }, [accessToken, attempt, signedOut]);

  const current = session?.token === accessToken ? session : null;
  const saved = current?.saved;
  const zone = saved?.settings.zone;
  const source = useMemo(
    () => (accessToken && zone ? googleSource(accessToken, zone, signedOut) : null),
    [accessToken, zone, signedOut],
  );

  if (!source || !current || !saved) {
    return (
      <main className="flex min-h-[100svh] flex-col items-center justify-center gap-4 bg-[#340C14] px-5 text-center text-lg text-[#EBD9DC]">
        <p role={problem ? "alert" : "status"}>{problem || "Loading your plan…"}</p>
        {problem && (
          <button
            type="button"
            onClick={() => {
              if (calendar.needsSignIn) return calendar.signInAgain();
              setProblem("");
              setAttempt(attempt + 1);
            }}
            className="min-h-[52px] rounded-full bg-[#FFC44D] px-8 font-bold text-[#1D060B] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#FFC44D]"
          >
            {calendar.needsSignIn ? "Sign in again" : "Try again"}
          </button>
        )}
      </main>
    );
  }

  function save(changes: Partial<Saved>) {
    const next = { ...saved!, ...changes };
    writeSaved(current!.account, next);
    setSession({ ...current!, saved: next });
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
          key={current.account}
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
      account={current.account}
      initialState={saved}
      onStateChange={(state) => save(state)}
      onEdit={() => save({ done: false })}
      banner={banner}
    />
  );
}
