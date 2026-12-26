"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const GOOGLE_SCRIPT_ID = "google-identity-services";
const CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events.readonly";
const CALENDAR_API =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";

type GoogleTokenResponse = {
  access_token?: string;
  error?: string;
};

type GoogleTokenClientError = {
  type: string;
};

type GoogleTokenClient = {
  requestAccessToken: () => void;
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
};

type CalendarResponse = {
  items?: CalendarEventResponse[];
  nextPageToken?: string;
};

export type CalendarEvent = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  sortTime: number;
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

function toDisplayEvent(event: CalendarEventResponse): CalendarEvent {
  const start = event.start;
  const end = event.end;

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
    };
  }

  throw new Error("Google returned an event without a usable start or end.");
}

async function fetchCalendarRange(
  accessToken: string,
  rangeStart: Date,
  rangeEnd: Date,
  signal: AbortSignal,
): Promise<CalendarEvent[]> {
  const events: CalendarEventResponse[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      timeMin: rangeStart.toISOString(),
      timeMax: rangeEnd.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500",
    });

    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const response = await fetch(`${CALENDAR_API}?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });

    if (!response.ok) {
      if (response.status === 401) {
        throw new Error(
          "Your Google access expired. Choose Continue with Google to try again.",
        );
      }
      if (response.status === 403) {
        throw new Error(
          "Google did not allow calendar access. Check your Google Calendar API setup and try again.",
        );
      }
      throw new Error(
        `Could not load calendar events (HTTP ${response.status}). Please try again.`,
      );
    }

    const page: CalendarResponse = await response.json();
    events.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);

  return events.map(toDisplayEvent).sort((a, b) => a.sortTime - b.sortTime);
}

function eventOverlapsRange(
  event: CalendarEvent,
  rangeStart: Date,
  rangeEnd: Date,
) {
  const eventStart = event.allDay
    ? localDateFromCalendarDate(event.start)
    : new Date(event.start);
  const eventEnd = event.allDay
    ? localDateFromCalendarDate(event.end)
    : new Date(event.end);

  return eventStart < rangeEnd && eventEnd > rangeStart;
}

export default function useGoogleCalendar() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const tokenClientRef = useRef<GoogleTokenClient | null>(null);
  const rangeControllerRef = useRef<AbortController | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [status, setStatus] = useState<CalendarPageStatus>(
    clientId ? "loading-script" : "error",
  );
  const [message, setMessage] = useState(
    clientId
      ? ""
      : "Google sign-in is not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID and restart the app.",
  );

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
            setAccessToken(null);
            setStatus("error");
            setMessage(
              "Google sign-in could not be completed. Please try again.",
            );
            return;
          }

          setAccessToken(response.access_token);
          setStatus("loading-events");
          setMessage("Loading your next 7 days of events…");
        },
        error_callback: (error) => {
          setAccessToken(null);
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
      setStatus("ready");
      setMessage("");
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

  const loadEventsForRange = useCallback(
    async (rangeStart: Date, rangeEnd: Date) => {
      if (!accessToken) {
        return;
      }

      rangeControllerRef.current?.abort();
      const controller = new AbortController();
      rangeControllerRef.current = controller;
      setEvents([]);
      setStatus("loading-events");
      setMessage("Loading calendar events…");

      const planRangeStart = new Date();
      planRangeStart.setHours(20, 0, 0, 0);
      const planRangeEnd = new Date(planRangeStart);
      planRangeEnd.setDate(planRangeEnd.getDate() + 1);
      planRangeEnd.setHours(10, 0, 0, 0);
      const rangesOverlap =
        rangeStart < planRangeEnd && rangeEnd > planRangeStart;

      try {
        const fetchedEvents = rangesOverlap
          ? await fetchCalendarRange(
              accessToken,
              rangeStart < planRangeStart ? rangeStart : planRangeStart,
              rangeEnd > planRangeEnd ? rangeEnd : planRangeEnd,
              controller.signal,
            )
          : (
              await Promise.all([
                fetchCalendarRange(
                  accessToken,
                  rangeStart,
                  rangeEnd,
                  controller.signal,
                ),
                fetchCalendarRange(
                  accessToken,
                  planRangeStart,
                  planRangeEnd,
                  controller.signal,
                ),
              ])
            ).flat();

        if (controller.signal.aborted) {
          return;
        }

        const uniqueEvents = Array.from(
          new Map(fetchedEvents.map((event) => [event.id, event])).values(),
        ).sort((a, b) => a.sortTime - b.sortTime);
        const visibleEvents = uniqueEvents.filter((event) =>
          eventOverlapsRange(event, rangeStart, rangeEnd),
        );
        setEvents(uniqueEvents);
        setStatus(visibleEvents.length > 0 ? "events" : "no-events");
        setMessage(
          visibleEvents.length > 0
            ? ""
            : "No events scheduled for the selected dates.",
        );
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setEvents([]);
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
    },
    [accessToken],
  );

  function signIn() {
    if (!tokenClientRef.current) {
      return;
    }

    rangeControllerRef.current?.abort();
    setAccessToken(null);
    setEvents([]);
    setStatus("signing-in");
    setMessage("Waiting for Google sign-in…");
    tokenClientRef.current.requestAccessToken();
  }

  return {
    accessToken,
    events,
    status,
    message,
    canSignIn: Boolean(clientId) && googleReady,
    busy:
      status === "loading-script" ||
      status === "signing-in" ||
      status === "loading-events",
    signIn,
    loadEventsForRange,
  };
}
