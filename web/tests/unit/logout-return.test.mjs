// Unit tests for GET /auth/logout-return and its own styled renderer (Plan r5 §3.5, §3.7 N8a; C7 addendum §2). The route
// keeps its contract: one core read of exactly the one well-formed logout reference, the host-bound logout cookie cleared
// in the same response (never when the cookie profile is unavailable), no outcome claimed for a missing, malformed,
// duplicate or unreadable reference, 200/503 for GET and 405 Allow: GET for every other method. The page is the fixed
// signed-out look: statusPage's exact headers, one page-scoped <style>, the app's same-origin fonts, the one fixed
// Appearance control and its one fixed inline script (APPEARANCE_SCRIPT: no request, outcome, network or cookie access),
// escaped fixed text, the outcome as the first paragraph of <main>, and nothing from the request in the markup. fetch is
// a recorder; nothing leaves the process. The route imports its siblings without extensions and through the @/lib alias,
// as the Next bundler resolves them; a resolve hook scoped to lib/ and this route maps them to the .ts sources.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const LIB = new URL("../../lib/", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\/[a-z-]+$/.test(specifier) && /\/(lib\/[a-z-]+|app\/auth\/logout-return\/route)\.ts$/.test(context.parentURL ?? "")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    const alias = /^@\/lib\/([a-z-]+)$/.exec(specifier);
    if (alias !== null && /\/app\/.+\/route\.ts$/.test(context.parentURL ?? "")) {
      return nextResolve(new URL(`${alias[1]}.ts`, LIB).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const route = await import("../../app/auth/logout-return/route.ts");
const { APPEARANCE_SCRIPT, signedOutPage } = await import("../../app/auth/logout-return/signed-out-page.ts");
const { clearCookie, cookieName, statusPage } = await import("../../lib/session.ts");

const CORE = "http://core.internal:8180";
const HOST = "org-a.localhost:543";
const REF = "R".repeat(43);
const ENV = {
  PRODUCT_NAME: "Test Product",
  PLATFORM_BASE_DOMAIN: "example.test",
  CUSTOM_DOMAIN_CNAME_TARGET: "edge.example.test",
  CORE_INTERNAL_URL: CORE,
  IDENTITY_COOKIE_PROFILE: "https",
};
const CLEARED = "__Host-logout=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure";
const NOTHING = "There is no sign-out outcome to show here.";
const UNREADABLE = "The sign-out outcome could not be read right now. Nothing was changed.";
const NO_PROFILE = "The sign-out outcome cannot be shown right now.";
const OUTCOMES = {
  provider_session_revoked: "Signed out of this application. The WorkOS session for this sign-in was revoked.",
  provider_revoke_failed: "Signed out of this application. The WorkOS session for this sign-in could not be revoked or confirmed.",
  local_revoked: "Signed out of this application.",
};
// The note tone of each outcome: a provider session that could not be revoked or confirmed is a warning ("bad"), never
// the success tone.
const OUTCOME_TONES = {
  provider_session_revoked: "ok",
  provider_revoke_failed: "bad",
  local_revoked: "ok",
};

let saved;
let calls;
let reply;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  calls = [];
  reply = () => Response.json({ outcome: "local_revoked" });
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), method: init.method, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    return reply(String(url), init);
  });
});

afterEach(() => {
  mock.restoreAll();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const get = (cookie, extra = {}, query = "") => {
  const headers = new Headers({ host: HOST, ...extra });
  if (cookie !== undefined) headers.set("cookie", cookie);
  return route.GET(new Request(`https://${HOST}/auth/logout-return${query}`, { headers }));
};
// The recorded core reads of the one-use outcome only (the page also makes a best-effort public branding read for its header).
const outcomeCalls = () => calls.filter((c) => c.url.includes("/provider-logout/return"));
const brandingCalls = () => calls.filter((c) => c.url.includes("/branding/public"));
const logout = (value) => `${cookieName("logout", "https")}=${value}`;
const setCookies = (response) => response.headers.getSetCookie();
const headerList = (response) => [...response.headers.entries()].filter(([name]) => name !== "set-cookie");
// The browser case's message(page): the first <p> inside <main>.
const firstMainParagraph = (body) => /<main[^>]*>.*?<p(?:\s[^>]*)?>(.*?)<\/p>/s.exec(body)?.[1];
// The tone of the one drawn note element (the <style> also names every tone in its selectors, so a bare data-tone match
// would not pin it).
const noteTones = (body) => [...body.matchAll(/<div class="note" role="status" data-testid="status-message" data-tone="([a-z]+)">/g)].map((m) => m[1]);

// The one inline script of the page: exactly one, last in <body>, no src.
const scriptOf = (body) => [...body.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]);
// The page without that script, for the markup pins below.
const markupOf = (body) => body.replace(/<script>[^]*?<\/script>/, "");
// What the fixed script must never touch: the network, cookies, dynamic code, markup injection, navigation or the request.
const SCRIPT_FORBIDDEN = /fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|document\.cookie|\beval\b|Function\(|import\(|innerHTML|outerHTML|insertAdjacent|document\.write|location|href|src=|:\/\//;

// The presentation every response of this route shares: fixed, same-origin, statusPage's headers, one fixed script.
function assertPage(body, response) {
  assert.match(body, /^<!doctype html><html lang="en" class="dark">/);
  const scripts = scriptOf(body);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0], APPEARANCE_SCRIPT);
  assert.ok(body.endsWith(`</main><script>${scripts[0]}</script></body></html>`));
  assert.equal(body.match(/<script/gi)?.length, 1);
  assert.match(scripts[0], /"appearance-mode"/);
  assert.doesNotMatch(scripts[0], SCRIPT_FORBIDDEN);
  assert.ok(!scripts[0].includes(REF) && !scripts[0].includes(HOST));
  const markup = markupOf(body);
  assert.doesNotMatch(markup, /<script|<link|<iframe|<object|<embed|<base|<meta http-equiv/i);
  assert.doesNotMatch(markup, /\sstyle=|\son[a-z]+=|javascript:|:\/\//i);
  // No cross-origin script, stylesheet link or image: the one script is inline, there is no <link>, and every <img> source
  // is a same-origin path.
  assert.equal(body.match(/<script[^>]*\ssrc=/gi), null);
  assert.equal(body.match(/<link\b/gi), null);
  for (const [, src] of body.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) assert.ok(src.startsWith("/") && !src.startsWith("//"), src);
  // The Appearance control (same header position as the app's): a combobox button and a Dark/Light/System listbox, hidden
  // until the script runs.
  assert.match(markup, /<div class="appearance" data-appearance-control="" hidden>/);
  assert.match(markup, /<button type="button" id="appearance-trigger" class="trigger" role="combobox" aria-label="Appearance" aria-haspopup="listbox" aria-expanded="false" aria-controls="appearance-list" data-appearance-value="dark">/);
  assert.deepEqual([...markup.matchAll(/<li id="appearance-option-([a-z]+)" class="opt" role="option" aria-selected="(?:true|false)" data-value="([a-z]+)"><svg[^]*?<\/svg>([A-Za-z]+)<\/li>/g)].map((m) => m.slice(1)), [
    ["dark", "dark", "Dark"],
    ["light", "light", "Light"],
    ["system", "system", "System"],
  ]);
  assert.equal(markup.match(/<button/g)?.length, 2);
  assert.match(markup, /<meta name="color-scheme" content="dark light">/);
  assert.equal(markup.match(/html\.light\{/g)?.length, 1);
  assert.equal(body.match(/<style>/g)?.length, 1);
  assert.deepEqual([...body.matchAll(/url\("([^"]*)"\)/g)].map((m) => m[1]), [
    "/fonts/oswald/oswald-wght.ttf",
    "/fonts/barlow-condensed/barlow-condensed-600.ttf",
    "/fonts/geist/geist-wght.ttf",
  ]);
  // The signed-out /sign-in layout: brand header, Account kicker, "Sign in" heading, the toned note, the lede and the one
  // primary Sign in action, the same POST form to /auth/login as /sign-in. No links.
  assert.deepEqual([...body.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), []);
  assert.deepEqual([...body.matchAll(/<form[^>]*>/g)].map((m) => m[0]), ['<form class="actions" method="post" action="/auth/login">']);
  assert.match(body, /<button class="button" type="submit">Sign in<\/button>/);
  assert.match(body, /<header data-testid="entry-brand-column"><div class="bar"><div class="brand" data-testid="brand-mark">/);
  assert.match(body, /<div class="kicker">Account<\/div><h1 id="signed-out-title">Sign in<\/h1>/);
  assert.match(body, /<p class="lede">Sign in with your /);
  assert.ok(body.indexOf('data-testid="brand-label"') < body.indexOf("<main"));
  assert.match(body, /:root\{color-scheme:dark;--background:oklch\(0\.147 0\.004 49\.3\);--foreground:oklch\(0\.986 0\.002 67\.8\)/);
  assert.deepEqual(headerList(response), headerList(statusPage(response.status, "t", "m")));
  assert.deepEqual(headerList(response), [
    ["cache-control", "no-store"],
    ["content-type", "text/html; charset=utf-8"],
    ["referrer-policy", "no-referrer"],
    ["x-content-type-options", "nosniff"],
  ]);
}

describe("GET /auth/logout-return", () => {
  for (const [outcome, text] of Object.entries(OUTCOMES)) {
    it(`shows the recorded ${outcome} outcome once, styled, and clears the cookie in the same response`, async () => {
      reply = () => Response.json({ outcome });
      const response = await get(logout(REF));
      const body = await response.text();
      assert.equal(response.status, 200);
      assertPage(body, response);
      assert.deepEqual(setCookies(response), [CLEARED]);
      assert.deepEqual(outcomeCalls(), [{ url: `${CORE}/internal/v1/auth/provider-logout/return`, method: "POST", body: { logout_ref: REF } }]);
      assert.equal(firstMainParagraph(body), text);
      assert.match(body, /<title>Signed out<\/title>/);
      assert.match(body, /<h1 id="signed-out-title">Sign in<\/h1>/);
      assert.deepEqual(noteTones(body), [OUTCOME_TONES[outcome]]);
      assert.ok(!body.includes(REF));
    });
  }

  for (const [label, cookie] of [
    ["no cookie header", undefined],
    ["no logout cookie", "other=1"],
    ["a malformed reference", logout("not-a-reference")],
    ["a duplicate reference", `${logout(REF)}; ${logout(REF)}`],
    ["the loopback cookie name under https", `logout=${REF}`],
  ]) {
    it(`claims no outcome and asks core nothing for ${label}, and still clears the cookie`, async () => {
      const response = await get(cookie);
      const body = await response.text();
      assert.equal(response.status, 200);
      assertPage(body, response);
      assert.deepEqual(setCookies(response), [CLEARED]);
      assert.deepEqual(outcomeCalls(), []);
      assert.equal(firstMainParagraph(body), NOTHING);
      assert.match(body, /<title>Signed out<\/title>/);
      assert.deepEqual(noteTones(body), ["info"]);
      assert.ok(!body.includes("Signed out of this application"));
    });
  }

  for (const [label, answer] of [
    ["core unavailable", () => Response.json({ error: "unavailable" }, { status: 503 })],
    ["core refusing the reference", () => Response.json({ error: "invalid" }, { status: 400 })],
    ["an unknown outcome", () => Response.json({ outcome: "provider_session_revoked_and_more" })],
    ["a non-object answer", () => new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } })],
    ["a network failure", () => Promise.reject(new TypeError("fetch failed"))],
  ]) {
    it(`answers 503 without an outcome for ${label}, and still clears the cookie`, async () => {
      reply = answer;
      const response = await get(logout(REF));
      const body = await response.text();
      assert.equal(response.status, 503);
      assertPage(body, response);
      assert.deepEqual(setCookies(response), [CLEARED]);
      assert.equal(outcomeCalls().length, 1);
      assert.equal(firstMainParagraph(body), UNREADABLE);
      assert.match(body, /<title>Sign-out status unavailable<\/title>/);
      assert.match(body, /<h1 id="signed-out-title">Sign in<\/h1>/);
      assert.deepEqual(noteTones(body), ["bad"]);
      assert.ok(!body.includes("Signed out of this application"));
      assert.ok(!body.includes(REF));
    });
  }

  it("answers 503 with no cookie and no core read when the cookie profile is unavailable", async () => {
    process.env.IDENTITY_COOKIE_PROFILE = "bogus";
    const response = await get(logout(REF));
    const body = await response.text();
    assert.equal(response.status, 503);
    assertPage(body, response);
    assert.deepEqual(setCookies(response), []);
    assert.deepEqual(calls, []);
    assert.equal(firstMainParagraph(body), NO_PROFILE);
    assert.match(body, /<title>Sign-out status unavailable<\/title>/);
    assert.deepEqual(noteTones(body), ["bad"]);
    assert.match(body, /<p data-testid="brand-label">Test Product<\/p>/);
  });

  it("clears the loopback-http cookie without Secure under that profile", async () => {
    process.env.IDENTITY_COOKIE_PROFILE = "loopback-http";
    const response = await get(`logout=${REF}`);
    const body = await response.text();
    assert.equal(response.status, 200);
    assertPage(body, response);
    assert.deepEqual(setCookies(response), ["logout=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"]);
    assert.deepEqual(setCookies(response), [clearCookie("logout", "loopback-http")]);
    assert.equal(outcomeCalls().length, 1);
    assert.deepEqual(brandingCalls(), []);
    assert.match(body, /<p data-testid="brand-label">Test Product<\/p>/);
  });

  it("draws the Organization's brand text and logo in the header, escaped, after the outcome read", async () => {
    reply = (url) =>
      url.includes("/branding/public")
        ? Response.json({ revision: 1, display_label: "Acme <b> & Co", light: {}, dark: {}, logo: { v: "0123456789ab", content_type: "image/png" } })
        : Response.json({ outcome: "provider_session_revoked" });
    const response = await get(logout(REF));
    const body = await response.text();
    assert.equal(response.status, 200);
    assertPage(body, response);
    assert.match(body, /<img src="\/branding\/logo\?v=0123456789ab" alt="" height="40" data-testid="brand-logo">/);
    assert.match(body, /<p data-testid="brand-label">Acme &#60;b&#62; &#38; Co<\/p>/);
    assert.ok(!body.includes("<b>"));
    assert.match(body, /<p class="lede">Sign in with your Test Product identity\./);
    assert.equal(firstMainParagraph(body), OUTCOMES.provider_session_revoked);
    assert.equal(outcomeCalls().length, 1);
    assert.equal(brandingCalls().length, 1);
    assert.ok(calls.findIndex((c) => c.url.includes("/provider-logout/return")) < calls.findIndex((c) => c.url.includes("/branding/public")));
  });

  it("draws the product name when the Organization's branding has no display label", async () => {
    reply = (url) => (url.includes("/branding/public") ? Response.json({ revision: 2, light: {}, dark: {} }) : Response.json({ outcome: "local_revoked" }));
    const response = await get(logout(REF));
    const body = await response.text();
    assert.equal(response.status, 200);
    assertPage(body, response);
    assert.doesNotMatch(body, /<img/);
    assert.match(body, /<p data-testid="brand-label">Test Product<\/p>/);
    assert.equal(brandingCalls().length, 1);
    assert.equal(firstMainParagraph(body), OUTCOMES.local_revoked);
  });

  it("keeps the product name as text alone when the branding read fails, without changing the outcome", async () => {
    reply = (url) => (url.includes("/branding/public") ? Response.json({ error: "unavailable" }, { status: 503 }) : Response.json({ outcome: "local_revoked" }));
    const response = await get(logout(REF));
    const body = await response.text();
    assert.equal(response.status, 200);
    assertPage(body, response);
    assert.doesNotMatch(body, /<img/);
    assert.match(body, /<p data-testid="brand-label">Test Product<\/p>/);
    assert.equal(firstMainParagraph(body), OUTCOMES.local_revoked);
    assert.deepEqual(noteTones(body), ["ok"]);
    assert.deepEqual(setCookies(response), [CLEARED]);
  });

  it("serves one fixed appearance script, identical for every outcome and request and equal to the constant", async () => {
    const scripts = new Set();
    for (const outcome of Object.keys(OUTCOMES)) {
      reply = () => Response.json({ outcome });
      scripts.add(scriptOf(await (await get(logout(REF), { "user-agent": `client-${outcome}` })).text())[0]);
    }
    scripts.add(scriptOf(await (await get(undefined)).text())[0]);
    reply = () => Response.json({ error: "unavailable" }, { status: 503 });
    scripts.add(scriptOf(await (await get(logout(REF))).text())[0]);
    assert.equal(scripts.size, 1);
    const [script] = [...scripts];
    assert.equal(script, APPEARANCE_SCRIPT);
    assert.ok(script.length > 0);
    // Browser storage is exactly the app's own appearance key (lib/appearance.ts), read once and written once.
    assert.equal(script.match(/localStorage/g)?.length, 2);
    assert.doesNotMatch(script, /sessionStorage|indexedDB|document\.cookie/);
    assert.match(script, /K = "appearance-mode"/);
    assert.match(script, /prefers-color-scheme: dark/);
    // Without a stored or readable choice the mode is Dark.
    assert.match(script, /var cur = "dark";/);
    assert.match(script, /\} catch \(e\) \{\}\n    return "dark";\n  \}/);
    // Reviewable source, not a minified line; every trigger click toggles (a synthesized click from assistive technology or
    // element.click() included), and the keyboard paths prevent the button's own activation (Space also on keyup).
    assert.ok(script.split("\n").length > 100 && Math.max(...script.split("\n").map((l) => l.length)) < 130);
    assert.doesNotMatch(script, /\.detail|\bisTrusted\b/);
    assert.match(script, /T\.addEventListener\("click", function \(\) \{\n    show\(!shown\);\n  \}\);/);
    assert.match(script, /T\.addEventListener\("keyup", function \(e\) \{\n    if \(e\.key === " "\) e\.preventDefault\(\);\n  \}\);/);
    assert.equal(script.match(/e\.preventDefault\(\)/g)?.length, 9);
  });

  it("reflects nothing from the request: a hostile query string and headers change no byte of the body", async () => {
    reply = () => Response.json({ outcome: "provider_session_revoked" });
    const plain = await (await get(logout(REF))).text();
    const hostile = "<script>alert(1)</script>\"'&";
    const query = `?next=${encodeURIComponent(hostile)}&x=${encodeURIComponent("https://evil.test/")}&outcome=local_revoked`;
    const noisy = await (
      await get(
        `${logout(REF)}; x=${encodeURIComponent(hostile)}`,
        { referer: `https://evil.test/${hostile}`, "user-agent": hostile, "accept-language": hostile, "x-forwarded-host": "evil.test" },
        query,
      )
    ).text();
    assert.equal(noisy, plain);
    const queried = await (await get(logout(REF), {}, query)).text();
    assert.equal(queried, plain);
    const none = await (await get(`x=${encodeURIComponent(hostile)}`, {}, query)).text();
    assert.ok(!none.includes("alert") && !none.includes("evil.test") && !none.includes("next="));
  });
});

describe("other methods on /auth/logout-return", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    it(`${method} is 405 Allow: GET, no-store, without a cookie or a core read`, async () => {
      const response = route[method]();
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("allow"), "GET");
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(setCookies(response), []);
      assert.match(await response.text(), /<h1>Method not allowed<\/h1>/);
      assert.deepEqual(calls, []);
    });
  }
  it("exports exactly GET and the five refused methods besides dynamic", () => {
    assert.deepEqual(Object.keys(route).sort(), ["DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT", "dynamic"]);
    assert.equal(route.dynamic, "force-dynamic");
  });
});

describe("signedOutPage", () => {
  it("escapes its fixed text and appends cookies in order", async () => {
    const frame = { name: "Brand", logoVersion: null, productName: "Product" };
    const response = signedOutPage(200, frame, "ok", "Out <now> & \"then\"", "It's <b>fixed</b>", "a=; Max-Age=0", "b=; Max-Age=0");
    const body = await response.text();
    assert.match(body, /<title>Out &#60;now&#62; &#38; &#34;then&#34;<\/title>/);
    assert.equal(firstMainParagraph(body), "It&#39;s &#60;b&#62;fixed&#60;/b&#62;");
    assert.ok(!body.includes("<b>") && !body.includes("<now>"));
    assert.deepEqual(setCookies(response), ["a=; Max-Age=0", "b=; Max-Age=0"]);
    assertPage(body, response);
  });

  it("encodes the logo version and escapes the brand and product names", async () => {
    const frame = { name: "A \"B\" <C>", logoVersion: "x y&z", productName: "P<Q>" };
    const body = await signedOutPage(200, frame, "info", "t", "m").text();
    assert.match(body, /<img src="\/branding\/logo\?v=x%20y%26z" alt="" height="40" data-testid="brand-logo">/);
    assert.match(body, /<p data-testid="brand-label">A &#34;B&#34; &#60;C&#62;<\/p>/);
    assert.match(body, /Sign in with your P&#60;Q&#62; identity\./);
    assert.deepEqual(noteTones(body), ["info"]);
  });
});

// N8a (Plan r5 §10.2): the complete response contract of every GET path in one table (status, note tone, closed message,
// the exact header list with the route's Set-Cookie values in their place, the cookie cleared on every path that has a
// cookie profile), plus the renderer's header literal and append order and the route's cleared-cookie calls from source.
const { readFileSync } = await import("node:fs");

const FIXED_HEADERS = [
  ["cache-control", "no-store"],
  ["content-type", "text/html; charset=utf-8"],
  ["referrer-policy", "no-referrer"],
];
const LAST_HEADER = ["x-content-type-options", "nosniff"];
// Fetch Headers iteration sorts the names and lists each Set-Cookie value separately, in the order it was appended.
const exactHeaders = (cookies) => [...FIXED_HEADERS, ...cookies.map((c) => ["set-cookie", c]), LAST_HEADER];

describe("N8a: every GET path's status, tone, closed message and exact headers", () => {
  const paths = [
    ...Object.entries(OUTCOMES).map(([outcome, text]) => [
      `outcome ${outcome}`,
      () => {
        reply = () => Response.json({ outcome });
      },
      logout(REF),
      200,
      OUTCOME_TONES[outcome],
      text,
      [CLEARED],
    ]),
    ["no reference", () => {}, undefined, 200, "info", NOTHING, [CLEARED]],
    [
      "core unavailable",
      () => {
        reply = () => Response.json({ error: "unavailable" }, { status: 503 });
      },
      logout(REF),
      503,
      "bad",
      UNREADABLE,
      [CLEARED],
    ],
    [
      "no cookie profile",
      () => {
        process.env.IDENTITY_COOKIE_PROFILE = "bogus";
      },
      logout(REF),
      503,
      "bad",
      NO_PROFILE,
      [],
    ],
  ];
  for (const [label, arrange, cookie, status, tone, message, cookies] of paths) {
    it(`${label}: ${status}, tone ${tone}, its closed message, and exactly the fixed headers with its Set-Cookie values`, async () => {
      arrange();
      const response = await get(cookie);
      const body = await response.text();
      assert.equal(response.status, status);
      assert.deepEqual(noteTones(body), [tone]);
      assert.equal(firstMainParagraph(body), message);
      assert.deepEqual(setCookies(response), cookies);
      assert.deepEqual([...response.headers.entries()], exactHeaders(cookies));
    });
  }

  it("signedOutPage: exactly the fixed headers, then each Set-Cookie value in the order given", () => {
    const frame = { name: "Brand", logoVersion: null, productName: "Product" };
    for (const cookies of [[], ["b=; Max-Age=0"], ["b=; Max-Age=0", "a=; Max-Age=0"]]) {
      const response = signedOutPage(200, frame, "ok", "t", "m", ...cookies);
      assert.deepEqual([...response.headers.entries()], exactHeaders(cookies));
      assert.deepEqual(setCookies(response), cookies);
    }
  });

  it("the renderer's header literal is the four fixed headers in order, and the cookies are appended after them", () => {
    const src = readFileSync(new URL("../../app/auth/logout-return/signed-out-page.ts", import.meta.url), "utf8");
    const literal = src.match(/const HEADERS: Readonly<Record<string, string>> = \{\n([\s\S]*?)\n\};/)?.[1] ?? "";
    assert.deepEqual(
      literal.split("\n").map((line) => line.trim()),
      ['"Cache-Control": "no-store",', '"X-Content-Type-Options": "nosniff",', '"Referrer-Policy": "no-referrer",', '"Content-Type": "text/html; charset=utf-8",'],
    );
    assert.match(src, /const headers = new Headers\(HEADERS\);\n {2}for \(const cookie of cookies\) headers\.append\("Set-Cookie", cookie\);\n {2}return new Response\(body, \{ status, headers \}\);/);
  });

  it("the route passes the cleared cookie on every GET page except the one without a cookie profile", () => {
    const src = readFileSync(new URL("../../app/auth/logout-return/route.ts", import.meta.url), "utf8");
    const pages = [...src.matchAll(/signedOutPage\(([^;]*)\);/g)].map((m) => m[1]);
    assert.equal(pages.length, 4);
    assert.deepEqual(
      pages.map((args) => args.endsWith(", cleared")),
      [false, true, true, true],
    );
    assert.match(src, /if \(profile === undefined\) \{\s*return signedOutPage\(503, /);
  });
});
