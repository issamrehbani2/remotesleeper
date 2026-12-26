import type { NextRequest } from "next/server";
import { timeLabel } from "../../../lib/planner/time.js";
import { cleanPicks, MAX_DAYS, MAX_PICKS, readSuggestRequest, type SuggestRequest } from "../../../lib/suggest";

// A stable Flash model with a free tier: aistudio.google.com/docs/pricing
const MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const TIMEOUT = 10_000;
const MAX_BODY = 16_000;

// Simple limits, counted in this server's memory.
const WINDOW = 10 * 60_000;
// People in one coworking space can share an address. The app itself asks once a minute at most.
const PER_VISITOR = 30;
const FOR_ALL = 100;
let visits = new Map<string, number>();
let resetAt = 0;

function tooMany(visitor: string) {
  if (Date.now() > resetAt) {
    visits = new Map();
    resetAt = Date.now() + WINDOW;
  }
  for (const [name, limit] of [[`v:${visitor}`, PER_VISITOR], ["all", FOR_ALL]] as const) {
    const count = visits.get(name) ?? 0;
    if (count >= limit) return true;
    visits.set(name, count + 1);
  }
  return false;
}

const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const sameHost = (origin: string, host: string | null) => URL.canParse(origin) && new URL(origin).host === host;

const NAMES = { coffee: "Coffee", gym: "Gym", walk: "Walk before a meeting", focus: "Focus block", break: "Break after back-to-back meetings", "wind-down": "Wind-down" };

const RULES = `You help a remote worker plan ${MAX_DAYS} days or fewer. For each day, choose up to ${MAX_PICKS} options from its numbered list.
Rules:
- Use only numbers from the list. Never invent a time or an activity.
- Choose a balanced mix for each day. Don't choose options that overlap each other.
- Give each a warm, friendly reason under 15 words, based on this schedule.
- Each reason says why that time is good. Never advise to leave or keep things as they are.
- Never make health or medical claims. Talk about the schedule, not the body.`;

function describe({ zone, days }: SuggestRequest) {
  const range = (item: { start: number; end: number }) => `${timeLabel(item.start, zone)} to ${timeLabel(item.end, zone)}`;
  return days.map(({ busy, sleep, options }, index) => [
    `DAY ${index + 1}`,
    `Busy: ${busy.length ? busy.map(range).join(", ") : "nothing"}.`,
    `Planned sleep: ${range(sleep)}.`,
    "Options:",
    ...options.map((item) => `${item.n}. ${NAMES[item.type]}, ${range(item)}`),
  ].join("\n")).join("\n\n");
}

async function askGemini(request: SuggestRequest, key: string) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    signal: AbortSignal.timeout(TIMEOUT),
    cache: "no-store",
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: RULES }] },
      contents: [{ role: "user", parts: [{ text: describe(request) }] }],
      generationConfig: {
        maxOutputTokens: 2000,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: {
            picks: {
              type: "array",
              maxItems: MAX_PICKS * request.days.length,
              items: {
                type: "object",
                properties: {
                  n: { type: "integer", description: "The option's number", minimum: 1, maximum: request.days.at(-1)!.options.at(-1)!.n },
                  reason: { type: "string", description: "Under 15 words" },
                },
                required: ["n", "reason"],
              },
            },
          },
          required: ["picks"],
        },
      },
    }),
  });
  if (!response.ok) throw new Error("Gemini refused");
  const parts: { text?: string; thought?: boolean }[] = (await response.json()).candidates[0].content.parts;
  return JSON.parse(parts.filter((part) => !part.thought).map((part) => part.text ?? "").join("")).picks;
}

export async function POST(request: NextRequest) {
  // Only our own pages may use the key's free quota.
  const origin = request.headers.get("origin");
  if (!origin || !sameHost(origin, request.headers.get("host"))) return reply({ error: "forbidden" }, 403);
  if (tooMany(request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown")) return reply({ error: "too-many" }, 429);

  const text = await request.text();
  if (text.length > MAX_BODY) return reply({ error: "invalid" }, 400);
  let input: SuggestRequest | null;
  try {
    input = readSuggestRequest(JSON.parse(text), Date.now());
  } catch {
    input = null;
  }
  if (!input) return reply({ error: "invalid" }, 400);

  const key = process.env.GEMINI_API_KEY;
  if (!key) return reply({ error: "unavailable" }, 503);
  try {
    const answer = await askGemini(input, key);
    const picks = input.days.flatMap((day) => cleanPicks(answer, day.options));
    return picks.length ? reply({ picks: picks.map(({ n, reason }) => ({ n, reason })) }) : reply({ error: "unavailable" }, 502);
  } catch {
    // Nothing about the failure is logged or passed on, as it could hold the key or the schedule.
    return reply({ error: "unavailable" }, 502);
  }
}
