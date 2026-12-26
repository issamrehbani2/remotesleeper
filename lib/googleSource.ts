// Reads and writes the user's primary Google Calendar. Blocks carry the same
// private labels this app has always used, so older events are recognized.
import { inParallel } from "./inParallel";
import type { Block, CalendarData, PlannerEvent, Source } from "./sleepPlanner";
import { isOptionType, type OptionType } from "./suggest";
import { blockChanges, dateKey, wallTime } from "./sleepPlanner";

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const MANAGED = ["sleep", "wind-down", "nap"];
// Set before the kind, so a sleep sync, which removes old blocks, never touches these.
const ACTIVITY = "day-";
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

type GoogleTime = { date?: string; dateTime?: string; timeZone?: string };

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
  location?: string;
  description?: string;
  hangoutLink?: string;
  conferenceData?: object;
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
  const end = Date.parse(item.end.dateTime);
  const part = Number(labels.part) || 1;
  return {
    id: item.id,
    type: type as Block["type"],
    ...(part > 1 && { part }),
    untouched: labels.planned === `${start}-${end}`,
    nightDate: labels.nightDate ?? dateKey(start - 12 * 3_600_000, zone),
    start,
    end,
  };
}

const isOurs = (item: GoogleEvent) => item.extendedProperties?.private?.remoteSleeper === "true";

const VIDEO = /https?:\/\/[^\s"<]*(zoom\.us|meet\.google|teams\.(microsoft|live)|webex|whereby|skype)/i;
// Only the bare name. "Coffee with Anna" may be a plan with someone.
const OWN_NAMES: [RegExp, OptionType][] = [
  [/^gym$/i, "gym"],
  [/^walk$/i, "walk"],
  [/^coffee$/i, "coffee"],
  [/^focus( time)?$/i, "focus"],
  [/^wind[ -]?down$/i, "wind-down"],
];
const hasPlace = (item: GoogleEvent) => Boolean(item.location?.trim() || item.hangoutLink || item.conferenceData) || VIDEO.test(item.description ?? "");

/** A suggestion the user accepted earlier, or a workout, walk and so on they added themselves. */
export function toActivity(item: GoogleEvent): PlannerEvent | null {
  const event = readEvent(item);
  if (!event) return null;
  if (!isOurs(item)) {
    const own = OWN_NAMES.find(([name]) => name.test(event.title.trim()));
    return own && event.canMove && !event.place ? { ...event, activity: own[1] } : null;
  }
  const type = item.extendedProperties?.private?.suggestionType ?? "";
  const activity = type.slice(ACTIVITY.length);
  return type.startsWith(ACTIVITY) && isOptionType(activity) ? { ...event, activity } : null;
}

export function toEvent(item: GoogleEvent): PlannerEvent | null {
  return isOurs(item) || toActivity(item) ? null : readEvent(item);
}

function readEvent(item: GoogleEvent): PlannerEvent | null {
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
    place: hasPlace(item),
    zone: item.start.timeZone ?? null,
  };
}

// When this event keeps someone from being booked. Wider than toEvent: all-day
// events, time out of office and the app's own blocks count too.
export function toBusy(item: GoogleEvent, zone: string): { start: number; end: number; ours?: boolean } | null {
  if (item.status === "cancelled") return null;
  if (item.eventType === "workingLocation" || item.eventType === "birthday") return null;
  if (item.attendees?.find((person) => person.self)?.responseStatus === "declined") return null;
  if (item.start?.dateTime && item.end?.dateTime) {
    return { start: Date.parse(item.start.dateTime), end: Date.parse(item.end.dateTime), ...((isOurs(item) || toActivity(item)) && { ours: true }) };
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
        activities: items.map(toActivity).filter(present),
        busy: items.map((item) => toBusy(item, zone)).filter(present),
      };
    },

    async range(from, to) {
      const { items } = await list(from, to);
      return items.map((item) => toEvent(item) ?? toActivity(item)).filter(present);
    },

    async sync(desired) {
      const now = Date.now();
      const { items } = await list(now - DAY, now + (NIGHTS + 2) * DAY, true);
      const existing = items.map((item) => toBlock(item, zone)).filter(present);
      const { create, update, remove: extra } = blockChanges(desired, existing, now);
      const body = (block: Block) =>
        JSON.stringify({
          summary: block.title,
          description: block.description,
          start: { dateTime: new Date(block.start).toISOString(), timeZone: zone },
          end: { dateTime: new Date(block.end).toISOString(), timeZone: zone },
          visibility: "private",
          transparency: "opaque",
          reminders: {
            useDefault: false,
            overrides: block.type === "sleep" ? [] : [{ method: "popup", minutes: 0 }],
          },
          extendedProperties: {
            private: {
              remoteSleeper: "true",
              suggestionType: block.type,
              nightDate: block.nightDate,
              part: String(block.part ?? 1),
              // Tells our own changes apart from ones made in Google Calendar.
              planned: `${block.start}-${block.end}`,
            },
          },
        });
      const tasks = [
        ...update.map(({ id, block }) => () => request(`/${encodeURIComponent(id!)}`, { method: "PATCH", body: body(block) })),
        ...create.map((block) => () => request("", { method: "POST", body: body(block) })),
        ...extra.filter((block) => block.id).map((block) => () => remove(block.id!)),
      ];
      await saveAll(tasks);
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

    async addActivity({ type, title, start, end }) {
      const { items } = await list(start, end, true);
      const twin = items.map(toActivity).some((item) => item?.activity === type && item.start === start);
      if (twin) return;
      const body = JSON.stringify({
        summary: title,
        description: "Added from a Remote Sleeper suggestion.",
        start: { dateTime: new Date(start).toISOString(), timeZone: zone },
        end: { dateTime: new Date(end).toISOString(), timeZone: zone },
        visibility: "private",
        transparency: "opaque",
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] },
        extendedProperties: { private: { remoteSleeper: "true", suggestionType: `${ACTIVITY}${type}` } },
      });
      await request("", { method: "POST", body });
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
