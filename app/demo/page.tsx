"use client";

import { useEffect, useState } from "react";
import WeekScreen from "../../components/WeekScreen";
import { SAMPLE_SETTINGS, createSampleSource, type Source } from "../../lib/sleepPlanner";

// Maya's sample week. No sign-in. Only made-up times go to the AI.
export default function Demo() {
  const [run, setRun] = useState<{ id: number; source: Source } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setRun({ id: 0, source: createSampleSource() }), 0);
    return () => window.clearTimeout(timer);
  }, []);

  if (!run) {
    return <main className="min-h-[100svh] bg-[#340C14]" />;
  }

  return (
    <WeekScreen
      key={run.id}
      source={run.source}
      initialState={{ settings: structuredClone(SAMPLE_SETTINGS), window: null }}
      onReset={() => setRun({ id: run.id + 1, source: createSampleSource() })}
    />
  );
}
