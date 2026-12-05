// Unit tests for the shared invitation issuer and recipient contract (OS005 Plan r5 §5.5, §14.1, cases L4-J1..J5):
// - the JSON encoding of the direct invite answer in lib/membership-client.ts, selected only by an exact
//   "Accept: application/json" invite in the Organization or Workspace scope, after the same form, session, CSRF and
//   core checks;
// - the single-POST, no-retry client module components/membership/invitation-submit.ts.
// fetch is a recorder, so nothing leaves the process. The resolve hook maps lib siblings and the routes' @/lib aliases
// to .ts, as membership-forms.test.mjs does.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const LIB = new URL("../../lib/", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\/[a-z-]+$/.test(specifier) && /\/lib\/[a-z-]+\.ts$/.test(context.parentURL ?? "")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    const alias = /^@\/lib\/([a-z-]+)$/.exec(specifier);
    if (alias !== null && /\/app\/.+\/route\.ts$/.test(context.parentURL ?? "")) {
      return nextResolve(new URL(`${alias[1]}.ts`, LIB).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const mem = await import("../../lib/membership-client.ts");
const { cookieName } = await import("../../lib/session.ts");
const orgRoute = await import("../../app/organization/members/action/route.ts");
const groupRoute = await import("../../app/groups/[id]/members/action/route.ts");
const submit = await import("../../components/membership/invitation-submit.ts");
const { deriveContext } = await import("../../lib/request-context.ts");

const CORE = "http://core.internal:8180";
const HOST = "org-a.localhost:543";
const ORIGIN = `https://${HOST}`;
const SECRET = "S".repeat(43);
const CSRF = "C".repeat(43);
const TOKEN = "T".repeat(43);
const ENV = {
  PRODUCT_NAME: "Test Product",
  PLATFORM_BASE_DOMAIN: "example.test",
  CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test",
  CORE_INTERNAL_URL: CORE,
  IDENTITY_COOKIE_PROFILE: "https",
};
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const INV = {
  id: ID(10),
  scope: "organization",
  group_id: null,
  role: "org_member",
  issuer_display_name: null,
  intended_user_id: null,
  expires_at: "2026-10-25T12:00:00Z",
  status: "pending",
  consumed_by: null,
  intended_address: "new@example.test",
};
const GINV = { ...INV, id: ID(12), scope: "group", group_id: ID(77), role: "group_member", intended_user_id: ID(5) };
delete GINV.intended_address;
const AINV = { ...GINV, id: ID(13), intended_user_id: null, recipient_kind: "address" };
const TYPED = "typed-secret@example.test";

let saved;
let calls;
let reply;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  calls = [];
  reply = () => Response.json({ error: "membership_unavailable" }, { status: 503 });
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), body: init.body === undefined ? undefined : JSON.parse(init.body) });
    return reply(String(url));
  });
});

afterEach(() => {
  mock.restoreAll();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const form = (fields) => new URLSearchParams(fields).toString();
const params = (id) => ({ params: Promise.resolve({ id }) });
function without(o, key) {
  const copy = { ...o };
  delete copy[key];
  return copy;
}
const JSON_ACCEPT = { accept: "application/json" };
const ORG_PATH = "/organization/members/action";
const GROUP_PATH = `/groups/${ID(77)}/members/action`;
const ORG_INVITE = { csrf_token: CSRF, action: "invite", role: "org_member", intended_address: TYPED, expires_in_hours: "168" };
const GROUP_INVITE = { csrf_token: CSRF, action: "invite", role: "group_member", intended_user_id: ID(5), expires_in_hours: "168" };
const ADDRESS_INVITE = { csrf_token: CSRF, action: "invite", role: "group_member", intended_address: TYPED, expires_in_hours: "168" };
function post(path, body, headers = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie: `${cookieName("session", "https")}=${SECRET}`, ...headers },
    body,
  });
}
const orgPost = (fields, headers = JSON_ACCEPT) => orgRoute.POST(post(ORG_PATH, form(fields), headers));
const groupPost = (fields, headers = JSON_ACCEPT) => groupRoute.POST(post(GROUP_PATH, form(fields), headers), params(ID(77)));
const isJson = (res) => (res.headers.get("content-type") ?? "").startsWith("application/json");

describe("L4-J1: JSON selection", () => {
  it("answers JSON only for an exact Accept: application/json invite in the Organization or Workspace scope", async () => {
    reply = () => Response.json({ invitation: INV, token: TOKEN }, { status: 201 });
    const org = await orgPost(ORG_INVITE);
    assert.equal(org.status, 200);
    assert.ok(isJson(org));
    assert.equal((await org.json()).outcome, "created");
    reply = () => Response.json({ invitation: GINV, token: TOKEN }, { status: 201 });
    const grp = await groupPost(GROUP_INVITE);
    assert.ok(isJson(grp));
    assert.equal((await grp.json()).outcome, "created");
    assert.equal(mem.wantsInvitationJson(new Request(ORIGIN, { headers: JSON_ACCEPT })), true);
    assert.deepEqual([...mem.JSON_INVITE_SCOPES].sort(), ["group", "organization"]);
  });

  it("keeps the native page for any other Accept value", async () => {
    for (const headers of [{}, { accept: "text/html" }, { accept: "application/json, text/html" }, { accept: "application/json;q=1" }, { accept: "*/*" }, { accept: "Application/JSON " }]) {
      reply = () => Response.json({ invitation: INV, token: TOKEN }, { status: 201 });
      const res = await orgPost(ORG_INVITE, headers);
      assert.equal(res.status, 200, JSON.stringify(headers));
      assert.ok(!isJson(res), JSON.stringify(headers));
      assert.match(await res.text(), /Invitation created/);
    }
  });

  it("keeps the native answer for every non-invite action, even with the JSON Accept", async () => {
    reply = () => Response.json({ user_id: ID(5), display_name: null, role: "org_admin", self: false, disabled: false, can_change_role: true, can_remove: true, can_promote: false, can_demote: false, can_transfer: false });
    const res = await orgPost({ csrf_token: CSRF, action: "change_role", user_id: ID(5), role: "org_admin" });
    assert.ok(!isJson(res), String(res.status));
    // A non-invite refusal before core stays the native page too.
    const bad = await orgPost({ csrf_token: CSRF, action: "revoke" });
    assert.equal(bad.status, 400);
    assert.ok(!isJson(bad));
  });

  it("answers the form layer's own page before any JSON negotiation (wrong Origin, wrong encoding)", async () => {
    const origin = await orgRoute.POST(post(ORG_PATH, form(ORG_INVITE), { ...JSON_ACCEPT, origin: "https://evil.test" }));
    assert.equal(origin.status, 403);
    assert.ok(!isJson(origin));
    const enc = await orgRoute.POST(post(ORG_PATH, form(ORG_INVITE), { ...JSON_ACCEPT, "content-type": "text/plain" }));
    assert.equal(enc.status, 415);
    assert.ok(!isJson(enc));
    assert.equal(calls.length, 0);
    // The hydrated client reads such a native page as unknown, never as a refusal.
    assert.deepEqual(submit.readInviteAnswer(origin.status, await origin.text(), ORIGIN, "organization"), { outcome: "unknown" });
  });
});

describe("L4-J2: closed refusals", () => {
  const refusalOf = async (res, status) => {
    assert.equal(res.status, status);
    assert.ok(isJson(res));
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("location"), null);
    const text = await res.text();
    assert.ok(!text.includes(TYPED) && !text.includes("typed-secret"), text);
    const body = JSON.parse(text);
    assert.deepEqual(Object.keys(body).sort(), ["message", "outcome", "status"]);
    assert.equal(body.outcome, "refused");
    assert.equal(body.status, status);
    assert.ok(body.message.endsWith("Nothing was changed."), body.message);
    return body.message;
  };

  it("refuses an absent session with 401 before core", async () => {
    const res = await orgRoute.POST(post(ORG_PATH, form(ORG_INVITE), { ...JSON_ACCEPT, cookie: "" }));
    assert.equal(await refusalOf(res, 401), "Sign in first, then try again. Nothing was changed.");
    assert.equal(calls.length, 0);
  });

  it("refuses a missing or empty CSRF token, or a malformed invite, with 400 before core", async () => {
    const noCsrf = without(ORG_INVITE, "csrf_token");
    for (const fields of [noCsrf, { ...ORG_INVITE, csrf_token: "" }, { ...ORG_INVITE, role: "org_owner_forged" }, { ...ORG_INVITE, expires_in_hours: "never" }]) {
      const res = await orgPost(fields);
      assert.equal(await refusalOf(res, 400), "This request could not be read. Nothing was changed.", JSON.stringify(fields));
    }
    const groupNoCsrf = without(GROUP_INVITE, "csrf_token");
    await refusalOf(await groupPost(groupNoCsrf), 400);
    assert.equal(calls.length, 0);
  });

  it("maps core's closed refusals through the closed table", async () => {
    const cases = [
      [{ error: "csrf_failed" }, 403, 403, "This form is no longer valid. Reload the page and try again. Nothing was changed."],
      [{ error: "origin_rejected" }, 403, 403, "This request did not come from this site's own page. Nothing was changed."],
      [{ error: "not_available" }, 403, 403, "This is not available for your account in this workspace. Nothing was changed."],
      [{ error: "forbidden" }, 403, 403, "Your role does not permit this change. Nothing was changed."],
      [{ error: "not_found" }, 404, 404, "That item does not exist or is not available to you. Nothing was changed."],
      [{ error: "conflict", field: "invitation_limit" }, 409, 409, `${mem.refusalSentence("invitation_limit")} Nothing was changed.`],
      [{ error: "conflict" }, 409, 409, "The current state does not allow this change. Nothing was changed."],
      [{ error: "invalid_request", field: "invalid_address" }, 400, 400, `${mem.refusalSentence("invalid_address")} Nothing was changed.`],
      [{ error: "unauthenticated" }, 401, 401, "Sign in first, then try again. Nothing was changed."],
    ];
    for (const [coreBody, coreStatus, status, message] of cases) {
      reply = () => Response.json(coreBody, { status: coreStatus });
      assert.equal(await refusalOf(await orgPost(ORG_INVITE), status), message, JSON.stringify(coreBody));
      reply = () => Response.json(coreBody, { status: coreStatus });
      assert.equal(await refusalOf(await groupPost(ADDRESS_INVITE), status), message, `group ${JSON.stringify(coreBody)}`);
    }
  });

  it("has a closed table whose every message ends 'Nothing was changed.'", async () => {
    for (const code of Object.keys(mem.REFUSAL_JSON)) {
      const body = await mem.invitationRefusedJson(code).json();
      assert.equal(body.status, mem.REFUSAL_JSON[code][0], code);
      assert.ok(body.message.endsWith(" Nothing was changed."), code);
      assert.ok(submit.REFUSAL_STATUSES.has(body.status), code);
    }
    // A code outside the table, or a field outside the closed field table, never reaches the message.
    const other = await mem.invitationRefusedJson("method_not_allowed", TYPED).json();
    assert.deepEqual(other, { outcome: "refused", status: 400, message: "This request could not be read. Nothing was changed." });
    const echoed = await mem.invitationRefusedJson("conflict", TYPED).json();
    assert.equal(echoed.message, "The current state does not allow this change. Nothing was changed.");
  });
});

describe("L4-J3: created answer", () => {
  it("carries invitationLink(form.origin, issued) with the token only in the fragment, no Location and no-store", async () => {
    for (const [row, post_, entry] of [
      [INV, () => orgPost(ORG_INVITE), "organization"],
      [GINV, () => groupPost(GROUP_INVITE), "group"],
      [AINV, () => groupPost(ADDRESS_INVITE), "address"],
    ]) {
      reply = () => Response.json({ invitation: row, token: TOKEN }, { status: 201 });
      const res = await post_();
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("location"), null);
      const text = await res.text();
      assert.ok(!text.includes(TYPED), text);
      const body = JSON.parse(text);
      assert.deepEqual(Object.keys(body).sort(), ["expires_at", "link", "outcome"]);
      const scope = row.scope === "organization" ? { kind: "organization" } : { kind: "group", groupId: ID(77) };
      const recipient = row === GINV ? { userId: ID(5) } : { address: TYPED };
      reply = () => Response.json({ invitation: row, token: TOKEN }, { status: 201 });
      const issued = await mem.issueInvitation(deriveContext(new Headers()), SECRET, { origin: ORIGIN, csrfToken: CSRF }, scope, { role: row.role, recipient });
      assert.equal(issued.ok, true, entry);
      assert.equal(body.link, mem.invitationLink(ORIGIN, issued.value), entry);
      const url = new URL(body.link);
      assert.equal(url.origin, ORIGIN);
      assert.equal(url.hash, `#${TOKEN}`);
      assert.ok(!`${url.pathname}${url.search}`.includes(TOKEN), entry);
      assert.equal(body.expires_at, row.expires_at);
      assert.deepEqual(submit.readInviteAnswer(200, text, ORIGIN, entry), { outcome: "created", link: body.link, expiresAt: row.expires_at });
    }
  });

  it("encodes exactly what invitationCreatedJson builds from invitationLink", async () => {
    const issued = { invitation: { id: ID(12), scope: "group", recipientKind: "address", expiresAt: "2026-10-25T12:00:00Z" }, token: TOKEN };
    const res = mem.invitationCreatedJson(ORIGIN, issued);
    assert.deepEqual(await res.json(), { outcome: "created", link: `${ORIGIN}/join/invitations/${ID(12)}#${TOKEN}`, expires_at: "2026-10-25T12:00:00Z" });
    assert.equal(mem.invitationLink(ORIGIN, issued), `${ORIGIN}/join/invitations/${ID(12)}#${TOKEN}`);
  });
});

describe("L4-J4: unknown outcome and the single-POST client", () => {
  it("answers {outcome: unknown} 503 when core may have committed", async () => {
    for (const r of [() => Response.json({ error: "membership_unavailable" }, { status: 503 }), () => new Response("{", { status: 201 }), () => Response.json({ invitation: { ...INV, extra: 1 }, token: TOKEN }, { status: 201 })]) {
      reply = r;
      const res = await orgPost(ORG_INVITE);
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("location"), null);
      assert.deepEqual(await res.json(), { outcome: "unknown" });
    }
    reply = () => {
      throw new TypeError("connection reset");
    };
    assert.deepEqual(await (await groupPost(GROUP_INVITE)).json(), { outcome: "unknown" });
  });

  const body = new URLSearchParams(ORG_INVITE);
  const created = (link = `${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`) => JSON.stringify({ outcome: "created", link, expires_at: "2026-10-25T12:00:00Z" });

  it("makes exactly one same-origin POST with the native body and the fixed init", async () => {
    const seen = [];
    const fetcher = async (input, init) => {
      seen.push({ input, init });
      return new Response(created(), { status: 200, headers: { "content-type": "application/json" } });
    };
    const answer = await submit.submitInvitation(fetcher, ORG_PATH, body, ORIGIN, "organization");
    assert.equal(answer.outcome, "created");
    assert.equal(seen.length, 1);
    const { input, init } = seen[0];
    assert.equal(input, ORG_PATH);
    assert.equal(init.method, "POST");
    assert.deepEqual(init.headers, { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" });
    assert.equal(init.body, body.toString());
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(submit.INVITE_TIMEOUT_MS, 15_000);
    assert.equal(submit.INVITE_ANSWER_MAX_BYTES, 2048);
  });

  it("maps a transport failure, a redirect error, a timeout, a page exit and an abort to unknown, with no retry", async () => {
    let count = 0;
    const failing = async () => {
      count += 1;
      throw new TypeError("Failed to fetch");
    };
    assert.deepEqual(await submit.submitInvitation(failing, ORG_PATH, body, ORIGIN, "organization"), { outcome: "unknown" });
    assert.equal(count, 1);

    count = 0;
    const hanging = (_input, init) => {
      count += 1;
      return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    };
    assert.deepEqual(await submit.submitInvitation(hanging, ORG_PATH, body, ORIGIN, "organization", 5), { outcome: "unknown" });
    assert.equal(count, 1);

    count = 0;
    const exit = new AbortController();
    const pending = submit.submitInvitation(hanging, ORG_PATH, body, ORIGIN, "organization", 60_000, exit.signal);
    exit.abort();
    assert.deepEqual(await pending, { outcome: "unknown" });
    assert.equal(count, 1);

    count = 0;
    const gone = new AbortController();
    gone.abort();
    assert.deepEqual(await submit.submitInvitation(hanging, ORG_PATH, body, ORIGIN, "organization", 60_000, gone.signal), { outcome: "unknown" });
    assert.equal(count, 0);

    // A body that arrives after the page exit is still unknown.
    const late = new AbortController();
    const slow = async () => {
      late.abort();
      return new Response(created(), { status: 200 });
    };
    assert.deepEqual(await submit.submitInvitation(slow, ORG_PATH, body, ORIGIN, "organization", 60_000, late.signal), { outcome: "unknown" });
  });

  it("refuses a non-relative or protocol-relative action without any request", async () => {
    let count = 0;
    const fetcher = async () => {
      count += 1;
      return new Response(created(), { status: 200 });
    };
    for (const action of [`${ORIGIN}${ORG_PATH}`, "//evil.test/x", "organization/members/action"]) {
      assert.deepEqual(await submit.submitInvitation(fetcher, action, body, ORIGIN, "organization"), { outcome: "unknown" }, action);
    }
    assert.equal(count, 0);
  });

  it("maps any other shape, an oversize body or invalid UTF-8 to unknown", async () => {
    const answer = (text, status = 200) => submit.submitInvitation(async () => new Response(text, { status }), ORG_PATH, body, ORIGIN, "organization");
    const cases = [
      [created(), 201],
      [created(`https://evil.test/join/invitations/${ID(10)}#${TOKEN}`), 200],
      [created(`${ORIGIN}/invitations/${ID(10)}#${TOKEN}`), 200],
      [created(`${ORIGIN}/join/invitations/${ID(10)}?t=${TOKEN}`), 200],
      [JSON.stringify({ outcome: "created", link: `${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`, expires_at: "soon" }), 200],
      [JSON.stringify({ outcome: "created", link: `${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`, expires_at: "2026-10-25T12:00:00Z", extra: 1 }), 200],
      [JSON.stringify({ outcome: "refused", status: 403, message: "x" }), 400],
      [JSON.stringify({ outcome: "refused", status: 500, message: "x" }), 500],
      [JSON.stringify({ outcome: "refused", status: 403, message: "" }), 403],
      [JSON.stringify({ outcome: "refused", status: 403, message: "x".repeat(401) }), 403],
      [JSON.stringify({ outcome: "refused", status: 422, message: "x" }), 422],
      [JSON.stringify({ outcome: "unknown" }), 503],
      ["<!doctype html><title>Request not understood</title>", 400],
      ["{", 200],
      ["", 200],
      [`${created()}${" ".repeat(2048)}`, 200],
    ];
    for (const [text, status] of cases) {
      assert.deepEqual(await answer(text, status), { outcome: "unknown" }, `${status} ${text.slice(0, 80)}`);
    }
    const invalid = new Uint8Array([0x7b, 0xff, 0x7d]);
    assert.deepEqual(await submit.submitInvitation(async () => new Response(invalid, { status: 200 }), ORG_PATH, body, ORIGIN, "organization"), { outcome: "unknown" });
    // The closed refusal is the one definitive non-created answer.
    assert.deepEqual(await answer(JSON.stringify({ outcome: "refused", status: 409, message: "No. Nothing was changed." }), 409), { outcome: "refused", status: 409, message: "No. Nothing was changed." });
  });

  it("masks the token in the displayed link and shows UTC expiry without a zone", () => {
    const link = `${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`;
    assert.equal(submit.maskedLink(link), `${ORIGIN}/join/invitations/${ID(10)}#••••••••`);
    assert.ok(!submit.maskedParts(link).join("").includes(TOKEN));
    assert.equal(submit.expiresDisplay("2026-10-25T12:00:00Z", null), "25 Oct 2026, 12:00 UTC");
  });
});

describe("L4-J5: the direct answer is unchanged", () => {
  it("answers a native invite with the same direct page whether or not a JSON-capable client exists", async () => {
    reply = () => Response.json({ invitation: INV, token: TOKEN }, { status: 201 });
    const res = await orgPost(ORG_INVITE, {});
    const html = await res.text();
    reply = () => Response.json({ invitation: INV, token: TOKEN }, { status: 201 });
    const direct = mem.invitationIssuedPage(ORIGIN, { invitation: { ...INV, id: ID(10), scope: "organization", expiresAt: INV.expires_at }, token: TOKEN }, { href: "/organization/members", label: "Back to the members page" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null);
    assert.equal(html, await direct.text());
    assert.equal(html.split(TOKEN).length - 1, 1);
    assert.ok(html.includes(`${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`));
  });

  it("keeps the native refusal and unknown pages for invites without the JSON Accept", async () => {
    const noCsrf = without(ORG_INVITE, "csrf_token");
    const bad = await orgPost(noCsrf, {});
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /Request not understood/);
    const anon = await orgRoute.POST(post(ORG_PATH, form(ORG_INVITE), { cookie: "" }));
    assert.equal(anon.status, 401);
    assert.match(await anon.text(), /Not signed in/);
    reply = () => Response.json({ error: "forbidden" }, { status: 403 });
    const refused = await groupPost(GROUP_INVITE, {});
    assert.equal(refused.status, 403);
    assert.match(await refused.text(), /Not permitted/);
    reply = () => Response.json({ error: "membership_unavailable" }, { status: 503 });
    const unknown = await orgPost(ORG_INVITE, {});
    assert.equal(unknown.status, 503);
    assert.match(await unknown.text(), /may or may not have completed/);
  });
});
