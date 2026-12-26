"use client";

import HomeScreen from "../../components/HomeScreen";
import useGoogleCalendar from "../../lib/useGoogleCalendar";

export default function Home() {
  const calendar = useGoogleCalendar();

  if (!calendar.accessToken) {
    return (
      <main className="flex min-h-[100svh] items-center justify-center bg-[#080f1d] px-5 text-sm text-[#a9b5ca]">
        <p role="status" aria-live="polite">
          Loading your plan…
        </p>
      </main>
    );
  }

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
