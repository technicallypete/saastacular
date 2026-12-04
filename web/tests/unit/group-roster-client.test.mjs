// Unit tests for lib/group-roster-client.ts (OS009 Plan r3 §4.1, §4.2, S10, S17): the exact outbound roster request
// (path, origin/limit/after query, diagnostic headers, the session credential, no body), the strict reading of core's page
// (exact keys, UUIDs, Group roles only, strictly ascending ids, at most one self row, a consistent cursor) and the closed
// refusal reading (the fixed 404 not_found for a non-member). fetch is replaced by a recorder, so nothing leaves the
// process. A resolve hook scoped to the lib directory maps the extensionless sibling imports to .ts.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\/[a-z-]+$/.test(specifier) && /\/lib\/[a-z-]+\.ts$/.test(context.parentURL ?? "")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const roster = await import("../../lib/group-roster-client.ts");
const { deriveContext, outboundHeaders } = await import("../../lib/request-context.ts");

const CORE = "http://core.internal:8180";
const ORIGIN = "https://org-a.localhost:543";
const SECRET = "S".repeat(43);
const CTX = deriveContext(new Headers({ "x-request-id": "req-roster-1", traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` }));
const ENV = { PRODUCT_NAME: "Test Product", PLATFORM_BASE_DOMAIN: "example.test", CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test", CORE_INTERNAL_URL: CORE };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const GID = ID(77);
const R1 = { user_id: ID(1), display_name: "Ada <Owner>", role: "group_owner", self: false };
const R2 = { user_id: ID(2), display_name: null, role: "group_member", self: true };

let saved;
let calls;
let reply;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  calls = [];
  reply = () => Response.json({ members: [R1, R2], next: null });
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), init });
    return reply();
  });
});

afterEach(() => {
  mock.restoreAll();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("groupRoster", () => {
  it("sends one GET with the origin, limit and cursor, the diagnostic headers and the session credential only", async () => {
    const r = await roster.groupRoster(CTX, SECRET, ORIGIN, GID, { after: ID(1), limit: 10 });
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    const { url, init } = calls[0];
    assert.equal(url, `${CORE}/internal/v1/groups/${GID}/roster?origin=${encodeURIComponent(ORIGIN)}&limit=10&after=${ID(1)}`);
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.deepEqual(init.headers, { ...outboundHeaders(CTX), Authorization: `Session ${SECRET}` });
    await roster.groupRoster(CTX, SECRET, ORIGIN, GID);
    assert.equal(calls[1].url, `${CORE}/internal/v1/groups/${GID}/roster?origin=${encodeURIComponent(ORIGIN)}&limit=50`);
  });
  it("reads a page of names, Group roles and the self marker", async () => {
    reply = () => Response.json({ members: [R1, R2], next: ID(2) });
    assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID), {
      ok: true,
      value: {
        members: [
          { userId: ID(1), displayName: "Ada <Owner>", role: "group_owner", self: false },
          { userId: ID(2), displayName: null, role: "group_member", self: true },
        ],
        next: ID(2),
      },
    });
    reply = () => Response.json({ members: [], next: null });
    assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID), { ok: true, value: { members: [], next: null } });
  });
  it("refuses invalid inputs without a request", async () => {
    for (const [gid, page] of [
      ["not-a-uuid", {}],
      [GID, { after: "x" }],
      [GID, { limit: 0 }],
      [GID, { limit: 101 }],
      [GID, { limit: 1.5 }],
    ]) {
      assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, gid, page), { ok: false, error: "invalid_request" }, JSON.stringify([gid, page]));
    }
    assert.equal(calls.length, 0);
  });
  it("treats any page outside the contract as malformed", async () => {
    const bodies = [
      { members: [R1], next: null, extra: 1 },
      { members: [R1] },
      { members: [R2, R1], next: null },
      { members: [R1, R1], next: null },
      { members: [{ ...R1, self: true }, R2], next: null },
      { members: [{ ...R1, role: "org_owner" }], next: null },
      { members: [{ ...R1, role: "owner" }], next: null },
      { members: [{ ...R1, intended_address: "a@b.test" }], next: null },
      { members: [{ ...R1, can_manage: true }], next: null },
      { members: [{ ...R1, display_name: "" }], next: null },
      { members: [{ ...R1, self: "false" }], next: null },
      { members: [{ ...R1, user_id: "x" }], next: null },
      { members: [R2], next: ID(1) },
      { members: [R1], next: "x" },
      [],
    ];
    for (const body of bodies) {
      reply = () => Response.json(body);
      assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID), { ok: false, error: "malformed" }, JSON.stringify(body));
    }
    reply = () => Response.json({ members: [R1, R2], next: null });
    assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID, { limit: 1 }), { ok: false, error: "malformed" });
    reply = () => Response.json({ members: [R1], next: null }, { status: 201 });
    assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID), { ok: false, error: "malformed" });
  });
  it("reads only the closed refusals: a non-member is the fixed 404", async () => {
    const cases = [
      [404, { error: "not_found" }, { ok: false, error: "not_found" }],
      [401, { error: "unauthenticated" }, { ok: false, error: "unauthenticated" }],
      [503, { error: "membership_unavailable" }, { ok: false, error: "membership_unavailable" }],
      [404, { error: "not_found", field: "group" }, { ok: false, error: "malformed" }],
      [403, { error: "teapot" }, { ok: false, error: "malformed" }],
      [500, "oops", { ok: false, error: "malformed" }],
    ];
    for (const [status, body, want] of cases) {
      reply = () => Response.json(body, { status });
      assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID), want, JSON.stringify(body));
    }
    reply = () => {
      throw new TypeError("fetch failed");
    };
    assert.deepEqual(await roster.groupRoster(CTX, SECRET, ORIGIN, GID), { ok: false, error: "unreachable" });
  });
  it("bounds a page by the documented arithmetic", () => {
    const row = JSON.stringify({ user_id: ID(1), display_name: "\u0000".repeat(200), role: "group_owner", self: false });
    assert.ok(Buffer.byteLength(row) <= roster.ROSTER_ROW_MAX_BYTES);
    assert.equal(roster.ROSTER_MAX_BYTES, 128 + 99 + 100 * roster.ROSTER_ROW_MAX_BYTES);
  });
});
