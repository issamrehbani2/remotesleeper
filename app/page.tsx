"use client";

import HomeScreen from "../components/HomeScreen";
import LoginScreen from "../components/LoginScreen";
import useGoogleCalendar from "../lib/useGoogleCalendar";

export default function Home() {
  const calendar = useGoogleCalendar();

  if (calendar.accessToken) {
    return (
      <HomeScreen
        events={calendar.events}
        status={calendar.status}
        message={calendar.message}
        eventsLoaded={
          calendar.status === "events" || calendar.status === "no-events"
        }
        onRangeChange={calendar.loadEventsForRange}
      />
    );
  }

  return (
    <LoginScreen
      canSignIn={calendar.canSignIn}
      busy={calendar.busy}
      message={calendar.message}
      status={calendar.status}
      onSignIn={calendar.signIn}
    />
  );
}
