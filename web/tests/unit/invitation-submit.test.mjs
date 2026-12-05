// Unit tests for components/membership/invitation-submit.ts (OS005 Plan r5 §5.5, §14.1; N6-K1), ported and reduced from
// the frozen source's personnel-invitation-submit tests. The hydrated invite form sends exactly one same-origin relative
// POST of the native body (Accept: application/json, same-origin credentials, no-store, redirects refused, no referrer)
// with a 15 s limit, and reads at most 2 KiB of answer. A timeout, an abort, a network failure, an oversize or malformed
// body and any shape outside the closed created and refused shapes are unknown; nothing is ever retried. fetch is a
// recorder passed in, so nothing leaves the process. Links, tokens and the CSRF value are secret-bearing: each is
// registered with observe() and only ever checked as a Boolean or a pattern match with a fixed message.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const s = await import("../../components/membership/invitation-submit.ts");

const SECRETS = new Set();
// Registers a secret-bearing value. It is compared only through Booleans and pattern matches with fixed messages.
function observe(value) {
  SECRETS.add(value);
  return value;
}
// True when the text carries none of the registered secrets.
const hides = (text) => [...SECRETS].every((secret) => !text.includes(secret));

const ORIGIN = "https://org-a.localhost:543";
const INV = "0000000b-0000-4000-8000-000000000002";
const TOKEN = observe("T".repeat(43));
const CSRF = observe("C".repeat(43));
const EXPIRES = "2026-11-09T10:00:00Z";
const ACTION = "/organization/members/action";
const GROUP_ACTION = "/groups/00000000-0000-4000-8000-000000000077/members/action";
// Each scope's own recipient entry: an Organization or an address invitation opens enrollment, a Group one the member page.
const LINKS = {
  organization: observe(`${ORIGIN}/join/invitations/${INV}#${TOKEN}`),
  group: observe(`${ORIGIN}/invitations/${INV}#${TOKEN}`),
  address: observe(`${ORIGIN}/join/invitations/${INV}#${TOKEN}`),
};
const LINK = LINKS.organization;
const NATIVE = [
  ["csrf_token", CSRF],
  ["action", "invite"],
  ["role", "org_member"],
  ["intended_address", "new@example.test"],
  ["expires_in_hours", "168"],
];
const native = () => new URLSearchParams(NATIVE);
const created = (link = LINK, expires = EXPIRES) => ({ outcome: "created", link, expires_at: expires });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const isUnknown = (answer) => answer.outcome === "unknown" && Object.keys(answer).length === 1;

// A fetch recorder: every call is recorded and answered by respond().
function recorder(respond) {
  const calls = [];
  const fetcher = async (input, init) => {
    calls.push({ input, init });
    return respond();
  };
  return { calls, fetcher };
}

// A fetch that answers nothing until its signal aborts, then rejects as fetch does.
function hanging() {
  const calls = [];
  const fetcher = (input, init) => {
    calls.push({ input, init });
    return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
  };
  return { calls, fetcher };
}

// A fetch that ignores its signal and answers only when the test releases it.
function deferred() {
  const calls = [];
  let release;
  const fetcher = (input, init) => {
    calls.push({ input, init });
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  return { calls, fetcher, release: (res) => release(res) };
}

describe("invitation submit: one POST with fixed options and bounds (OS005 §5.5, N6-K1)", () => {
  it("fixes the limit at 15 s, the answer bound at 2 KiB and the closed refusal statuses", () => {
    assert.equal(s.INVITE_TIMEOUT_MS, 15_000);
    assert.equal(s.INVITE_ANSWER_MAX_BYTES, 2 * 1024);
    assert.deepEqual([...s.REFUSAL_STATUSES].sort((a, b) => a - b), [400, 401, 403, 404, 409]);
  });

  it("sends exactly one same-origin relative POST of the native body with the fixed options", async () => {
    const { calls, fetcher } = recorder(() => json(200, created()));
    const body = native();
    const answer = await s.submitInvitation(fetcher, ACTION, body, ORIGIN, "organization");
    assert.equal(answer.outcome, "created");
    assert.equal(answer.outcome === "created" && answer.link === LINK, true, "the created link");
    assert.equal(answer.expiresAt, EXPIRES);
    assert.deepEqual(Object.keys(answer).sort(), ["expiresAt", "link", "outcome"]);
    assert.equal(calls.length, 1);
    const { input, init } = calls[0];
    assert.equal(input, ACTION);
    assert.deepEqual(Object.keys(init).sort(), ["body", "cache", "credentials", "headers", "method", "redirect", "referrerPolicy", "signal"]);
    assert.equal(init.method, "POST");
    assert.deepEqual(init.headers, { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" });
    assert.equal(init.body === body.toString(), true, "the native form body");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.signal.aborted, false);
  });

  it("reads a created answer only against the scope's own entry", async () => {
    for (const scope of ["group", "address"]) {
      const { calls, fetcher } = recorder(() => json(200, created(LINKS[scope])));
      const answer = await s.submitInvitation(fetcher, GROUP_ACTION, native(), ORIGIN, scope);
      assert.equal(answer.outcome === "created" && answer.link === LINKS[scope], true, `the ${scope} link`);
      assert.equal(calls.length, 1, scope);
    }
    // The member-page entry is not the enrollment entry, and the other way round.
    assert.equal(isUnknown(s.readInviteAnswer(200, JSON.stringify(created(LINKS.group)), ORIGIN, "address")), true, "a member-page link for an address");
    assert.equal(isUnknown(s.readInviteAnswer(200, JSON.stringify(created(LINKS.address)), ORIGIN, "group")), true, "an enrollment link for a Group");
  });

  it("reads every closed refusal status with a bounded message as refused, once", async () => {
    const message = "This request could not be read. Nothing was changed.";
    for (const status of [400, 401, 403, 404, 409]) {
      const { calls, fetcher } = recorder(() => json(status, { outcome: "refused", status, message }));
      assert.deepEqual(await s.submitInvitation(fetcher, ACTION, native(), ORIGIN, "organization"), { outcome: "refused", status, message });
      assert.equal(calls.length, 1, String(status));
    }
    const longest = "m".repeat(400);
    assert.deepEqual(s.readInviteAnswer(409, JSON.stringify({ outcome: "refused", status: 409, message: longest }), ORIGIN, "organization"), {
      outcome: "refused",
      status: 409,
      message: longest,
    });
  });
});

describe("invitation submit: everything else is unknown and never retried (N6-K1)", () => {
  it("treats any shape outside the closed created and refused shapes as unknown, with one call each", async () => {
    const cases = [
      ["the route's unknown answer", () => json(503, { outcome: "unknown" })],
      ["created with an extra key", () => json(200, { ...created(), extra: 1 })],
      ["created without an expiry", () => json(200, { outcome: "created", link: LINK })],
      ["created on 201", () => json(201, created())],
      ["created on 503", () => json(503, created())],
      ["a foreign origin", () => json(200, created(`https://evil.test/join/invitations/${INV}#${TOKEN}`))],
      ["a longer port", () => json(200, created(`${ORIGIN}0/join/invitations/${INV}#${TOKEN}`))],
      ["another scope's entry", () => json(200, created(LINKS.group))],
      ["an upper-case id", () => json(200, created(`${ORIGIN}/join/invitations/${INV.toUpperCase()}#${TOKEN}`))],
      ["a short token", () => json(200, created(`${ORIGIN}/join/invitations/${INV}#${"T".repeat(42)}`))],
      ["a long token", () => json(200, created(`${ORIGIN}/join/invitations/${INV}#${"T".repeat(44)}`))],
      ["the token in the query", () => json(200, created(`${ORIGIN}/join/invitations/${INV}?t=${TOKEN}`))],
      ["no token", () => json(200, created(`${ORIGIN}/join/invitations/${INV}`))],
      ["a non-string link", () => json(200, created(1))],
      ["an open expiry", () => json(200, created(LINK, "tomorrow"))],
      ["an expiry without a zone", () => json(200, created(LINK, "2026-11-09T10:00:00"))],
      ["refused on 422", () => json(422, { outcome: "refused", status: 422, message: "Nothing was changed." })],
      ["refused on 500", () => json(500, { outcome: "refused", status: 500, message: "Nothing was changed." })],
      ["refused on 503", () => json(503, { outcome: "refused", status: 503, message: "Nothing was changed." })],
      ["refused with another status in the body", () => json(409, { outcome: "refused", status: 403, message: "Nothing was changed." })],
      ["refused with an empty message", () => json(409, { outcome: "refused", status: 409, message: "" })],
      ["refused with a message over 400", () => json(409, { outcome: "refused", status: 409, message: "m".repeat(401) })],
      ["refused with a non-string message", () => json(409, { outcome: "refused", status: 409, message: 1 })],
      ["refused with an extra key", () => json(409, { outcome: "refused", status: 409, message: "Nothing was changed.", reason: "x" })],
      ["refused without a message", () => json(409, { outcome: "refused", status: 409 })],
      ["an outcome outside the set", () => json(200, { outcome: "maybe" })],
      ["an array", () => json(200, [created()])],
      ["null", () => json(200, null)],
    ];
    for (const [label, respond] of cases) {
      const { calls, fetcher } = recorder(respond);
      assert.equal(isUnknown(await s.submitInvitation(fetcher, ACTION, native(), ORIGIN, "organization")), true, label);
      assert.equal(calls.length, 1, `one attempt: ${label}`);
    }
  });

  it("answers unknown for a malformed, empty or non-UTF-8 body and for the form layer's HTML page", async () => {
    const cases = [
      ["an unterminated object", () => new Response("{", { status: 200 })],
      ["created then trailing text", () => new Response(`${JSON.stringify(created())}x`, { status: 200 })],
      ["an HTML page", () => new Response("<html>", { status: 200 })],
      ["the form layer's HTML refusal", () => new Response("<html><p>Nothing was changed.</p></html>", { status: 400, headers: { "content-type": "text/html" } })],
      ["an empty body", () => new Response("", { status: 200 })],
      ["no body", () => new Response(null, { status: 200 })],
      ["invalid UTF-8", () => new Response(new Uint8Array([0xff, 0xfe]), { status: 200, headers: { "content-type": "application/json" } })],
    ];
    for (const [label, respond] of cases) {
      const { calls, fetcher } = recorder(respond);
      assert.equal(isUnknown(await s.submitInvitation(fetcher, ACTION, native(), ORIGIN, "organization")), true, label);
      assert.equal(calls.length, 1, `one attempt: ${label}`);
    }
  });

  it("reads at most 2 KiB of answer and stops reading an endless body early", async () => {
    const text = JSON.stringify(created());
    // JSON allows leading white space, so a created answer can be padded to exactly the bound and one byte over it.
    const atBound = " ".repeat(s.INVITE_ANSWER_MAX_BYTES - new TextEncoder().encode(text).length) + text;
    assert.equal(new TextEncoder().encode(atBound).length, s.INVITE_ANSWER_MAX_BYTES);
    const fits = await s.submitInvitation(recorder(() => new Response(atBound, { status: 200 })).fetcher, ACTION, native(), ORIGIN, "organization");
    assert.equal(fits.outcome === "created" && fits.link === LINK, true, "an answer of exactly 2 KiB is read");
    for (const [label, body] of [
      ["one byte over", ` ${atBound}`],
      ["3,000 bytes", "x".repeat(3000)],
    ]) {
      const { calls, fetcher } = recorder(() => new Response(body, { status: 200 }));
      assert.equal(isUnknown(await s.submitInvitation(fetcher, ACTION, native(), ORIGIN, "organization")), true, label);
      assert.equal(calls.length, 1, label);
    }
    // A created answer split across chunks is assembled.
    const bytes = new TextEncoder().encode(text);
    const split = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, 10));
        c.enqueue(bytes.slice(10));
        c.close();
      },
    });
    const joined = await s.submitInvitation(recorder(() => new Response(split, { status: 200 })).fetcher, ACTION, native(), ORIGIN, "organization");
    assert.equal(joined.outcome === "created" && joined.link === LINK, true, "a chunked created answer");
    // An endless body is cut off just past the bound: unknown, not a hang.
    let pulls = 0;
    let cancelled = false;
    const endless = new ReadableStream({
      pull(c) {
        pulls += 1;
        c.enqueue(new Uint8Array(1024).fill(0x20));
      },
      cancel() {
        cancelled = true;
      },
    });
    const { calls, fetcher } = recorder(() => new Response(endless, { status: 200 }));
    assert.equal(isUnknown(await s.submitInvitation(fetcher, ACTION, native(), ORIGIN, "organization")), true, "an endless body");
    assert.equal(pulls <= 5, true, "reading stopped early");
    assert.equal(cancelled, true, "the body was cancelled");
    assert.equal(calls.length, 1);
  });

  it("abandons the wait at the 15 s default limit, and an answer after the limit is still unknown", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const hang = hanging();
    const pending = s.submitInvitation(hang.fetcher, ACTION, native(), ORIGIN, "organization");
    assert.equal(hang.calls.length, 1);
    t.mock.timers.tick(s.INVITE_TIMEOUT_MS - 1);
    assert.equal(hang.calls[0].init.signal.aborted, false, "still waiting just before the limit");
    t.mock.timers.tick(1);
    assert.equal(hang.calls[0].init.signal.aborted, true, "abandoned at the limit");
    assert.equal(isUnknown(await pending), true, "a timeout is unknown");
    assert.equal(hang.calls.length, 1, "no retry after a timeout");
    // A fetch that ignores the abort and answers created after the limit is still unknown.
    const late = deferred();
    const lateAnswer = s.submitInvitation(late.fetcher, ACTION, native(), ORIGIN, "organization");
    t.mock.timers.tick(s.INVITE_TIMEOUT_MS);
    late.release(json(200, created()));
    assert.equal(isUnknown(await lateAnswer), true, "a created answer after the limit");
    assert.equal(late.calls.length, 1);
  });

  it("honours a shorter limit passed by the caller", async () => {
    const hang = hanging();
    assert.equal(isUnknown(await s.submitInvitation(hang.fetcher, ACTION, native(), ORIGIN, "organization", 5)), true, "a timeout is unknown");
    assert.equal(hang.calls.length, 1);
  });

  it("sends nothing after an exit, and an exit during the wait is unknown even for a created answer", async () => {
    const gone = new AbortController();
    gone.abort();
    const before = recorder(() => json(200, created()));
    assert.equal(isUnknown(await s.submitInvitation(before.fetcher, ACTION, native(), ORIGIN, "organization", undefined, gone.signal)), true, "an exit before sending");
    assert.equal(before.calls.length, 0, "nothing was sent");
    const exit = new AbortController();
    const hang = hanging();
    const pending = s.submitInvitation(hang.fetcher, ACTION, native(), ORIGIN, "organization", 60_000, exit.signal);
    exit.abort();
    assert.equal(isUnknown(await pending), true, "an exit during the wait");
    assert.equal(hang.calls.length, 1);
    const leave = new AbortController();
    const late = deferred();
    const lateAnswer = s.submitInvitation(late.fetcher, ACTION, native(), ORIGIN, "organization", 60_000, leave.signal);
    leave.abort();
    late.release(json(200, created()));
    assert.equal(isUnknown(await lateAnswer), true, "a created answer after an exit");
    assert.equal(late.calls.length, 1);
  });

  it("answers unknown for a network failure, a refused redirect or an aborted fetch, without retrying", async () => {
    for (const [label, error] of [
      ["a network failure", new TypeError("fetch failed")],
      ["a refused redirect", new TypeError("redirect")],
      ["an aborted fetch", new DOMException("aborted", "AbortError")],
    ]) {
      const { calls, fetcher } = recorder(() => {
        throw error;
      });
      assert.equal(isUnknown(await s.submitInvitation(fetcher, ACTION, native(), ORIGIN, "organization")), true, label);
      assert.equal(calls.length, 1, `one attempt: ${label}`);
    }
  });

  it("sends nothing to a foreign or non-relative action", async () => {
    for (const action of [`https://evil.test${ACTION}`, `//evil.test${ACTION}`, ACTION.slice(1), ""]) {
      const { calls, fetcher } = recorder(() => json(200, created()));
      assert.equal(isUnknown(await s.submitInvitation(fetcher, action, native(), ORIGIN, "organization")), true, action);
      assert.equal(calls.length, 0, action);
    }
  });
});

describe("invitation submit: the drawn link and expiry (N6-K1)", () => {
  it("draws the link masked: everything before the fragment, then a fixed mask", () => {
    const [head, mask] = s.maskedParts(LINK);
    assert.equal(head === `${ORIGIN}/join/invitations/${INV}`, true, "the head");
    assert.equal(mask, "#••••••••");
    assert.equal(s.maskedLink(LINK) === `${head}${mask}`, true, "the masked link");
    assert.equal(hides(s.maskedLink(LINK)), true, "the masked link carries no secret");
    assert.deepEqual(s.maskedParts(`${ORIGIN}/join/invitations/${INV}`), [`${ORIGIN}/join/invitations/${INV}`, ""]);
  });

  it("shows the expiry in UTC only when no zone is given, and an unreadable instant as given", () => {
    assert.equal(s.expiresDisplay(EXPIRES, null), "9 Nov 2026, 10:00 UTC");
    assert.equal(s.expiresDisplay(EXPIRES, "UTC"), "9 Nov 2026, 10:00 UTC");
    assert.equal(s.expiresDisplay("tomorrow", null), "tomorrow");
  });
});
