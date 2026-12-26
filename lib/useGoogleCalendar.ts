"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const GOOGLE_SCRIPT_ID = "google-identity-services";
const CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function useGoogleCalendar() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const tokenClientRef = useRef<GoogleTokenClient | null>(null);
  const handoffReadRef = useRef(false);
  const handoffTokenRef = useRef(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [canEditCalendar, setCanEditCalendar] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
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
      setStatus("events");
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
          setStatus("events");
          setMessage("");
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
      if (!handoffTokenRef.current) {
        setStatus("ready");
        setMessage("");
      }
    };

    const handleError = () => {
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

  const signInAgain = useCallback(() => {
    if (!tokenClientRef.current) {
      setStatus("error");
      setMessage("Google sign-in is not ready yet. Please try again.");
      return;
    }

    setStatus("signing-in");
    setMessage("Waiting for Google sign-in…");
    tokenClientRef.current.requestAccessToken({ prompt: "consent" });
  }, []);

  const signedOut = useCallback(() => setNeedsSignIn(true), []);

  return {
    accessToken,
    status,
    message,
    canEditCalendar,
    needsSignIn,
    signInAgain,
    signedOut,
  };
}
