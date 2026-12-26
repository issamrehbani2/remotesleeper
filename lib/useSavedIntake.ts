"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { Intake } from "./intake";

const KEY = "remote-sleeper-intake-v2";
const CHANGE = "remote-sleeper-intake-change";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

/** Intake answers, kept in this browser only. */
export default function useSavedIntake() {
  const raw = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(KEY),
    () => null,
  );
  const intake = useMemo<Intake | null>(() => {
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }, [raw]);

  function save(next: Intake) {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(CHANGE));
  }

  return [intake, save] as const;
}
