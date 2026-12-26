"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dateKey, dayOptions, daySchedule, stillFree, wallTime, type CalendarData, type PlanState } from "./sleepPlanner";
import { cleanPicks, isOptionType, ownPicks, type DayRequest, type OptionType, type Pick } from "./suggest";

/** A suggestion on the calendar. It isn't in Google Calendar. */
export type Idea = Pick & { id: string; day: string; ai: boolean };

/** The last answer for a day, and a fingerprint of the schedule it was for. */
type Answer = { print: string; picks: Pick[]; ai: boolean; /** How often the AI gave no answer. */ failed?: number };
type Memory = {
  /** Null until the user has answered. */
  on: boolean | null;
  answers: Record<string, Answer>;
  rejected: Record<string, OptionType[]>;
  askedAt: number;
};

/** After a change, wait for the next one. Dragging a meeting around is one change. */
const SETTLE = 5_000;
const EVERY = 60_000;
// A little longer than the server gives the AI.
const TIMEOUT = 12_000;
/** Tries per schedule when the AI is busy or at its limit, a minute apart. */
const TRIES = 4;

const EMPTY: Memory = { on: null, answers: {}, rejected: {}, askedAt: 0 };
const storageKey = (account: string) => `rs-ai:${account}`;

function read(account: string | undefined): Memory {
  if (!account || typeof window === "undefined") return EMPTY;
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(account)) ?? "null");
    const answers = Object.entries((saved?.answers ?? {}) as Record<string, Answer>).filter(
      ([, answer]) => Array.isArray(answer?.picks) && answer.picks.every((pick) => isOptionType(pick?.type)),
    );
    return { ...EMPTY, ...saved, answers: Object.fromEntries(answers) };
  } catch {
    return EMPTY;
  }
}

function write(account: string, memory: Memory) {
  // Our own picks aren't kept, so the AI gets another chance the next time the app opens.
  const answers = Object.fromEntries(Object.entries(memory.answers).filter(([, answer]) => answer.ai));
  try {
    window.localStorage.setItem(storageKey(account), JSON.stringify({ ...memory, answers }));
  } catch {
    // The choice still counts for this visit.
  }
}

/** A short code for a schedule, so the meeting times themselves aren't saved. Not a secret, only a comparison. */
function fingerprint(text: string) {
  let one = 5381;
  let two = 52711;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    one = Math.imul(one, 33) ^ code;
    two = Math.imul(two, 31) ^ code;
  }
  return `${(one >>> 0).toString(36)}${(two >>> 0).toString(36)}`;
}

/** The AI's choice for each day, or our own where it has none. */
async function choose(zone: string, days: DayRequest[]): Promise<{ picks: Pick[]; ai: boolean; failed: boolean }[]> {
  let answer: unknown;
  const asked = days.filter((day) => day.options.length > 0);
  if (asked.length) {
    try {
      const response = await fetch("/api/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(TIMEOUT),
        body: JSON.stringify({ zone, days: asked }),
      });
      if (response.ok) answer = (await response.json()).picks;
    } catch {
      // Offline, too slow or unreadable. Our own choices follow.
    }
  }
  return days.map(({ options }) => {
    const picks = cleanPicks(answer, options);
    return picks.length ? { picks, ai: true, failed: false } : { picks: ownPicks(options), ai: false, failed: options.length > 0 && answer === undefined };
  });
}

type Input = { account?: string; state: PlanState; data: CalendarData | null };

/** Plans today and tomorrow by itself, once the user has said yes. */
export default function useDayIdeas({ account, state, data }: Input) {
  const [memory, setMemory] = useState(() => read(account));
  const [asking, setAsking] = useState(false);
  const latest = useRef(memory);
  const input = useRef<{ state: PlanState; data: CalendarData } | null>(null);
  const planned = useRef(false);
  const running = useRef(false);
  const { on } = memory;
  const { zone } = state.settings;

  useEffect(() => {
    input.current = data ? { state, data } : null;
  });

  const update = useCallback(
    (change: (memory: Memory) => Partial<Memory>) => {
      if (!account) return;
      latest.current = { ...latest.current, ...change(latest.current) };
      write(account, latest.current);
      setMemory(latest.current);
    },
    [account],
  );

  // Another tab may have asked, or switched it off.
  useEffect(() => {
    if (!account) return;
    const sync = (event: StorageEvent) => {
      if (event.key !== storageKey(account)) return;
      latest.current = read(account);
      setMemory(latest.current);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [account]);

  const schedules = useMemo(() => {
    if (!on || !data) return [];
    const today = dateKey(data.now, zone);
    return [today, dateKey(wallTime(today, 36 * 60, zone), zone)].map((day) => ({ day, print: fingerprint(daySchedule({ day, state, data })) }));
  }, [on, data, state, zone]);
  // Text, so reading the same calendar again changes nothing.
  const wanted = schedules.length ? JSON.stringify(schedules) : "";

  useEffect(() => {
    if (!wanted) return;
    let timer = 0;
    let stopped = false;
    const later = (delay: number) => {
      if (!stopped) timer = window.setTimeout(plan, delay);
    };

    async function plan() {
      const prints = JSON.parse(wanted) as { day: string; print: string }[];
      if (!input.current) return;
      planned.current = true;
      const failures = ({ day, print }: { day: string; print: string }) => {
        const answer = latest.current.answers[day];
        return answer?.print === print ? (answer.failed ?? 0) : undefined;
      };
      const due = prints.filter((item) => {
        const failed = failures(item);
        return failed === undefined || (failed > 0 && failed < TRIES);
      });
      if (!due.length) return;
      if (running.current) return later(1_000);
      const wait = latest.current.askedAt + EVERY - Date.now();
      if (wait > 0) return later(Math.min(wait, EVERY));

      let n = 0;
      const days = due.map(({ day }) => {
        const { options, ...rest } = dayOptions({ day, ...input.current! });
        const refused = latest.current.rejected[day] ?? [];
        return { ...rest, options: options.filter((item) => !refused.includes(item.type)).map((item) => ({ ...item, n: ++n })) };
      });
      running.current = true;
      setAsking(true);
      if (n > 0) update(() => ({ askedAt: Date.now() }));
      const found = await choose(zone, days);
      running.current = false;
      setAsking(false);
      // Switched off while waiting.
      if (!latest.current.on) return;
      const oldest = prints[0].day;
      const recent = <T,>(byDay: Record<string, T>) => Object.fromEntries(Object.entries(byDay).filter(([day]) => day >= oldest));
      update((now) => ({
        answers: { ...recent(now.answers), ...Object.fromEntries(due.map(({ day, print }, index) => [day, { print, ...found[index], failed: found[index].failed ? (failures({ day, print }) ?? 0) + 1 : 0 }])) },
        rejected: recent(now.rejected),
      }));
      // Our own picks are on screen. Replace them once the AI does answer.
      if (found.some((item) => item.failed)) later(EVERY);
    }

    // Right away when the app opens. After that, once the changes have settled.
    later(planned.current ? SETTLE : 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [wanted, zone, update]);

  // An answer only counts for the schedule it was made for. Until the AI has seen
  // the new one, our own code picks, so nothing old stays on screen.
  const current = (item: { day: string; print: string }) => memory.answers[item.day]?.print === item.print;

  const ideas = useMemo<Idea[]>(() => {
    if (!on || !data) return [];
    return schedules.flatMap(({ day, print }) => {
      const refused = memory.rejected[day] ?? [];
      const answer = memory.answers[day];
      const { picks, ai } =
        answer?.print === print
          ? answer
          : { picks: ownPicks(dayOptions({ day, state, data }).options.filter((item) => !refused.includes(item.type))), ai: false };
      return picks
        .filter((pick) => !refused.includes(pick.type) && stillFree(pick, day, { state, data }))
        .map((pick) => ({ ...pick, id: `${day}-${pick.type}-${pick.start}`, day, ai }));
    });
  }, [on, data, state, schedules, memory]);

  return {
    on,
    ideas,
    status: asking || !schedules.every(current) ? ("asking" as const) : ("ready" as const),
    usesAi: ideas.some((idea) => idea.ai),
    setOn(next: boolean) {
      planned.current = false;
      update(() => ({ on: next, ...(!next && { answers: {} }) }));
    },
    /** Not that activity again that day. */
    reject(day: string, type: OptionType) {
      update((now) => ({ rejected: { ...now.rejected, [day]: [...new Set([...(now.rejected[day] ?? []), type])] } }));
    },
    /** It is in the calendar now, so it is no longer a suggestion. */
    forget(idea: Idea) {
      update((now) => {
        const answer = now.answers[idea.day];
        if (!answer) return {};
        return { answers: { ...now.answers, [idea.day]: { ...answer, picks: answer.picks.filter((pick) => pick.type !== idea.type || pick.start !== idea.start) } } };
      });
    },
  };
}
