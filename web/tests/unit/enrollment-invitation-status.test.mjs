// OS009 (Plan §4.1, §4.1.2, §4.2): the Group address invitation's recipient outcomes on the web side. The callback's
// closed 202 status invitation_replayed (credential only) and closed 503 refusal acceptance_busy (no credential), in both
// callback readers (lib/enrollment-client.ts completeCallback and lib/signup-client.ts authCallback, which the callback
// route uses); the guarded status read's optional invitation projection, exactly {outcome: "accepted", access: current |
// not_current}; the two closed notices; and source contracts of the callback route and the /join/status page. Accepted
// is stated in both access cases; current access offers the ordinary sign-in (SignInAgain), not_current offers no Group
// step, and neither names a Group, a role, the issuer or an address. fetch is replaced by a recorder, so nothing leaves
// the process; the JSX is browser-rendered and pinned here as source only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const enr = await import("../../lib/enrollment-client.ts");
const signup = await import("../../lib/signup-client.ts");
const { deriveContext } = await import("../../lib/request-context.ts");

const CORE = "http://core.internal:8180";
const ORIGIN = "https://org-c.localhost:543";
const SECRET = "S".repeat(43);
const CSRF = "C".repeat(43);
const TOKEN = "T".repeat(43);
const ENV = { PRODUCT_NAME: "Test Product", PLATFORM_BASE_DOMAIN: "example.test", CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test", CORE_INTERNAL_URL: CORE };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CTX = deriveContext(new Headers());
const BASE = { status: "none", request: null, member: true, csrf_token: CSRF };
const INVITE = { invitationId: ID(5), token: TOKEN };

let saved;
let reply;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  reply = () => Response.json({ error: "enrollment_unavailable" }, { status: 503 });
  mock.method(globalThis, "fetch", async () => reply());
});

afterEach(() => {
  mock.restoreAll();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const answer = (body, status = 200) => () => Response.json(body, { status });
const WEB = new URL("../../", import.meta.url);
const source = (p) => readFileSync(new URL(p, WEB), "utf8");

describe("the status read's invitation projection", () => {
  it("is optional; absent leaves the view unchanged", async () => {
    reply = answer(BASE);
    const r = await enr.enrollmentStatus(CTX, SECRET, ORIGIN);
    assert.deepEqual(r, { ok: true, value: { status: "none", request: null, member: true, csrfToken: CSRF } });
    assert.equal(Object.hasOwn(r.value, "invitation"), false);
  });

  it("reads current and not_current, the two closed access values", async () => {
    for (const access of ["current", "not_current"]) {
      reply = answer({ ...BASE, invitation: { outcome: "accepted", access } });
      assert.deepEqual(
        await enr.enrollmentStatus(CTX, SECRET, ORIGIN),
        { ok: true, value: { status: "none", request: null, member: true, csrfToken: CSRF, invitation: { outcome: "accepted", access } } },
        access,
      );
    }
    // not_current normally comes with member false; the projection does not depend on it.
    reply = answer({ ...BASE, member: false, invitation: { outcome: "accepted", access: "not_current" } });
    assert.deepEqual((await enr.enrollmentStatus(CTX, SECRET, ORIGIN)).value.invitation, { outcome: "accepted", access: "not_current" });
    assert.deepEqual(enr.INVITATION_ACCESS, ["current", "not_current"]);
  });

  it("treats an unknown outcome or access, an extra or missing key, null or a wrong type as malformed", async () => {
    for (const invitation of [
      { outcome: "admitted", access: "current" },
      { outcome: "Accepted", access: "current" },
      { outcome: "accepted", access: "revoked" },
      { outcome: "accepted", access: "Current" },
      { outcome: "accepted", access: "current", group_id: ID(3) },
      { outcome: "accepted", access: "current", role: "group_member" },
      { outcome: "accepted" },
      { access: "current" },
      {},
      null,
      "accepted",
      ["accepted", "current"],
      { outcome: "accepted", access: true },
      { outcome: 1, access: "current" },
    ]) {
      reply = answer({ ...BASE, invitation });
      assert.deepEqual(await enr.enrollmentStatus(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" }, JSON.stringify(invitation));
    }
    // Another extra top-level key stays malformed with or without the invitation.
    reply = answer({ ...BASE, invitation: { outcome: "accepted", access: "current" }, group_id: ID(3) });
    assert.deepEqual(await enr.enrollmentStatus(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" });
    reply = answer({ ...BASE, continuation: true });
    assert.deepEqual(await enr.enrollmentStatus(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" });
  });
});

describe("the callback outcomes", () => {
  it("invitation_replayed is a closed 202 status with the credential in both readers; without one it is malformed", async () => {
    assert.ok(enr.CALLBACK_STATUSES.includes("invitation_replayed"));
    const replayed = { enrollment: { status: "invitation_replayed", credential: { value: SECRET, max_age: 1800 } } };
    const want = { ok: true, value: { kind: "enrollment", status: "invitation_replayed", credential: { value: SECRET, maxAge: 1800 } } };
    reply = answer(replayed, 202);
    assert.deepEqual(await enr.completeCallback(CTX, { origin: ORIGIN, rawQuery: "q", invitation: INVITE }), want);
    reply = answer(replayed, 202);
    assert.deepEqual(await signup.authCallback(CTX, { origin: ORIGIN, rawQuery: "q", invitation: INVITE }), want);
    for (const bad of [{ enrollment: { status: "invitation_replayed" } }, { enrollment: { status: "invitation_accepted", credential: { value: SECRET, max_age: 1800 } } }]) {
      reply = answer(bad, 202);
      assert.deepEqual(await enr.completeCallback(CTX, { origin: ORIGIN, rawQuery: "q" }), { ok: false, error: "malformed" }, JSON.stringify(bad));
      reply = answer(bad, 202);
      assert.deepEqual(await signup.authCallback(CTX, { origin: ORIGIN, rawQuery: "q" }), { ok: false, error: "malformed" }, JSON.stringify(bad));
    }
  });

  it("acceptance_busy is a closed 503 refusal in both readers; with a field it is malformed", async () => {
    for (const read of [(i) => enr.completeCallback(CTX, i), (i) => signup.authCallback(CTX, i)]) {
      reply = answer({ error: "acceptance_busy" }, 503);
      assert.deepEqual(await read({ origin: ORIGIN, rawQuery: "q", invitation: INVITE }), { ok: false, error: "acceptance_busy" });
      reply = answer({ error: "acceptance_busy", field: "retry" }, 503);
      assert.deepEqual(await read({ origin: ORIGIN, rawQuery: "q" }), { ok: false, error: "malformed" });
    }
  });

  it("the replay lands on /join/status with the enrollment credential and its notice", () => {
    const res = enr.callbackEnrollment({ kind: "enrollment", status: "invitation_replayed", credential: { value: SECRET, maxAge: 1800 } }, "loopback-http");
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/join/status?status=invitation_replayed");
    assert.match(res.headers.get("set-cookie") ?? "", new RegExp(`^enroll=${SECRET};`));
  });

  it("the callback route sends acceptance_busy to /join with no session or enrollment cookie", () => {
    const route = source("app/auth/callback/route.ts");
    assert.match(route, /if \(result\.error === "acceptance_busy"\) return seeOther\("\/join\?status=acceptance_busy"\);/);
    // The completion's result goes through clearedJoin, which drops the one-use join cookie.
    assert.match(route, /return clearedJoin\(done, request, profile\);/);
  });

  it("the two notices are closed, generic and name no Group, role, issuer or address", () => {
    assert.equal(enr.joinNotice("invitation_replayed"), "You opened this invitation again. Nothing new was granted.");
    assert.equal(enr.joinNotice("acceptance_busy"), "Your invitation could not be completed just now. Nothing was changed. Open the invitation link again.");
    for (const code of ["invitation_replayed", "acceptance_busy"]) assert.doesNotMatch(enr.joinNotice(code), /@|email|address|role|admin|owner|invited by|group/i, code);
  });
});

describe("the /join/status invitation outcome (source contract)", () => {
  const page = source("app/join/status/page.tsx");
  // The two invitation faces, cut from the page source between their test ids.
  const start = page.indexOf('data-testid="join-state-invitation-accepted"');
  const middle = page.indexOf('data-testid="join-state-invitation-not-current"');
  const end = page.indexOf("} else if (view.ok) {");
  const current = page.slice(start, middle);
  const notCurrent = page.slice(middle, end);

  it("reads the projection once from the guarded status read, before the applicant states", () => {
    assert.ok(start > 0 && middle > start && end > middle, JSON.stringify([start, middle, end]));
    assert.match(page, /const invitation = view\.ok \? view\.value\.invitation : undefined;\s*if \(invitation !== undefined\) \{/);
    assert.match(page, /invitation\.access === "current" \?/);
    assert.equal(page.match(/\bview\.value\.invitation\b/g)?.length, 1);
  });

  it("current: accepted, then the ordinary sign-in only", () => {
    assert.match(current, /"Your invitation was accepted\. Sign in to continue\."/);
    assert.match(current, /<SignInAgain \/>/);
    assert.doesNotMatch(current, /href=|ButtonLink|TextLink|groups/);
  });

  it("not_current: accepted, access no longer current, and no Group link or sign-in", () => {
    assert.match(notCurrent, /"Your invitation was accepted, but your access to that Workspace is no longer current\. Ask an administrator\."/);
    assert.doesNotMatch(notCurrent, /SignInAgain|href=|ButtonLink|TextLink|groups/);
  });

  it("names no Group, role, issuer or address", () => {
    for (const face of [current, notCurrent]) assert.doesNotMatch(face, /\$\{|\{name\}|role=|@|email|address|invited by/i);
  });

  it("keeps the existing states: the StatusCard and the expired notice", () => {
    assert.match(page, /body = <StatusCard view=\{view\.value\} mode=\{pub\?\.ok \? pub\.value\.mode : undefined\} \/>;/);
    assert.match(page, /view\.error === "unauthenticated"/);
    assert.match(page, /"Your joining session ended or expired\."/);
  });
});
