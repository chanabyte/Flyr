import AsyncStorage from "@react-native-async-storage/async-storage";
import type { CalendarEvent, ExtractResponse } from "./types";

// On-device history of scanned flyers, newest first, kept in AsyncStorage.

export interface HistoryEntry {
  id: string;
  /** ISO timestamp of when the flyer was scanned */
  scannedAt: string;
  event: CalendarEvent;
  rawText: string;
  ocrConfidence: number;
  /** Google Calendar link, once the event was added */
  addedLink?: string;
}

const KEY = "flyr.history.v1";
export const MAX_ENTRIES = 50;

/** Keeps only entries that look valid, so corrupt or old data never crashes the app. */
function isEntry(x: unknown): x is HistoryEntry {
  if (!x || typeof x !== "object") return false;
  const e = x as Record<string, unknown>;
  const ev = e.event as Record<string, unknown> | undefined;
  return (
    typeof e.id === "string" &&
    typeof e.scannedAt === "string" &&
    !!ev &&
    typeof ev === "object" &&
    typeof ev.summary === "string" &&
    !!ev.start &&
    typeof ev.start === "object" &&
    !!ev.end &&
    typeof ev.end === "object"
  );
}

async function read(): Promise<HistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter(isEntry).map((e) => ({
      ...e,
      rawText: typeof e.rawText === "string" ? e.rawText : "",
      ocrConfidence: typeof e.ocrConfidence === "number" ? e.ocrConfidence : 0,
    }));
  } catch {
    return []; // unreadable storage or bad JSON: start over rather than crash
  }
}

async function write(entries: HistoryEntry[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
}

// Read-modify-write calls run one at a time so quick successive changes don't overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** All entries, newest first. */
export function list(): Promise<HistoryEntry[]> {
  return serialized(read);
}

/** Saves a scan and returns its id. Oldest entries beyond MAX_ENTRIES are dropped. */
export function add(result: ExtractResponse): Promise<string> {
  return serialized(async () => {
    const entry: HistoryEntry = {
      id: newId(),
      scannedAt: new Date().toISOString(),
      event: result.event,
      rawText: result.rawText,
      ocrConfidence: result.ocrConfidence,
    };
    await write([entry, ...(await read())]);
    return entry.id;
  });
}

/**
 * Records that the scan was added to Google Calendar. Accepts a missing id
 * (e.g. the event didn't come from a scan) and does nothing then.
 */
export function markAdded(id: string | null | undefined, htmlLink: string): Promise<void> {
  if (!id) return Promise.resolve();
  return serialized(async () => {
    const entries = await read();
    const i = entries.findIndex((e) => e.id === id);
    if (i === -1) return;
    entries[i] = { ...entries[i], addedLink: htmlLink };
    await write(entries);
  });
}

export function remove(id: string): Promise<void> {
  return serialized(async () => {
    await write((await read()).filter((e) => e.id !== id));
  });
}

export function clear(): Promise<void> {
  return serialized(() => AsyncStorage.removeItem(KEY));
}

/** Fire-and-forget version of markAdded for screens: never throws. */
export function recordAdded(id: string | null | undefined, htmlLink: string) {
  markAdded(id, htmlLink).catch(() => {});
}

export const history = { list, add, markAdded, recordAdded, remove, clear };
