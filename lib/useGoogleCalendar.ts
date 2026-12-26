"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TonightSuggestion } from "./suggestions";

const GOOGLE_SCRIPT_ID = "google-identity-services";
const CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";
const CALENDAR_API =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";

type GoogleTokenResponse = {
  access_token?: string;
  scope?: string;
  error?: string;
};

type GoogleTokenClientError = {
  type: string;
};

type GoogleTokenClient = {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
};

type GoogleTokenClientConfig = {
  client_id: string;
  scope: string;
  include_granted_scopes: false;
  callback: (response: GoogleTokenResponse) => void;
  error_callback: (error: GoogleTokenClientError) => void;
};

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (
            config: GoogleTokenClientConfig,
          ) => GoogleTokenClient;
        };
      };
    };
  }
}

type CalendarDate = {
  date?: string;
  dateTime?: string;
};

type CalendarEventResponse = {
  id?: string;
  summary?: string;
  start?: CalendarDate;
  end?: CalendarDate;
  extendedProperties?: {
    private?: Record<string, string>;
  };
};

type CalendarResponse = {
  items?: CalendarEventResponse[];
  nextPageToken?: string;
};

export type CalendarEvent = {
  id: string;
  googleId?: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  sortTime: number;
  remoteSleeper?: boolean;
  nightDate?: string;
  privateProperties?: Record<string, string>;
};

export type CalendarPageStatus =
  | "loading-script"
  | "ready"
  | "signing-in"
  | "loading-events"
  | "events"
  | "no-events"
  | "popup-closed"
  | "error";

function localDateFromCalendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getEventNightDate(event: CalendarEvent) {
  if (event.nightDate) {
    return event.nightDate;
  }

  const start = event.allDay
    ? localDateFromCalendarDate(event.start)
    : new Date(event.start);
  if (Number.isNaN(start.getTime())) {
    return null;
  }

  if (!event.allDay && start.getHours() < 12) {
    start.setDate(start.getDate() - 1);
  }
  return localDateKey(start);
}

function getTonightEventRange() {
  const rangeStart = new Date();
  rangeStart.setHours(0, 0, 0, 0);
  rangeStart.setDate(rangeStart.getDate() - 1);
  const rangeEnd = new Date(rangeStart);
  rangeEnd.setDate(rangeEnd.getDate() + 4);
  return { rangeStart, rangeEnd };
}

function isMatchingSuggestion(
  event: CalendarEvent,
  suggestion: TonightSuggestion,
) {
  const eventType = event.privateProperties?.suggestionType;
  const isLegacySleep =
    suggestion.id === "sleep" && event.title === "Sleep" && !eventType;

  return (
    event.remoteSleeper === true &&
    (eventType === suggestion.id || isLegacySleep) &&
    getEventNightDate(event) === suggestion.nightDate
  );
}

class CalendarApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CalendarApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getGoogleErrorMessage(value: unknown) {
  if (!isRecord(value) || !("error" in value)) {
    return undefined;
  }

  const error = value.error;
  if (typeof error === "string") {
    return error;
  }
  return isRecord(error) && typeof error.message === "string"
    ? error.message
    : undefined;
}

async function getCalendarRequestError(
  response: Response,
  action: string,
) {
  const responseText = await response.text();
  let googleMessage: string | undefined;
  if (responseText) {
    try {
      googleMessage = getGoogleErrorMessage(JSON.parse(responseText));
    } catch (error: unknown) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
  }

  return new CalendarApiError(
    googleMessage ?? `Could not ${action} (HTTP ${response.status}).`,
    response.status,
  );
}

function toDisplayEvent(event: CalendarEventResponse): CalendarEvent {
  const start = event.start;
  const end = event.end;
  const privateProperties = event.extendedProperties?.private;
  const managedEventDetails = {
    googleId: event.id,
    remoteSleeper: privateProperties?.remoteSleeper === "true",
    nightDate: privateProperties?.nightDate,
    privateProperties,
  };

  if (start?.dateTime && end?.dateTime) {
    const sortTime = new Date(start.dateTime).getTime();
    if (Number.isNaN(sortTime)) {
      throw new Error("Google returned an event with an invalid start time.");
    }

    return {
      id: event.id ?? `${event.summary ?? "event"}-${start.dateTime}`,
      title: event.summary || "Untitled event",
      start: start.dateTime,
      end: end.dateTime,
      allDay: false,
      sortTime,
      ...managedEventDetails,
    };
  }

  if (start?.date && end?.date) {
    return {
      id: event.id ?? `${event.summary ?? "event"}-${start.date}`,
      title: event.summary || "Untitled event",
      start: start.date,
      end: end.date,
      allDay: true,
      sortTime: localDateFromCalendarDate(start.date).getTime(),
      ...managedEventDetails,
    };
  }

  throw new Error("Google returned an event without a usable start or end.");
}

async function fetchCalendarRange(
  accessToken: string,
  rangeStart: Date | undefined,
  rangeEnd: Date | undefined,
  signal: AbortSignal,
  managedSleepOnly = false,
): Promise<CalendarEvent[]> {
  const events: CalendarEventResponse[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500",
    });

    if (rangeStart) {
      params.set("timeMin", rangeStart.toISOString());
    }
    if (rangeEnd) {
      params.set("timeMax", rangeEnd.toISOString());
    }
    if (managedSleepOnly) {
      params.set("privateExtendedProperty", "remoteSleeper=true");
    }
    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const response = await fetch(`${CALENDAR_API}?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });

    if (!response.ok) {
      throw await getCalendarRequestError(response, "load calendar events");
    }

    const page: CalendarResponse = await response.json();
    events.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);

  return events.map(toDisplayEvent).sort((a, b) => a.sortTime - b.sortTime);
}

async function sendCalendarEventRequest(
  accessToken: string,
  method: "POST" | "PATCH",
  eventId?: string,
  body?: Record<string, unknown>,
) {
  const response = await fetch(
    eventId
      ? `${CALENDAR_API}/${encodeURIComponent(eventId)}`
      : CALENDAR_API,
    {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );

  if (!response.ok) {
    const action =
      method === "POST"
        ? "add a calendar suggestion"
        : "update a calendar suggestion";
    throw await getCalendarRequestError(response, action);
  }

  let savedEvent: unknown;
  try {
    savedEvent = await response.json();
  } catch (error: unknown) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    throw new Error(
      "Google Calendar accepted the request but returned no event confirmation.",
    );
  }
  if (!isRecord(savedEvent) || typeof savedEvent.id !== "string") {
    throw new Error(
      "Google Calendar accepted the request but did not confirm the saved event.",
    );
  }
}

export default function useGoogleCalendar() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const tokenClientRef = useRef<GoogleTokenClient | null>(null);
  const handoffReadRef = useRef(false);
  const handoffTokenRef = useRef(false);
  const rangeControllerRef = useRef<AbortController | null>(null);
  const eventsLoadedRef = useRef(false);
  const meetingSignatureRef = useRef<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [canEditCalendar, setCanEditCalendar] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [planUpdatedAt, setPlanUpdatedAt] = useState<number | null>(null);
  const [status, setStatus] = useState<CalendarPageStatus>(
    clientId ? "loading-script" : "error",
  );
  const [message, setMessage] = useState(
    clientId
      ? ""
      : "Google sign-in is not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID and restart the app.",
  );

  useEffect(() => {
    if (handoffReadRef.current) {
      return;
    }
    handoffReadRef.current = true;

    const storedToken = window.sessionStorage.getItem("rs-token");
    window.sessionStorage.removeItem("rs-token");

    let handoff: unknown;
    try {
      handoff = storedToken ? JSON.parse(storedToken) : null;
    } catch (error: unknown) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }

    if (
      isRecord(handoff) &&
      typeof handoff.access_token === "string" &&
      handoff.access_token.length > 0 &&
      typeof handoff.expires_at === "number" &&
      Number.isFinite(handoff.expires_at) &&
      handoff.expires_at > Date.now()
    ) {
      handoffTokenRef.current = true;
      setCanEditCalendar(true);
      setAccessToken(handoff.access_token);
      setStatus("loading-events");
      setMessage("Loading your calendar…");
      return;
    }

    window.location.replace("/");
  }, []);

  useEffect(() => {
    if (!clientId) {
      return;
    }

    let readyTimer: number | undefined;
    let script = document.getElementById(
      GOOGLE_SCRIPT_ID,
    ) as HTMLScriptElement | null;

    const handleReady = () => {
      const oauth = window.google?.accounts?.oauth2;
      if (!oauth) {
        setGoogleReady(false);
        setStatus("error");
        setMessage("Google sign-in could not be initialized. Please reload.");
        return;
      }

      tokenClientRef.current = oauth.initTokenClient({
        client_id: clientId,
        scope: CALENDAR_SCOPE,
        include_granted_scopes: false,
        callback: (response) => {
          if (response.error || !response.access_token) {
            setStatus("error");
            setMessage(
              "Google sign-in could not be completed. Please try again.",
            );
            return;
          }

          setCanEditCalendar(
            Boolean(
              response.scope
                ?.split(/\s+/)
                .includes(CALENDAR_SCOPE),
            ),
          );
          setNeedsSignIn(false);
          setAccessToken(response.access_token);
          setStatus("loading-events");
          setMessage("Loading your calendar…");
        },
        error_callback: (error) => {
          if (error.type === "popup_closed") {
            setStatus("popup-closed");
            setMessage(
              "The Google sign-in window was closed before sign-in finished.",
            );
          } else if (error.type === "popup_failed_to_open") {
            setStatus("error");
            setMessage(
              "The sign-in window could not open. Allow pop-ups and try again.",
            );
          } else {
            setStatus("error");
            setMessage("Google sign-in ran into a problem. Please try again.");
          }
        },
      });
      setGoogleReady(true);
      if (!handoffTokenRef.current) {
        setStatus("ready");
        setMessage("");
      }
    };

    const handleError = () => {
      setGoogleReady(false);
      setStatus("error");
      setMessage(
        "Google sign-in could not load. Check your connection and reload.",
      );
    };

    if (window.google?.accounts?.oauth2) {
      readyTimer = window.setTimeout(handleReady, 0);
      return () => window.clearTimeout(readyTimer);
    }

    if (!script) {
      script = document.createElement("script");
      script.id = GOOGLE_SCRIPT_ID;
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
    }

    script.addEventListener("load", handleReady);
    script.addEventListener("error", handleError);
    if (!script.isConnected) {
      document.head.appendChild(script);
    }

    return () => {
      script?.removeEventListener("load", handleReady);
      script?.removeEventListener("error", handleError);
      if (readyTimer !== undefined) {
        window.clearTimeout(readyTimer);
      }
    };
  }, [clientId]);

  const loadTonightEvents = useCallback(async () => {
    if (!accessToken) {
      return;
    }

    rangeControllerRef.current?.abort();
    const controller = new AbortController();
    rangeControllerRef.current = controller;
    if (!eventsLoadedRef.current) {
      setStatus("loading-events");
      setMessage("Loading your calendar…");
    }

    const { rangeStart, rangeEnd } = getTonightEventRange();

    try {
      const fetchedEvents = await fetchCalendarRange(
        accessToken,
        rangeStart,
        rangeEnd,
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }

      const meetingSignature = fetchedEvents
        .filter((event) => !event.remoteSleeper)
        .map((event) =>
          JSON.stringify([
            event.id,
            event.title,
            event.start,
            event.end,
            event.allDay,
          ]),
        )
        .sort()
        .join("\n");
      if (
        meetingSignatureRef.current !== null &&
        meetingSignatureRef.current !== meetingSignature
      ) {
        setPlanUpdatedAt(Date.now());
      }
      meetingSignatureRef.current = meetingSignature;
      eventsLoadedRef.current = true;
      setEventsLoaded(true);
      setEvents(fetchedEvents);
      setStatus(fetchedEvents.length > 0 ? "events" : "no-events");
      setMessage("");
      setNeedsSignIn(false);
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      if (error instanceof CalendarApiError && error.status === 401) {
        setNeedsSignIn(true);
      }
      setStatus("error");
      setMessage(
        error instanceof TypeError
          ? "Could not reach Google Calendar. Check your connection and try again."
          : error instanceof SyntaxError
            ? "Google Calendar returned an unreadable response. Please try again."
            : error instanceof Error
              ? error.message
              : "Could not load calendar events. Please try again.",
      );
    }
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) {
      return;
    }

    const initialLoadId = window.setTimeout(() => {
      void loadTonightEvents();
    }, 0);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadTonightEvents();
      }
    }, 10_000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void loadTonightEvents();
      }
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      window.clearTimeout(initialLoadId);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      rangeControllerRef.current?.abort();
    };
  }, [accessToken, loadTonightEvents]);

  const addSuggestionsToCalendar = useCallback(
    async (suggestions: TonightSuggestion[]): Promise<void> => {
      if (!accessToken) {
        throw new Error("Sign in with Google before adding suggestions.");
      }
      if (!canEditCalendar) {
        throw new Error("Please allow calendar editing before saving.");
      }
      if (suggestions.length === 0) {
        throw new Error("Choose at least one suggestion to add.");
      }
      const nightDate = suggestions[0].nightDate;
      if (suggestions.some((suggestion) => suggestion.nightDate !== nightDate)) {
        throw new Error("Choose suggestions from tonight only.");
      }

      const rangeStart = localDateFromCalendarDate(nightDate);
      rangeStart.setDate(rangeStart.getDate() - 1);
      rangeStart.setHours(0, 0, 0, 0);
      const rangeEnd = localDateFromCalendarDate(nightDate);
      rangeEnd.setDate(rangeEnd.getDate() + 3);
      rangeEnd.setHours(0, 0, 0, 0);
      let saved = 0;
      try {
        const managedEvents = (
          await fetchCalendarRange(
            accessToken,
            rangeStart,
            rangeEnd,
            new AbortController().signal,
            true,
          )
        ).filter((event) => event.remoteSleeper === true);
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

        for (const suggestion of suggestions) {
          const existing = managedEvents.find((event) =>
            isMatchingSuggestion(event, suggestion),
          );
          if (existing && !existing.googleId) {
            throw new Error(
              `The existing ${suggestion.title.toLowerCase()} event has no Google event ID, so it was not changed.`,
            );
          }

          const body = {
            summary: suggestion.title,
            description: suggestion.description ?? "",
            start: {
              dateTime: suggestion.start.toISOString(),
              timeZone,
            },
            end: {
              dateTime: suggestion.end.toISOString(),
              timeZone,
            },
            visibility: "private",
            transparency: "opaque",
            reminders: {
              useDefault: false,
              overrides: [{ method: "popup", minutes: 10 }],
            },
            extendedProperties: {
              private: {
                ...existing?.privateProperties,
                remoteSleeper: "true",
                suggestionType: suggestion.id,
                nightDate: suggestion.nightDate,
              },
            },
          };

          if (existing?.googleId) {
            await sendCalendarEventRequest(
              accessToken,
              "PATCH",
              existing.googleId,
              body,
            );
          } else {
            await sendCalendarEventRequest(
              accessToken,
              "POST",
              undefined,
              body,
            );
          }
          saved += 1;
        }
      } catch (error: unknown) {
        if (error instanceof CalendarApiError && error.status === 401) {
          setNeedsSignIn(true);
        }
        const detail =
          error instanceof Error
            ? error.message
            : "The request failed for an unknown reason.";
        if (saved > 0) {
          throw new Error(
            `Google confirmed ${saved} of ${suggestions.length} suggestions before saving the next one failed: ${detail}`,
          );
        }
        throw error;
      }

      void loadTonightEvents();
    },
    [accessToken, canEditCalendar, loadTonightEvents],
  );

  function signInAgain() {
    if (!tokenClientRef.current) {
      setStatus("error");
      setMessage("Google sign-in is not ready yet. Please try again.");
      return;
    }

    setStatus("signing-in");
    setMessage("Waiting for Google sign-in…");
    tokenClientRef.current.requestAccessToken({ prompt: "consent" });
  }

  function signIn() {
    if (!tokenClientRef.current) {
      return;
    }

    rangeControllerRef.current?.abort();
    setAccessToken(null);
    setCanEditCalendar(false);
    setNeedsSignIn(false);
    setEvents([]);
    eventsLoadedRef.current = false;
    meetingSignatureRef.current = null;
    setEventsLoaded(false);
    setPlanUpdatedAt(null);
    setStatus("signing-in");
    setMessage("Waiting for Google sign-in…");
    tokenClientRef.current.requestAccessToken();
  }

  return {
    accessToken,
    events,
    eventsLoaded,
    status,
    message,
    canEditCalendar,
    needsSignIn,
    planUpdatedAt,
    canSignIn: Boolean(clientId) && googleReady,
    busy:
      status === "loading-script" ||
      status === "signing-in" ||
      status === "loading-events",
    signIn,
    signInAgain,
    addSuggestionsToCalendar,
  };
}
