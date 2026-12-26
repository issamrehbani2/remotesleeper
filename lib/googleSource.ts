// Reads and writes the user's primary Google Calendar. Blocks carry the same
// private labels this app has always used, so older events are recognized.
import { inParallel } from "./inParallel";
import type { Block, CalendarData, PlannerEvent, Source } from "./sleepPlanner";
import { dateKey, isActivity, wallTime } from "./sleepPlanner";

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const MANAGED = ["sleep", "second-sleep", "wind-down", "nap", "walk", "coffee", "focus", "break"];
const IGNORED_TYPES = ["workingLocation", "birthday", "outOfOffice"];
const DAY = 86_400_000;
const NIGHTS = 7;
const HISTORY_DAYS = 28;

export class CalendarError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CalendarError";
  }
}

type GoogleTime = { date?: string; dateTime?: string };

type GoogleEvent = {
  id: string;
  recurringEventId?: string;
  summary?: string;
  status?: string;
  transparency?: string;
  visibility?: string;
  eventType?: string;
  htmlLink?: string;
  locked?: boolean;
  organizer?: { self?: boolean };
  attendees?: { email?: string; displayName?: string; self?: boolean; resource?: boolean; responseStatus?: string }[];
  start?: GoogleTime;
  end?: GoogleTime;
  extendedProperties?: { private?: Record<string, string> };
};

export function toBlock(item: GoogleEvent, zone: string): Block | null {
  const labels = item.extendedProperties?.private;
  if (labels?.remoteSleeper !== "true" || !item.start?.dateTime || !item.end?.dateTime) return null;
  const type = labels.suggestionType ?? (item.summary === "Sleep" ? "sleep" : null);
  if (!type || !MANAGED.includes(type)) return null;
  const start = Date.parse(item.start.dateTime);
  return {
    id: item.id,
    type: type as Block["type"],
    nightDate: labels.nightDate ?? dateKey(start - 12 * 3_600_000, zone),
    start,
    end: Date.parse(item.end.dateTime),
  };
}

export function toEvent(item: GoogleEvent): PlannerEvent | null {
  if (item.extendedProperties?.private?.remoteSleeper === "true") return null;
  if (item.status === "cancelled" || item.transparency === "transparent") return null;
  if (!item.start?.dateTime || !item.end?.dateTime) return null;
  if (item.eventType && IGNORED_TYPES.includes(item.eventType)) return null;
  const attendees = (item.attendees ?? []).filter((person) => !person.resource);
  const me = attendees.find((person) => person.self);
  if (me?.responseStatus === "declined") return null;
  const others = attendees
    .filter((person) => !person.self && person.email)
    .map((person) => ({ email: person.email!.toLowerCase(), name: person.displayName ?? "" }));
  const start = Date.parse(item.start.dateTime);
  const end = Date.parse(item.end.dateTime);
  if (!(end > start)) return null;
  return {
    id: item.id,
    seriesId: item.recurringEventId ?? null,
    title: item.summary || "Untitled event",
    start,
    end,
    status: me?.responseStatus === "needsAction" || me?.responseStatus === "tentative" ? "pending" : "fixed",
    others,
    // Only events nobody else is invited to can be moved, so no one gets an email.
    canMove: others.length === 0 && item.organizer?.self === true && !item.locked,
    // Google manages events it made from Gmail, so those stay read-only.
    canEdit: item.organizer?.self === true && !item.locked && item.eventType !== "fromGmail",
    private: item.visibility === "private" || item.visibility === "confidential",
    link: item.htmlLink ?? null,
  };
}

// When this event keeps someone from being booked. Wider than toEvent: all-day
// events, time out of office and the app's own blocks count too.
export function toBusy(item: GoogleEvent, zone: string): { start: number; end: number } | null {
  if (item.status === "cancelled") return null;
  if (item.eventType === "workingLocation" || item.eventType === "birthday") return null;
  if (item.attendees?.find((person) => person.self)?.responseStatus === "declined") return null;
  if (item.start?.dateTime && item.end?.dateTime) {
    return { start: Date.parse(item.start.dateTime), end: Date.parse(item.end.dateTime) };
  }
  // All-day notes marked "Free", such as holidays, shouldn't close a whole day.
  if (!item.start?.date || !item.end?.date || item.transparency === "transparent") return null;
  return { start: wallTime(item.start.date, 0, zone), end: wallTime(item.end.date, 0, zone) };
}

// Tells Google accounts apart, so people sharing a browser don't share answers.
// The main calendar's name is the account's email unless it was renamed. Only a
// scrambled form is returned, because it is used to label saved data.
export async function googleAccount(accessToken: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${API}?maxResults=1&fields=summary`, { headers: { Authorization: `Bearer ${accessToken}` } });
  } catch {
    throw new CalendarError("Couldn't reach Google Calendar. Check your connection.", 0);
  }
  if (response.status === 401) throw new CalendarError("Your Google sign-in has expired.", 401);
  if (!response.ok) throw new CalendarError(`Google Calendar returned an error (${response.status}).`, response.status);
  const name: unknown = (await response.json()).summary;
  // Without a name, start fresh rather than risk showing someone else's answers.
  if (typeof name !== "string" || !name) return crypto.randomUUID();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name));
  return Array.from(new Uint8Array(hash).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function googleSource(accessToken: string, zone: string, onSignedOut: () => void): Source {
  async function request<T>(path: string, options: RequestInit = {}, attempt = 1): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(options.body ? { "Content-Type": "application/json" } : {}),
        },
      });
    } catch {
      throw new CalendarError("Couldn't reach Google Calendar. Check your connection.", 0);
    }
    if (response.status === 401) {
      onSignedOut();
      throw new CalendarError("Sign in to Google again to keep your calendar up to date.", 401);
    }
    if (response.status === 204) return null as T;
    const body = await response.json().catch(() => null);
    // Google turns a request away when too many arrive together. It did nothing, so ask again.
    const tooFast = response.status === 429 || /rateLimitExceeded/i.test(body?.error?.errors?.[0]?.reason ?? "");
    if (tooFast && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      return request<T>(path, options, attempt + 1);
    }
    if (!response.ok) {
      throw new CalendarError(
        body?.error?.message ?? `Google Calendar returned an error (${response.status}).`,
        response.status,
      );
    }
    return body as T;
  }

  async function list(from: number, to: number, managedOnly = false) {
    const items: GoogleEvent[] = [];
    let calendarZone: string | null = null;
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "2500",
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(to).toISOString(),
      });
      if (managedOnly) params.set("privateExtendedProperty", "remoteSleeper=true");
      if (pageToken) params.set("pageToken", pageToken);
      const page: { items?: GoogleEvent[]; timeZone?: string; nextPageToken?: string } = await request(`?${params}`);
      items.push(...(page.items ?? []));
      calendarZone = page.timeZone ?? calendarZone;
      pageToken = page.nextPageToken;
    } while (pageToken);
    return { items, zone: calendarZone };
  }

  const present = <T,>(value: T | null): value is T => value !== null;

  async function saveAll(tasks: (() => Promise<unknown>)[]) {
    let done = 0;
    try {
      await inParallel(
        tasks.map((task) => async () => {
          await task();
          done += 1;
        }),
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The request failed.";
      throw new CalendarError(
        `Saved ${done} of ${tasks.length} changes, then stopped. ${detail}`,
        error instanceof CalendarError ? error.status : 0,
      );
    }
  }

  const remove = (id: string) => request(`/${encodeURIComponent(id)}`, { method: "DELETE" });

  // The private labels are how the app knows its own blocks again.
  const blockBody = (block: Block) =>
    JSON.stringify({
      summary: block.title,
      description: block.description,
      start: { dateTime: new Date(block.start).toISOString(), timeZone: zone },
      end: { dateTime: new Date(block.end).toISOString(), timeZone: zone },
      visibility: "private",
      transparency: "opaque",
      reminders: {
        useDefault: false,
        overrides: ["sleep", "second-sleep"].includes(block.type) ? [] : [{ method: "popup", minutes: 0 }],
      },
      extendedProperties: {
        private: { remoteSleeper: "true", suggestionType: block.type, nightDate: block.nightDate },
      },
    });

  return {
    sample: false,

    async load({ history = false } = {}): Promise<CalendarData> {
      const now = Date.now();
      const from = now - (history ? HISTORY_DAYS : 1) * DAY;
      const { items, zone: calendarZone } = await list(from, now + (NIGHTS + 2) * DAY);
      const all = items.map(toEvent).filter(present);
      return {
        now,
        nights: NIGHTS,
        zone: calendarZone,
        // Recent past events still shape tonight, so keep one day of them.
        events: all.filter((event) => event.end > now - DAY),
        history: all.filter((event) => event.end <= now),
        blocks: items.map((item) => toBlock(item, zone)).filter(present),
        busy: items.map((item) => toBusy(item, zone)).filter(present),
      };
    },

    async range(from, to) {
      const { items } = await list(from, to);
      return items.map(toEvent).filter(present);
    },

    async sync(desired) {
      const now = Date.now();
      const { items } = await list(now - DAY, now + (NIGHTS + 2) * DAY, true);
      const id = (block: Block) => `${block.nightDate}:${block.type}`;
      const existing = new Map<string, Block>();
      const extra: Block[] = [];
      for (const block of items.map((item) => toBlock(item, zone)).filter(present)) {
        // Activities are the user's own, so a new sleep plan never touches them.
        if (block.start <= now || isActivity(block)) continue;
        if (existing.has(id(block))) extra.push(block);
        else existing.set(id(block), block);
      }

      const tasks: (() => Promise<unknown>)[] = [];
      for (const block of desired) {
        const match = existing.get(id(block));
        existing.delete(id(block));
        if (match && match.start === block.start && match.end === block.end) continue;
        const body = blockBody(block);
        tasks.push(() =>
          match?.id
            ? request(`/${encodeURIComponent(match.id)}`, { method: "PATCH", body })
            : request("", { method: "POST", body }),
        );
      }
      for (const block of [...existing.values(), ...extra]) {
        if (block.id) tasks.push(() => remove(block.id!));
      }
      await saveAll(tasks);
    },

    async add(blocks) {
      const ids: string[] = [];
      try {
        await saveAll(blocks.map((block) => async () => {
          ids.push((await request<{ id: string }>("", { method: "POST", body: blockBody(block) })).id);
        }));
      } catch (error) {
        // All or nothing, so trying again doesn't add the same thing twice.
        await Promise.allSettled(ids.map(remove));
        throw error;
      }
      return ids;
    },

    async move(eventId, start, end) {
      const body = JSON.stringify({
        start: { dateTime: new Date(start).toISOString(), timeZone: zone },
        end: { dateTime: new Date(end).toISOString(), timeZone: zone },
      });
      await request(`/${encodeURIComponent(eventId)}?sendUpdates=none`, { method: "PATCH", body });
    },

    async saveEvent({ id, title, times, notify }) {
      const body = JSON.stringify({
        ...(title !== undefined && { summary: title }),
        ...(times && {
          start: { dateTime: new Date(times.start).toISOString(), timeZone: zone },
          end: { dateTime: new Date(times.end).toISOString(), timeZone: zone },
        }),
      });
      const query = `?sendUpdates=${notify ? "all" : "none"}`;
      if (id) await request(`/${encodeURIComponent(id)}${query}`, { method: "PATCH", body });
      else await request(query, { method: "POST", body });
    },

    async deleteEvent(id, notify) {
      await request(`/${encodeURIComponent(id)}?sendUpdates=${notify ? "all" : "none"}`, { method: "DELETE" });
    },

    async remove() {
      const now = Date.now();
      const { items } = await list(now - DAY, now + 60 * DAY, true);
      const mine = items
        .map((item) => toBlock(item, zone))
        .filter(present)
        .filter((block) => block.end > now && block.id);
      await saveAll(mine.map((block) => () => remove(block.id!)));
      return mine.length;
    },
  };
}
