import type { NextRequest } from "next/server";
import { CONFIG } from "../../../lib/planner/config.js";
import { cleanPicks, describe, MAX_PICKS, readSuggestRequest, type SuggestRequest } from "../../../lib/suggest";

// A stable Flash model with a free tier: aistudio.google.com/docs/pricing
const MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
// Most answers take 1 to 2 seconds, but some get stuck. Then a second try is sent, and the first answer wins.
const SECOND_TRY = 3_000;
const TIMEOUT = 9_000;
const MAX_BODY = 16_000;

// Simple limits, counted in this server's memory.
const WINDOW = 10 * 60_000;
// People in one coworking space can share an address. The app asks once for each new suggestion.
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

const COMMON = `- Use only option numbers from the list. Never invent a time, a number or an activity.
- Write each reason to the person as "you", in plain, friendly words, at most 18 words.
- Say why it suits this schedule, going by the meetings and sleep listed. Don't mention the other options, studies, research, experts or health.
- Only say what is true of that option.
- Never advise to leave or keep things as they are.`;

const RULES = {
  night: `You help a remote worker protect their sleep when a meeting cuts into it. Choose the one best option.
- Reach the goal if any option does, the same night if possible. Then prefer one unbroken stretch, then less disruption.
- Never settle for under ${CONFIG.minimumHours} hours when another option gives more.
- Asking other people is uncertain, so weigh that against options that work right away.
${COMMON}`,
  day: `You help a remote worker have a good, productive day after the sleep they have planned. From each kind of option, choose the one time that works best, up to ${MAX_PICKS} in all. Skip a kind only if it doesn't fit with the rest.
- Spread them over the day around the meetings. Put focus time where it can be most useful.
- Don't choose options that overlap or touch each other.
${COMMON}`,
};

async function askOnce(request: SuggestRequest, key: string, signal: AbortSignal) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    signal,
    cache: "no-store",
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: RULES[request.kind] }] },
      contents: [{ role: "user", parts: [{ text: describe(request) }] }],
      generationConfig: {
        maxOutputTokens: 2000,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: {
            picks: {
              type: "array",
              maxItems: request.kind === "night" ? 1 : MAX_PICKS,
              items: {
                type: "object",
                properties: {
                  n: { type: "integer", description: "The option's number", minimum: 1, maximum: request.options.length },
                  reason: { type: "string", description: "At most 18 words" },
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

async function askGemini(request: SuggestRequest, key: string) {
  const signal = AbortSignal.timeout(TIMEOUT);
  let answered = false;
  const first = askOnce(request, key, signal).then((picks) => {
    answered = true;
    return picks;
  });
  const settled = first.then(() => {}, () => {});
  const waited = new Promise<void>((resolve) => setTimeout(resolve, SECOND_TRY));
  const second = Promise.race([settled, waited]).then(() => (answered ? first : askOnce(request, key, signal)));
  return Promise.any([first, second]);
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
    const picks = cleanPicks(await askGemini(input, key), input);
    return picks.length ? reply({ picks }) : reply({ error: "unavailable" }, 502);
  } catch {
    // Nothing about the failure is logged or passed on, as it could hold the key or the schedule.
    return reply({ error: "unavailable" }, 502);
  }
}
