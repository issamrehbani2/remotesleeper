"use client";

import { useEffect, useState } from "react";
import { cleanPicks, ownPicks, type Pick, type SuggestRequest } from "./suggest";

/** `picks` is undefined while the AI is choosing. Without an answer, our own rules choose. */
export type Suggestion = { picks?: Pick[]; ai: boolean };

// The calendar is read again every few seconds, so the same question is only asked once.
const answers = new Map<string, Suggestion>();

/** The best of the options, for a question from requestFor. */
export function useSuggestion(request: SuggestRequest | null): Suggestion | null {
  const question = request && JSON.stringify(request);
  const [, setArrived] = useState(0);

  useEffect(() => {
    if (!question || answers.has(question)) return;
    const asked: SuggestRequest = JSON.parse(question);
    answers.set(question, { ai: false });
    fetch("/api/suggest", { method: "POST", headers: { "Content-Type": "application/json" }, body: question })
      .then(async (response) => cleanPicks(response.ok ? (await response.json()).picks : [], asked))
      .catch(() => [])
      .then((picks) => {
        answers.set(question, picks.length ? { picks, ai: true } : { picks: ownPicks(asked), ai: false });
        setArrived((count) => count + 1);
      });
  }, [question]);

  return question ? (answers.get(question) ?? { ai: false }) : null;
}
