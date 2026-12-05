// Unit tests for the membership form helpers and routes (G019 Plan r1 §1.6): the closed action field and its shape per
// scope, the fixed refusal sentences, and the three form routes — the form-layer order, invite's direct no-store result
// page (the one-time token on that page only, never in a Location header or the title), the 303 statuses of the other
// actions, the accept route's body-only token and its single not_found page. fetch is a recorder; nothing leaves the
// process. The resolve hook maps lib siblings and the routes' @/lib aliases to .ts, as onboarding-forms.test.mjs does.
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
const acceptRoute = await import("../../app/invitations/[id]/accept/route.ts");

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
function post(path, body, headers = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie: `${cookieName("session", "https")}=${SECRET}`, ...headers },
    body,
  });
}
const getter = (fields) => (name) => {
  const all = new URLSearchParams(fields).getAll(name);
  return all.length > 1 ? Symbol("ambiguous") : all[0];
};

describe("readMemberAction", () => {
  it("accepts each closed action with its exact shape", () => {
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "invite", role: "org_admin", intended_address: "a@b.test", expires_in_hours: "24" })), {
      action: "invite",
      role: "org_admin",
      recipient: { address: "a@b.test" },
      expiresInHours: 24,
    });
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "invite", role: "group_member", intended_user_id: ID(5), expires_in_hours: "720" })), {
      action: "invite",
      role: "group_member",
      recipient: { userId: ID(5) },
      expiresInHours: 720,
    });
    // OS009 (Plan r3 §4.2): the Group page's address section invites by email address.
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "invite", role: "group_member", intended_address: "a@b.test", expires_in_hours: "24" })), {
      action: "invite",
      role: "group_member",
      recipient: { address: "a@b.test" },
      expiresInHours: 24,
    });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "revoke", invitation_id: ID(10) })), { action: "revoke", invitationId: ID(10) });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "change_role", user_id: ID(1), role: "org_member" })), { action: "change_role", userId: ID(1), role: "org_member" });
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "demote", user_id: ID(1), role: "group_admin" })), { action: "demote", userId: ID(1), role: "group_admin" });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "remove", user_id: ID(1) })), { action: "remove", userId: ID(1) });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "promote", user_id: ID(1) })), { action: "promote", userId: ID(1) });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "transfer", user_id: ID(1), former_role: "none" })), { action: "transfer", recipientUserId: ID(1), formerRole: "none" });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "leave" })), { action: "leave" });
  });

  it("refuses unknown actions, other-scope or owner roles, open lifetimes, malformed ids and repeated fields", () => {
    for (const [kind, fields] of [
      ["organization", { action: "retire" }],
      ["organization", { action: "change_role", user_id: ID(1), role: "org_owner" }],
      ["organization", { action: "change_role", user_id: ID(1), role: "group_admin" }],
      ["organization", { action: "invite", role: "org_member", intended_address: "a@b.test", expires_in_hours: "5" }],
      ["organization", { action: "invite", role: "org_member", intended_address: "", expires_in_hours: "24" }],
      // OS009 (Plan r3 §4.2): a Group invitation names exactly one recipient form; both, or neither, is no action. An
      // Organization invitation is addressed only (a user id alone is no recipient there).
      ["group", { action: "invite", role: "group_member", intended_address: "a@b.test", intended_user_id: ID(5), expires_in_hours: "24" }],
      ["group", { action: "invite", role: "group_member", expires_in_hours: "24" }],
      ["group", { action: "invite", role: "group_member", intended_address: "", expires_in_hours: "24" }],
      ["organization", { action: "invite", role: "org_member", intended_user_id: ID(5), expires_in_hours: "24" }],
      ["organization", { action: "remove", user_id: "not-an-id" }],
      ["organization", { action: "transfer", user_id: ID(1), former_role: "org_owner" }],
      ["organization", [["action", "leave"], ["action", "leave"]]],
    ]) {
      assert.equal(mem.readMemberAction(kind, getter(fields)), undefined, JSON.stringify(fields));
    }
  });

  it("has a status for every non-invite action and a sentence for the closed conflict fields", () => {
    for (const a of mem.MEMBER_ACTIONS.filter((x) => x !== "invite")) assert.ok(Object.hasOwn(mem.ACTION_STATUS, mem.STATUS_OF[a]), a);
    for (const f of ["last_owner", "recipient_ineligible", "invitation_limit", "context", "dependent_bindings", "owner_subject"]) assert.equal(typeof mem.refusalSentence(f), "string", f);
    assert.equal(mem.refusalSentence("unknown_field"), undefined);
  });

  it("labels every role and never the raw code", () => {
    for (const kind of ["organization", "group"]) for (const role of Object.values(mem.ROLES[kind])) assert.ok(!mem.ROLE_LABELS[role].includes("_"), role);
  });

  // OS005 (Plan r5 §5.1, Transfer ownership; web-only): the transfer view's "Leave after the transfer" checkbox.
  it("reads leave_after=1 as former_role none, with or without a staying role choice", () => {
    const none = (id) => ({ action: "transfer", recipientUserId: id, formerRole: "none" });
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "transfer", user_id: ID(1), leave_after: "1" })), none(ID(1)));
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "transfer", user_id: ID(1), leave_after: "1", former_role: "org_admin" })), none(ID(1)));
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "transfer", user_id: ID(1), leave_after: "1", former_role: "none" })), none(ID(1)));
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "transfer", user_id: ID(2), leave_after: "1", former_role: "group_member" })), none(ID(2)));
  });

  it("without leave_after reads the staying role choice exactly as before", () => {
    assert.deepEqual(mem.readMemberAction("organization", getter({ action: "transfer", user_id: ID(1), former_role: "org_admin" })), { action: "transfer", recipientUserId: ID(1), formerRole: "org_admin" });
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "transfer", user_id: ID(2), former_role: "group_admin" })), { action: "transfer", recipientUserId: ID(2), formerRole: "group_admin" });
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "transfer", user_id: ID(2), former_role: "none" })), { action: "transfer", recipientUserId: ID(2), formerRole: "none" });
    assert.equal(mem.readMemberAction("organization", getter({ action: "transfer", user_id: ID(1) })), undefined);
  });

  it("refuses a malformed or repeated leave_after and a malformed staying role beside it", () => {
    for (const [kind, fields] of [
      ["organization", { action: "transfer", user_id: ID(1), leave_after: "" }],
      ["organization", { action: "transfer", user_id: ID(1), leave_after: "0", former_role: "org_admin" }],
      ["organization", { action: "transfer", user_id: ID(1), leave_after: "true" }],
      ["organization", { action: "transfer", user_id: ID(1), leave_after: "on" }],
      ["organization", [["action", "transfer"], ["user_id", ID(1)], ["leave_after", "1"], ["leave_after", "1"]]],
      ["organization", [["action", "transfer"], ["user_id", ID(1)], ["leave_after", "1"], ["former_role", "none"], ["former_role", "none"]]],
      ["organization", { action: "transfer", user_id: ID(1), leave_after: "1", former_role: "org_owner" }],
      ["organization", { action: "transfer", user_id: ID(1), leave_after: "1", former_role: "group_admin" }],
      ["group", { action: "transfer", user_id: ID(2), leave_after: "1", former_role: "org_member" }],
      ["organization", { action: "transfer", user_id: "not-an-id", leave_after: "1" }],
    ]) {
      assert.equal(mem.readMemberAction(kind, getter(fields)), undefined, JSON.stringify(fields));
    }
  });
});

describe("member action routes", () => {
  it("answers invite with a direct no-store page carrying the token once and no Location; the link follows the invitation's scope", async () => {
    reply = () => Response.json({ invitation: INV, token: TOKEN }, { status: 201 });
    const res = await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "invite", role: "org_member", intended_address: "new@example.test", expires_in_hours: "168" })));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("location"), null);
    const html = await res.text();
    assert.equal(html.split(TOKEN).length - 1, 1);
    // G058 scope amendment04: an Organization invitation's link opens the enrollment entry (selected by the invitation's
    // scope), with the token in the fragment only; the obsolete "not available yet" copy is gone.
    assert.ok(html.includes(`${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`));
    assert.ok(!html.includes(`${ORIGIN}/invitations/${ID(10)}`));
    assert.ok(!html.includes("not available yet"));
    assert.ok(html.includes("signs in (or creates an account with the invited address) and joins this workspace"));
    assert.ok(!/<title>[^<]*T{43}/.test(html));
    assert.equal(calls[0].url, `${CORE}/internal/v1/invitations`);
    // A Group invitation keeps the existing member acceptance page /invitations/<id>, the same single fragment token,
    // no Location and no token in the title.
    calls = [];
    const group = { ...INV, id: ID(12), scope: "group", group_id: ID(77), role: "group_member", intended_user_id: ID(5) };
    delete group.intended_address;
    reply = () => Response.json({ invitation: group, token: TOKEN }, { status: 201 });
    const g = await groupRoute.POST(post(`/groups/${ID(77)}/members/action`, form({ csrf_token: CSRF, action: "invite", role: "group_member", intended_user_id: ID(5), expires_in_hours: "168" })), params(ID(77)));
    assert.equal(g.status, 200);
    assert.equal(g.headers.get("cache-control"), "no-store");
    assert.equal(g.headers.get("location"), null);
    const ghtml = await g.text();
    assert.equal(ghtml.split(TOKEN).length - 1, 1);
    assert.ok(ghtml.includes(`${ORIGIN}/invitations/${ID(12)}#${TOKEN}`));
    assert.ok(!ghtml.includes("/join/invitations/"));
    assert.ok(!ghtml.includes("joins this workspace"));
    assert.ok(!/<title>[^<]*T{43}/.test(ghtml));
    assert.equal(calls[0].url, `${CORE}/internal/v1/invitations`);
    assert.equal(calls[0].body.scope, "group");
  });

  it("answers the other actions with a 303 to the members page and a closed status", async () => {
    reply = () => Response.json({}, { status: 200 });
    const res = await groupRoute.POST(post(`/groups/${ID(77)}/members/action`, form({ csrf_token: CSRF, action: "leave" })), params(ID(77)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/groups/${ID(77)}/members?status=left`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, scope: "group", group_id: ID(77) });
  });

  it("posts a Transfer to a recipient chosen on the second page of eligible admins and leaves the decision to core", async () => {
    // The 101st eligible admin is only offered on the owners_after page; its id posts like any other and core decides.
    reply = () => Response.json({}, { status: 200 });
    const res = await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "transfer", user_id: ID(101), former_role: "org_admin" })));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/organization/members?status=transferred");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${CORE}/internal/v1/ownership/transfer`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, scope: "organization", recipient_user_id: ID(101), former_role: "org_admin" });
    // Core's refusal of a recipient that is no longer eligible is shown as the closed conflict, not as success.
    calls = [];
    reply = () => Response.json({ error: "conflict", field: "recipient_ineligible" }, { status: 409 });
    const refused = await groupRoute.POST(post(`/groups/${ID(77)}/members/action`, form({ csrf_token: CSRF, action: "transfer", user_id: ID(101), former_role: "none" })), params(ID(77)));
    assert.notEqual(refused.headers.get("location"), `/groups/${ID(77)}/members?status=transferred`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, scope: "group", group_id: ID(77), recipient_user_id: ID(101), former_role: "none" });
  });

  it("sends core the same former_role none for a Transfer with leave_after=1, and refuses a malformed leave_after before core", async () => {
    // OS005 (Plan r5 §5.1): leave_after is web-only; core's ownership/transfer body carries no new field.
    reply = () => Response.json({}, { status: 200 });
    const res = await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "transfer", user_id: ID(101), former_role: "org_admin", leave_after: "1" })));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/organization/members?status=transferred");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${CORE}/internal/v1/ownership/transfer`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, scope: "organization", recipient_user_id: ID(101), former_role: "none" });
    const before = calls.length;
    const bad = await groupRoute.POST(post(`/groups/${ID(77)}/members/action`, form({ csrf_token: CSRF, action: "transfer", user_id: ID(101), leave_after: "yes" })), params(ID(77)));
    assert.equal(bad.status, 400);
    assert.equal(calls.length, before);
  });

  it("shows a conflict as an unchanged state, an unknown outcome as unknown, and refuses before core when the form is wrong", async () => {
    reply = () => Response.json({ error: "conflict", field: "last_owner" }, { status: 409 });
    const conflict = await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "leave" })));
    assert.equal(conflict.status, 409);
    assert.ok((await conflict.text()).includes("Nothing was changed"));
    reply = () => new Response("{", { status: 200 });
    assert.equal((await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "leave" })))).status, 503);
    const before = calls.length;
    assert.equal((await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "retire" })))).status, 400);
    assert.equal((await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "leave" }), { origin: "https://evil.test" }))).status, 403);
    assert.equal((await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "leave" }), { cookie: "" }))).status, 401);
    assert.equal((await groupRoute.POST(post("/groups/x/members/action", form({ csrf_token: CSRF, action: "leave" })), params("x"))).status, 404);
    assert.equal(calls.length, before);
    assert.equal(orgRoute.GET().status, 405);
  });

  it("OS005 §5.5: encodes an invite's same decision as closed no-store JSON only for exactly Accept: application/json", async () => {
    // The JSON answer is a second encoding of the direct page's decision after the same form, session, CSRF and core
    // checks: no new input, no Location, no retry. The full contract and the client module are in
    // membership-invitation-json.test.mjs; this case pins it on the Organization route beside the direct-page cases.
    const INVITE = { csrf_token: CSRF, action: "invite", role: "org_member", intended_address: "new@example.test", expires_in_hours: "168" };
    const JSON_ACCEPT = { accept: "application/json" };
    const invite = (fields, headers = JSON_ACCEPT) => orgRoute.POST(post("/organization/members/action", form(fields), headers));
    const closed = async (res, status, body) => {
      assert.equal(res.status, status);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("location"), null);
      assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
      const text = await res.text();
      assert.ok(!text.includes("new@example.test"), text);
      assert.deepEqual(JSON.parse(text), body);
    };
    // Created: the direct page's own invitationLink(form.origin, issued) value, the token in its fragment only.
    reply = () => Response.json({ invitation: INV, token: TOKEN }, { status: 201 });
    const link = `${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`;
    await closed(await invite(INVITE), 200, { outcome: "created", link, expires_at: INV.expires_at });
    assert.deepEqual(calls.at(-1).body, { origin: ORIGIN, csrf_token: CSRF, scope: "organization", role: "org_member", intended_address: "new@example.test", expires_in_hours: 168 });
    // Any Accept value other than exactly application/json keeps the direct page, with that same link.
    for (const accept of ["application/json, text/html", "text/html", "*/*", "application/json; charset=utf-8", "Application/JSON"]) {
      const page = await invite(INVITE, { accept });
      assert.equal(page.status, 200, accept);
      assert.doesNotMatch(page.headers.get("content-type") ?? "", /json/, accept);
      assert.ok((await page.text()).includes(link), accept);
    }
    // Refusals: closed statuses, sentences ending "Nothing was changed."; the form and session refusals never reach core.
    const before = calls.length;
    await closed(await invite({ ...INVITE, csrf_token: "" }), 400, { outcome: "refused", status: 400, message: "This request could not be read. Nothing was changed." });
    await closed(await invite({ ...INVITE, expires_in_hours: "2" }), 400, { outcome: "refused", status: 400, message: "This request could not be read. Nothing was changed." });
    await closed(await invite(INVITE, { ...JSON_ACCEPT, cookie: "" }), 401, { outcome: "refused", status: 401, message: "Sign in first, then try again. Nothing was changed." });
    assert.equal(calls.length, before);
    reply = () => Response.json({ error: "forbidden" }, { status: 403 });
    await closed(await invite(INVITE), 403, { outcome: "refused", status: 403, message: "Your role does not permit this change. Nothing was changed." });
    reply = () => Response.json({ error: "csrf_failed" }, { status: 403 });
    await closed(await invite(INVITE), 403, { outcome: "refused", status: 403, message: "This form is no longer valid. Reload the page and try again. Nothing was changed." });
    // Unknown: core may have committed; never success and never retried (one core call per request).
    for (const r of [() => Response.json({ error: "membership_unavailable" }, { status: 503 }), () => new Response("{", { status: 201 })]) {
      reply = r;
      const at = calls.length;
      await closed(await invite(INVITE), 503, { outcome: "unknown" });
      assert.equal(calls.length, at + 1);
    }
    // A non-invite action keeps its 303 even with the JSON Accept.
    reply = () => Response.json({}, { status: 200 });
    const left = await orgRoute.POST(post("/organization/members/action", form({ csrf_token: CSRF, action: "leave" }), JSON_ACCEPT));
    assert.equal(left.status, 303);
    assert.equal(left.headers.get("location"), "/organization/members?status=left");
  });
});

// OS005 (Plan r5 §5.5; N6-K2): the JSON answer on the Workspace (Group) route and the selection rule itself, beside the
// Organization case above. Secret-bearing text (the link and its token) is registered with observe() and only ever
// checked with Booleans under fixed messages; no failure message echoes it.
describe("OS005 §5.5 JSON invite answer: selection, Workspace scope, refusals, unknown and leave_after", () => {
  const SECRETS = new Set();
  const observe = (value) => {
    SECRETS.add(value);
    return value;
  };
  const hides = (text) => [...SECRETS].every((s) => !text.includes(s));
  const JSON_ACCEPT = { accept: "application/json" };
  const G = ID(77);
  const GROUP_INV = { ...INV, id: ID(12), scope: "group", group_id: G, role: "group_member", intended_user_id: ID(5) };
  delete GROUP_INV.intended_address;
  const GINVITE = { csrf_token: CSRF, action: "invite", role: "group_member", intended_user_id: ID(5), expires_in_hours: "168" };
  const ginvite = (fields, headers = JSON_ACCEPT) => groupRoute.POST(post(`/groups/${G}/members/action`, form(fields), headers), params(G));
  observe(TOKEN);
  // A closed JSON answer: no-store, no Location, a JSON body; returns the parsed body and whether it hides every secret.
  const closedJson = async (res, status) => {
    assert.equal(res.status, status);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("location"), null);
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
    const text = await res.text();
    return { body: JSON.parse(text), text };
  };

  it("is selected only by the exact Accept value, only for action=invite, only in the Organization and Workspace scopes", () => {
    assert.deepEqual([...mem.JSON_INVITE_SCOPES].sort(), ["group", "organization"]);
    const asks = (accept) => mem.wantsInvitationJson(new Request(`${ORIGIN}/x`, accept === undefined ? {} : { headers: { accept } }));
    assert.equal(asks("application/json"), true);
    for (const accept of [undefined, "", "application/json, text/html", "text/html", "*/*", "application/json; charset=utf-8", "Application/JSON", "application/*", "application/problem+json"]) {
      assert.equal(asks(accept), false, String(accept));
    }
  });

  it("Workspace route: created is 200 no-store JSON whose link equals invitationLink(form.origin, issued), the same value the direct page shows", async () => {
    reply = () => Response.json({ invitation: GROUP_INV, token: TOKEN }, { status: 201 });
    const link = observe(mem.invitationLink(ORIGIN, { invitation: { id: ID(12), scope: "group" }, token: TOKEN }));
    assert.ok(new RegExp(`^${ORIGIN}/invitations/${ID(12)}#T{43}$`).test(link), "a Workspace member invitation opens /invitations/<id> with the token in the fragment only");
    const { body } = await closedJson(await ginvite(GINVITE), 200);
    assert.deepEqual(Object.keys(body).sort(), ["expires_at", "link", "outcome"]);
    assert.equal(body.outcome, "created");
    assert.ok(body.link === link, "the JSON link is invitationLink(form.origin, issued)");
    assert.equal(body.expires_at, GROUP_INV.expires_at);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${CORE}/internal/v1/invitations`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, scope: "group", group_id: G, role: "group_member", intended_user_id: ID(5), expires_in_hours: 168 });
    // Without the exact Accept the same decision is the direct no-store page, showing that same link and no Location.
    for (const accept of [undefined, "application/json, text/html", "text/html"]) {
      const page = await ginvite(GINVITE, accept === undefined ? {} : { accept });
      assert.equal(page.status, 200, String(accept));
      assert.equal(page.headers.get("cache-control"), "no-store", String(accept));
      assert.equal(page.headers.get("location"), null, String(accept));
      assert.doesNotMatch(page.headers.get("content-type") ?? "", /json/, String(accept));
      const html = await page.text();
      assert.ok(html.includes(link), "the direct page shows the same link");
      assert.ok(html.split(TOKEN).length - 1 === 1, "the token appears once on the direct page");
    }
  });

  it("Workspace route refusals: 401 no session, 400 missing csrf, 403 core csrf_failed, each closed with nothing typed echoed", async () => {
    const TYPED = "typed-recipient@example.test";
    const refused = async (res, status, message) => {
      const { body, text } = await closedJson(res, status);
      assert.deepEqual(body, { outcome: "refused", status, message });
      assert.match(body.message, / Nothing was changed\.$/);
      assert.ok(!text.includes(TYPED) && !text.includes(ID(5)) && !text.includes(CSRF), "no submitted value is echoed");
      assert.ok(hides(text), "no secret in a refusal");
    };
    const before = calls.length;
    await refused(await ginvite(GINVITE, { ...JSON_ACCEPT, cookie: "" }), 401, "Sign in first, then try again. Nothing was changed.");
    await refused(await ginvite({ ...GINVITE, csrf_token: "" }), 400, "This request could not be read. Nothing was changed.");
    const addressed = without(GINVITE, "intended_user_id");
    await refused(await ginvite({ ...addressed, intended_address: TYPED, csrf_token: "" }), 400, "This request could not be read. Nothing was changed.");
    // The session and form refusals are decided before core.
    assert.equal(calls.length, before);
    reply = () => Response.json({ error: "csrf_failed" }, { status: 403 });
    await refused(await ginvite(GINVITE), 403, "This form is no longer valid. Reload the page and try again. Nothing was changed.");
    assert.equal(calls.length, before + 1);
    // Every code in the closed table ends with the same fixed sentence.
    for (const [status, sentence] of Object.values(mem.REFUSAL_JSON)) {
      assert.ok([400, 401, 403, 404, 409].includes(status), sentence);
      assert.doesNotMatch(sentence, /Nothing was changed/);
    }
  });

  it("Workspace route unknown: a network failure is 503 {outcome: unknown}, never success and never retried", async () => {
    reply = () => {
      throw new TypeError("fetch failed");
    };
    const { body, text } = await closedJson(await ginvite(GINVITE), 503);
    assert.deepEqual(body, { outcome: "unknown" });
    assert.ok(hides(text), "no secret in an unknown answer");
    assert.equal(calls.length, 1);
  });

  it("other actions keep their 303 with the JSON Accept; a Transfer with leave_after=1 still sends core former_role none", async () => {
    reply = () => Response.json({}, { status: 200 });
    const res = await groupRoute.POST(post(`/groups/${G}/members/action`, form({ csrf_token: CSRF, action: "transfer", user_id: ID(101), leave_after: "1" }), JSON_ACCEPT), params(G));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/groups/${G}/members?status=transferred`);
    assert.doesNotMatch(res.headers.get("content-type") ?? "", /json/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${CORE}/internal/v1/ownership/transfer`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, scope: "group", group_id: G, recipient_user_id: ID(101), former_role: "none" });
    // A malformed leave_after is refused before core as the page refusal, not as JSON (transfer never selects JSON).
    const bad = await groupRoute.POST(post(`/groups/${G}/members/action`, form({ csrf_token: CSRF, action: "transfer", user_id: ID(101), leave_after: "0" }), JSON_ACCEPT), params(G));
    assert.equal(bad.status, 400);
    assert.doesNotMatch(bad.headers.get("content-type") ?? "", /json/);
    assert.equal(calls.length, 1);
  });
});

describe("accept route", () => {
  it("forwards the token in the body only and redirects to the Group with the outcome", async () => {
    reply = () => Response.json({ outcome: "joined", group_id: ID(77) }, { status: 200 });
    const res = await acceptRoute.POST(post(`/invitations/${ID(11)}/accept`, form({ csrf_token: CSRF, token: TOKEN })), params(ID(11)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/groups/${ID(77)}?status=joined`);
    assert.ok(!calls[0].url.includes(TOKEN));
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, token: TOKEN });
  });

  it("answers core's single not_found with one fixed page", async () => {
    reply = () => Response.json({ error: "not_found" }, { status: 404 });
    const res = await acceptRoute.POST(post(`/invitations/${ID(11)}/accept`, form({ csrf_token: CSRF, token: TOKEN })), params(ID(11)));
    assert.equal(res.status, 404);
    assert.ok(!(await res.text()).includes(TOKEN));
  });
});
