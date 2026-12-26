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
        eventsLoaded={calendar.eventsLoaded}
        status={calendar.status}
        message={calendar.message}
        canEditCalendar={calendar.canEditCalendar}
        needsSignIn={calendar.needsSignIn}
        planUpdatedAt={calendar.planUpdatedAt}
        onSignInAgain={calendar.signInAgain}
        onAddSuggestions={calendar.addSuggestionsToCalendar}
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
