// Server only. Keeps each booking link's current times in a small online store
// (Upstash Redis, connected through Vercel). On your own computer, without a
// store, it uses memory and forgets everything when the app restarts.
const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

// A link the host stops updating is forgotten after a week.
const KEEP_SECONDS = 7 * 24 * 60 * 60;

const shared = globalThis as unknown as { bookingMemory?: Map<string, string> };
const memory = (shared.bookingMemory ??= new Map<string, string>());

async function command(parts: (string | number)[]): Promise<unknown> {
  if (!url || !token) throw new Error("No booking store is connected.");
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(parts),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`The booking store returned an error (${response.status}).`);
  return (await response.json()).result;
}

const inMemory = () => process.env.NODE_ENV === "development" && !(url && token);

export async function saveBooking(id: string, value: string) {
  if (inMemory()) memory.set(id, value);
  else await command(["SET", `booking:${id}`, value, "EX", KEEP_SECONDS]);
}

export async function loadBooking(id: string): Promise<string | null> {
  if (inMemory()) return memory.get(id) ?? null;
  const result = await command(["GET", `booking:${id}`]);
  return typeof result === "string" ? result : null;
}
