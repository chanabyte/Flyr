/// <reference types="node" />
// Fixed timezone (with DST) so local-time assertions are deterministic
process.env.TZ = "America/Chicago";

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { formatDate, fromForm, moveStart, setEnd, toForm, toggleAllDay, type EventForm } from "../src/lib/event";
import type { CalendarEvent } from "../src/lib/types";

const HOUR = 60 * 60 * 1000;

const timed: CalendarEvent = {
  summary: "Jazz Night",
  location: "Blue Room",
  description: "Free entry",
  start: { dateTime: "2026-11-14T19:00:00-06:00", timeZone: "America/Chicago" },
  end: { dateTime: "2026-11-14T21:30:00-06:00", timeZone: "America/Chicago" },
};

const allDay: CalendarEvent = {
  summary: "Book Fair",
  start: { date: "2026-11-20" },
  end: { date: "2026-11-22" }, // exclusive: the fair runs the 20th and 21st
};

function form(overrides: Partial<EventForm> = {}): EventForm {
  return {
    summary: "Test",
    location: "",
    description: "",
    allDay: false,
    start: new Date(2026, 10, 14, 19, 0),
    end: new Date(2026, 10, 14, 20, 0),
    timeZone: "America/Chicago",
    ...overrides,
  };
}

describe("toForm", () => {
  test("timed event", () => {
    const f = toForm(timed, "Europe/London");
    assert.equal(f.allDay, false);
    assert.equal(f.start.toISOString(), "2026-11-15T01:00:00.000Z");
    assert.equal(f.end.toISOString(), "2026-11-15T03:30:00.000Z");
    assert.equal(f.timeZone, "America/Chicago");
    assert.equal(f.location, "Blue Room");
    assert.equal(f.description, "Free entry");
  });

  test("timed event without end defaults to one hour, missing fields to empty strings / fallback tz", () => {
    const f = toForm({ summary: "x", start: { dateTime: "2026-11-14T19:00:00-06:00" }, end: {} }, "Europe/London");
    assert.equal(f.end.getTime() - f.start.getTime(), HOUR);
    assert.equal(f.location, "");
    assert.equal(f.description, "");
    assert.equal(f.timeZone, "Europe/London");
  });

  test("all-day: exclusive end date becomes the inclusive last day, at local midnight", () => {
    const f = toForm(allDay, "America/Chicago");
    assert.equal(f.allDay, true);
    assert.equal(formatDate(f.start), "2026-11-20");
    assert.equal(formatDate(f.end), "2026-11-21");
    assert.equal(f.start.getHours(), 0);
    assert.equal(f.end.getHours(), 0);
  });

  test("single-day all-day event: end = start", () => {
    const f = toForm({ summary: "x", start: { date: "2026-11-20" }, end: { date: "2026-11-21" } }, "UTC");
    assert.equal(formatDate(f.start), "2026-11-20");
    assert.equal(formatDate(f.end), "2026-11-20");
  });

  test("all-day with missing or non-exclusive end never ends before it starts", () => {
    for (const end of [{}, { date: "2026-11-20" }, { date: "2026-11-01" }]) {
      const f = toForm({ summary: "x", start: { date: "2026-11-20" }, end }, "UTC");
      assert.equal(formatDate(f.end), "2026-11-20", JSON.stringify(end));
    }
  });

  test("all-day across month and year boundaries", () => {
    const f = toForm({ summary: "NYE", start: { date: "2026-12-31" }, end: { date: "2027-01-02" } }, "UTC");
    assert.equal(formatDate(f.end), "2027-01-01");
    assert.deepEqual(fromForm(f).end, { date: "2027-01-02" });
  });
});

describe("fromForm", () => {
  test("timed round-trip keeps instant, offset and fields", () => {
    assert.deepEqual(fromForm(toForm(timed, "UTC")), timed);
  });

  test("all-day round-trip turns the inclusive last day back into an exclusive end", () => {
    assert.deepEqual(fromForm(toForm(allDay, "UTC")), allDay);
  });

  test("timed event in summer uses the DST offset", () => {
    const e = fromForm(form({ start: new Date(2026, 6, 4, 18, 0), end: new Date(2026, 6, 4, 19, 30) }));
    assert.equal(e.start.dateTime, "2026-07-04T18:00:00-05:00");
    assert.equal(e.end.dateTime, "2026-07-04T19:30:00-05:00");
  });

  test("trims text, drops empty location/description, defaults the title", () => {
    const e = fromForm(form({ summary: "   ", location: "  ", description: "  RSVP  " }));
    assert.equal(e.summary, "Untitled event");
    assert.equal("location" in e, false);
    assert.equal(e.description, "RSVP");
  });

  test("all-day output has no dateTime or timeZone", () => {
    const e = fromForm(form({ allDay: true, start: new Date(2026, 10, 20), end: new Date(2026, 10, 20) }));
    assert.deepEqual(e.start, { date: "2026-11-20" });
    assert.deepEqual(e.end, { date: "2026-11-21" });
  });

  test("timed output in a half-hour-offset zone", () => {
    process.env.TZ = "Asia/Kolkata";
    try {
      const e = fromForm(form({ start: new Date(2026, 10, 14, 19, 0), end: new Date(2026, 10, 14, 20, 0) }));
      assert.equal(e.start.dateTime, "2026-11-14T19:00:00+05:30");
    } finally {
      process.env.TZ = "America/Chicago";
    }
  });
});

describe("moveStart", () => {
  test("keeps the duration", () => {
    const f = form({ start: new Date(2026, 10, 14, 19), end: new Date(2026, 10, 14, 21, 30) });
    const moved = moveStart(f, new Date(2026, 10, 15, 10));
    assert.equal(moved.start.getTime(), new Date(2026, 10, 15, 10).getTime());
    assert.equal(moved.end.getTime() - moved.start.getTime(), 2.5 * HOUR);
  });

  test("a zero or negative length stays zero, never ending before the start", () => {
    const f = form({ start: new Date(2026, 10, 14, 19), end: new Date(2026, 10, 14, 18) });
    const moved = moveStart(f, new Date(2026, 10, 16, 9));
    assert.equal(moved.end.getTime(), moved.start.getTime());
  });

  test("multi-day all-day event keeps its length", () => {
    const f = toForm(allDay, "UTC");
    const moved = moveStart(f, new Date(2026, 11, 1));
    assert.deepEqual(fromForm(moved), { ...allDay, start: { date: "2026-12-01" }, end: { date: "2026-12-03" } });
  });

  test("does not mutate the input", () => {
    const f = form();
    const before = f.start.getTime();
    moveStart(f, new Date(2027, 0, 1));
    assert.equal(f.start.getTime(), before);
  });
});

describe("setEnd", () => {
  test("accepts an end after (or equal to) the start", () => {
    const f = form();
    const later = new Date(2026, 10, 14, 23);
    assert.equal(setEnd(f, later).end, later);
    assert.equal(setEnd(f, f.start).end, f.start);
  });

  test("timed: an end before the start snaps to start + 1 hour", () => {
    const f = form();
    const r = setEnd(f, new Date(2026, 10, 14, 8));
    assert.equal(r.end.getTime(), f.start.getTime() + HOUR);
  });

  test("all-day: an end before the start snaps to the start day", () => {
    const f = form({ allDay: true, start: new Date(2026, 10, 20), end: new Date(2026, 10, 22) });
    const r = setEnd(f, new Date(2026, 10, 18));
    assert.equal(r.end.getTime(), f.start.getTime());
  });
});

describe("toggleAllDay", () => {
  test("same value returns the same object", () => {
    const f = form();
    assert.equal(toggleAllDay(f, false), f);
  });

  test("timed -> all-day strips the times", () => {
    const f = form({ start: new Date(2026, 10, 14, 19), end: new Date(2026, 10, 15, 1) });
    const r = toggleAllDay(f, true);
    assert.equal(r.allDay, true);
    assert.equal(r.start.getTime(), new Date(2026, 10, 14).getTime());
    assert.equal(r.end.getTime(), new Date(2026, 10, 15).getTime());
    assert.deepEqual(fromForm(r).end, { date: "2026-11-16" });
  });

  test("all-day -> timed defaults to 9-10 AM on the first day", () => {
    const f = form({ allDay: true, start: new Date(2026, 10, 20), end: new Date(2026, 10, 22) });
    const r = toggleAllDay(f, false);
    assert.equal(r.allDay, false);
    assert.equal(r.start.getTime(), new Date(2026, 10, 20, 9).getTime());
    assert.equal(r.end.getTime(), new Date(2026, 10, 20, 10).getTime());
  });

  test("timed -> all-day on the DST change day keeps the local date", () => {
    // 2026-11-01 is when Chicago falls back
    const f = form({ start: new Date(2026, 10, 1, 1, 30), end: new Date(2026, 10, 1, 3) });
    const r = toggleAllDay(f, true);
    assert.deepEqual(fromForm(r), { summary: "Test", start: { date: "2026-11-01" }, end: { date: "2026-11-02" } });
  });
});
