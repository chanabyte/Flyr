import type { OAuth2Client } from "google-auth-library";
import { clientFor, NotSignedInError } from "./auth.js";
import { tokenStore } from "./tokenStore.js";
import type { CalendarEvent, EventDateTime } from "../types.js";

const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export interface InsertedEvent {
  id: string;
  htmlLink: string;
}

/**
 * Runs a Calendar API call with this device's tokens. If Google says the
 * sign-in is no longer valid (401, or invalid_grant = the user revoked access
 * or the refresh token expired), forget the tokens and throw NotSignedInError.
 */
async function withClient<T>(deviceId: string, fn: (client: OAuth2Client) => Promise<T>): Promise<T> {
  const client = clientFor(deviceId);
  try {
    return await fn(client);
  } catch (err) {
    const e = err as { status?: number; message?: string; response?: { status?: number } };
    const status = e.status ?? e.response?.status;
    if (status === 401 || /invalid_grant/.test(e.message ?? "")) {
      tokenStore.delete(deviceId);
      throw new NotSignedInError("Google sign-in expired. Please sign in again.");
    }
    throw err;
  }
}

/** Calendar API events.insert: adds the event to the user's main calendar. */
export function insertEvent(deviceId: string, event: CalendarEvent): Promise<InsertedEvent> {
  return withClient(deviceId, async (client) => {
    const res = await client.request<InsertedEvent>({ url: EVENTS_URL, method: "POST", data: event });
    return { id: res.data.id, htmlLink: res.data.htmlLink };
  });
}

// ---------- Conflict check ----------

export interface Conflict {
  summary: string;
  /** dateTime (RFC 3339) for timed events, YYYY-MM-DD for all-day ones */
  start: string;
  /** dateTime for timed events; for all-day ones the exclusive end date, like Google */
  end: string;
  allDay: boolean;
}

/** The parts of a Google Calendar Event resource (from events.list) we look at. */
export interface GoogleEvent {
  summary?: string;
  status?: string;
  transparency?: string;
  start?: EventDateTime;
  end?: EventDateTime;
  attendees?: { self?: boolean; responseStatus?: string }[];
}

export class BadTimeError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// RFC 3339 with an explicit offset (or Z), seconds optional, e.g. 2026-11-14T19:00:00-06:00
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;

/** Rejects dates JavaScript would silently roll over, like 2026-02-30. */
function realDate(ymd: string): boolean {
  return new Date(`${ymd}T00:00:00Z`).toISOString().startsWith(ymd);
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** How far ahead of UTC the wall clock in `timeZone` is at instant `utcMs`, in ms. */
function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(utcMs / 1000) * 1000;
}

/** "2026-11-20" -> the instant of midnight at the start of that day in `timeZone`. */
export function midnightIn(ymd: string, timeZone: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const asUtc = Date.UTC(y, m - 1, d);
  // Guess with the offset at UTC midnight, then correct once in case DST changed in between
  let t = asUtc - tzOffsetMs(asUtc, timeZone);
  t = asUtc - tzOffsetMs(t, timeZone);
  return new Date(t);
}

/** One EventDateTime -> an exact instant. All-day dates mean midnight in their timeZone (UTC if none). */
function toInstant(edt: EventDateTime | undefined, which: string): Date {
  if (!edt || typeof edt !== "object") throw new BadTimeError(`${which} is required`);
  if (typeof edt.dateTime === "string") {
    if (!DATE_TIME.test(edt.dateTime) || !realDate(edt.dateTime.slice(0, 10))) throw new BadTimeError(`${which}.dateTime must be RFC 3339 with an offset`);
    const d = new Date(edt.dateTime);
    if (Number.isNaN(d.getTime())) throw new BadTimeError(`${which}.dateTime is not a valid time`);
    return d;
  }
  if (typeof edt.date === "string") {
    if (!DATE.test(edt.date) || Number.isNaN(Date.parse(edt.date)) || !realDate(edt.date)) throw new BadTimeError(`${which}.date must be YYYY-MM-DD`);
    const tz = edt.timeZone ?? "UTC";
    if (typeof tz !== "string" || !validTimeZone(tz)) throw new BadTimeError(`${which}.timeZone is not a valid IANA time zone`);
    return midnightIn(edt.date, tz);
  }
  throw new BadTimeError(`${which} needs dateTime or date`);
}

/**
 * Turns the review screen's start/end (same shape as events.insert) into the
 * RFC 3339 timeMin/timeMax for events.list. For all-day events end.date is
 * already exclusive (the day after the last day), so its midnight is the end.
 */
export function toTimeRange(start: EventDateTime, end: EventDateTime): { timeMin: string; timeMax: string } {
  const min = toInstant(start, "start");
  const max = toInstant(end, "end");
  if (max <= min) throw new BadTimeError("end must be after start");
  return { timeMin: min.toISOString(), timeMax: max.toISOString() };
}

/** Keeps events that actually block time: not cancelled, not "free" (transparent), not declined by the user. */
export function toConflicts(items: GoogleEvent[]): Conflict[] {
  return items
    .filter((e) => e.status !== "cancelled" && e.transparency !== "transparent")
    .filter((e) => !e.attendees?.some((a) => a.self && a.responseStatus === "declined"))
    .filter((e) => (e.start?.dateTime || e.start?.date) && (e.end?.dateTime || e.end?.date))
    .map((e) => ({
      summary: e.summary?.trim() || "(No title)",
      start: (e.start!.dateTime ?? e.start!.date)!,
      end: (e.end!.dateTime ?? e.end!.date)!,
      allDay: !e.start!.dateTime,
    }));
}

/**
 * Calendar API events.list on the primary calendar for anything overlapping
 * [start, end). Google returns events that end after timeMin and start before
 * timeMax, so back-to-back events don't count as overlaps.
 */
export function findConflicts(deviceId: string, start: EventDateTime, end: EventDateTime): Promise<Conflict[]> {
  const { timeMin, timeMax } = toTimeRange(start, end);
  return withClient(deviceId, async (client) => {
    const res = await client.request<{ items?: GoogleEvent[] }>({
      url: EVENTS_URL,
      method: "GET",
      params: { timeMin, timeMax, singleEvents: true, orderBy: "startTime", maxResults: 10 },
    });
    return toConflicts(res.data.items ?? []);
  });
}
