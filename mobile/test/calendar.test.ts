/// <reference types="node" />
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { googleCalendarUrl } from "../src/lib/calendar";

const params = (url: string) => {
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://calendar.google.com/calendar/render");
  return u.searchParams;
};

describe("googleCalendarUrl", () => {
  test("timed event: dates are converted to UTC stamps", () => {
    const q = params(
      googleCalendarUrl({
        summary: "Jazz Night",
        location: "Blue Room, 12 Main St",
        description: "Tickets £5 & up",
        start: { dateTime: "2026-11-14T19:00:00-06:00", timeZone: "America/Chicago" },
        end: { dateTime: "2026-11-14T20:30:00-06:00", timeZone: "America/Chicago" },
      }),
    );
    assert.equal(q.get("action"), "TEMPLATE");
    assert.equal(q.get("text"), "Jazz Night");
    assert.equal(q.get("dates"), "20261115T010000Z/20261115T023000Z");
    assert.equal(q.get("location"), "Blue Room, 12 Main St");
    assert.equal(q.get("details"), "Tickets £5 & up");
  });

  test("all-day event: plain date stamps, end stays exclusive", () => {
    const q = params(
      googleCalendarUrl({ summary: "Book Fair", start: { date: "2026-11-20" }, end: { date: "2026-11-22" } }),
    );
    assert.equal(q.get("dates"), "20261120/20261122");
    assert.equal(q.get("details"), "");
    assert.equal(q.get("location"), "");
  });

  test("UTC and fractional-second inputs", () => {
    const q = params(
      googleCalendarUrl({
        summary: "x",
        start: { dateTime: "2026-01-01T00:00:00.500Z" },
        end: { dateTime: "2026-01-01T01:00:00Z" },
      }),
    );
    assert.equal(q.get("dates"), "20260101T000000Z/20260101T010000Z");
  });

  test("special characters survive URL encoding", () => {
    const summary = "Rock & Roll #1 ?=/ 🎸";
    const q = params(googleCalendarUrl({ summary, start: { date: "2026-11-20" }, end: { date: "2026-11-21" } }));
    assert.equal(q.get("text"), summary);
  });

  test("an invalid dateTime throws", () => {
    assert.throws(
      () => googleCalendarUrl({ summary: "x", start: { dateTime: "next friday" }, end: { dateTime: "nope" } }),
      /Invalid date/,
    );
  });
});
