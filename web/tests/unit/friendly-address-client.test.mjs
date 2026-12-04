// Unit tests for the OS008 friendly-address client, the Domains page helpers, the set route and the Account page's
// Workspace address (Plan r3 §4.2, §5, S3, S8; ports G123): GET/POST /internal/v1/organization/friendly-address answer
// exactly {enabled, friendly_host, friendly_origin, generated_host, routable}, friendly_origin non-null only while enabled
// and routable; refusals are exactly {"error": <closed code>}. The closed reader, the closed form (exactly one address of
// two choices), the form-layer order before core, the 303 (native) or JSON (script) answer naming the stored choice, the
// fixed refusal pages and the unknown-state answer that never claims success. fetch is a recorder; nothing leaves the
// process. The resolve hook is group-authority-forms.test.mjs's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const fa = await import("../../lib/friendly-address-client.ts");
const { cookieName } = await import("../../lib/session.ts");
const { deriveContext } = await import("../../lib/request-context.ts");
const route = await import("../../app/organization/domains/action/route.ts");

const CORE = "http://core.internal:8180";
const HOST = "org-c.localhost:543";
const ORIGIN = `https://${HOST}`;
const FRIENDLY = "charlie-agency.localhost:543";
const SECRET = "S".repeat(43);
const CSRF = "C".repeat(43);
const ENV = {
  PRODUCT_NAME: "Test Product",
  PLATFORM_BASE_DOMAIN: "example.test",
  CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test",
  CORE_INTERNAL_URL: CORE,
  IDENTITY_COOKIE_PROFILE: "https",
};
const CTX = deriveContext(new Headers({ "x-request-id": "req-friendly-1" }));

const ON = { enabled: true, friendly_host: FRIENDLY, friendly_origin: `https://${FRIENDLY}`, generated_host: HOST, routable: true };
const OFF = { enabled: false, friendly_host: FRIENDLY, friendly_origin: null, generated_host: HOST, routable: true };

let saved;
let calls;
let reply;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  calls = [];
  reply = () => Response.json({ error: "domains_unavailable" }, { status: 503 });
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body) });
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

const form = (fields) => new URLSearchParams(fields).toString();
const PATH = "/organization/domains/action";
function post(body, headers = {}) {
  return new Request(`${ORIGIN}${PATH}`, {
    method: "POST",
    headers: { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie: `${cookieName("session", "https")}=${SECRET}`, ...headers },
    body,
  });
}
const JSON_ACCEPT = { accept: "application/json" };
const getter = (fields) => (name) => {
  const all = new URLSearchParams(fields).getAll(name);
  return all.length > 1 ? Symbol("ambiguous") : all[0];
};

describe("organizationFriendlyAddress (GET reader)", () => {
  it("reads the closed answer with the origin query and the session credential", async () => {
    reply = () => Response.json(ON);
    const r = await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN);
    assert.deepEqual(r, { ok: true, value: { generatedHost: HOST, friendlyHost: FRIENDLY, enabled: true, routable: true, friendlyOrigin: `https://${FRIENDLY}` } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${CORE}/internal/v1/organization/friendly-address?origin=${encodeURIComponent(ORIGIN)}`);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].headers.Authorization, `Session ${SECRET}`);
    assert.equal(calls[0].headers["Content-Type"], undefined);
    assert.equal(calls[0].body, undefined);
  });

  it("reads the off, ineligible and no-slug states", async () => {
    reply = () => Response.json(OFF);
    assert.deepEqual((await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN)).value, { generatedHost: HOST, friendlyHost: FRIENDLY, enabled: false, routable: true, friendlyOrigin: null });
    // A stored flag whose short name is not eligible now: no friendly origin.
    reply = () => Response.json({ ...ON, routable: false, friendly_origin: null });
    assert.equal((await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN)).value.friendlyOrigin, null);
    reply = () => Response.json({ enabled: false, friendly_host: null, friendly_origin: null, generated_host: HOST, routable: false });
    assert.equal((await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN)).value.friendlyHost, null);
  });

  it("is malformed for any answer outside the closed shape", async () => {
    for (const body of [
      { enabled: true, friendly_host: FRIENDLY, generated_host: HOST, routable: true },
      { ...ON, organization_id: "x" },
      { ...ON, enabled: "true" },
      { ...ON, routable: 1 },
      { ...ON, friendly_origin: null },
      { ...ON, friendly_origin: `http://${FRIENDLY}` },
      { ...ON, friendly_origin: `https://${FRIENDLY}/` },
      { ...ON, friendly_origin: `https://other.localhost:543` },
      { ...OFF, friendly_origin: `https://${FRIENDLY}` },
      { ...ON, routable: false },
      { ...ON, friendly_host: "Charlie-Agency.localhost:543", friendly_origin: "https://Charlie-Agency.localhost:543" },
      { ...OFF, generated_host: "org-c.localhost/x" },
      { ...OFF, generated_host: "" },
      { ...OFF, friendly_host: "-bad.localhost" },
    ]) {
      reply = () => Response.json(body);
      assert.deepEqual(await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" }, JSON.stringify(body));
    }
    reply = () => new Response(`${JSON.stringify(OFF)}${" ".repeat(fa.FRIENDLY_MAX_BYTES)}`, { status: 200 });
    assert.deepEqual(await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" }, "over the success cap");
    reply = () => Response.json(ON, { status: 201 });
    assert.deepEqual(await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" }, "a non-200 success");
  });

  it("passes core's closed refusals through and anything else is malformed", async () => {
    for (const [error, status] of [
      ["forbidden", 403],
      ["not_available", 403],
      ["unauthenticated", 401],
      ["not_found", 404],
      ["friendly_address_unavailable", 409],
      ["domains_unavailable", 503],
      ["unsupported_media_type", 415],
    ]) {
      reply = () => Response.json({ error }, { status });
      assert.deepEqual(await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN), { ok: false, error }, error);
    }
    for (const body of [{ error: "slug_taken" }, { error: "forbidden", field: "x" }, { error: "teapot" }]) {
      reply = () => Response.json(body, { status: 409 });
      assert.deepEqual(await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" }, JSON.stringify(body));
    }
    reply = () => Response.json({ error: "forbidden" }, { status: 200 });
    assert.deepEqual(await fa.organizationFriendlyAddress(CTX, SECRET, ORIGIN), { ok: false, error: "malformed" }, "a refusal body on 200");
  });

  it("maps a failed read to the shared frame's closed codes", () => {
    assert.equal(fa.friendlyPageError("domains_unavailable"), "onboarding_unavailable");
    assert.equal(fa.friendlyPageError("unsupported_media_type"), "invalid_request");
    assert.equal(fa.friendlyPageError("friendly_address_unavailable"), "invalid_request");
    for (const e of ["forbidden", "not_found", "not_available", "unauthenticated", "timeout", "unreachable", "malformed"]) assert.equal(fa.friendlyPageError(e), e);
  });
});

describe("setFriendlyAddress (POST)", () => {
  it("sends exactly origin, csrf_token and enabled and returns the stored state", async () => {
    reply = () => Response.json(ON);
    const r = await fa.setFriendlyAddress(CTX, SECRET, { origin: ORIGIN, csrfToken: CSRF }, true);
    assert.equal(r.ok, true);
    assert.equal(r.value.friendlyOrigin, `https://${FRIENDLY}`);
    assert.equal(calls[0].url, `${CORE}/internal/v1/organization/friendly-address`);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].headers["Content-Type"], "application/json");
    assert.equal(calls[0].headers.Authorization, `Session ${SECRET}`);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, enabled: true });
    calls = [];
    reply = () => Response.json(OFF);
    assert.equal((await fa.setFriendlyAddress(CTX, SECRET, { origin: ORIGIN, csrfToken: CSRF }, false)).value.enabled, false);
    assert.deepEqual(calls[0].body, { origin: ORIGIN, csrf_token: CSRF, enabled: false });
  });

  it("is malformed when the answer does not report the submitted value as stored", async () => {
    reply = () => Response.json(OFF);
    assert.deepEqual(await fa.setFriendlyAddress(CTX, SECRET, { origin: ORIGIN, csrfToken: CSRF }, true), { ok: false, error: "malformed" });
    reply = () => Response.json(ON);
    assert.deepEqual(await fa.setFriendlyAddress(CTX, SECRET, { origin: ORIGIN, csrfToken: CSRF }, false), { ok: false, error: "malformed" });
  });
});

describe("Workspace address (Account page)", () => {
  it("is the friendly origin only while it redirects, otherwise the own origin; failures fail closed", () => {
    const read = (body) => fa.readFriendlyAddress(200, body);
    assert.equal(fa.workspaceAddress(read(ON), ORIGIN), `https://${FRIENDLY}`);
    assert.equal(fa.workspaceAddress(read(OFF), ORIGIN), ORIGIN);
    assert.equal(fa.workspaceAddress(read({ ...ON, routable: false, friendly_origin: null }), ORIGIN), ORIGIN);
    for (const error of ["forbidden", "not_found", "domains_unavailable", "timeout", "unreachable", "malformed"]) {
      assert.equal(fa.workspaceAddress({ ok: false, error }, ORIGIN), ORIGIN, error);
    }
  });
});

describe("Domains form helpers", () => {
  const value = (body) => fa.readFriendlyAddress(200, body).value;

  it("reads exactly one address naming one of the two choices", () => {
    assert.equal(fa.readAddressChoice(getter({ address: "generated" })), "generated");
    assert.equal(fa.readAddressChoice(getter({ address: "friendly" })), "friendly");
    for (const fields of [{}, { address: "" }, { address: "Friendly" }, { address: "custom" }, [["address", "friendly"], ["address", "generated"]]]) {
      assert.equal(fa.readAddressChoice(getter(fields)), undefined, JSON.stringify(fields));
    }
  });

  it("starts from Friendly only while it redirects, and offers Friendly only for an eligible short name", () => {
    assert.equal(fa.selectedChoice(value(ON)), "friendly");
    assert.equal(fa.selectedChoice(value(OFF)), "generated");
    const ineligible = value({ ...ON, routable: false, friendly_origin: null });
    assert.equal(fa.selectedChoice(ineligible), "generated");
    assert.equal(fa.friendlyAvailable(ineligible), false);
    assert.equal(fa.friendlyAvailable(value(OFF)), true);
    assert.equal(fa.friendlyAvailable(value({ enabled: false, friendly_host: null, friendly_origin: null, generated_host: HOST, routable: false })), false);
  });

  it("keeps the fixed copy verbatim and a message for each closed status only", () => {
    assert.equal(fa.DOMAINS_EXPLANATION, "Your generated address is harder to guess. A friendly address uses your workspace's short name and takes visitors to your generated address.");
    assert.equal(fa.FRIENDLY_UNAVAILABLE, "A friendly address isn't available for this short name. Your generated address still works.");
    assert.deepEqual(fa.FRIENDLY_STATUS, {
      friendly: "Friendly address is on. Visitors to it are taken to your generated address.",
      generated: "Generated address is on. The friendly address no longer redirects.",
    });
    assert.equal(fa.friendlyStatusMessage("friendly"), fa.FRIENDLY_STATUS.friendly);
    assert.equal(fa.friendlyStatusMessage("generated"), fa.FRIENDLY_STATUS.generated);
    for (const s of [undefined, "", "on", "toString", ["friendly"]]) assert.equal(fa.friendlyStatusMessage(s), undefined, String(s));
  });

  it("uses only generic workspace vocabulary in its user-facing copy", () => {
    const source = readFileSync(new URL("../../lib/friendly-address-client.ts", import.meta.url), "utf8");
    const strings = [...source.matchAll(/"([^"\n]*[A-Z][^"\n]* [^"\n]*)"/g)].map((m) => m[1]);
    for (const s of strings) assert.doesNotMatch(s, /agency|Agency|beginify|Beginify/, s);
  });

  it("treats only outcomes core may have committed as unknown", () => {
    for (const e of ["timeout", "unreachable", "malformed", "domains_unavailable"]) assert.equal(fa.friendlyOutcomeUnknown(e), true, e);
    for (const e of ["forbidden", "csrf_failed", "friendly_address_unavailable", "not_found", "invalid_request"]) assert.equal(fa.friendlyOutcomeUnknown(e), false, e);
  });
});

describe("Domains action route", () => {
  it("posts the choice to core and answers a native submission 303 with the stored choice", async () => {
    reply = () => Response.json(ON);
    const res = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" })));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/organization/domains?status=friendly");
    assert.deepEqual(
      calls.map((c) => ({ url: c.url, method: c.method, body: c.body })),
      [{ url: `${CORE}/internal/v1/organization/friendly-address`, method: "POST", body: { origin: ORIGIN, csrf_token: CSRF, enabled: true } }],
    );
    reply = () => Response.json(OFF);
    const back = await route.POST(post(form({ csrf_token: CSRF, address: "generated" })));
    assert.equal(back.headers.get("location"), "/organization/domains?status=generated");
  });

  it("never carries a request query into the 303", async () => {
    reply = () => Response.json(ON);
    const res = await route.POST(
      new Request(`${ORIGIN}${PATH}?next=https://evil.test`, {
        method: "POST",
        headers: { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie: `${cookieName("session", "https")}=${SECRET}` },
        body: form({ csrf_token: CSRF, address: "friendly" }),
      }),
    );
    assert.equal(res.headers.get("location"), "/organization/domains?status=friendly");
  });

  it("answers the page's script with the closed JSON outcome and the fixed sentence", async () => {
    reply = () => Response.json(ON);
    const ok = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" }), JSON_ACCEPT));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.deepEqual(await ok.json(), { outcome: "saved", status: "friendly", message: fa.FRIENDLY_STATUS.friendly });
    reply = () => Response.json({ error: "friendly_address_unavailable" }, { status: 409 });
    const refused = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" }), JSON_ACCEPT));
    assert.equal(refused.status, 409);
    assert.deepEqual(await refused.json(), { outcome: "refused", message: `${fa.FRIENDLY_UNAVAILABLE} Nothing was changed.` });
    reply = () => new Response("{", { status: 200 });
    const unknown = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" }), JSON_ACCEPT));
    assert.equal(unknown.status, 503);
    assert.equal((await unknown.json()).outcome, "unknown");
    const bad = await route.POST(post(form({ csrf_token: CSRF, address: "custom" }), JSON_ACCEPT));
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).outcome, "refused");
  });

  it("shows an ineligible short name as Not changed with the unavailable sentence", async () => {
    reply = () => Response.json({ error: "friendly_address_unavailable" }, { status: 409 });
    const res = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" })));
    assert.equal(res.status, 409);
    assert.equal(res.headers.get("location"), null);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(await res.text(), /Not changed.*isn(?:'|&#x27;|&#39;)t available for this short name.*Nothing was changed/s);
  });

  it("shows a member's refusal as Not permitted with nothing changed", async () => {
    reply = () => Response.json({ error: "forbidden" }, { status: 403 });
    const res = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" })));
    assert.equal(res.status, 403);
    assert.match(await res.text(), /Not permitted.*owner or admin of this workspace.*Nothing was changed/s);
  });

  it("shows an outcome core may have committed as unknown, never as success", async () => {
    for (const r of [
      () => Response.json({ error: "domains_unavailable" }, { status: 503 }),
      () => new Response("{", { status: 200 }),
      () => Response.json(OFF),
    ]) {
      reply = r;
      const res = await route.POST(post(form({ csrf_token: CSRF, address: "friendly" })));
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("location"), null);
      assert.match(await res.text(), /may or may not have completed/);
    }
  });

  it("refuses before core when the form, origin or session is wrong, and answers 405 to other methods", async () => {
    for (const [body, headers, status] of [
      [form({ csrf_token: CSRF }), {}, 400],
      [form({ csrf_token: CSRF, address: "custom" }), {}, 400],
      [form({ address: "friendly" }), {}, 400],
      [`${form({ csrf_token: CSRF, address: "friendly" })}&address=generated`, {}, 400],
      [form({ csrf_token: CSRF, address: "friendly" }), { origin: "https://evil.test" }, 403],
      [form({ csrf_token: CSRF, address: "friendly" }), { "content-type": "application/json" }, 415],
      [form({ csrf_token: CSRF, address: "friendly" }), { cookie: "" }, 401],
    ]) {
      const res = await route.POST(post(body, headers));
      assert.equal(res.status, status, `${body} ${JSON.stringify(headers)}`);
    }
    assert.equal(calls.length, 0);
    for (const m of ["GET", "PUT", "PATCH", "DELETE", "OPTIONS"]) assert.equal(route[m]().status, 405, m);
  });
});

// The page, form and Account surfaces as source, since the tsx files are not loaded by this plain-Node runner. The browser
// half is [E-DOM-7]..[E-DOM-10] (identity.spec.ts) and the account and design specs.
describe("Domains page, form and Account presentation (OS008)", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const page = read("../../app/organization/domains/page.tsx");
  const formSource = read("../../components/domains/domains-form.tsx");
  const sections = read("../../components/account/account-sections.tsx");
  const account = read("../../app/account/page.tsx");
  const address = read("../../components/account/workspace-address.tsx");

  it("is the group-authority frame with the owner-or-admin audience and the fixed 404 for anyone else", () => {
    assert.match(page, /onboardingRequest\(\{ config: runtimeConfig\(\), area: "members", kicker: "Domains", nav: \[\{ href: "#domains", label: "Domains" \}\] \}\)/);
    assert.match(page, /export const dynamic = "force-dynamic";/);
    assert.match(page, /self\.value\.role !== ROLES\.organization\.owner && self\.value\.role !== ROLES\.organization\.admin\) return r\.refused\("not_found"\)/);
    assert.match(page, /\{DOMAINS_EXPLANATION\}/);
    assert.match(page, /const DOMAINS_TITLE = "Domains";/);
    assert.match(page, /<h1 id="domains-title" className=\{D31_TITLE\}>\s*\{DOMAINS_TITLE\}\s*<\/h1>/);
  });

  it("is one native POST form with two native radios sharing one name and no kit radio", () => {
    assert.match(formSource, /^"use client";/);
    assert.match(formSource, /<form method="post" action=\{props\.action\}/);
    assert.match(page, /action=\{`\$\{DOMAINS_PATH\}\/action`\}/);
    assert.match(formSource, /<input type="hidden" name="csrf_token" value=\{props\.csrfToken\} \/>/);
    assert.equal((formSource.match(/type="radio"/g) ?? []).length, 2);
    assert.equal((formSource.match(/name="address"/g) ?? []).length, 2);
    assert.match(formSource, /value="generated"/);
    assert.match(formSource, /value="friendly"/);
    assert.match(formSource, /disabled=\{!props\.friendlyAvailable\}/);
    assert.match(formSource, />Generated address</);
    assert.match(formSource, />Friendly address</);
    assert.match(formSource, />\s*Workspace address\s*</);
    assert.doesNotMatch(formSource, /RadioGroup|RadioChoice|components\/ui\/radio/);
    assert.equal((formSource.match(/<PendingSubmit /g) ?? []).length, 1);
    assert.match(formSource, /label="Save"/);
    assert.match(formSource, /role="status"/);
    assert.match(formSource, /Accept: "application\/json"/);
    assert.match(formSource, /router\.refresh\(\)/);
  });

  it("imports no server-only module into the client components", () => {
    const imports = (src) => [...src.matchAll(/^import [^;]+ from "([^"]+)";$/gm)].map((m) => m[1]).sort();
    assert.deepEqual(imports(formSource), [
      "@/components/controls/pending-submit",
      "@/components/layout/list-group",
      "@/components/settings/draft-face",
      "next/navigation",
      "react",
    ]);
    assert.match(address, /^"use client";/);
    assert.deepEqual(imports(address), ["@/components/ui/button", "lucide-react", "react"]);
  });

  it("renders the Copy control only once interactive, keeping its keyboard label and its announcement (Codex e827f373)", () => {
    assert.match(address, /useSyncExternalStore\(\s*subscribeNever,\s*\(\) => true,\s*\(\) => false,\s*\)/);
    assert.match(address, /\{hydrated \? \(\s*<Button[\s\S]*?data-testid="account-workspace-address-copy"[\s\S]*?<\/Button>\s*\) : null\}/);
    // The selectable address and the status region render in the server HTML, outside the hydrated branch.
    const branch = address.slice(address.indexOf("{hydrated ? ("), address.indexOf(") : null}"));
    assert.doesNotMatch(branch, /account-workspace-address-value|account-workspace-address-status/);
    assert.match(address, /<span className="sr-only"> workspace address<\/span>/);
    assert.match(address, /role="status" aria-live="polite"/);
    assert.match(address, /copied: "Address copied\."/);
  });

  it("places the Domains link directly after branding and the Workspace address row in the Session list", () => {
    const branding = sections.indexOf('data-testid="account-branding-link"');
    const domains = sections.indexOf('data-testid="account-domains-link"');
    const authority = sections.indexOf('data-testid="account-group-authority-link"');
    assert.ok(branding > 0 && branding < domains && domains < authority, "branding < domains < group administration");
    assert.match(sections, /<ButtonLink href="\/organization\/domains" data-testid="account-domains-link" variant="outline">\s*Domains\s*<\/ButtonLink>/);
    const dl = sections.slice(sections.indexOf("<dl"), sections.indexOf("</dl>"));
    assert.match(dl, /<dt className="text-muted-foreground">Workspace address<\/dt>/);
    assert.match(dl, /<WorkspaceAddress origin=\{workspaceAddress\} \/>/);
    // The page reads core only on a tenant host with a valid session, and fails closed to its own origin.
    assert.match(account, /req\.tenant !== undefined && result\.ok \? workspaceAddress\(await organizationFriendlyAddress\(lookupContext\(req\.ctx\), credential, origin\), origin\) : undefined/);
    assert.match(account, /workspaceAddress=\{address\}/);
  });
});
