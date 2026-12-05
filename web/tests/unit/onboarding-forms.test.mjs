// Unit tests for the onboarding form helpers of lib/onboarding-client.ts and the three onboarding form routes (G018
// Plan r5 §1.4, §1.6): the profile form budget pinned from the exported maxima, a max-field all-astral submission
// (accepted and forwarded intact) and a PROFILE_FORM_BYTES + 1 submission (400, nothing forwarded), the closed field-code
// messages, and each route's closed outcomes (redirects with closed codes, honest conflict and unknown-state pages that
// never claim success), and (G018 M1) the inline slug_taken redirect, the advisory GET /groups/address-check route and
// the client hint logic with its stale-answer guards. fetch is replaced by a recorder, so nothing leaves the process. Resolve hooks map the lib
// modules' extensionless sibling imports and the routes' "@/lib/" alias to the .ts sources.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import ts from "typescript";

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
  // G018 M1: the advisory client component (TSX) is transpiled with the project's TypeScript to test its hint logic.
  load(url, context, nextLoad) {
    if (/\/components\/onboarding\/address-check\.tsx$/.test(url)) {
      const out = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const onb = await import("../../lib/onboarding-client.ts");
const { cookieName } = await import("../../lib/session.ts");
const createRoute = await import("../../app/groups/create/route.ts");
const checkRoute = await import("../../app/groups/address-check/route.ts");
const advisory = await import("../../components/onboarding/address-check.tsx");
const completeRoute = await import("../../app/groups/[id]/onboarding/complete/route.ts");
const replaceRoute = await import("../../app/groups/[id]/onboarding/replace/route.ts");
const updateRoute = await import("../../app/business-profiles/[id]/update/route.ts");

const CORE = "http://core.internal:8180";
const HOST = "org-a.localhost:543";
const ORIGIN = `https://${HOST}`;
const SECRET = "S".repeat(43);
const CSRF = "C".repeat(43);
const ENV = {
  APP_ENV: "test",
  IDENTITY_COOKIE_PROFILE: "https",
  PRODUCT_NAME: "Test Product",
  PLATFORM_BASE_DOMAIN: "example.test",
  CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test",
  CORE_INTERNAL_URL: CORE,
};
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// G060 (Plan r0 §4.2): the caller's own Group-owner hints, as core answers its creator. OS009 (Plan r3 §4.1): with the
// two invite hints (the owner's own address authority).
const GROUP = {
  id: ID(1),
  name: "Field <Team>",
  slug: "field-team",
  business_profile_id: null,
  complete: false,
  self_role: "group_owner",
  can_manage: true,
  management_source: "group_role",
  can_invite_organization_members: false,
  can_invite_by_address: true,
};
const DONE = { ...GROUP, business_profile_id: ID(9), complete: true };
const ASTRAL = "\u{1F600}";

let saved;
let calls;
let replies;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  calls = [];
  replies = [];
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), init });
    const next = replies.shift();
    return next === undefined ? Response.json({ error: "onboarding_unavailable" }, { status: 503 }) : next();
  });
});

afterEach(() => {
  mock.restoreAll();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function post(path, body, headers = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      host: HOST,
      origin: ORIGIN,
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${cookieName("session", "https")}=${SECRET}`,
      ...headers,
    },
    body,
  });
}

const params = (id) => ({ params: Promise.resolve({ id }) });
const form = (fields) => new URLSearchParams(fields).toString();
const MAX_ASTRAL = Object.fromEntries(onb.PROFILE_FIELDS.map((name) => [name, ASTRAL.repeat(onb.PROFILE_MAXIMA[name])]));

describe("profile form budget", () => {
  it("is derived from the exported maxima and covers every accepted value", () => {
    const total = onb.PROFILE_FIELDS.reduce((sum, name) => sum + onb.PROFILE_MAXIMA[name], 0);
    assert.equal(total, 6_813);
    assert.equal(total * onb.FORM_BYTES_PER_CODE_POINT + onb.FORM_OVERHEAD_BYTES, 82_780);
    assert.ok(total * onb.FORM_BYTES_PER_CODE_POINT + onb.FORM_OVERHEAD_BYTES < onb.PROFILE_FORM_BYTES);
    assert.equal(onb.PROFILE_FORM_BYTES, 96 * 1024);
    // An astral code point costs exactly the per-code-point maximum in the form encoding.
    assert.equal(new URLSearchParams({ a: ASTRAL }).toString().length - 2, onb.FORM_BYTES_PER_CODE_POINT);
  });
  it("accepts a max-field all-astral submission and forwards it intact", async () => {
    const body = form({ csrf_token: CSRF, ...MAX_ASTRAL });
    assert.ok(Buffer.byteLength(body) > 16 * 1024 && Buffer.byteLength(body) <= onb.PROFILE_FORM_BYTES);
    replies.push(() => Response.json({ business_profile: { id: ID(9), ...MAX_ASTRAL } }));
    const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update`, body), params(ID(9)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/business-profiles/${ID(9)}?status=updated`);
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].init.body), { origin: ORIGIN, csrf_token: CSRF, profile: MAX_ASTRAL });

    calls = [];
    replies.push(() => Response.json({ group: DONE }));
    const res2 = await completeRoute.POST(post(`/groups/${ID(1)}/onboarding/complete`, form({ csrf_token: CSRF, mode: "new", ...MAX_ASTRAL })), params(ID(1)));
    assert.equal(res2.status, 303);
    assert.equal(res2.headers.get("location"), `/groups/${ID(1)}?status=completed`);
    assert.deepEqual(JSON.parse(calls[0].init.body), { origin: ORIGIN, csrf_token: CSRF, mode: "new", profile: MAX_ASTRAL });
  });
  it("refuses a PROFILE_FORM_BYTES + 1 submission with 400 and forwards nothing", async () => {
    const prefix = `csrf_token=${CSRF}&display_name=`;
    const body = prefix + "x".repeat(onb.PROFILE_FORM_BYTES + 1 - prefix.length);
    assert.equal(Buffer.byteLength(body), onb.PROFILE_FORM_BYTES + 1);
    const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update`, body), params(ID(9)));
    assert.equal(res.status, 400);
    const res2 = await completeRoute.POST(post(`/groups/${ID(1)}/onboarding/complete`, `mode=new&${body}`), params(ID(1)));
    assert.equal(res2.status, 400);
    assert.equal(calls.length, 0);
  });
  it("keeps the 16 KiB default for the Group create form", async () => {
    const res = await createRoute.POST(post("/groups/create", `csrf_token=${CSRF}&name=${"x".repeat(16 * 1024)}`));
    assert.equal(res.status, 400);
    assert.equal(calls.length, 0);
  });
});

describe("form helpers", () => {
  it("reads the five profile fields: CRLF undone in the description, empty optional fields null, repeats refused", () => {
    const fields = new URLSearchParams({ display_name: "Acme", legal_name: "", description: "a\r\nb\r\n", industry: "Tools" });
    const get = (name) => (fields.getAll(name).length > 1 ? Symbol("ambiguous") : (fields.get(name) ?? undefined));
    assert.deepEqual(onb.readProfileInput(get), { display_name: "Acme", legal_name: null, description: "a\nb\n", industry: "Tools", website: null });
    fields.append("website", "https://a.example");
    fields.append("website", "https://b.example");
    assert.equal(onb.readProfileInput(get), undefined);
    assert.deepEqual(onb.readProfileInput(() => undefined), { display_name: "", legal_name: null, description: null, industry: null, website: null });
  });
  it("maps exactly the closed field codes to their field and message", () => {
    for (const [code, fieldName] of [
      ["invalid_name", "name"],
      ["invalid_slug", "slug"],
      ["slug_reserved", "slug"],
      ["slug_taken", "slug"],
      ["invalid_display_name", "display_name"],
      ["invalid_legal_name", "legal_name"],
      ["invalid_description", "description"],
      ["invalid_industry", "industry"],
      ["invalid_website", "website"],
    ]) {
      assert.equal(onb.fieldError(code)?.field, fieldName, code);
      assert.equal(typeof onb.fieldError(code)?.message, "string");
    }
    for (const code of ["__proto__", "constructor", "toString", "slug", "", undefined, 1, "<b>"]) assert.equal(onb.fieldError(code), undefined);
    assert.equal(onb.fieldErrorId("website"), "website-error");
  });
});

describe("Group create route", () => {
  it("creates and continues to onboarding, sending the name and the slug", async () => {
    replies.push(() => Response.json({ group: GROUP }, { status: 201 }));
    const res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "Field <Team>", slug: "field-team" })));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/groups/${ID(1)}/onboarding`);
    assert.deepEqual(JSON.parse(calls[0].init.body), { origin: ORIGIN, csrf_token: CSRF, name: "Field <Team>", slug: "field-team" });
  });
  it("returns a refused name or address as its closed code, never the refused address", async () => {
    replies.push(() => Response.json({ error: "invalid_request", field: "invalid_name" }, { status: 400 }));
    let res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "x", slug: "ok" })));
    assert.equal(res.headers.get("location"), "/groups/new?error=invalid_name");
    replies.push(() => Response.json({ error: "invalid_request", field: "slug_reserved" }, { status: 400 }));
    res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "Ops & Co", slug: "admin" })));
    assert.equal(res.headers.get("location"), "/groups/new?error=slug_reserved&name=Ops%20%26%20Co");
    replies.push(() => Response.json({ error: "invalid_request", field: "unknown_code" }, { status: 400 }));
    res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "Ops", slug: "ops" })));
    assert.equal(res.status, 400);
  });
  it("returns core's definitive conflict to the form as slug_taken (PRG), echoing only a grammar-valid address", async () => {
    // G018 M1 (D3): one core call, no re-read here (the create page makes the fresh authorized holder read).
    for (const [slug, location] of [
      ["field-team", "/groups/new?error=slug_taken&name=Ops%20%26%20Co&slug=field-team"],
      ["", "/groups/new?error=slug_taken&name=Ops%20%26%20Co"],
      ["Not A Slug", "/groups/new?error=slug_taken&name=Ops%20%26%20Co"],
    ]) {
      calls = [];
      replies.push(() => Response.json({ error: "conflict", field: "slug" }, { status: 409 }));
      const res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "Ops & Co", slug })));
      assert.equal(res.status, 303, slug);
      assert.equal(res.headers.get("location"), location);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(calls.length, 1);
    }
    // A conflict for an over-long name keeps no name (the form re-checks a name with core only when it may be valid).
    replies.push(() => Response.json({ error: "conflict", field: "slug" }, { status: 409 }));
    const res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "n".repeat(onb.MAX_NAME + 1), slug: "ops" })));
    assert.equal(res.headers.get("location"), "/groups/new?error=slug_taken&slug=ops");
    // slug_taken is web-local: core sending it as a field code is not a known refusal.
    replies.push(() => Response.json({ error: "invalid_request", field: "slug_taken" }, { status: 400 }));
    const forged = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "Ops", slug: "ops" })));
    assert.equal(forged.status, 400);
  });
  it("keeps the inline conflict copy honest and the advisory copy free of availability claims", () => {
    assert.equal(onb.fieldError("slug_taken")?.field, "slug");
    assert.match(onb.fieldError("slug_taken").message, /already in use/);
    assert.equal(onb.CREATE_CONFLICT.summary, "Nothing was created by this request.");
    for (const text of [onb.fieldError("slug_taken").message, ...Object.values(onb.CREATE_CONFLICT), ...Object.values(onb.ADDRESS_ADVISORY)]) {
      assert.doesNotMatch(text, /was created\.|successfully|recovered|availab/i, text);
    }
    assert.deepEqual(Object.keys(onb.ADDRESS_ADVISORY).sort(), ["in_use", "invalid", "not_seen"]);
    assert.equal(onb.ADDRESS_ADVISORY.invalid, onb.fieldError("invalid_slug").message);
  });
  it("shows the unknown-state page when the outcome may have committed, without retrying", async () => {
    for (const reply of [
      () => Response.json({ error: "onboarding_unavailable" }, { status: 503 }),
      () => new Response("{", { status: 201 }),
      () => {
        throw new TypeError("fetch failed");
      },
    ]) {
      calls = [];
      replies.push(reply);
      const res = await createRoute.POST(post("/groups/create", form({ csrf_token: CSRF, name: "Ops", slug: "ops" })));
      assert.equal(res.status, 503);
      assert.match(await res.text(), /may or may not have completed/);
      assert.equal(calls.length, 1);
    }
  });
  it("refuses a request without a CSRF field, with a repeated field or without a session before calling core", async () => {
    for (const [body, headers, status] of [
      [form({ name: "Ops" }), {}, 400],
      ["csrf_token=a&csrf_token=b&name=Ops", {}, 400],
      [`csrf_token=${CSRF}&name=Ops&name=Two`, {}, 400],
      [form({ csrf_token: CSRF, name: "Ops" }), { cookie: "" }, 401],
      [form({ csrf_token: CSRF, name: "Ops" }), { origin: "https://evil.example" }, 403],
      [form({ csrf_token: CSRF, name: "Ops" }), { "content-type": "application/json" }, 415],
    ]) {
      const res = await createRoute.POST(post("/groups/create", body, headers));
      assert.equal(res.status, status, body);
    }
    assert.equal(calls.length, 0);
    assert.equal(createRoute.GET().status, 405);
    assert.equal(createRoute.GET().headers.get("allow"), "POST");
  });
});

// G018 M1 (D2): the advisory address check route and the client hint logic.
function get(path, headers = {}) {
  return new Request(`${ORIGIN}${path}`, { headers: { host: HOST, cookie: `${cookieName("session", "https")}=${SECRET}`, ...headers } });
}
const SESSION = {
  user_id: ID(5),
  display_name: null,
  mfa_assurance: "unknown",
  auth_time: "2026-10-17T10:00:00Z",
  expires_at: "2026-10-18T10:00:00Z",
  csrf_token: CSRF,
  membership: "member",
};

describe("address check route", () => {
  it("answers exactly {state, slug}: in_use for a readable holder, not_seen for none, from one exact-slug lookup", async () => {
    for (const [groups, state] of [
      [[GROUP], "in_use"],
      [[], "not_seen"],
    ]) {
      calls = [];
      replies.push(() => Response.json({ groups, next: null }));
      const res = await checkRoute.GET(get("/groups/address-check?slug=field-team"));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { state, slug: "field-team" });
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.equal(res.headers.get("access-control-allow-origin"), null);
      assert.equal(calls.length, 1);
      assert.match(calls[0].url, /\/internal\/v1\/groups\?origin=[^&]+&limit=1&slug=field-team$/);
      assert.equal(calls[0].init.headers.Authorization, `Session ${SECRET}`);
      assert.match(calls[0].init.headers["X-Request-Id"], /^[0-9a-f]{32}$/);
    }
  });
  it("answers invalid without a Group lookup once core confirms the session; a non-member is refused", async () => {
    replies.push(() => Response.json(SESSION));
    let res = await checkRoute.GET(get("/groups/address-check?slug=Not_A_Slug"));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { state: "invalid", slug: "Not_A_Slug" });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/internal\/v1\/auth\/session\?origin=/);
    replies.push(() => Response.json({ ...SESSION, membership: "none" }));
    res = await checkRoute.GET(get("/groups/address-check?slug=-x"));
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: "not_available" });
  });
  it("refuses no cookie, a missing, empty, over-long, repeated or extra parameter and other methods before calling core", async () => {
    for (const [path, headers, status] of [
      ["/groups/address-check?slug=ops", { cookie: "" }, 401],
      ["/groups/address-check?slug=ops", { host: "bad host" }, 401],
      ["/groups/address-check", {}, 400],
      ["/groups/address-check?slug=", {}, 400],
      [`/groups/address-check?slug=${"a".repeat(onb.MAX_SLUG + 1)}`, {}, 400],
      ["/groups/address-check?slug=ops&slug=dev", {}, 400],
      ["/groups/address-check?slug=ops&limit=5", {}, 400],
      ["/groups/address-check?name=ops", {}, 400],
    ]) {
      const res = await checkRoute.GET(get(path, headers));
      assert.equal(res.status, status, path);
      assert.equal(Object.keys(await res.json()).join(), "error", path);
    }
    assert.equal(calls.length, 0);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const res = checkRoute[method]();
      assert.equal(res.status, 405);
      assert.equal(res.headers.get("allow"), "GET");
    }
  });
  it("maps a stale or foreign session to 401 and an upstream failure to 503, never not_seen", async () => {
    for (const [reply, status, error] of [
      [() => Response.json({ error: "unauthenticated" }, { status: 401 }), 401, "unauthenticated"],
      [() => Response.json({ error: "not_available" }, { status: 403 }), 403, "not_available"],
      [() => Response.json({ error: "onboarding_unavailable" }, { status: 503 }), 503, "unavailable"],
      [() => Response.json({ groups: [{ ...GROUP, slug: "other" }], next: null }), 503, "unavailable"],
      [() => new Response("{", { status: 200 }), 503, "unavailable"],
      [
        () => {
          throw new TypeError("fetch failed");
        },
        503,
        "unavailable",
      ],
    ]) {
      replies.push(reply);
      const res = await checkRoute.GET(get("/groups/address-check?slug=field-team"));
      assert.equal(res.status, status);
      const body = await res.json();
      assert.deepEqual(body, { error }, JSON.stringify(body));
    }
    // A stale session on the invalid path is 401 too.
    replies.push(() => Response.json({ error: "unauthenticated" }, { status: 401 }));
    const res = await checkRoute.GET(get("/groups/address-check?slug=Bad"));
    assert.equal(res.status, 401);
  });
});

describe("address advisory hint logic", () => {
  const answer = (body, init = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
  // A fetcher whose answers the test releases by hand (it ignores aborts, like a slow server).
  function manual() {
    const pending = [];
    const fetcher = (url, init) => new Promise((resolve) => pending.push({ url, init, resolve }));
    return { pending, fetcher };
  }

  it("drops a stale answer after an edit and a newer check, and applies only the exact current answer", async () => {
    const shown = [];
    let field = "first-slug";
    const { pending, fetcher } = manual();
    const checker = advisory.addressChecker((s) => shown.push(s), { maxSlug: 63, current: () => field, fetcher });
    const first = checker.check("first-slug");
    // The person edits the field and leaves it again before the first answer arrives.
    field = "second-slug";
    checker.edited();
    const second = checker.check("second-slug");
    assert.equal(pending.length, 2);
    assert.equal(pending[0].init.signal.aborted, true, "the edit aborts the request in flight");
    // The stale first answer arrives anyway: dropped (its generation is old).
    pending[0].resolve(answer({ state: "in_use", slug: "first-slug" }));
    await first;
    assert.ok(!shown.includes("in_use"), "stale in_use never shown");
    pending[1].resolve(answer({ state: "not_seen", slug: "second-slug" }));
    await second;
    assert.equal(shown.at(-1), "not_seen");
    assert.equal(pending[1].url, "/groups/address-check?slug=second-slug");
    assert.equal(pending[1].init.method, "GET");
    assert.equal(pending[1].init.cache, "no-store");
    assert.equal(pending[1].init.credentials, "same-origin");
    assert.equal(pending[1].init.redirect, "error");
    // Leaving the field again without an edit asks nothing; an edit clears the hint.
    await checker.check("second-slug");
    assert.equal(pending.length, 2);
    checker.edited();
    assert.equal(shown.at(-1), undefined);
  });
  it("applies an answer only when it echoes the exact value the field still holds", async () => {
    const shown = [];
    let field = "ops";
    const { pending, fetcher } = manual();
    const checker = advisory.addressChecker((s) => shown.push(s), { maxSlug: 63, current: () => field, fetcher });
    let run = checker.check("ops");
    pending[0].resolve(answer({ state: "in_use", slug: "dev" }));
    await run;
    assert.equal(shown.at(-1), undefined, "a foreign echo is dropped");
    // The value changed without an input event (e.g. autofill): the answer for the old value is dropped.
    run = checker.check("ops ");
    field = "ops";
    pending[1].resolve(answer({ state: "not_seen", slug: "ops " }));
    await run;
    assert.equal(shown.at(-1), undefined, "the field no longer holds the asked value");
    assert.equal(pending[1].url, "/groups/address-check?slug=ops%20", "the exact, untrimmed value is asked about");
  });
  it("clears the hint on a refusal, an unexpected shape, an oversized answer or a timeout; over-long values ask nothing", async () => {
    for (const res of [
      answer({ error: "unauthenticated" }, { status: 401 }),
      answer({ state: "available", slug: "ops" }),
      answer({ state: "in_use", slug: "ops", name: "x" }),
      answer(["in_use"]),
      answer("{"),
      answer({ state: "in_use", slug: "ops" }, { headers: { "content-type": "text/html" } }),
      answer(`{"state":"in_use","slug":"ops"}${" ".repeat(advisory.ADDRESS_CHECK_MAX_BYTES)}`),
    ]) {
      const shown = [];
      const checker = advisory.addressChecker((s) => shown.push(s), { maxSlug: 63, current: () => "ops", fetcher: async () => res });
      await checker.check("ops");
      assert.ok(shown.length >= 1 && shown.every((s) => s === undefined), JSON.stringify(shown));
    }
    const shown = [];
    let aborted = false;
    const hanging = (url, init) =>
      new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        }),
      );
    let checker = advisory.addressChecker((s) => shown.push(s), { maxSlug: 63, current: () => "ops", fetcher: hanging, timeoutMs: 20 });
    await checker.check("ops");
    assert.ok(aborted, "the request has a finite lifetime");
    assert.ok(shown.length >= 1 && shown.every((s) => s === undefined), JSON.stringify(shown));
    let asked = 0;
    const long = "a".repeat(64);
    const out = [];
    checker = advisory.addressChecker((s) => out.push(s), { maxSlug: 63, current: () => long, fetcher: async () => {
        asked += 1;
        return answer({});
      },
    });
    await checker.check(long);
    await checker.check("");
    assert.equal(asked, 0);
    assert.deepEqual(out, [undefined, "invalid", undefined]);
  });
});

describe("completion and update routes", () => {
  it("selects an existing profile, and shows the current state on conflict", async () => {
    replies.push(() => Response.json({ error: "conflict", field: "association_exists" }, { status: 409 }));
    const res = await completeRoute.POST(post(`/groups/${ID(1)}/onboarding/complete`, form({ csrf_token: CSRF, mode: "existing", business_profile_id: ID(9) })), params(ID(1)));
    assert.equal(res.headers.get("location"), `/groups/${ID(1)}?status=already_complete`);
    assert.deepEqual(JSON.parse(calls[0].init.body), { origin: ORIGIN, csrf_token: CSRF, mode: "existing", business_profile_id: ID(9) });
  });
  it("refuses a malformed choice or id before calling core", async () => {
    for (const [id, body, status] of [
      [ID(1), form({ csrf_token: CSRF, mode: "existing", business_profile_id: "x" }), 400],
      [ID(1), form({ csrf_token: CSRF, mode: "other" }), 400],
      [ID(1), form({ csrf_token: CSRF }), 400],
      [ID(1), form({ csrf_token: CSRF, mode: "new", display_name: "A", business_profile_id: ID(9) }), 400],
      ["not-a-uuid", form({ csrf_token: CSRF, mode: "existing", business_profile_id: ID(9) }), 404],
    ]) {
      const res = await completeRoute.POST(post(`/groups/${id}/onboarding/complete`, body), params(id));
      assert.equal(res.status, status, body);
    }
    assert.equal(calls.length, 0);
  });
  it("returns a refused profile field as its closed code and maps other outcomes to fixed pages", async () => {
    replies.push(() => Response.json({ error: "invalid_request", field: "invalid_website" }, { status: 400 }));
    let res = await completeRoute.POST(post(`/groups/${ID(1)}/onboarding/complete`, form({ csrf_token: CSRF, mode: "new", display_name: "A", website: "ftp://x" })), params(ID(1)));
    assert.equal(res.headers.get("location"), `/groups/${ID(1)}/onboarding?error=invalid_website`);
    replies.push(() => Response.json({ error: "invalid_request", field: "invalid_display_name" }, { status: 400 }));
    res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update`, form({ csrf_token: CSRF, display_name: "" })), params(ID(9)));
    assert.equal(res.headers.get("location"), `/business-profiles/${ID(9)}?error=invalid_display_name`);
    replies.push(() => Response.json({ error: "forbidden" }, { status: 403 }));
    res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update`, form({ csrf_token: CSRF, display_name: "A" })), params(ID(9)));
    assert.equal(res.status, 403);
    assert.match(await res.text(), /Not permitted.*Nothing was changed/s);
    replies.push(() => Response.json({ error: "onboarding_unavailable" }, { status: 503 }));
    res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update`, form({ csrf_token: CSRF, display_name: "A" })), params(ID(9)));
    assert.equal(res.status, 503);
    assert.match(await res.text(), /may or may not have been saved/);
    replies.push(() => Response.json({ error: "not_found" }, { status: 404 }));
    res = await completeRoute.POST(post(`/groups/${ID(1)}/onboarding/complete`, form({ csrf_token: CSRF, mode: "existing", business_profile_id: ID(9) })), params(ID(1)));
    assert.equal(res.status, 404);
  });
  // OS005 (lane L5): the picker's Settings carrier on the completion action survives only the recoverable field-error
  // return, and only after core answers this caller's read of exactly that Group (a separate lookup ID).
  it("keeps a confirmed Settings carrier only on the field-error return to the picker", async () => {
    const W = ID(1);
    const NEW = form({ csrf_token: CSRF, mode: "new", display_name: "A", website: "ftp://x" });
    const plain = `/groups/${W}/onboarding?error=invalid_website`;
    const fieldRefusal = () => Response.json({ error: "invalid_request", field: "invalid_website" }, { status: 400 });
    const INBOUND = { "x-request-id": "req-completion-1", traceparent: `00-${"e".repeat(32)}-${"f".repeat(16)}-01` };
    // Confirmed: the carrier is appended; the lookup has its own fresh ID, the same trace and every other header.
    for (const query of [`workspace=${W}`, `workspace=${W}&pane=workspace`]) {
      calls = [];
      replies = [fieldRefusal, () => Response.json({ group: GROUP })];
      const res = await completeRoute.POST(post(`/groups/${W}/onboarding/complete?${query}`, NEW, INBOUND), params(W));
      assert.equal(res.status, 303, query);
      assert.equal(res.headers.get("location"), `${plain}&workspace=${W}`, query);
      assert.equal(calls.length, 2, query);
      assert.equal(calls[0].init.method, "POST", query);
      assert.equal(calls[1].url, `${CORE}/internal/v1/groups/${W}?origin=${encodeURIComponent(ORIGIN)}`, query);
      assert.equal(calls[1].init.method, "GET", query);
      const [completion, lookup] = calls.map((c) => new Headers(c.init.headers));
      assert.equal(completion.get("x-request-id"), "req-completion-1", query);
      assert.match(lookup.get("x-request-id") ?? "", /^[0-9a-f]{32}$/, query);
      assert.notEqual(lookup.get("x-request-id"), completion.get("x-request-id"), query);
      for (const h of [completion, lookup]) {
        h.delete("x-request-id");
        h.delete("content-type");
      }
      assert.deepEqual([...lookup.entries()], [...completion.entries()], query);
    }
    // Dropped by syntax (no lookup) or denied by core (one lookup): the error location is byte-identical.
    for (const query of [
      "",
      `?workspace=${ID(2)}`,
      `?workspace=${W}&workspace=${W}`,
      `?workspace=x`,
      `?workspace=00000000-0000-4000-8000-00000000000A`,
    ]) {
      calls = [];
      replies = [fieldRefusal];
      const res = await completeRoute.POST(post(`/groups/${W}/onboarding/complete${query}`, NEW), params(W));
      assert.equal(res.headers.get("location"), plain, query);
      assert.equal(calls.length, 1, query);
    }
    for (const [denial, status] of [
      [{ error: "not_found" }, 404],
      [{ error: "forbidden" }, 403],
      [{ error: "onboarding_unavailable" }, 503],
    ]) {
      calls = [];
      replies = [fieldRefusal, () => Response.json(denial, { status })];
      const res = await completeRoute.POST(post(`/groups/${W}/onboarding/complete?workspace=${W}`, NEW), params(W));
      assert.equal(res.headers.get("location"), plain, denial.error);
      assert.equal(calls.length, 2, denial.error);
    }
    // A Group read that answers another id is not a confirmation.
    calls = [];
    replies = [fieldRefusal, () => Response.json({ group: { ...GROUP, id: ID(2) } })];
    let res = await completeRoute.POST(post(`/groups/${W}/onboarding/complete?workspace=${W}`, NEW), params(W));
    assert.equal(res.headers.get("location"), plain);
    // Success, conflict, unknown outcome and refusal are unchanged with a valid carrier, and cost no lookup.
    for (const [answer, check] of [
      [() => Response.json({ group: DONE }), (r) => assert.equal(r.headers.get("location"), `/groups/${W}?status=completed`)],
      [() => Response.json({ error: "conflict", field: "association_exists" }, { status: 409 }), (r) => assert.equal(r.headers.get("location"), `/groups/${W}?status=already_complete`)],
      [() => Response.json({ error: "onboarding_unavailable" }, { status: 503 }), (r) => assert.equal(r.status, 503)],
      [() => Response.json({ error: "forbidden" }, { status: 403 }), (r) => assert.equal(r.status, 403)],
    ]) {
      calls = [];
      replies = [answer];
      res = await completeRoute.POST(post(`/groups/${W}/onboarding/complete?workspace=${W}`, form({ csrf_token: CSRF, mode: "new", display_name: "A" })), params(W));
      check(res);
      assert.equal(calls.length, 1);
    }
    // The existing-profile mode's field refusal is not the recoverable return (unchanged), so it costs no lookup either.
    calls = [];
    replies = [fieldRefusal];
    res = await completeRoute.POST(post(`/groups/${W}/onboarding/complete?workspace=${W}`, form({ csrf_token: CSRF, mode: "existing", business_profile_id: ID(9) })), params(W));
    assert.equal(res.headers.get("location"), null);
    assert.equal(calls.length, 1);
  });
  it("shows core's refusal of a completion by a viewer who reads but does not manage the Group as Not permitted (G060 r1 C6)", async () => {
    // The page offers no form without can_manage; a forged POST still reaches core, which decides
    // group.complete_onboarding and refuses: nothing is attached and no completion status is claimed.
    for (const body of [form({ csrf_token: CSRF, mode: "existing", business_profile_id: ID(9) }), form({ csrf_token: CSRF, mode: "new", display_name: "A" })]) {
      replies.push(() => Response.json({ error: "forbidden" }, { status: 403 }));
      const res = await completeRoute.POST(post(`/groups/${ID(1)}/onboarding/complete`, body), params(ID(1)));
      assert.equal(res.status, 403, body);
      assert.equal(res.headers.get("location"), null);
      assert.match(await res.text(), /Not permitted.*Nothing was changed/s);
    }
    assert.equal(calls.length, 2);
  });
  // OS005 (Plan r4 §4.5; lane L5): a save posted with a Workspace picker carrier that is dropped (missing, malformed,
  // repeated, a via other than one picker, or a Group read core refuses) answers exactly as a save without one: the
  // carrier is never echoed and a malformed one costs no extra core call.
  it("answers a save with a dropped picker carrier exactly as one without it, never echoing the carrier", async () => {
    const W = ID(1);
    const plain = `/business-profiles/${ID(9)}?status=updated`;
    for (const query of [
      `workspace=${W}`,
      `workspace=x&via=picker`,
      `workspace=${W}&workspace=${W}&via=picker`,
      `workspace=${W}&via=picker&via=picker`,
      `workspace=${W}&via=settings`,
      `workspace=00000000-0000-0000-0000-000000000000&via=picker`,
      // Uppercase hex (W itself has no letters, so its uppercase form would be W).
      `workspace=00000000-0000-4000-8000-00000000000A&via=picker`,
    ]) {
      calls = [];
      replies.push(() => Response.json({ business_profile: { id: ID(9), display_name: "A", legal_name: null, description: null, industry: null, website: null } }));
      const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update?${query}`, form({ csrf_token: CSRF, display_name: "A" })), params(ID(9)));
      assert.equal(res.status, 303, query);
      assert.equal(res.headers.get("location"), plain, query);
      assert.equal(calls.length, 1, query);
    }
    // A syntactically valid carrier whose Group read core refuses (here: unreadable, or another tenant's) is dropped too.
    for (const refusal of [{ error: "not_found" }, { error: "forbidden" }]) {
      calls = [];
      // The Group read's answer is queued second; a route that makes no Group read leaves it unused (cleared here).
      replies = [];
      replies.push(() => Response.json({ business_profile: { id: ID(9), display_name: "A", legal_name: null, description: null, industry: null, website: null } }));
      replies.push(() => Response.json(refusal, { status: refusal.error === "not_found" ? 404 : 403 }));
      const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update?workspace=${W}&via=picker&pane=workspace`, form({ csrf_token: CSRF, display_name: "A" })), params(ID(9)));
      assert.equal(res.headers.get("location"), plain, refusal.error);
      assert.doesNotMatch(res.headers.get("location"), /workspace|via|pane/);
    }
    replies = [];
    replies.push(() => Response.json({ error: "invalid_request", field: "invalid_display_name" }, { status: 400 }));
    const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update?workspace=x&via=picker`, form({ csrf_token: CSRF, display_name: "" })), params(ID(9)));
    assert.equal(res.headers.get("location"), `/business-profiles/${ID(9)}?error=invalid_display_name`);
  });
  // OS005 (Plan r4 §4.5; lane L5): only after the save core answers, and only when core then answers this viewer's read
  // of exactly that Group, does the save return to that Workspace's picker (keeping the Settings pane when it came from
  // there); a refused field keeps the confirmed carrier on the profile page so the next save still returns.
  it("returns a save to the Workspace's picker only after core confirms the carrier's Group", async () => {
    const W = ID(1);
    const PROFILE = { business_profile: { id: ID(9), display_name: "A", legal_name: null, description: null, industry: null, website: null } };
    // The update keeps the request's own ID (inbound here); the Group read is a lookup with a fresh ID and the same trace
    // and every other header (session and Origin included).
    const INBOUND = { "x-request-id": "req-profile-save-1", traceparent: `00-${"c".repeat(32)}-${"d".repeat(16)}-01` };
    const separate = (label) => {
      const [update, lookup] = calls.map((c) => new Headers(c.init.headers));
      assert.equal(update.get("x-request-id"), "req-profile-save-1", label);
      assert.match(lookup.get("x-request-id") ?? "", /^[0-9a-f]{32}$/, label);
      assert.notEqual(lookup.get("x-request-id"), update.get("x-request-id"), label);
      assert.equal(lookup.get("traceparent")?.split("-")[1], "c".repeat(32), label);
      update.delete("x-request-id");
      lookup.delete("x-request-id");
      update.delete("content-type");
      lookup.delete("content-type");
      assert.deepEqual([...lookup.entries()], [...update.entries()], label);
    };
    for (const [query, location] of [
      [`workspace=${W}&via=picker`, `/groups/${W}/onboarding?status=profile_updated`],
      [`workspace=${W}&pane=workspace&via=picker`, `/groups/${W}/onboarding?status=profile_updated&workspace=${W}`],
    ]) {
      calls = [];
      replies = [() => Response.json(PROFILE), () => Response.json({ group: GROUP })];
      const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update?${query}`, form({ csrf_token: CSRF, display_name: "A" }), INBOUND), params(ID(9)));
      assert.equal(res.status, 303, query);
      assert.equal(res.headers.get("location"), location, query);
      assert.equal(calls.length, 2, query);
      assert.equal(calls[0].init.method, "PUT", query);
      assert.equal(calls[1].url, `${CORE}/internal/v1/groups/${W}?origin=${encodeURIComponent(ORIGIN)}`, query);
      assert.equal(calls[1].init.method, "GET", query);
      separate(query);
    }
    calls = [];
    replies = [() => Response.json({ error: "invalid_request", field: "invalid_display_name" }, { status: 400 }), () => Response.json({ group: GROUP })];
    const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update?workspace=${W}&via=picker`, form({ csrf_token: CSRF, display_name: "" }), INBOUND), params(ID(9)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/business-profiles/${ID(9)}?error=invalid_display_name&workspace=${W}&via=picker`);
    assert.equal(calls.length, 2);
    separate("field error");
  });

  it("makes no Group lookup for a missing or syntax-dropped carrier on either branch, and none after a refusal or unknown outcome", async () => {
    const W = ID(1);
    const PROFILE = { business_profile: { id: ID(9), display_name: "A", legal_name: null, description: null, industry: null, website: null } };
    for (const query of ["", `?workspace=${W}`, `?workspace=x&via=picker`, `?workspace=${W}&via=settings`]) {
      for (const [answer, body] of [
        [() => Response.json(PROFILE), form({ csrf_token: CSRF, display_name: "A" })],
        [() => Response.json({ error: "invalid_request", field: "invalid_display_name" }, { status: 400 }), form({ csrf_token: CSRF, display_name: "" })],
      ]) {
        calls = [];
        replies = [answer];
        const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update${query}`, body), params(ID(9)));
        assert.equal(res.status, 303, query);
        assert.equal(calls.length, 1, query);
        assert.equal(calls[0].init.method, "PUT", query);
      }
    }
    // A valid carrier still costs no lookup when core refuses the save or its outcome is unknown: the existing pages.
    for (const [answer, status] of [
      [() => Response.json({ error: "forbidden" }, { status: 403 }), 403],
      [() => Response.json({ error: "onboarding_unavailable" }, { status: 503 }), 503],
    ]) {
      calls = [];
      replies = [answer];
      const res = await updateRoute.POST(post(`/business-profiles/${ID(9)}/update?workspace=${W}&via=picker`, form({ csrf_token: CSRF, display_name: "A" })), params(ID(9)));
      assert.equal(res.status, status);
      assert.equal(res.headers.get("location"), null);
      assert.equal(calls.length, 1);
    }
  });
});

// OS005 (Plan r5 §7.1, E1; lane L5c; source G119 Plan r2 §4.2, §4.4, §5.3): the completed picker's replace route. It sends
// core's PUT with the server-read expected association, redirects every decided outcome back to this Workspace's picker
// with a closed code (keeping the Settings carrier only when it names the path Group), and shows the never-retrying
// unknown-state page, linked to the picker, otherwise.
describe("replace route", () => {
  const PICKER = `/groups/${ID(1)}/onboarding`;
  const REPLACE = `${PICKER}/replace`;
  const CARRIED = `${REPLACE}?workspace=${ID(1)}`;
  const existing = (chosen, expected = ID(9)) => form({ csrf_token: CSRF, mode: "existing", expected_business_profile_id: expected, business_profile_id: chosen });
  const attached = (profileId) => () => Response.json({ group: { ...DONE, business_profile_id: profileId } });

  it("switches to an existing profile with one PUT carrying the expected association, then shows replaced", async () => {
    replies.push(attached(ID(8)));
    const res = await replaceRoute.POST(post(REPLACE, existing(ID(8))), params(ID(1)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `${PICKER}?status=replaced`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${CORE}/internal/v1/groups/${ID(1)}/business-profile`);
    assert.equal(calls[0].init.method, "PUT");
    assert.equal(calls[0].init.headers.Authorization, `Session ${SECRET}`);
    assert.equal(calls[0].init.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0].init.body), { origin: ORIGIN, csrf_token: CSRF, mode: "existing", expected_business_profile_id: ID(9), business_profile_id: ID(8) });
  });
  it("answers core's no-op (the chosen profile is already attached) as unchanged", async () => {
    replies.push(attached(ID(9)));
    const res = await replaceRoute.POST(post(REPLACE, existing(ID(9))), params(ID(1)));
    assert.equal(res.headers.get("location"), `${PICKER}?status=unchanged`);
    assert.equal(calls.length, 1);
  });
  it("creates and attaches a new profile, forwarding the max-field all-astral input intact; over budget is 400", async () => {
    replies.push(attached(ID(7)));
    const res = await replaceRoute.POST(post(REPLACE, form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), ...MAX_ASTRAL })), params(ID(1)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `${PICKER}?status=replaced`);
    assert.deepEqual(JSON.parse(calls[0].init.body), { origin: ORIGIN, csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), profile: MAX_ASTRAL });
    calls = [];
    const prefix = `csrf_token=${CSRF}&mode=new&expected_business_profile_id=${ID(9)}&display_name=`;
    const body = prefix + "x".repeat(onb.PROFILE_FORM_BYTES + 1 - prefix.length);
    const over = await replaceRoute.POST(post(REPLACE, body), params(ID(1)));
    assert.equal(over.status, 400);
    assert.equal(calls.length, 0);
  });
  it("keeps the Settings carrier on every redirect only when it names the path Group", async () => {
    replies.push(attached(ID(8)));
    let res = await replaceRoute.POST(post(CARRIED, existing(ID(8))), params(ID(1)));
    assert.equal(res.headers.get("location"), `${PICKER}?status=replaced&workspace=${ID(1)}`);
    replies.push(() => Response.json({ error: "conflict", field: "association_changed" }, { status: 409 }));
    res = await replaceRoute.POST(post(CARRIED, existing(ID(8))), params(ID(1)));
    assert.equal(res.headers.get("location"), `${PICKER}?error=association_changed&workspace=${ID(1)}`);
    replies.push(() => Response.json({ error: "invalid_request", field: "invalid_website" }, { status: 400 }));
    res = await replaceRoute.POST(post(CARRIED, form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), display_name: "A", website: "ftp://x" })), params(ID(1)));
    assert.equal(res.headers.get("location"), `${PICKER}?error=invalid_website&workspace=${ID(1)}#new-profile`);
    for (const query of [`workspace=${ID(2)}&pane=workspace`, `workspace=${ID(1)}&workspace=${ID(1)}`, "workspace=x"]) {
      replies.push(attached(ID(8)));
      res = await replaceRoute.POST(post(`${REPLACE}?${query}`, existing(ID(8))), params(ID(1)));
      assert.equal(res.headers.get("location"), `${PICKER}?status=replaced`, query);
    }
    // The carrier never costs a core call: one PUT per request.
    assert.equal(calls.length, 6);
    assert.ok(calls.every((c) => c.init.method === "PUT"));
  });
  it("returns a stale or missing association to the picker without claiming a save", async () => {
    replies.push(() => Response.json({ error: "conflict", field: "association_changed" }, { status: 409 }));
    let res = await replaceRoute.POST(post(REPLACE, existing(ID(8))), params(ID(1)));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `${PICKER}?error=association_changed`);
    replies.push(() => Response.json({ error: "conflict", field: "association_missing" }, { status: 409 }));
    res = await replaceRoute.POST(post(REPLACE, existing(ID(8))), params(ID(1)));
    assert.equal(res.headers.get("location"), PICKER);
    assert.equal(calls.length, 2);
  });
  it("returns a refused new-profile field to #new-profile; an existing choice or another code is a fixed page", async () => {
    replies.push(() => Response.json({ error: "invalid_request", field: "invalid_display_name" }, { status: 400 }));
    let res = await replaceRoute.POST(post(REPLACE, form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), display_name: "" })), params(ID(1)));
    assert.equal(res.headers.get("location"), `${PICKER}?error=invalid_display_name#new-profile`);
    for (const [body, reply] of [
      [existing(ID(8)), { error: "invalid_request", field: "invalid_display_name" }],
      [form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), display_name: "A" }), { error: "invalid_request", field: "invalid_slug" }],
      [existing(ID(8)), { error: "invalid_request", field: "invalid_id" }],
    ]) {
      replies.push(() => Response.json(reply, { status: 400 }));
      res = await replaceRoute.POST(post(REPLACE, body), params(ID(1)));
      assert.equal(res.status, 400, JSON.stringify(reply));
      assert.equal(res.headers.get("location"), null);
      assert.match(await res.text(), /Request not understood.*Nothing was changed/s);
    }
  });
  it("shows core's manager or candidate refusal as Not permitted, linked back to the picker; not_found is neutral", async () => {
    for (const body of [existing(ID(8)), form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), display_name: "A" })]) {
      replies.push(() => Response.json({ error: "forbidden" }, { status: 403 }));
      const res = await replaceRoute.POST(post(CARRIED, body), params(ID(1)));
      assert.equal(res.status, 403);
      const text = await res.text();
      assert.match(text, /Not permitted.*Nothing was changed/s);
      assert.match(text, new RegExp(`href="${PICKER}\\?workspace=${ID(1)}"`));
    }
    replies.push(() => Response.json({ error: "not_found" }, { status: 404 }));
    const res = await replaceRoute.POST(post(CARRIED, existing(ID(8))), params(ID(1)));
    assert.equal(res.status, 404);
    assert.doesNotMatch(await res.text(), /workspace=/);
  });
  it("shows the unknown-state page linked to the picker when the outcome may have committed, without retrying", async () => {
    for (const [reply, href] of [
      [() => Response.json({ error: "onboarding_unavailable" }, { status: 503 }), PICKER],
      [() => new Response("{", { status: 200 }), PICKER],
      [
        () => {
          throw new TypeError("fetch failed");
        },
        PICKER,
      ],
      // A success inconsistent with the choice (another profile attached, or an incomplete Group) is not trusted.
      [attached(ID(7)), PICKER],
      [() => Response.json({ group: GROUP }), PICKER],
      [() => Response.json({ error: "onboarding_unavailable" }, { status: 503 }), `${PICKER}?workspace=${ID(1)}`],
    ]) {
      calls = [];
      replies.push(reply);
      const res = await replaceRoute.POST(post(href === PICKER ? REPLACE : CARRIED, existing(ID(8))), params(ID(1)));
      assert.equal(res.status, 503);
      const text = await res.text();
      assert.match(text, /may or may not have been saved/);
      assert.doesNotMatch(text, /was saved\b|nothing changed/i);
      assert.match(text, new RegExp(`<a href="${href.replace("?", "\\?")}">Open the Business Profiles</a>`));
      assert.equal(calls.length, 1);
    }
    // A new profile answered as the expected (unreplaced) association is not trusted either.
    calls = [];
    replies.push(attached(ID(9)));
    const res = await replaceRoute.POST(post(REPLACE, form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), display_name: "A" })), params(ID(1)));
    assert.equal(res.status, 503);
    assert.equal(calls.length, 1);
  });
  it("refuses a malformed choice, expected association, id, CSRF token, Origin or session before calling core; other methods are 405", async () => {
    for (const [id, body, headers, status] of [
      [ID(1), form({ csrf_token: CSRF, mode: "existing", business_profile_id: ID(8) }), {}, 400],
      [ID(1), existing(ID(8), "x"), {}, 400],
      [ID(1), existing("x"), {}, 400],
      [ID(1), form({ csrf_token: CSRF, mode: "existing", expected_business_profile_id: ID(9) }), {}, 400],
      [ID(1), form({ csrf_token: CSRF, mode: "other", expected_business_profile_id: ID(9), business_profile_id: ID(8) }), {}, 400],
      [ID(1), form({ csrf_token: CSRF, expected_business_profile_id: ID(9), business_profile_id: ID(8) }), {}, 400],
      [ID(1), form({ csrf_token: CSRF, mode: "new", expected_business_profile_id: ID(9), display_name: "A", business_profile_id: ID(8) }), {}, 400],
      [ID(1), form({ csrf_token: CSRF, mode: "existing", expected_business_profile_id: ID(9), business_profile_id: ID(8), display_name: "A" }), {}, 400],
      [ID(1), `${existing(ID(8))}&expected_business_profile_id=${ID(7)}`, {}, 400],
      [ID(1), `${existing(ID(8))}&csrf_token=${CSRF}`, {}, 400],
      [ID(1), form({ mode: "existing", expected_business_profile_id: ID(9), business_profile_id: ID(8) }), {}, 400],
      ["not-a-uuid", existing(ID(8)), {}, 404],
      [ID(1), existing(ID(8)), { cookie: "" }, 401],
      [ID(1), existing(ID(8)), { origin: "https://evil.example" }, 403],
      [ID(1), existing(ID(8)), { "content-type": "application/json" }, 415],
    ]) {
      const res = await replaceRoute.POST(post(`/groups/${id}/onboarding/replace`, body, headers), params(id));
      assert.equal(res.status, status, body);
    }
    assert.equal(calls.length, 0);
    for (const method of ["GET", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const res = replaceRoute[method]();
      assert.equal(res.status, 405);
      assert.equal(res.headers.get("allow"), "POST");
    }
  });
});

// OS005 (Plan r5 §4.5 "Manager, Workspace complete"; lane L5c): the picker page's form wiring, read from its source. The
// completed manager's two forms post to the replace route with the Group read's association as the expected id and the
// checked radio, Create new posts mode=new, the secondary action is Cancel and the notices are the closed ones; the first
// use still posts to the completion route and the non-manager view draws no form.
describe("completed picker form wiring", () => {
  const page = readFileSync(new URL("../../app/groups/[id]/onboarding/page.tsx", import.meta.url), "utf8");
  const start = page.indexOf("if (group.complete) {\n    nav.splice(0, nav.length, ...COMPLETE_NAV);");
  const end = page.indexOf("\n  const page = await listPage();", start);
  const complete = page.slice(start, end);
  const nonManager = page.slice(page.indexOf("if (!group.canManage) {"), start);
  const firstUse = page.slice(end);

  it("posts both completed-manager forms to the replace route with the server-read expected association", () => {
    assert.ok(start > 0 && end > start);
    assert.match(complete, /const replaceAction = at\(`\/groups\/\$\{group\.id\}\/onboarding\/replace`\);/);
    assert.equal(complete.match(/action=\{replaceAction\}/g)?.length, 2);
    assert.doesNotMatch(complete, /onboarding\/complete/);
    assert.match(complete, /const association = group\.businessProfileId;/);
    assert.match(complete, /name="expected_business_profile_id" value=\{association\}/);
    assert.equal(complete.match(/\{expected\}/g)?.length, 2);
    // The checked radio is the association, only when the read rows hold it (never a list or query value).
    assert.match(complete, /const checked = rows\.rows\.some\(\(p\) => p\.current\) \? association : null;/);
    assert.match(complete, /<RadioGroup name="business_profile_id" required defaultValue=\{checked \?\? undefined\}/);
    assert.match(complete, /<input type="hidden" name="mode" value="existing" \/>/);
    assert.match(complete, /<input type="hidden" name="mode" value="new" \/>/);
    assert.match(complete, /const usable = \(p: Row\) => p\.current \|\| selectable\.has\(p\.id\);/);
  });
  it("offers Cancel and the closed replace notices, keeping the existing test IDs", () => {
    // OS005 polish: Cancel is the outlined pill (Beginify E-Onboard parity), still a plain link that writes nothing.
    assert.match(complete, /variant="outline" className=\{PILL\}>\s*Cancel\s*<\/ButtonLink>/);
    assert.match(complete, /settingsBack\(fromSettings\)/);
    for (const id of [
      "onboarding-replace-status",
      "onboarding-replace-stale",
      "onboarding-current-unavailable",
      "profile-read-list",
      "profile-existing-form",
      "profile-existing-actions",
      "profile-existing-cancel",
      "profile-new-form",
      "profile-new-actions",
    ]) {
      assert.match(complete, new RegExp(`data-testid="${id}"`), id);
    }
    assert.match(complete, /replaceStatus\(param\(query\.status\)\)/);
    assert.match(complete, /param\(query\.error\) === ASSOCIATION_CHANGED/);
  });
  it("leaves the first use posting to the completion route and the non-manager view without a form", () => {
    assert.match(page, /const action = at\(`\/groups\/\$\{group\.id\}\/onboarding\/complete`\);/);
    assert.equal(firstUse.match(/action=\{action\}/g)?.length, 2);
    assert.doesNotMatch(firstUse, /replace|expected_business_profile_id/);
    assert.doesNotMatch(nonManager, /<form|RadioGroup|RadioChoice|PendingSubmit|expected_business_profile_id/);
  });
  it("closes the replace notices to their two codes", () => {
    assert.equal(onb.replaceStatus("replaced"), "The Business Profile was saved for this Workspace.");
    assert.equal(onb.replaceStatus("unchanged"), "This Workspace already uses that Business Profile; nothing changed.");
    for (const code of [undefined, "", "Replaced", "profile_updated", "constructor", "__proto__", ["replaced"]]) {
      assert.equal(onb.replaceStatus(code), undefined, String(code));
    }
    assert.equal(onb.ASSOCIATION_CHANGED, "association_changed");
    assert.match(onb.STALE_ASSOCIATION, /nothing was saved/);
  });
});
