import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { isLinkId, isLinkKey, readBooking } from "../../../lib/bookingLink";
import { loadBooking, saveBooking } from "../../../lib/bookingStore";

const MAX_BODY = 10_000;

const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// The public id comes from the host's secret key and can't be turned back into
// it. So anyone with the link can read the times, but only the host's browser
// can change them.
const idFor = (key: string) => createHash("sha256").update(key).digest("base64url").slice(0, 22);

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!isLinkId(id)) return reply({ error: "not-found" }, 404);
  try {
    const saved = await loadBooking(id);
    const booking = saved === null ? null : readBooking(JSON.parse(saved));
    return booking ? reply(booking) : reply({ error: "not-found" }, 404);
  } catch {
    return reply({ error: "unavailable" }, 503);
  }
}

export async function PUT(request: NextRequest) {
  const text = await request.text();
  if (text.length > MAX_BODY) return reply({ error: "invalid" }, 400);
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(text);
  } catch {
    return reply({ error: "invalid" }, 400);
  }
  const key = data?.key;
  const booking = readBooking({ ...data, updatedAt: Date.now() });
  if (!isLinkKey(key) || !booking) return reply({ error: "invalid" }, 400);
  const id = idFor(key);
  try {
    await saveBooking(id, JSON.stringify(booking));
  } catch {
    return reply({ error: "unavailable" }, 503);
  }
  return reply({ id });
}
