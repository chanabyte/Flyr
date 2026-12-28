// Run: npx tsx --test test/conflicts.test.ts   (no network, no Google calls)
import { test } from "node:test";
import assert from "node:assert/strict";
import { BadTimeError, midnightIn, toConflicts, toTimeRange } from "../src/google/calendar.js";

test("timed events keep their offset, normalized to UTC", () => {
  const r = toTimeRange(
    { dateTime: "2026-11-14T19:00:00-06:00", timeZone: "America/Chicago" },
    { dateTime: "2026-11-14T20:30:00-06:00", timeZone: "America/Chicago" },
  );
  assert.deepEqual(r, { timeMin: "2026-11-15T01:00:00.000Z", timeMax: "2026-11-15T02:30:00.000Z" });
});

test("all-day uses midnight in the given time zone, end date exclusive", () => {
  const r = toTimeRange(
    { date: "2026-11-20", timeZone: "America/Chicago" },
    { date: "2026-11-21", timeZone: "America/Chicago" },
  );
  assert.deepEqual(r, { timeMin: "2026-11-20T06:00:00.000Z", timeMax: "2026-11-21T06:00:00.000Z" });
});

test("all-day without timeZone falls back to UTC midnight", () => {
  assert.deepEqual(toTimeRange({ date: "2026-11-20" }, { date: "2026-11-22" }), {
    timeMin: "2026-11-20T00:00:00.000Z",
    timeMax: "2026-11-22T00:00:00.000Z",
  });
});

test("midnight across DST changes and positive offsets", () => {
  assert.equal(midnightIn("2026-03-08", "America/Chicago").toISOString(), "2026-03-08T06:00:00.000Z"); // DST starts 2am
  assert.equal(midnightIn("2026-03-09", "America/Chicago").toISOString(), "2026-03-09T05:00:00.000Z");
  assert.equal(midnightIn("2026-11-01", "America/Chicago").toISOString(), "2026-11-01T05:00:00.000Z"); // DST ends 2am
  assert.equal(midnightIn("2026-07-01", "Asia/Kolkata").toISOString(), "2026-06-30T18:30:00.000Z");
  assert.equal(midnightIn("2026-10-04", "Australia/Sydney").toISOString(), "2026-10-03T14:00:00.000Z"); // DST starts 2am
});

test("bad input throws BadTimeError", () => {
  const bad: [unknown, unknown][] = [
    [{}, { date: "2026-11-21" }],
    [{ dateTime: "2026-11-14T19:00:00" }, { dateTime: "2026-11-14T20:00:00Z" }], // no offset
    [{ dateTime: "nope" }, { dateTime: "2026-11-14T20:00:00Z" }],
    [{ date: "2026-13-40" }, { date: "2026-11-21" }],
    [{ date: "2026-11-20", timeZone: "Mars/Base" }, { date: "2026-11-21" }],
    [{ dateTime: "2026-11-14T20:00:00Z" }, { dateTime: "2026-11-14T19:00:00Z" }], // end before start
    [{ date: "2026-02-30" }, { date: "2026-03-02" }], // JS would roll this over
    [{ dateTime: "2026-02-31T10:00:00Z" }, { dateTime: "2026-03-05T10:00:00Z" }],
    ["x", "y"],
  ];
  for (const [s, e] of bad) assert.throws(() => toTimeRange(s as never, e as never), BadTimeError, JSON.stringify([s, e]));
});

test("filter skips cancelled, transparent and declined events", () => {
  const out = toConflicts([
    { summary: "Team meeting", start: { dateTime: "2026-11-14T19:00:00-06:00" }, end: { dateTime: "2026-11-14T20:00:00-06:00" } },
    { summary: "Free time", transparency: "transparent", start: { dateTime: "x" }, end: { dateTime: "y" } },
    { summary: "Cancelled", status: "cancelled", start: { dateTime: "x" }, end: { dateTime: "y" } },
    {
      summary: "Declined",
      attendees: [{ self: true, responseStatus: "declined" }],
      start: { dateTime: "x" },
      end: { dateTime: "y" },
    },
    {
      summary: "Someone else declined",
      attendees: [{ responseStatus: "declined" }, { self: true, responseStatus: "accepted" }],
      start: { dateTime: "2026-11-14T19:30:00-06:00" },
      end: { dateTime: "2026-11-14T21:00:00-06:00" },
    },
    { start: { date: "2026-11-14" }, end: { date: "2026-11-15" } },
    { summary: "No times" },
  ]);
  assert.deepEqual(out, [
    { summary: "Team meeting", start: "2026-11-14T19:00:00-06:00", end: "2026-11-14T20:00:00-06:00", allDay: false },
    { summary: "Someone else declined", start: "2026-11-14T19:30:00-06:00", end: "2026-11-14T21:00:00-06:00", allDay: false },
    { summary: "(No title)", start: "2026-11-14", end: "2026-11-15", allDay: true },
  ]);
});
