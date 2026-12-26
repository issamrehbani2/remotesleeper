"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  CalendarEvent,
  CalendarPageStatus,
} from "../lib/useGoogleCalendar";
import {
  getTonightSuggestions,
  WIND_DOWN_STEPS,
  type TonightSuggestion,
  type TonightSuggestionId,
  type WindDownMinutes,
} from "../lib/suggestions";

type HomeScreenProps = {
  events: CalendarEvent[];
  eventsLoaded: boolean;
  status: CalendarPageStatus;
  message: string;
  canEditCalendar: boolean;
  needsSignIn: boolean;
  planUpdatedAt: number | null;
  onSignInAgain: () => void;
  onAddSuggestions: (suggestions: TonightSuggestion[]) => Promise<void>;
};

const GOOGLE_CALENDAR_URL = "https://calendar.google.com/calendar/u/0/r/week";

function formatTimeRange(start: Date, end: Date) {
  const showMinutes = start.getMinutes() !== 0 || end.getMinutes() !== 0;
  const formatter = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    ...(showMinutes ? { minute: "2-digit" as const } : {}),
  });
  const startParts = formatter.formatToParts(start);
  const startPeriod = startParts.find((part) => part.type === "dayPeriod")?.value;
  const endPeriod = formatter
    .formatToParts(end)
    .find((part) => part.type === "dayPeriod")?.value;
  const startTimeWithoutPeriod = startParts
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
  const startTime =
    startPeriod && startPeriod === endPeriod
      ? startTimeWithoutPeriod
      : formatter.format(start);

  return `${startTime} – ${formatter.format(end)}`;
}

function getErrorMessage(error: unknown) {
  return error instanceof TypeError
    ? "Could not reach Google Calendar. Check your connection and try again."
    : error instanceof Error
      ? error.message
      : "The calendar request failed. Please try again.";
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
      className={`text-sm leading-6 ${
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
  eventsLoaded,
  status,
  message,
  canEditCalendar,
  needsSignIn,
  planUpdatedAt,
  onSignInAgain,
  onAddSuggestions,
}: HomeScreenProps) {
  const [now, setNow] = useState(() => new Date());
  const [windDownMinutes, setWindDownMinutes] =
    useState<WindDownMinutes>(30);
  const [selectedIds, setSelectedIds] = useState<
    Set<TonightSuggestionId>
  >(() => new Set(["wind-down", "sleep"]));
  const [saving, setSaving] = useState(false);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<"Added" | "Updated">(
    "Added",
  );
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const { plan, suggestions } = useMemo(
    () => getTonightSuggestions(now, events, windDownMinutes),
    [now, events, windDownMinutes],
  );
  const selectedSuggestions = suggestions.filter((suggestion) =>
    selectedIds.has(suggestion.id),
  );
  const selectionSignature = selectedSuggestions
    .map(
      (suggestion) =>
        `${suggestion.id}:${suggestion.start.getTime()}:${suggestion.end.getTime()}`,
    )
    .sort()
    .join("|");
  const alreadySaved =
    selectedSuggestions.length > 0 &&
    savedSignature === selectionSignature;
  const needsUpdate =
    savedSignature !== null && savedSignature !== selectionSignature;
  const planUpdated =
    planUpdatedAt !== null && now.getTime() - planUpdatedAt < 15_000;

  function updateSelection(id: TonightSuggestionId, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
    setActionError("");
  }

  async function handleSaveSuggestions() {
    if (selectedSuggestions.length === 0) {
      return;
    }

    setSaving(true);
    setActionError("");
    try {
      await onAddSuggestions(selectedSuggestions);
      setSavedSignature(selectionSignature);
      setSuccessMessage(needsUpdate ? "Updated" : "Added");
    } catch (error: unknown) {
      setActionError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-[100svh] bg-[#080f1d] px-5 py-6 text-[#eef2fa] sm:px-8 sm:py-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
        <header className="flex items-end justify-between gap-4">
          <p className="text-xs font-medium tracking-[0.28em] text-[#a9b5ca] uppercase sm:text-sm">
            Remote Sleeper
          </p>
          <p className="pb-0.5 text-sm text-[#a9b5ca]">Book. Rest.</p>
        </header>

        {planUpdated && (
          <p role="status" aria-live="polite" className="text-sm text-[#d49a53]">
            Plan updated
          </p>
        )}
        {!needsSignIn && <StatusNotice status={status} message={message} />}

        {eventsLoaded ? (
          <>
            <section aria-labelledby="tonight-heading">
              <h1
                id="tonight-heading"
                className="text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-4xl"
              >
                {plan.hours > 0
                  ? `Tonight: sleep ${formatTimeRange(plan.sleepStart, plan.sleepEnd)}`
                  : "No safe sleep window tonight"}
              </h1>
              <p
                className="mt-2 truncate text-sm text-[#a9b5ca] sm:text-base"
                title={plan.reason}
              >
                {plan.reason}
              </p>
            </section>

            <section aria-labelledby="wind-down-length-heading">
              <fieldset>
                <legend
                  id="wind-down-length-heading"
                  className="text-sm font-medium text-[#d8deea]"
                >
                  Wind-down length
                </legend>
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
                  {([5, 15, 30] as const).map((minutes) => (
                    <label
                      key={minutes}
                      className="inline-flex cursor-pointer items-center gap-2 text-sm text-[#c1cada]"
                    >
                      <input
                        type="radio"
                        name="wind-down-length"
                        value={minutes}
                        checked={windDownMinutes === minutes}
                        onChange={() => {
                          setWindDownMinutes(minutes);
                          setActionError("");
                        }}
                        className="h-4 w-4 accent-[#d49a53]"
                      />
                      {minutes} minutes
                      {minutes === 30 ? " (default)" : ""}
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>

            <section aria-labelledby="suggestions-heading">
              <h2
                id="suggestions-heading"
                className="text-lg font-semibold text-[#eef2fa]"
              >
                Tonight’s suggestions
              </h2>

              {suggestions.length > 0 ? (
                <ul className="mt-3 divide-y divide-white/10">
                  {suggestions.map((suggestion) => (
                    <SuggestionRow
                      key={suggestion.id}
                      suggestion={suggestion}
                      checked={selectedIds.has(suggestion.id)}
                      disabled={saving}
                      onChange={(checked) =>
                        updateSelection(suggestion.id, checked)
                      }
                    />
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm leading-6 text-[#a9b5ca]">
                  No upcoming suggestions fit around your calendar tonight.
                </p>
              )}
            </section>

            {needsSignIn || !canEditCalendar ? (
              <section
                aria-label="Calendar editing permission"
                className="flex flex-col items-start gap-3"
              >
                <p
                  role={needsSignIn ? "alert" : "status"}
                  className={
                    needsSignIn ? "text-sm text-[#e6a49b]" : "text-sm text-[#d2b88e]"
                  }
                >
                  {needsSignIn
                    ? message || "Your Google sign-in has expired."
                    : "Please allow calendar editing"}
                </p>
                <button
                  type="button"
                  onClick={onSignInAgain}
                  disabled={status === "signing-in"}
                  className="rounded-full border border-white/20 px-5 py-2.5 text-sm font-medium text-[#eef2fa] transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Sign in again
                </button>
              </section>
            ) : (
              <section
                aria-label="Add suggestions"
                className="flex flex-col items-start gap-3"
              >
                {!alreadySaved && (
                  <button
                    type="button"
                    onClick={handleSaveSuggestions}
                    disabled={saving || selectedSuggestions.length === 0}
                    className="rounded-full bg-[#d49a53] px-6 py-3 text-sm font-semibold text-[#24190e] transition hover:bg-[#e0ad6c] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#d49a53] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving
                      ? needsUpdate
                        ? "Updating..."
                        : "Adding..."
                      : needsUpdate
                        ? "Update my calendar"
                        : "Add to Google Calendar"}
                  </button>
                )}
                {alreadySaved && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="text-sm text-[#c1cada]"
                  >
                    {successMessage} ·{" "}
                    <a
                      href={GOOGLE_CALENDAR_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[#9ec5ff] underline underline-offset-4 hover:text-white"
                    >
                      Open Google Calendar
                    </a>
                  </p>
                )}
              </section>
            )}
            {actionError && (
              <p role="alert" className="text-sm text-[#e6a49b]">
                {actionError}
              </p>
            )}
          </>
        ) : (
          <section aria-live="polite">
            {status === "error" ? (
              <p className="text-sm text-[#a9b5ca]">
                Tonight’s suggestions are unavailable until your calendar can
                be read.
              </p>
            ) : (
              <p className="text-sm text-[#a9b5ca]">
                Reading your calendar and planning tonight…
              </p>
            )}
          </section>
        )}

        <footer className="border-t border-white/10 pt-4 text-xs leading-5 text-[#8997ac] sm:text-sm">
          General suggestions, not medical advice.
        </footer>
      </div>
    </main>
  );
}

function SuggestionRow({
  suggestion,
  checked,
  disabled,
  onChange,
}: {
  suggestion: TonightSuggestion;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <li className="py-4 first:pt-2">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 accent-[#d49a53]"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="font-medium text-[#eef2fa]">
              {suggestion.title}
            </span>
            <span className="text-sm font-medium text-[#d8b57a]">
              {formatTimeRange(suggestion.start, suggestion.end)}
            </span>
          </span>
          <span className="mt-1 block text-sm leading-6 text-[#a9b5ca]">
            {suggestion.reason}
          </span>
          {suggestion.id === "wind-down" && (
            <span className="mt-2 block text-sm leading-6 text-[#c1cada]">
              Steps: {WIND_DOWN_STEPS.join(", ").toLowerCase()}.
            </span>
          )}
        </span>
      </label>
    </li>
  );
}
