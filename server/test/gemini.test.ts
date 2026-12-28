/**
 * structureEvent() with @google/genai replaced by a fake, so no request ever
 * reaches Gemini. Covers the empty-field cleanup and the retry policy.
 */
import { after, afterEach, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";

type Create = (body: unknown, opts: unknown) => Promise<{ output_text?: string }>;
let create: Create = async () => {
  throw new Error("create() not stubbed for this test");
};
const calls: Array<{ body: unknown; opts: unknown }> = [];

mock.module("@google/genai", {
  namedExports: {
    GoogleGenAI: class {
      interactions = {
        create: (body: unknown, opts: unknown) => {
          calls.push({ body, opts });
          return create(body, opts);
        },
      };
    },
  },
});

const { structureEvent } = await import("../src/gemini.js");

/** Records withRetry's backoff delays and skips the actual waiting. */
const delays: number[] = [];
const realSetTimeout = globalThis.setTimeout;

beforeEach(() => {
  calls.length = 0;
  delays.length = 0;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    delays.push(ms ?? 0);
    return realSetTimeout(fn, 0);
  }) as typeof setTimeout;
  mock.method(console, "warn", () => {});
});
afterEach(() => {
  globalThis.setTimeout = realSetTimeout;
  mock.restoreAll();
});
after(() => mock.reset());

const reply = (event: unknown) => async () => ({ output_text: JSON.stringify(event) });
const httpError = (status: number, message = `HTTP ${status}`) =>
  Object.assign(new Error(message), { status });

const timedEvent = {
  summary: "Jazz Night",
  location: "",
  description: "",
  start: { dateTime: "2026-11-14T19:00:00-06:00", date: "", timeZone: "America/Chicago" },
  end: { dateTime: "2026-11-14T20:00:00-06:00", date: "", timeZone: "America/Chicago" },
};

describe("structureEvent cleanup", () => {
  test("timed event: drops empty location/description and empty date", async () => {
    create = reply(timedEvent);
    const e = await structureEvent("JAZZ NIGHT", "2026-11-01", "America/Chicago");
    assert.deepEqual(e, {
      summary: "Jazz Night",
      start: { dateTime: "2026-11-14T19:00:00-06:00", timeZone: "America/Chicago" },
      end: { dateTime: "2026-11-14T20:00:00-06:00", timeZone: "America/Chicago" },
    });
  });

  test("all-day event: keeps only date (no dateTime, no timeZone)", async () => {
    create = reply({
      summary: "Book Fair",
      location: "Main Hall",
      description: "Free entry",
      start: { dateTime: "", date: "2026-11-20", timeZone: "America/Chicago" },
      end: { dateTime: "", date: "2026-11-22", timeZone: "America/Chicago" },
    });
    const e = await structureEvent("BOOK FAIR", "2026-11-01", "America/Chicago");
    assert.deepEqual(e, {
      summary: "Book Fair",
      location: "Main Hall",
      description: "Free entry",
      start: { date: "2026-11-20" },
      end: { date: "2026-11-22" },
    });
  });

  test("passes the OCR text, dates, schema and a 20s no-SDK-retry timeout", async () => {
    create = reply(timedEvent);
    await structureEvent("RAW OCR TEXT", "2026-11-01", "Europe/London");
    assert.equal(calls.length, 1);
    const body = JSON.stringify(calls[0].body);
    assert.match(body, /RAW OCR TEXT/);
    assert.match(body, /2026-11-01/);
    assert.match(body, /Europe\/London/);
    assert.match(body, /application\/json/);
    assert.deepEqual(calls[0].opts, { timeout_ms: 20_000, retries: { strategy: "none" } });
  });

  test("empty output_text is an error", async () => {
    create = async () => ({ output_text: "" });
    await assert.rejects(structureEvent("x", "2026-11-01", "UTC"), /no output/);
  });
});

describe("structureEvent retry policy", () => {
  test("retries a 503 and succeeds, waiting 1s", async () => {
    let n = 0;
    create = async () => {
      if (n++ === 0) throw httpError(503);
      return { output_text: JSON.stringify(timedEvent) };
    };
    const e = await structureEvent("x", "2026-11-01", "UTC");
    assert.equal(e.summary, "Jazz Night");
    assert.equal(calls.length, 2);
    assert.deepEqual(delays, [1000]);
  });

  test("gives up after 3 attempts on repeated 429 with 1s, 2s backoff", async () => {
    create = async () => {
      throw httpError(429, "Resource exhausted: requests per minute");
    };
    await assert.rejects(structureEvent("x", "2026-11-01", "UTC"), (err: { status?: number }) => err.status === 429);
    assert.equal(calls.length, 3);
    assert.deepEqual(delays, [1000, 2000]);
  });

  test("does not retry a daily-quota 429", async () => {
    create = async () => {
      throw httpError(429, "Quota exceeded: GenerateRequestsPerDay limit, 20 requests per day");
    };
    await assert.rejects(structureEvent("x", "2026-11-01", "UTC"), /per day/);
    assert.equal(calls.length, 1);
    assert.deepEqual(delays, []);
  });

  for (const name of ["TimeoutError", "AbortError", "RequestTimeoutError", "APIConnectionTimeoutError"]) {
    test(`retries a timeout (${name})`, async () => {
      let n = 0;
      create = async () => {
        if (n++ < 2) throw Object.assign(new Error("timed out"), { name });
        return { output_text: JSON.stringify(timedEvent) };
      };
      await structureEvent("x", "2026-11-01", "UTC");
      assert.equal(calls.length, 3);
      assert.deepEqual(delays, [1000, 2000]);
    });
  }

  for (const status of [400, 401, 500]) {
    test(`does not retry HTTP ${status}`, async () => {
      create = async () => {
        throw httpError(status);
      };
      await assert.rejects(structureEvent("x", "2026-11-01", "UTC"));
      assert.equal(calls.length, 1);
      assert.deepEqual(delays, []);
    });
  }

  test("does not retry invalid JSON from the model", async () => {
    create = async () => ({ output_text: "not json" });
    await assert.rejects(structureEvent("x", "2026-11-01", "UTC"), SyntaxError);
    assert.equal(calls.length, 1);
  });
});
