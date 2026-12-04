// Unit tests for the OS009 Group address invitation additions to lib/membership-client.ts (Plan r3 §4.1, §4.2, S4):
// the strict reading of an address invitation row (recipient_kind "address", no intended_address key, a null intended
// user and a null consumer even when consumed, Group scope only) and the Group invite form reading (exactly one of
// intended_user_id or intended_address). fetch is replaced by a recorder, so nothing leaves the process.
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

const mem = await import("../../lib/membership-client.ts");
const { deriveContext } = await import("../../lib/request-context.ts");
const { cookieName } = await import("../../lib/session.ts");
const { readInviteAnswer } = await import("../../components/membership/invitation-submit.ts");

const CORE = "http://core.internal:8180";
const ORIGIN = "https://org-a.localhost:543";
const SECRET = "S".repeat(43);
const CTX = deriveContext(new Headers({ "x-request-id": "req-address-1" }));
const ENV = { PRODUCT_NAME: "Test Product", PLATFORM_BASE_DOMAIN: "example.test", CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test", CORE_INTERNAL_URL: CORE };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const GROUP = { kind: "group", groupId: ID(77) };
const AINV = {
  id: ID(12),
  scope: "group",
  group_id: ID(77),
  role: "group_member",
  issuer_display_name: "Ada",
  intended_user_id: null,
  expires_at: "2026-10-25T12:00:00Z",
  status: "pending",
  consumed_by: null,
  recipient_kind: "address",
};
const CSRF = "C".repeat(43);
const TOKEN = "T".repeat(43);
const M = { origin: ORIGIN, csrfToken: CSRF };
const UINV = { ...AINV, id: ID(11), intended_user_id: ID(5) };
delete UINV.recipient_kind;
const OINV = { ...UINV, id: ID(10), scope: "organization", group_id: null, role: "org_member", intended_user_id: null, intended_address: "new@example.test" };
// The form reader's getter, as membership-forms.test.mjs builds it (a repeated field is ambiguous).
const getter = (fields) => (name) => {
  const all = new URLSearchParams(fields).getAll(name);
  return all.length > 1 ? Symbol("ambiguous") : all[0];
};

let saved;
let reply;
let calls;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  calls = [];
  reply = () => Response.json({ invitations: [AINV], next: null });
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

describe("Group address invitation rows", () => {
  it("reads an address row without any recipient identity, consumed or not", async () => {
    for (const status of ["pending", "expired", "revoked", "consumed"]) {
      reply = () => Response.json({ invitations: [{ ...AINV, status }], next: null });
      const r = await mem.listInvitations(CTX, SECRET, ORIGIN, GROUP, {});
      assert.equal(r.ok, true, status);
      const i = r.value.invitations[0];
      assert.deepEqual([i.recipientKind, i.intendedAddress, i.intendedUserId, i.consumedBy, i.status], ["address", null, null, null, status]);
    }
  });
  it("treats an address row outside the contract as malformed", async () => {
    const bad = [
      { ...AINV, recipient_kind: "user" },
      { ...AINV, recipient_kind: null },
      { ...AINV, intended_user_id: ID(5) },
      { ...AINV, intended_address: "new@example.test" },
      { ...AINV, consumed_by: ID(5), status: "consumed" },
      { ...AINV, scope: "organization", group_id: null, role: "org_member" },
      { ...AINV, extra: true },
    ];
    for (const row of bad) {
      reply = () => Response.json({ invitations: [row], next: null });
      assert.deepEqual(await mem.listInvitations(CTX, SECRET, ORIGIN, GROUP, {}), { ok: false, error: "malformed" }, JSON.stringify(row));
    }
  });
});

describe("issueInvitation: a Group invitation by address", () => {
  it("posts intended_address in place of intended_user_id and reads the address-kind answer", async () => {
    reply = () => Response.json({ invitation: AINV, token: TOKEN }, { status: 201 });
    const r = await mem.issueInvitation(CTX, SECRET, M, GROUP, { role: "group_member", recipient: { address: "new@example.test" }, expiresInHours: 168 });
    assert.equal(r.ok, true);
    assert.equal(r.value.invitation.recipientKind, "address");
    assert.equal(r.value.token, TOKEN);
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      origin: ORIGIN,
      csrf_token: CSRF,
      scope: "group",
      group_id: ID(77),
      role: "group_member",
      intended_address: "new@example.test",
      expires_in_hours: 168,
    });
  });
  it("refuses an answer whose recipient kind does not match the request", async () => {
    // An address request answered with a user-id row, and a user-id request answered with an address row.
    reply = () => Response.json({ invitation: UINV, token: TOKEN }, { status: 201 });
    assert.deepEqual(await mem.issueInvitation(CTX, SECRET, M, GROUP, { role: "group_member", recipient: { address: "new@example.test" } }), { ok: false, error: "malformed" });
    reply = () => Response.json({ invitation: AINV, token: TOKEN }, { status: 201 });
    assert.deepEqual(await mem.issueInvitation(CTX, SECRET, M, GROUP, { role: "group_member", recipient: { userId: ID(5) } }), { ok: false, error: "malformed" });
    reply = () => Response.json({ invitation: { ...AINV, status: "consumed" }, token: TOKEN }, { status: 201 });
    assert.deepEqual(await mem.issueInvitation(CTX, SECRET, M, GROUP, { role: "group_member", recipient: { address: "new@example.test" } }), { ok: false, error: "malformed" });
  });
});

describe("invitationLink", () => {
  it("opens the enrollment entry for an Organization or address invitation and the member page otherwise, on the POST origin", async () => {
    const issued = async (row, scope, recipient) => {
      reply = () => Response.json({ invitation: row, token: TOKEN }, { status: 201 });
      const r = await mem.issueInvitation(CTX, SECRET, M, scope, { role: row.role, recipient });
      assert.equal(r.ok, true, JSON.stringify(row));
      return r.value;
    };
    const friendly = "https://team.example.test";
    assert.equal(mem.invitationLink(friendly, await issued(AINV, GROUP, { address: "new@example.test" })), `${friendly}/join/invitations/${ID(12)}#${TOKEN}`);
    assert.equal(mem.invitationLink(ORIGIN, await issued(UINV, GROUP, { userId: ID(5) })), `${ORIGIN}/invitations/${ID(11)}#${TOKEN}`);
    assert.equal(mem.invitationLink(ORIGIN, await issued(OINV, { kind: "organization" }, { address: "new@example.test" })), `${ORIGIN}/join/invitations/${ID(10)}#${TOKEN}`);
    // The link never carries the address.
    const link = mem.invitationLink(ORIGIN, await issued(AINV, GROUP, { address: "new@example.test" }));
    assert.ok(!link.includes("new@") && !link.includes("new%40"), link);
  });
});

describe("readMemberAction: the Group invite recipient", () => {
  it("reads an address invitation and keeps the user-id invitation", () => {
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "invite", role: "group_member", intended_address: "new@example.test", expires_in_hours: "168" })), {
      action: "invite",
      role: "group_member",
      recipient: { address: "new@example.test" },
      expiresInHours: 168,
    });
    assert.deepEqual(mem.readMemberAction("group", getter({ action: "invite", role: "group_member", intended_user_id: ID(5), expires_in_hours: "168" })), {
      action: "invite",
      role: "group_member",
      recipient: { userId: ID(5) },
      expiresInHours: 168,
    });
  });
  it("refuses both recipients or neither", () => {
    for (const fields of [
      { action: "invite", role: "group_member", intended_address: "new@example.test", intended_user_id: ID(5), expires_in_hours: "168" },
      { action: "invite", role: "group_member", expires_in_hours: "168" },
    ]) {
      assert.equal(mem.readMemberAction("group", getter(fields)), undefined, JSON.stringify(fields));
    }
  });
});

// OS005 (Plan r5 §5.5): the hydrated Workspace invite form posts the same native body with exactly
// "Accept: application/json" and gets the same decision as one closed no-store JSON object. For an address invitation
// the created link is the direct page's own enrollment link; it never carries the address. The full contract and the
// client module are in membership-invitation-json.test.mjs; these cases pin it for the OS009 address recipient.
describe("OS005 §5.5: the JSON answer of a Workspace address invitation", () => {
  const HOST = new URL(ORIGIN).host;
  const PATH = `/groups/${ID(77)}/members`;
  const FIELDS = { csrf_token: CSRF, action: "invite", role: "group_member", intended_address: "new@example.test", expires_in_hours: "168" };
  const JSON_ACCEPT = { accept: "application/json" };
  const send = (fields, headers = JSON_ACCEPT) =>
    mem.memberActionRoute(
      new Request(`${ORIGIN}${PATH}/action`, {
        method: "POST",
        headers: { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie: `${cookieName("session", "https")}=${SECRET}`, ...headers },
        body: new URLSearchParams(fields).toString(),
      }),
      GROUP,
      PATH,
    );
  const closed = async (res, status, body) => {
    assert.equal(res.status, status);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("location"), null);
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
    const text = await res.text();
    assert.ok(!text.includes("new@example.test") && !text.includes("new%40"), text);
    assert.deepEqual(JSON.parse(text), body);
    return text;
  };
  let profile;
  beforeEach(() => {
    profile = process.env.IDENTITY_COOKIE_PROFILE;
    process.env.IDENTITY_COOKIE_PROFILE = "https";
  });
  afterEach(() => {
    if (profile === undefined) delete process.env.IDENTITY_COOKIE_PROFILE;
    else process.env.IDENTITY_COOKIE_PROFILE = profile;
  });

  it("encodes the created address invitation as the direct page's enrollment link, with the same core body", async () => {
    reply = () => Response.json({ invitation: AINV, token: TOKEN }, { status: 201 });
    const link = `${ORIGIN}/join/invitations/${ID(12)}#${TOKEN}`;
    const text = await closed(await send(FIELDS), 200, { outcome: "created", link, expires_at: AINV.expires_at });
    // The client reads it as created only against the address entry; the member-page entry does not match.
    assert.deepEqual(readInviteAnswer(200, text, ORIGIN, "address"), { outcome: "created", link, expiresAt: AINV.expires_at });
    assert.deepEqual(readInviteAnswer(200, text, ORIGIN, "group"), { outcome: "unknown" });
    // The native submission gets the direct page with the same link once; core received the same body both times.
    const page = await send(FIELDS, {});
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.headers.get("content-type") ?? "", /json/);
    assert.equal((await page.text()).split(link).length - 1, 1);
    assert.equal(calls.length, 2);
    assert.deepEqual(JSON.parse(calls[1].init.body), JSON.parse(calls[0].init.body));
    assert.equal(JSON.parse(calls[0].init.body).intended_address, "new@example.test");
  });

  it("refuses with the closed table (400 and 401 before core, core's 400 and 403) and answers unknown 503", async () => {
    const unreadable = { outcome: "refused", status: 400, message: "This request could not be read. Nothing was changed." };
    await closed(await send({ ...FIELDS, csrf_token: "" }), 400, unreadable);
    await closed(await send({ ...FIELDS, intended_user_id: ID(5) }), 400, unreadable);
    await closed(await send(FIELDS, { ...JSON_ACCEPT, cookie: "" }), 401, { outcome: "refused", status: 401, message: "Sign in first, then try again. Nothing was changed." });
    assert.equal(calls.length, 0);
    reply = () => Response.json({ error: "invalid_request", field: "invalid_address" }, { status: 400 });
    await closed(await send(FIELDS), 400, { outcome: "refused", status: 400, message: `${mem.refusalSentence("invalid_address")} Nothing was changed.` });
    reply = () => Response.json({ error: "forbidden" }, { status: 403 });
    await closed(await send(FIELDS), 403, { outcome: "refused", status: 403, message: "Your role does not permit this change. Nothing was changed." });
    reply = () => Response.json({ error: "membership_unavailable" }, { status: 503 });
    await closed(await send(FIELDS), 503, { outcome: "unknown" });
    // A created answer core sent with the wrong recipient kind may still have committed: unknown, never success.
    reply = () => Response.json({ invitation: UINV, token: TOKEN }, { status: 201 });
    await closed(await send(FIELDS), 503, { outcome: "unknown" });
    assert.equal(calls.length, 4);
  });
});
