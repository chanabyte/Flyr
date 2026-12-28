/**
 * googleRouter mounted on a fresh express app on an ephemeral port. The token
 * store is replaced by an in-memory fake (node:test module mocks), so these
 * tests never read or write server/data/tokens.json, and no request reaches
 * Google: every path covered fails validation before any network call.
 */
import { after, before, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";

process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.PUBLIC_URL = "https://flyr-test.example.com/";

const store = new Map<string, { tokens: Record<string, unknown>; email?: string }>();
const storeWrites: string[] = [];
mock.module("../src/google/tokenStore.js", {
  namedExports: {
    tokenStore: {
      get: (id: string) => store.get(id),
      set: (id: string, auth: { tokens: Record<string, unknown>; email?: string }) => {
        storeWrites.push(`set ${id}`);
        store.set(id, auth);
      },
      mergeTokens: (id: string) => storeWrites.push(`merge ${id}`),
      delete: (id: string) => {
        storeWrites.push(`delete ${id}`);
        store.delete(id);
      },
    },
  },
});

const realTokenFile = new URL("../data/tokens.json", import.meta.url);
const tokenFileBefore = existsSync(realTokenFile) ? statSync(realTokenFile).mtimeMs : null;

const { googleRouter } = await import("../src/google/routes.js");

let server: Server;
let base: string;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use(googleRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  mock.reset();
  // The real token file must be untouched (or still absent)
  const now = existsSync(realTokenFile) ? statSync(realTokenFile).mtimeMs : null;
  assert.equal(now, tokenFileBefore, "server/data/tokens.json was modified by the tests");
});

let errors: ReturnType<typeof mock.method>;
beforeEach(() => {
  store.clear();
  storeWrites.length = 0;
  errors = mock.method(console, "error", () => {});
  mock.method(console, "log", () => {});
});

const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, redirect: "manual" });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

function startUrl(deviceId: string, returnTo: string) {
  return `/auth/google/start?deviceId=${encodeURIComponent(deviceId)}&returnTo=${encodeURIComponent(returnTo)}`;
}

describe("GET /auth/status", () => {
  test("400 without a device id", async () => {
    const res = await get("/auth/status");
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Missing device ID" });
  });

  test("400 with a device id that isn't a UUID", async () => {
    const res = await get("/auth/status", { "x-device-id": "../../etc/passwd" });
    assert.equal(res.status, 400);
  });

  test("signed out device (header or query param)", async () => {
    const id = randomUUID();
    for (const res of [await get("/auth/status", { "x-device-id": id }), await get(`/auth/status?deviceId=${id}`)]) {
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { configured: true, signedIn: false, email: null });
    }
  });

  test("signed in device shows its email", async () => {
    const id = randomUUID();
    store.set(id, { tokens: {}, email: "someone@example.com" });
    const res = await get("/auth/status", { "x-device-id": id });
    assert.deepEqual(await res.json(), { configured: true, signedIn: true, email: "someone@example.com" });
  });
});

describe("GET /auth/google/start", () => {
  test("400 for a returnTo that isn't an app URL", async () => {
    for (const returnTo of ["https://evil.example.com", "javascript:alert(1)", "", "flyr:/no-slashes"]) {
      const res = await get(startUrl(randomUUID(), returnTo));
      assert.equal(res.status, 400, `returnTo=${returnTo}`);
    }
  });

  test("400 for a bad device id", async () => {
    for (const id of ["", "not-a-uuid", "12345678-1234-1234-1234-1234567890ab-extra"]) {
      const res = await get(startUrl(id, "flyr://auth"));
      assert.equal(res.status, 400, `deviceId=${id}`);
    }
  });

  test("returns a Google consent URL with the right redirect_uri, scope, access_type and state", async () => {
    const res = await get(startUrl(randomUUID(), "exp://192.168.1.5:8081/--/auth"));
    assert.equal(res.status, 200);
    const url = new URL(((await res.json()) as { url: string }).url);
    assert.equal(url.origin, "https://accounts.google.com");
    const q = url.searchParams;
    // PUBLIC_URL has a trailing slash; it must not double up
    assert.equal(q.get("redirect_uri"), "https://flyr-test.example.com/auth/google/callback");
    assert.equal(q.get("client_id"), process.env.GOOGLE_CLIENT_ID);
    assert.equal(q.get("access_type"), "offline");
    assert.equal(q.get("prompt"), "consent");
    assert.equal(q.get("response_type"), "code");
    assert.deepEqual(q.get("scope")!.split(" ").sort(), [
      "email",
      "https://www.googleapis.com/auth/calendar.events",
      "openid",
    ]);
    assert.match(q.get("state")!, /^[0-9a-f]{48}$/);
  });

  test("each sign-in gets a fresh state", async () => {
    const id = randomUUID();
    const states = await Promise.all(
      [1, 2].map(async () => {
        const { url } = (await (await get(startUrl(id, "flyr://auth"))).json()) as { url: string };
        return new URL(url).searchParams.get("state");
      }),
    );
    assert.notEqual(states[0], states[1]);
  });

  test("503 when Google isn't configured", async () => {
    const saved = process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CLIENT_SECRET;
    try {
      const res = await get(startUrl(randomUUID(), "flyr://auth"));
      assert.equal(res.status, 503);
      const status = await (await get("/auth/status", { "x-device-id": randomUUID() })).json();
      assert.equal((status as { configured: boolean }).configured, false);
    } finally {
      process.env.GOOGLE_CLIENT_SECRET = saved;
    }
  });
});

describe("GET /auth/google/callback", () => {
  test("400 without state", async () => {
    const res = await get("/auth/google/callback?code=abc");
    assert.equal(res.status, 400);
  });

  test("400 for an unknown state (no token exchange attempted)", async () => {
    const res = await get("/auth/google/callback?code=abc&state=deadbeef");
    assert.equal(res.status, 400);
    assert.match(await res.text(), /expired or invalid/);
    assert.deepEqual(storeWrites, []);
  });

  test("400 for a cancel with an unknown state", async () => {
    const res = await get("/auth/google/callback?error=access_denied&state=deadbeef");
    assert.equal(res.status, 400);
  });

  test("user cancels on Google: sends the browser back to the app with the error, state is single-use", async () => {
    const start = await get(startUrl(randomUUID(), "flyr://auth?x=1"));
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state")!;

    const res = await get(`/auth/google/callback?error=access_denied&state=${state}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /flyr:\/\/auth\?x=1&amp;status=error&amp;message=access_denied/);
    assert.match(html, /location\.replace\("flyr:\/\/auth\?x=1&status=error&message=access_denied"\)/);
    assert.deepEqual(storeWrites, []);

    // The state was consumed: replaying it (now with a code) is rejected before talking to Google
    const replay = await get(`/auth/google/callback?code=abc&state=${state}`);
    assert.equal(replay.status, 400);
  });

  test("the error message is HTML/JS-escaped in the page", async () => {
    const start = await get(startUrl(randomUUID(), "flyr://auth"));
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state")!;
    const evil = `</script><script>alert("x")</script>`;
    const res = await get(`/auth/google/callback?error=${encodeURIComponent(evil)}&state=${state}`);
    const html = await res.text();
    assert.ok(!html.includes("<script>alert"), html);
    assert.equal((html.match(/<\/script>/g) ?? []).length, 1, "only the page's own closing script tag");
  });
});

describe("POST /calendar/events", () => {
  const event = {
    summary: "Jazz Night",
    start: { dateTime: "2026-11-14T19:00:00-06:00", timeZone: "America/Chicago" },
    end: { dateTime: "2026-11-14T20:00:00-06:00", timeZone: "America/Chicago" },
  };

  test("400 without a device id", async () => {
    const res = await post("/calendar/events", { event });
    assert.equal(res.status, 400);
  });

  test("400 on a bad body", async () => {
    const id = randomUUID();
    for (const body of [{}, { event: {} }, { event: { ...event, summary: "" } }, { event: { summary: "x", start: event.start } }]) {
      const res = await post("/calendar/events", body, { "x-device-id": id });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match(((await res.json()) as { error: string }).error, /summary, start and end/);
    }
  });

  // Known bug: Express 5 leaves req.body undefined without a JSON content-type,
  // so `(req.body as ...).event` in src/google/routes.ts throws and Express answers 500.
  test("400 (not 500) when the request has no JSON body at all", { todo: "routes.ts reads req.body.event without a guard" }, async () => {
    const res = await fetch(base + "/calendar/events", { method: "POST", headers: { "x-device-id": randomUUID() } });
    assert.equal(res.status, 400);
  });

  test("401 when the device isn't signed in", async () => {
    const res = await post("/calendar/events", { event }, { "x-device-id": randomUUID() });
    assert.equal(res.status, 401);
    assert.match(((await res.json()) as { error: string }).error, /Not signed in/);
  });

  test("503 when Google isn't configured", async () => {
    const saved = process.env.PUBLIC_URL;
    delete process.env.PUBLIC_URL;
    try {
      const res = await post("/calendar/events", { event }, { "x-device-id": randomUUID() });
      assert.equal(res.status, 503);
    } finally {
      process.env.PUBLIC_URL = saved;
    }
  });
});

describe("POST /auth/signout", () => {
  test("400 without a device id", async () => {
    const res = await post("/auth/signout", {});
    assert.equal(res.status, 400);
  });

  test("forgets the device (no tokens stored, so nothing to revoke at Google)", async () => {
    const id = randomUUID();
    store.set(id, { tokens: {}, email: "someone@example.com" });
    const res = await post("/auth/signout", {}, { "x-device-id": id });
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(store.has(id), false);
    assert.deepEqual(storeWrites, [`delete ${id}`]);
  });
});
