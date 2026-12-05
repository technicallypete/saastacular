import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { request as playwrightRequest, type APIRequestContext, type Browser, type BrowserContext, type Cookie, type Page, type TestInfo } from "@playwright/test";

import { expectAxeClean } from "./support/contrast";
import { expectFocusMotion } from "./support/form-controls";
import { APPEARANCE_STORAGE_KEY } from "@/lib/appearance";
import { contextAppearanceState } from "./support/appearance-seed";
import { copiedAddressLink, issuedAddressLink } from "./support/invitation-link";
import { chooseOption } from "./support/modes";
import { expect, test } from "./support/page-errors";
import { observe, sanitizeHtml, sanitizeUrl } from "./support/sanitize";

// L2 identity scenarios (G004 Plan r5 §8.2, r2 §8.2; docs/foundation/IDENTITY.md) in the disposable HTTPS identity
// environment: the real web and core images, PostgreSQL, the pinned WorkOS emulator and the TLS test proxy
// (infra/compose/identity.yml). Every page request of every browser context is captured and must stay on the app
// origins under test and the emulator (E-NET-1). Direct core, replica, web and emulator calls run only in separate
// driver request contexts without shared storage (E-NET-3). The emulator does not model hosted MFA, SSO reuse or a
// same-sid callback; those are L1, L3 and MQ evidence (IDENTITY.md). Pages that answer an error status are opened in
// extra pages, so the default page's S-ERRORS check covers only flows that end on a normal page.

const ORIGIN_A = "https://org-a.localhost:543";
const ORIGIN_B = "https://org-b.localhost:543";
const ATTACKER = "https://attacker.localhost:543";
const EMULATOR = "http://emulator:4100";
const CORE = "http://core:8180";
const CORE_REPLICA = "http://core-replica:8180";
const WEB_DIRECT = "http://127.0.0.1:3000";
const FORM = "application/x-www-form-urlencoded";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

type Credentials = { email: string; password: string };
type SeedUser = Credentials & { name: string; first_name: string; last_name: string };
type Seed = { users: SeedUser[]; canaries: Record<string, string>; emulator_api_key: string };
const SEED = JSON.parse(readFileSync("/identity/browser/users.json", "utf8")) as Seed;
function seeded(name: string): SeedUser {
  const found = SEED.users.find((u) => u.name === name);
  if (!found) throw new Error(`seed user ${name} missing`);
  return found;
}
const ALICE = seeded("alice");
const BOB = seeded("bob");
const CAROL = seeded("carol");
const HOSTILE = seeded("hostile");
const FRANK = seeded("frank");

function canary(): string {
  const value = `Cx${randomBytes(10).toString("hex")}`;
  observe(value);
  return value;
}

// --- page traffic (E-NET-1/2), extra contexts and drivers ---------------------------------------------------------------
type Tracking = { origins: Set<string>; allowed: Set<string>; contexts: BrowserContext[]; drivers: APIRequestContext[] };
let tracking: Tracking;

function track(context: BrowserContext) {
  context.on("request", (request) => {
    const url = request.url();
    if (/^https?:/.test(url)) tracking.origins.add(new URL(url).origin);
  });
}

test.beforeEach(async ({ context }) => {
  tracking = { origins: new Set(), allowed: new Set([ORIGIN_A, ORIGIN_B, EMULATOR]), contexts: [], drivers: [] };
  track(context);
});

test.afterEach(async () => {
  for (const c of tracking.contexts) await c.close();
  for (const d of tracking.drivers) await d.dispose();
  const outside = [...tracking.origins].filter((o) => !tracking.allowed.has(o));
  expect(outside, "E-NET-1: page requests outside the app origins under test and the emulator").toEqual([]);
});

// Another browser profile with the project's appearance, captured like the default context.
async function open(browser: Browser, testInfo: TestInfo): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: ORIGIN_A,
    colorScheme: testInfo.project.use.colorScheme,
    viewport: testInfo.project.use.viewport,
    storageState: contextAppearanceState(testInfo, ORIGIN_A),
  });
  track(context);
  tracking.contexts.push(context);
  return { context, page: await context.newPage() };
}

// A driver: a separate request context with no shared storage; never a page (E-NET-3).
async function driver(): Promise<APIRequestContext> {
  const d = await playwrightRequest.newContext();
  tracking.drivers.push(d);
  return d;
}

// --- sign-in through the emulator's hosted page ------------------------------------------------------------------------
async function atEmulator(page: Page) {
  await page.waitForURL((u) => u.origin === EMULATOR);
}

async function enterCredentials(page: Page, who: Credentials) {
  await atEmulator(page);
  await page.locator("#email").fill(who.email);
  await page.getByRole("button", { name: "Continue" }).click();
  const password = page.locator('input[name="password"]');
  await password.fill(who.password);
  await password.press("Enter");
}

// Completes the hosted sign-in and waits to be back on an application origin.
async function completeAtEmulator(page: Page, who: Credentials) {
  await enterCredentials(page, who);
  await page.waitForURL((u) => u.origin !== EMULATOR);
}

// Opens ORIGIN's sign-in page (returning to /account), submits it and stops on the emulator page.
async function startSignIn(page: Page, origin = ORIGIN_A) {
  await page.goto(`${origin}/sign-in?return_to=/account`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await atEmulator(page);
}

async function signIn(page: Page, who: Credentials, origin = ORIGIN_A) {
  await startSignIn(page, origin);
  await completeAtEmulator(page, who);
}

// Completes the emulator sign-in but never delivers the callback: the final emulator POST is fetched without following
// its redirect (redirect hops are not routable) and the browser is shown a placeholder. Returns the callback URL.
async function captureCallback(page: Page, who: Credentials): Promise<string> {
  let captured = "";
  const pattern = `${EMULATOR}/user_management/authorize`;
  await page.route(pattern, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch({ maxRedirects: 0 });
    const location = response.headers()["location"] ?? "";
    if (/^https:\/\/org-[ab]\.localhost:543\/auth\/callback\?/.test(location)) {
      captured = location;
      return route.fulfill({ status: 200, contentType: "text/plain", body: "callback captured" });
    }
    return route.fulfill({ response });
  });
  await enterCredentials(page, who);
  await expect.poll(() => captured).not.toBe("");
  await page.unroute(pattern);
  const url = new URL(captured);
  observe(url.searchParams.get("code"));
  observe(url.searchParams.get("state"));
  return captured;
}

function statusOf(url: string): string | null {
  return new URL(url).searchParams.get("status");
}

function pathOf(url: string): string {
  return new URL(url).pathname;
}

// --- observations -------------------------------------------------------------------------------------------------------
async function sessionCookie(context: BrowserContext, origin = ORIGIN_A): Promise<Cookie | undefined> {
  const cookie = (await context.cookies(origin)).find((c) => c.name === "__Host-sid");
  observe(cookie?.value);
  return cookie;
}

async function sessionValue(context: BrowserContext, origin = ORIGIN_A): Promise<string> {
  const cookie = await sessionCookie(context, origin);
  expect(cookie?.value).toMatch(SECRET);
  return cookie!.value;
}

async function bindingCookie(context: BrowserContext, origin = ORIGIN_A): Promise<Cookie | undefined> {
  const cookie = (await context.cookies(origin)).find((c) => c.name === "__Host-login");
  observe(cookie?.value);
  return cookie;
}

// Browser-side calls run as same-origin fetches from a helper page of the context: Chromium resolves *.localhost and
// trusts the pinned key (the Node request client does neither), and the calls carry exactly the browser's cookies.
const apiPages = new WeakMap<BrowserContext, Map<string, Page>>();
async function apiPage(context: BrowserContext, origin: string): Promise<Page> {
  let byOrigin = apiPages.get(context);
  if (!byOrigin) apiPages.set(context, (byOrigin = new Map()));
  let p = byOrigin.get(origin);
  if (!p || p.isClosed()) {
    p = await context.newPage();
    await p.goto(`${origin}/api/health`);
    byOrigin.set(origin, p);
  }
  return p;
}

type Account = { status: number; body: Record<string, unknown> };
async function account(context: BrowserContext, origin = ORIGIN_A): Promise<Account> {
  const p = await apiPage(context, origin);
  const r = await p.evaluate(async () => {
    const res = await fetch("/api/account", { cache: "no-store" });
    return { status: res.status, cacheControl: res.headers.get("cache-control"), body: (await res.json()) as Record<string, unknown> };
  });
  expect(r.cacheControl).toBe("no-store");
  return { status: r.status, body: r.body };
}

async function accountId(context: BrowserContext, origin = ORIGIN_A): Promise<string> {
  const a = await account(context, origin);
  expect(a.status).toBe(200);
  expect(a.body.id).toMatch(UUID);
  return a.body.id as string;
}

// G016 A2 cookie replay: a fresh browser profile holding only `value` as its __Host-sid for origin, so the browser sends
// exactly that value as the Cookie header to origin's /api/account (the Node request client neither resolves *.localhost
// nor trusts the pinned key). Returns /api/account's answer there; the profile is tracked and closed like any other.
async function replayAt(browser: Browser, testInfo: TestInfo, value: string, origin: string): Promise<Account> {
  const replay = await open(browser, testInfo);
  await replay.context.addCookies([{ name: "__Host-sid", value, url: origin, secure: true, httpOnly: true, sameSite: "Lax" }]);
  return account(replay.context, origin);
}

type Posted = { status: number; redirected: boolean; cacheControl: string | null; text: string };
// A same-origin POST from the browser with this body and Content-Type (the browser adds Origin itself).
async function browserPost(context: BrowserContext, path: string, body: string, contentType: string | null, origin = ORIGIN_A): Promise<Posted> {
  const p = await apiPage(context, origin);
  return p.evaluate(
    async ({ path, body, contentType }) => {
      const headers: Record<string, string> = {};
      if (contentType !== null) headers["content-type"] = contentType;
      const res = await fetch(path, { method: "POST", body, headers, redirect: "manual", cache: "no-store" });
      const redirected = res.type === "opaqueredirect";
      return { status: res.status, redirected, cacheControl: res.headers.get("cache-control"), text: redirected ? "" : await res.text() };
    },
    { path, body, contentType },
  );
}

// The CSRF token rendered into this page's account forms (all three carry the same value). G063: scoped to the Sign-out
// forms, since /account also embeds the MCP connection manager's forms.
async function csrfOf(page: Page): Promise<string> {
  const values = await page.locator('#sign-out input[name="csrf_token"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(values).toHaveLength(3);
  expect(new Set(values).size).toBe(1);
  expect(values[0]).toMatch(SECRET);
  observe(values[0]);
  return values[0];
}

// G016 A2: core answers a session only for the tenant origin it is bound to, so the caller names that origin
// explicitly (no default); it is encoded once, as web's own identity client does.
async function coreSession(d: APIRequestContext, base: string, credential: string, origin: string): Promise<number> {
  const r = await d.get(`${base}/internal/v1/auth/session?origin=${encodeURIComponent(origin)}`, { headers: { Authorization: `Session ${credential}` } });
  return r.status();
}

function signOutButton(page: Page, which: "local" | "all" | "provider") {
  const name = { local: "Sign out", all: "Sign out everywhere", provider: "Sign out and revoke WorkOS session" }[which];
  return page.getByRole("button", { name, exact: true });
}

// --- the emulator's administration (driver; the run's per-run emulator API key) ---------------------------------------
async function emulatorAdmin() {
  const d = await driver();
  const headers = { Authorization: `Bearer ${SEED.emulator_api_key}` };
  return {
    async userId(email: string): Promise<string> {
      const r = await d.get(`${EMULATOR}/user_management/users`, { headers, params: { email } });
      expect(r.status()).toBe(200);
      const data = ((await r.json()) as { data: { id: string }[] }).data;
      expect(data).toHaveLength(1);
      return data[0].id;
    },
    // The user's live provider sessions; the emulator drops a session from this list when it is revoked.
    async sessions(userId: string): Promise<Set<string>> {
      const r = await d.get(`${EMULATOR}/user_management/users/${userId}/sessions`, { headers, params: { limit: 100 } });
      expect(r.status()).toBe(200);
      const body = (await r.json()) as { data: { id: string; status: string }[]; list_metadata: { after: string | null } };
      expect(body.list_metadata.after, "one page of sessions").toBeNull();
      expect(body.data.every((s) => s.status === "active")).toBe(true);
      return new Set(body.data.map((s) => s.id));
    },
    async create(user: Credentials & { first_name: string; last_name: string }): Promise<string> {
      const r = await d.post(`${EMULATOR}/user_management/users`, { headers, data: { ...user, email_verified: true } });
      expect(r.status(), "emulator user creation").toBe(201);
      return ((await r.json()) as { id: string }).id;
    },
    async rename(userId: string, first: string, last: string) {
      const r = await d.put(`${EMULATOR}/user_management/users/${userId}`, { headers, data: { first_name: first, last_name: last } });
      expect(r.status(), "emulator user update").toBe(200);
    },
    async remove(userId: string) {
      const r = await d.delete(`${EMULATOR}/user_management/users/${userId}`, { headers });
      expect(r.status(), "emulator user deletion").toBe(204);
    },
    async failOnce(method: string, path: string, status: number) {
      const r = await d.post(`${EMULATOR}/_emulate/hooks`, { data: { method, path, status, count: 1 } });
      expect(r.status(), "emulator error hook").toBeLessThan(300);
    },
  };
}

// Sessions added to and removed from a user's live provider sessions between two observations.
function changes(before: Set<string>, after: Set<string>): { added: number; removed: number } {
  return { added: [...after].filter((id) => !before.has(id)).length, removed: [...before].filter((id) => !after.has(id)).length };
}

function freshUser(prefix: string): Credentials & { first_name: string; last_name: string } {
  const password = `Pw-${randomBytes(18).toString("hex")}`;
  observe(password);
  return { email: `${prefix}-${randomBytes(6).toString("hex")}@identity.test`, password, first_name: "Attr", last_name: "One" };
}

// =======================================================================================================================

test("[E-LOGIN] [A-1] interactive sign-in on org-a: session and binding cookies, account, no token in the page", async ({ page, context }, testInfo) => {
  // Anonymous /account goes to sign-in, returning to /account.
  await page.goto("/account");
  expect(pathOf(page.url())).toBe("/sign-in");
  expect(new URL(page.url()).searchParams.get("return_to")).toBe("/account");
  expect(await sessionCookie(context)).toBeUndefined();

  const authorize: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(`${EMULATOR}/user_management/authorize?`)) authorize.push(r.url());
  });
  await signIn(page, ALICE);
  expect(pathOf(page.url())).toBe("/account");
  expect(statusOf(page.url())).toBe("signed_in");
  await expect(page.getByTestId("status-message")).toHaveText("You are signed in.");
  await expect(page.getByTestId("display-name")).toHaveText("Alice Example");
  await expect(page.getByTestId("mfa-status")).toHaveText("Not verified by this application");

  // The hosted authorization request carries exactly the reviewed parameters (P-POS-1: the client ID is intended).
  expect(authorize).toHaveLength(1);
  const q = new URL(authorize[0]).searchParams;
  expect([...q.keys()].sort()).toEqual(["client_id", "code_challenge", "code_challenge_method", "provider", "redirect_uri", "response_type", "state"]);
  expect(q.get("redirect_uri")).toBe(`${ORIGIN_A}/auth/callback`);
  expect(q.get("code_challenge_method")).toBe("S256");
  expect(q.get("provider")).toBe("authkit");
  await testInfo.attach("authorize-request.txt", { body: sanitizeUrl(authorize[0]).text, contentType: "text/plain" });

  const sid = await sessionCookie(context);
  expect(sid).toMatchObject({ domain: "org-a.localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
  expect(sid?.value).toMatch(SECRET);
  const login = await bindingCookie(context);
  expect(login).toMatchObject({ domain: "org-a.localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
  expect(login!.expires - Date.now() / 1000).toBeLessThanOrEqual(600);

  const a = await account(context);
  expect(a.status).toBe(200);
  expect(Object.keys(a.body).sort()).toEqual(["auth_time", "display_name", "id", "mfa_assurance", "session_expires_at"]);
  expect(a.body).toMatchObject({ display_name: "Alice Example", mfa_assurance: "unknown" });

  // No credential or provider token reaches the URL, storage or HTML.
  const html = await page.content();
  expect(html).not.toContain(sid!.value);
  expect(html).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
  expect(page.url()).not.toMatch(/[?&](code|state)=/);
  const storage = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
  expect(storage).not.toContain(sid!.value);
  expect(storage).not.toMatch(/eyJ/);
  // The three Sign-out forms plus G063's embedded MCP create form (this member has no connections, so no row forms) and
  // G074's two Profile forms (name, avatar upload; no avatar is set, so no removal form).
  const saved = sanitizeHtml(html);
  expect(saved.replaced).toBe(6);
  await testInfo.attach("account.html", { body: saved.text, contentType: "text/html" });
});

test("[E-ORIGINS] the same user on org-b has the same account id; org-a's cookie never reaches org-b", async ({ page, context, browser }, testInfo) => {
  await signIn(page, ALICE);
  const idA = await accountId(context);
  expect(await sessionCookie(context, ORIGIN_B)).toBeUndefined();
  expect((await account(context, ORIGIN_B)).status).toBe(401);
  // G016 A2: org-a's session value replayed as org-b's cookie is refused (bound to org-a); the same replay at org-a works.
  const sidA = await sessionValue(context);
  expect((await replayAt(browser, testInfo, sidA, ORIGIN_B)).status).toBe(401);
  const control = await replayAt(browser, testInfo, sidA, ORIGIN_A);
  expect(control.status).toBe(200);
  expect(control.body.id).toBe(idA);
  await signIn(page, ALICE, ORIGIN_B);
  expect(new URL(page.url()).origin).toBe(ORIGIN_B);
  expect(await accountId(context, ORIGIN_B)).toBe(idA);
  const b = await sessionCookie(context, ORIGIN_B);
  expect(b?.domain).toBe("org-b.localhost");
  expect(b?.value).not.toBe((await sessionCookie(context, ORIGIN_A))?.value);
});

// G016 D-2(a): a tenant-host sign-in completes only for a current member, and a principal without an account cannot
// become one at a tenant host (nothing is created). The rename half uses frank, a seeded member whose name the test
// restores; a new provider user (a fresh address) is refused with not_member and gets no session. This denial is not
// email-reuse evidence: that mapping is by (issuer, subject), never email, stays TestMappingIsByIssuerAndSubject's.
test("[E-ATTR] a renamed user keeps its account; a new provider user without membership gets no account", async ({ page, context, browser }, testInfo) => {
  const admin = await emulatorAdmin();
  const frankId = await admin.userId(FRANK.email);
  await signIn(page, FRANK);
  const id1 = await accountId(context);
  expect((await account(context)).body.display_name).toBe(`${FRANK.first_name} ${FRANK.last_name}`);

  const renamed = `Renamed${randomBytes(3).toString("hex")}`;
  await admin.rename(frankId, renamed, "Person");
  try {
    const again = await open(browser, testInfo);
    await signIn(again.page, FRANK);
    expect(await accountId(again.context)).toBe(id1);
    expect((await account(again.context)).body.display_name).toBe(`${renamed} Person`);
  } finally {
    await admin.rename(frankId, FRANK.first_name, FRANK.last_name);
  }

  const user = freshUser("attr");
  const fresh = await admin.create(user);
  try {
    const reused = await open(browser, testInfo);
    await signIn(reused.page, user);
    expect(pathOf(reused.page.url())).toBe("/sign-in");
    expect(statusOf(reused.page.url())).toBe("not_member");
    await expect(reused.page.getByTestId("status-message")).toContainText("not a member of this workspace");
    expect(await sessionCookie(reused.context)).toBeUndefined();
    expect((await account(reused.context)).status).toBe(401);
  } finally {
    await admin.remove(fresh);
  }
});

test("[E-FIX] a planted session cookie is replaced at sign-in and stays unknown", async ({ page, context }) => {
  const planted = randomBytes(32).toString("base64url");
  observe(planted);
  await context.addCookies([{ name: "__Host-sid", value: planted, url: `${ORIGIN_A}/`, secure: true, httpOnly: true, sameSite: "Lax" }]);
  expect((await account(context)).status).toBe(401);
  await signIn(page, ALICE);
  const now = await sessionValue(context);
  expect(now).not.toBe(planted);
  const d = await driver();
  expect(await coreSession(d, CORE, planted, ORIGIN_A)).toBe(401);
  expect(await coreSession(d, CORE, now, ORIGIN_A)).toBe(200);
});

test("[E-CB-1] a pending sign-in for another user completing in a signed-in browser is refused and revoked", async ({ page, context }) => {
  await startSignIn(page); // pending transaction, to be completed as Carol
  const other = await context.newPage();
  await signIn(other, ALICE);
  const idA = await accountId(context);
  const before = await sessionValue(context);
  const admin = await emulatorAdmin();
  const carolId = await admin.userId(CAROL.email);
  const carolBefore = await admin.sessions(carolId);

  await completeAtEmulator(page, CAROL);
  expect(pathOf(page.url())).toBe("/account");
  expect(statusOf(page.url())).toBe("identity_conflict");
  await expect(page.getByTestId("display-name")).toHaveText("Alice Example");
  expect(await accountId(context)).toBe(idA);
  expect(await sessionValue(context)).toBe(before);
  // The refused sign-in had a validated token, so the provider created a session for Carol; core revoked exactly that
  // one (best effort): none of hers was added and none of her earlier sessions was touched.
  await expect.poll(async () => changes(carolBefore, await admin.sessions(carolId))).toEqual({ added: 0, removed: 0 });
});

test("[E-CB-2] two overlapping starts by one user: the first signs in, the second (a new provider session) rotates", async ({ page, context }) => {
  await startSignIn(page);
  const second = await context.newPage();
  await startSignIn(second);
  await completeAtEmulator(page, ALICE);
  expect(statusOf(page.url())).toBe("signed_in");
  const s1 = await sessionValue(context);
  await completeAtEmulator(second, ALICE);
  expect(statusOf(second.url())).toBe("session_rotated");
  const s2 = await sessionValue(context);
  expect(s2).not.toBe(s1);
  const d = await driver();
  expect(await coreSession(d, CORE, s1, ORIGIN_A)).toBe(401);
  expect(await coreSession(d, CORE, s2, ORIGIN_A)).toBe(200);
});

test("[E-CB-3] a replayed callback URL changes nothing", async ({ page, context }) => {
  await startSignIn(page);
  const callback = await captureCallback(page, ALICE);
  await page.goto(callback);
  expect(statusOf(page.url())).toBe("signed_in");
  const before = await sessionValue(context);
  await page.goto(callback);
  expect(pathOf(page.url())).toBe("/sign-in");
  expect(statusOf(page.url())).toBe("expired");
  expect(await sessionValue(context)).toBe(before);
  expect((await account(context)).status).toBe(200);
});

test("[E-CB-4] a callback opened in another browser is not consumed; the original browser completes", async ({ page, context, browser }, testInfo) => {
  await startSignIn(page);
  const callback = await captureCallback(page, ALICE);
  const other = await open(browser, testInfo);
  await other.page.goto(callback);
  expect(statusOf(other.page.url())).toBe("expired");
  expect(await sessionCookie(other.context)).toBeUndefined();
  await page.goto(callback);
  expect(statusOf(page.url())).toBe("signed_in");
  expect((await account(context)).status).toBe(200);
});

test("[E-CB-5] a wrong-binding callback leaves both transactions intact", async ({ page, browser }, testInfo) => {
  await startSignIn(page);
  const callback = await captureCallback(page, ALICE);
  const other = await open(browser, testInfo);
  await startSignIn(other.page); // the other browser's own pending transaction
  const probe = await other.context.newPage();
  await probe.goto(callback);
  expect(statusOf(probe.url())).toBe("expired");
  await page.goto(callback);
  expect(statusOf(page.url())).toBe("signed_in");
  await completeAtEmulator(other.page, BOB);
  expect(statusOf(other.page.url())).toBe("signed_in");
  expect((await account(other.context)).body.display_name).toBe("Bob Example");
});

test("[E-CB-6] login CSRF: an attacker's callback fed to a victim signs nobody in", async ({ page, context, browser }, testInfo) => {
  const attacker = await open(browser, testInfo);
  await startSignIn(attacker.page);
  const callback = await captureCallback(attacker.page, BOB);
  await page.goto(callback);
  expect(statusOf(page.url())).toBe("expired");
  expect((await account(context)).status).toBe(401);
  // Not consumed by the victim: it still completes in the attacker's own browser.
  await attacker.page.goto(callback);
  expect(statusOf(attacker.page.url())).toBe("signed_in");
});

test("[E-CB-7] [A-7] a canceled sign-in consumes its transaction and issues no session", async ({ page, context }) => {
  await startSignIn(page);
  const state = new URL(page.url()).searchParams.get("state");
  expect(state).toMatch(SECRET);
  observe(state);
  const description = canary();
  await page.goto(`${ORIGIN_A}/auth/callback?error=access_denied&error_description=${description}&state=${state}`);
  expect(pathOf(page.url())).toBe("/sign-in");
  expect(statusOf(page.url())).toBe("canceled");
  await expect(page.getByTestId("status-message")).toHaveText("Sign-in was canceled. Nothing was changed.");
  expect(await page.content()).not.toContain(description);
  expect(await sessionCookie(context)).toBeUndefined();
  await page.goto(`${ORIGIN_A}/auth/callback?code=${canary()}&state=${state}`);
  expect(statusOf(page.url())).toBe("expired");
  expect((await account(context)).status).toBe(401);
});

test("[E-CB-8] hostile return paths and forged Host or forwarding headers never change the destination", async ({ page, context }) => {
  await context.setExtraHTTPHeaders({ "X-Forwarded-Host": "evil.example", "X-Forwarded-Proto": "http", Forwarded: "host=evil.example;proto=http" });
  await page.goto(`${ORIGIN_A}/sign-in?return_to=https%3A%2F%2Fevil.example%2F`);
  expect(await page.locator('input[name="return_to"]').count()).toBe(0);
  // A crafted form with a hostile return path: the authorize redirect and the final landing stay allow-listed.
  const authorize: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(`${EMULATOR}/user_management/authorize?`)) authorize.push(r.url());
  });
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "return_to";
    input.value = "//evil.example/account";
    document.querySelector('form[action="/auth/login"]')!.appendChild(input);
  });
  await page.getByRole("button", { name: "Sign in" }).click();
  await completeAtEmulator(page, ALICE);
  expect(new URL(authorize[0]).searchParams.get("redirect_uri")).toBe(`${ORIGIN_A}/auth/callback`);
  expect(new URL(page.url()).origin).toBe(ORIGIN_A);
  expect(pathOf(page.url())).toBe("/");
  // Forged Host from a driver straight to web: the derived origin is refused and nothing reaches an endpoint.
  const d = await driver();
  const forged = await d.post(`${WEB_DIRECT}/auth/login`, {
    headers: { Host: "evil.example", Origin: "https://evil.example", "Content-Type": FORM },
    data: "return_to=%2Faccount",
    maxRedirects: 0,
  });
  expect(forged.status()).toBe(403);
  const cb = await d.get(`${WEB_DIRECT}/auth/callback?code=x&state=y`, { headers: { Host: "evil.example" }, maxRedirects: 0 });
  expect(cb.status()).toBe(303);
  expect(cb.headers()["location"]).toBe("/sign-in?status=failed");
});

test("[E-CB-10] a new provider session for the signed-in user rotates the session; old forms refuse until reload", async ({ page, context }) => {
  const pending = await context.newPage();
  await startSignIn(pending);
  await signIn(page, ALICE);
  const s1 = await sessionValue(context);
  const tab = await context.newPage();
  await tab.goto("/account");
  const t1 = await csrfOf(tab);
  const admin = await emulatorAdmin();
  const aliceId = await admin.userId(ALICE.email);
  const aliceBefore = await admin.sessions(aliceId);

  await completeAtEmulator(pending, ALICE);
  expect(statusOf(pending.url())).toBe("session_rotated");
  const s2 = await sessionValue(context);
  expect(s2).not.toBe(s1);
  const d = await driver();
  expect(await coreSession(d, CORE, s1, ORIGIN_A)).toBe(401);
  expect(await coreSession(d, CORE, s2, ORIGIN_A)).toBe(200);
  // The other tab's form still carries the old session's token: refused, nothing changes, until it reloads.
  await signOutButton(tab, "all").click();
  await expect(tab.getByRole("heading", { name: "Form expired" })).toBeVisible();
  expect((await account(context)).status).toBe(200);
  await tab.goto("/account");
  expect(await csrfOf(tab)).not.toBe(t1);
  // Rotation calls no provider revocation: the new provider session is added and none is removed.
  expect(changes(aliceBefore, await admin.sessions(aliceId))).toEqual({ added: 1, removed: 0 });
});

test("[E-PKCE] the victim's code injected into the attacker's transaction is rejected; nobody signs in", async ({ page, context, browser }, testInfo) => {
  const attacker = await open(browser, testInfo);
  await startSignIn(attacker.page);
  const attackerState = new URL(attacker.page.url()).searchParams.get("state")!;
  observe(attackerState);
  await startSignIn(page);
  const victimCallback = await captureCallback(page, ALICE);
  const victimCode = new URL(victimCallback).searchParams.get("code")!;
  await attacker.page.goto(`${ORIGIN_A}/auth/callback?code=${victimCode}&state=${attackerState}`);
  expect(statusOf(attacker.page.url())).toBe("failed");
  expect((await account(attacker.context)).status).toBe(401);
  expect((await account(context)).status).toBe(401);
  // The attacker's transaction was consumed by the rejected exchange.
  await attacker.page.goto(`${ORIGIN_A}/auth/callback?code=${victimCode}&state=${attackerState}`);
  expect(statusOf(attacker.page.url())).toBe("expired");
});

test("[E-CT] web form routes accept only form posts: JSON, text and multipart are refused unchanged", async ({ page, context }) => {
  await signIn(page, ALICE);
  await page.goto("/account");
  const token = await csrfOf(page);
  const boundary = "----identitytest";
  const multipart = `--${boundary}\r\nContent-Disposition: form-data; name="csrf_token"\r\n\r\n${token}\r\n--${boundary}--\r\n`;
  for (const path of ["/auth/logout", "/auth/logout-all", "/auth/provider-logout", "/auth/login"]) {
    for (const [body, type] of [
      [JSON.stringify({ csrf_token: token }), "application/json"],
      [`csrf_token=${token}`, "text/plain"],
      [multipart, `multipart/form-data; boundary=${boundary}`],
    ] as const) {
      const r = await browserPost(context, path, body, type);
      expect(r.status, `${path} ${type}`).toBe(415);
      expect(r.cacheControl).toBe("no-store");
    }
  }
  expect((await account(context)).status).toBe(200);
  const get = await context.newPage();
  const response = await get.goto("/auth/logout");
  expect(response?.status()).toBe(405);
  expect(response?.headers()["allow"]).toBe("POST");
  expect((await account(context)).status).toBe(200);
});

test("[E-CSRF] the rendered token works across reloads and tabs; missing, wrong, other-user, text and cross-site posts are refused", async ({ page, context, browser }, testInfo) => {
  await signIn(page, ALICE);
  await page.reload();
  const token = await csrfOf(page);
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  await bob.page.goto("/account");
  const bobToken = await csrfOf(bob.page);

  for (const [label, body] of [
    ["missing", ""],
    ["empty", "csrf_token="],
    ["mismatched", `csrf_token=${randomBytes(32).toString("base64url")}`],
    ["other user's", `csrf_token=${bobToken}`],
    ["repeated", `csrf_token=${token}&csrf_token=${token}`],
  ]) {
    const r = await browserPost(context, "/auth/logout-all", body, FORM);
    expect(r.status, label).toBe(label === "repeated" ? 400 : 403);
  }
  expect((await browserPost(context, "/auth/logout-all", `csrf_token=${token}`, "text/plain")).status).toBe(415);
  expect((await account(context)).status).toBe(200);
  expect((await account(bob.context)).status).toBe(200);

  // A cross-site page posting the real token is refused by origin (SameSite=Lax would still send the cookie).
  tracking.allowed.add(ATTACKER);
  const victim = await context.newPage();
  for (const attack of [`logout-all:token=${token}`, `logout:token=${token}`, "login", `provider-logout:text:token=${token}`]) {
    await victim.goto(`${ATTACKER}/#${encodeURIComponent(attack)}`);
    await victim.waitForURL((u) => u.origin === ORIGIN_A);
    await expect(victim.locator("h1")).toHaveText(attack.includes(":text") ? "Unsupported request" : "Request refused");
  }
  expect((await account(context)).status).toBe(200);

  // Two tabs: one signs out everywhere, the other's sign-out is then idempotent.
  const tab = await context.newPage();
  await tab.goto("/account");
  expect(await csrfOf(tab)).toBe(token);
  await signOutButton(tab, "all").click();
  await tab.waitForURL((u) => statusOf(u.href) === "signed_out_all");
  await signOutButton(page, "local").click();
  await page.waitForURL((u) => statusOf(u.href) === "signed_out");
  expect((await account(context)).status).toBe(401);
});

test("[E-LO-1] a repeated sign-out in another tab is idempotent and clears the cookie", async ({ page, context }) => {
  await signIn(page, ALICE);
  const tab = await context.newPage();
  await tab.goto("/account");
  await page.goto("/account");
  await signOutButton(page, "local").click();
  await page.waitForURL((u) => statusOf(u.href) === "signed_out");
  await expect(page.getByTestId("status-message")).toHaveText("You have signed out of this application.");
  expect(await sessionCookie(context)).toBeUndefined();
  await signOutButton(tab, "local").click();
  await tab.waitForURL((u) => statusOf(u.href) === "signed_out");
  expect(await sessionCookie(context)).toBeUndefined();
});

test("[E-LO-2] signing out everywhere without a live session is refused with 401", async ({ page, context }) => {
  await signIn(page, ALICE);
  const tab = await context.newPage();
  await tab.goto("/account");
  await page.goto("/account");
  await signOutButton(page, "local").click();
  await page.waitForURL((u) => statusOf(u.href) === "signed_out");
  const response = tab.waitForResponse((r) => r.url().endsWith("/auth/logout-all"));
  await signOutButton(tab, "all").click();
  expect((await response).status()).toBe(401);
  await expect(tab.getByRole("heading", { name: "Not signed in" })).toBeVisible();
});

test("[E-LO-3] a copied credential is dead after sign-out through web, core and the replica", async ({ page, context }) => {
  await signIn(page, ALICE);
  const value = await sessionValue(context);
  const d = await driver();
  expect(await coreSession(d, CORE, value, ORIGIN_A)).toBe(200);
  expect(await coreSession(d, CORE_REPLICA, value, ORIGIN_A)).toBe(200);
  await page.goto("/account");
  await signOutButton(page, "local").click();
  await page.waitForURL((u) => statusOf(u.href) === "signed_out");
  expect(await coreSession(d, CORE, value, ORIGIN_A)).toBe(401);
  expect(await coreSession(d, CORE_REPLICA, value, ORIGIN_A)).toBe(401);
  const viaWeb = await d.get(`${WEB_DIRECT}/api/account`, { headers: { Host: "org-a.localhost:543", Cookie: `__Host-sid=${value}` } });
  expect(viaWeb.status()).toBe(401);
});

test("[E-LO-4] signing out everywhere ends every session of that user only", async ({ page, context, browser }, testInfo) => {
  await signIn(page, ALICE);
  const second = await open(browser, testInfo);
  await signIn(second.page, ALICE);
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  await page.goto("/account");
  await signOutButton(page, "all").click();
  await page.waitForURL((u) => statusOf(u.href) === "signed_out_all");
  expect((await account(context)).status).toBe(401);
  expect((await account(second.context)).status).toBe(401);
  expect((await account(bob.context)).status).toBe(200);
});

// The logout reference cookie on ORIGIN, if any (its value is registered as an observed secret).
async function logoutCookie(context: BrowserContext, origin = ORIGIN_A): Promise<Cookie | undefined> {
  const cookie = (await context.cookies(origin)).find((c) => c.name === "__Host-logout");
  observe(cookie?.value);
  return cookie;
}

// Captures the logout references issued by POST /auth/provider-logout (from its Set-Cookie) and every request URL of the
// flow, so a test can prove the reference never travels in a URL (C7 addendum §2).
function watchProviderLogout(context: BrowserContext) {
  const refs: string[] = [];
  const urls: string[] = [];
  const hops: string[] = [];
  context.on("request", (r) => urls.push(r.url()));
  context.on("response", async (r) => {
    const u = new URL(r.url());
    if ([ORIGIN_A, ORIGIN_B].includes(u.origin)) hops.push(`${u.origin}${u.pathname} ${r.status()} ${r.headers()["location"] ?? "-"}`);
    if (u.pathname === "/auth/provider-logout" && r.request().method() === "POST") {
      for (const value of await r.headerValues("set-cookie")) {
        const m = /^__Host-logout=([A-Za-z0-9_-]{43}); Path=\/; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/.exec(value);
        if (m) {
          observe(m[1]);
          refs.push(m[1]);
        }
      }
    }
  });
  return { refs, urls, hops };
}

// Plants a logout cookie. Only a canonical reference can be a secret, so only such a value is registered; a deliberately
// malformed test literal is not (it also appears in the repository's tests).
async function putLogoutCookie(context: BrowserContext, value: string, origin = ORIGIN_A) {
  if (SECRET.test(value)) observe(value);
  await context.addCookies([{ name: "__Host-logout", value, url: origin, secure: true, httpOnly: true, sameSite: "Lax" }]);
}

function message(page: Page) {
  return page.locator("main p").first();
}

test("[E-LO-6] [E-LO-7] a failed provider revocation never redirects to the provider; the logout reference is one-use and never claims success", async ({ page, context, browser }, testInfo) => {
  await signIn(page, ALICE);
  const admin = await emulatorAdmin();
  await admin.failOnce("POST", "/user_management/sessions/revoke", 500);
  const flow = watchProviderLogout(context);
  await page.goto("/account");
  await signOutButton(page, "provider").click();
  await page.waitForURL((u) => u.origin === ORIGIN_A && pathOf(u.href) === "/auth/logout-return");
  await expect(message(page)).toHaveText("Signed out of this application. The WorkOS session for this sign-in could not be revoked or confirmed.");
  // N8c (Plan r5 §3.7): the styled outcome page keeps the route's status and the warning tone.
  expect(flow.hops).toContain(`${ORIGIN_A}/auth/logout-return 200 -`);
  await expect(page.getByTestId("status-message")).toHaveAttribute("data-tone", "bad");
  expect(flow.urls.filter((u) => u.startsWith(`${EMULATOR}/user_management/sessions/logout`))).toEqual([]);
  expect(flow.refs).toHaveLength(1);
  expect(flow.urls.filter((u) => u.includes(flow.refs[0]))).toEqual([]);
  expect(await page.content()).not.toContain(flow.refs[0]);
  expect(await logoutCookie(context)).toBeUndefined();
  expect((await account(context)).status).toBe(401);
  // E-LO-7: a spent, a forged and a malformed reference never claim a provider outcome; the sign-in page hands over
  // with a fixed 307 and every visit clears the cookie.
  for (const [value, text] of [
    [flow.refs[0], "Signed out of this application."],
    [randomBytes(32).toString("base64url"), "Signed out of this application."],
    ["not-a-reference", "There is no sign-out outcome to show here."],
  ]) {
    await putLogoutCookie(context, value);
    const hops = flow.hops.length;
    await page.goto("/sign-in");
    expect(pathOf(page.url())).toBe("/auth/logout-return");
    expect(flow.hops.slice(hops)).toContain(`${ORIGIN_A}/sign-in 307 /auth/logout-return`);
    await expect(message(page)).toHaveText(text);
    expect(await logoutCookie(context)).toBeUndefined();
  }
  // Without the cookie the sign-in page stays itself, and the return route has nothing to report.
  await page.goto("/sign-in");
  expect(pathOf(page.url())).toBe("/sign-in");
  await page.goto("/auth/logout-return");
  await expect(message(page)).toHaveText("There is no sign-out outcome to show here.");
  // The return route only reads notification state: a live session survives a visit with a reference.
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  await putLogoutCookie(bob.context, randomBytes(32).toString("base64url"));
  await bob.page.goto("/auth/logout-return");
  expect((await account(bob.context)).status).toBe(200);
  // N8c (Plan r5 §3.7): without script the outcome page is complete and Dark (the document default; the profile's saved
  // appearance is not read), shows the outcome and still clears the cookie.
  const scriptless = await browser.newContext({
    baseURL: ORIGIN_A,
    colorScheme: testInfo.project.use.colorScheme,
    viewport: testInfo.project.use.viewport,
    javaScriptEnabled: false,
    storageState: contextAppearanceState(testInfo, ORIGIN_A),
  });
  track(scriptless);
  tracking.contexts.push(scriptless);
  const noScript = await scriptless.newPage();
  await putLogoutCookie(scriptless, randomBytes(32).toString("base64url"));
  const answered = await noScript.goto("/auth/logout-return");
  expect(answered?.status(), "no-script outcome page status").toBe(200);
  await expect(noScript.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  await expect(noScript.locator("html")).not.toHaveClass(/(^|\s)light(\s|$)/);
  await expect(noScript.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(message(noScript)).toBeVisible();
  await expect(message(noScript)).toHaveText("Signed out of this application.");
  await expect(noScript.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(noScript.locator("[data-appearance-control]"), "the appearance control needs the script").toBeHidden();
  expect(await logoutCookie(scriptless)).toBeUndefined();
  // Duplicates (a raw header), other methods and caching, through web's own port.
  const d = await driver();
  const dup = await d.get(`${WEB_DIRECT}/auth/logout-return`, {
    headers: { Host: "org-a.localhost:543", Cookie: `__Host-logout=${flow.refs[0]}; __Host-logout=${flow.refs[0]}` },
    maxRedirects: 0,
  });
  expect(dup.status()).toBe(200);
  expect(await dup.text()).toContain("There is no sign-out outcome to show here.");
  expect(dup.headers()["cache-control"]).toBe("no-store");
  expect(dup.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value)).toEqual([
    "__Host-logout=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
  ]);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const r = await d.fetch(`${WEB_DIRECT}/auth/logout-return`, { method, headers: { Host: "org-a.localhost:543" }, maxRedirects: 0 });
    expect(r.status(), method).toBe(405);
    expect(r.headers()["allow"]).toBe("GET");
  }
  // N8c: OPTIONS, the route's other refused method, also answers 405.
  const options = await d.fetch(`${WEB_DIRECT}/auth/logout-return`, { method: "OPTIONS", headers: { Host: "org-a.localhost:543" }, maxRedirects: 0 });
  expect(options.status(), "OPTIONS").toBe(405);
  expect(options.headers()["allow"]).toBe("GET");
});

test("[E-LO-8] a confirmed provider revocation continues to the provider's logout and returns once, without a query, on both origins", async ({ page, context }) => {
  const admin = await emulatorAdmin();
  const aliceId = await admin.userId(ALICE.email);
  for (const origin of [ORIGIN_A, ORIGIN_B]) {
    await signIn(page, ALICE, origin);
    const before = await admin.sessions(aliceId);
    const flow = watchProviderLogout(context);
    await page.goto(`${origin}/account`);
    // N8c (Plan r5 §3.7): a saved Light appearance on this origin is honored by the outcome page (restored below).
    const prior = await page.evaluate((key) => window.localStorage.getItem(key), APPEARANCE_STORAGE_KEY);
    await page.evaluate((key) => window.localStorage.setItem(key, "light"), APPEARANCE_STORAGE_KEY);
    await signOutButton(page, "provider").click();
    await page.waitForURL((u) => u.origin === origin && pathOf(u.href) === "/auth/logout-return");
    const logoutRequests = flow.urls.filter((u) => u.startsWith(`${EMULATOR}/user_management/sessions/logout?`));
    expect(logoutRequests).toHaveLength(1);
    // The provider returns to exactly this origin's registered sign-in page, which hands over to the return route.
    expect(new URL(logoutRequests[0]).searchParams.get("return_to")).toBe(`${origin}/sign-in`);
    expect(flow.hops).toContain(`${origin}/sign-in 307 /auth/logout-return`);
    expect(flow.refs).toHaveLength(1);
    expect(flow.urls.filter((u) => u.includes(flow.refs[0]))).toEqual([]);
    expect(await page.content()).not.toContain(flow.refs[0]);
    await expect(message(page)).toHaveText("Signed out of this application. The WorkOS session for this sign-in was revoked.");
    expect(flow.hops).toContain(`${origin}/auth/logout-return 200 -`);
    await expect(page.getByTestId("status-message")).toHaveAttribute("data-tone", "ok");
    await expect(page.locator("html"), "the saved Light appearance").toHaveClass(/(^|\s)light(\s|$)/);
    await expect(page.getByRole("combobox", { name: "Appearance" })).toHaveAttribute("data-appearance-value", "light");
    await page.evaluate(([key, value]) => (value === null ? window.localStorage.removeItem(key) : window.localStorage.setItem(key, value)), [APPEARANCE_STORAGE_KEY, prior] as const);
    expect(await logoutCookie(context, origin)).toBeUndefined();
    expect((await account(context, origin)).status).toBe(401);
    // Exactly this sign-in's provider session was revoked.
    expect(changes(before, await admin.sessions(aliceId))).toEqual({ added: 0, removed: 1 });
    // The outcome is shown once: the sign-in page is plain again.
    await page.goto(`${origin}/sign-in`);
    expect(pathOf(page.url())).toBe("/sign-in");
  }
});

test("[E-CACHE] alternating users and browsers only ever see their own account; identity responses are no-store", async ({ page, context, browser }, testInfo) => {
  const cacheControl: string[] = [];
  const watch = (c: BrowserContext) =>
    c.on("response", (r) => {
      const u = new URL(r.url());
      if ([ORIGIN_A, ORIGIN_B].includes(u.origin) && /^\/(sign-in|account|api\/account|auth\/)/.test(u.pathname)) {
        cacheControl.push(`${u.pathname} ${r.headers()["cache-control"] ?? "(none)"}`);
      }
    });
  watch(context);
  await signIn(page, ALICE);
  const bob = await open(browser, testInfo);
  watch(bob.context);
  await signIn(bob.page, BOB);
  for (let i = 0; i < 3; i++) {
    await page.goto("/account");
    await expect(page.getByTestId("display-name")).toHaveText("Alice Example");
    await bob.page.goto("/account");
    await expect(bob.page.getByTestId("display-name")).toHaveText("Bob Example");
    expect((await account(context)).body.display_name).toBe("Alice Example");
    expect((await account(bob.context)).body.display_name).toBe("Bob Example");
  }
  expect(cacheControl.length).toBeGreaterThan(10);
  expect(cacheControl.filter((line) => !/\bno-store\b/.test(line))).toEqual([]);
});

test("[E-A11Y] sign-in, pending, canceled, error, signed-out and account states: keyboard and axe in both widths", async ({ page, context }) => {
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  const audit = async (p: Page, label: string) => {
    const results = await new AxeBuilder({ page: p }).withTags(tags).analyze();
    // G069: only the kit's white label on its #0075ff primary (where no tenant palette applies) is an OWNER-WAIVED
    // color-contrast node, recorded with its ratio; every other violation fails (support/contrast.ts expectAxeClean).
    expectAxeClean(results.violations, `axe (${label})`);
  };
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 800 });
    await page.goto("/sign-in?status=canceled");
    await audit(page, `${width} canceled`);
    await page.goto("/sign-in?status=signed_out");
    await audit(page, `${width} signed-out`);
    const width320 = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(width320, `no horizontal scroll at ${width}`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  // Keyboard: the sign-in button is reachable and submits. For the pending state, a later submit listener cancels
  // the navigation (the button's own listener runs first), so the busy state and the second-submit block stay visible.
  await page.goto("/sign-in");
  await audit(page, "sign-in");
  const button = page.getByRole("button", { name: "Sign in" });
  for (let i = 0; i < 20 && !(await button.evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await page.evaluate(() => {
    const w = window as unknown as { blocked: boolean[] };
    w.blocked = [];
    document.querySelector('form[action="/auth/login"]')!.addEventListener("submit", (e) => {
      w.blocked.push(e.defaultPrevented); // whether the button's own listener already blocked this submission
      e.preventDefault();
    });
  });
  await page.keyboard.press("Enter");
  const pending = page.getByRole("button", { name: "Signing in…" });
  await expect(pending).toHaveAttribute("aria-disabled", "true");
  await expect(pending).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Signing in…" })).toHaveCount(1);
  await audit(page, "pending");
  await page.keyboard.press("Enter");
  // The first submission went ahead; the button itself blocked the second.
  await expect.poll(() => page.evaluate(() => (window as unknown as { blocked: boolean[] }).blocked)).toEqual([false, true]);
  await expect(pending).toHaveAttribute("aria-disabled", "true");
  // Without the listener, the keyboard submission signs in.
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in" }).focus();
  await page.keyboard.press("Enter");
  await completeAtEmulator(page, ALICE);
  await audit(page, "account");
  // An error page (refused form) is a complete, accessible document too.
  const error = await context.newPage();
  await error.goto(`${ORIGIN_A}/auth/logout`);
  await audit(error, "405 page");
});

test("[A-3] forged assurance labels in the query and request headers change nothing", async ({ page, context }) => {
  await context.setExtraHTTPHeaders({ "X-MFA-Verified": "true", "X-User-Id": "00000000-0000-0000-0000-000000000000", "X-Role": "admin" });
  expect((await account(context)).status).toBe(401);
  await signIn(page, ALICE);
  await page.goto("/account?mfa=verified&amr=mfa&status=signed_in");
  await expect(page.getByTestId("mfa-status")).toHaveText("Not verified by this application");
  expect((await account(context)).body.mfa_assurance).toBe("unknown");
  const d = await driver();
  const forged = await d.get(`${CORE}/internal/v1/auth/session`, { headers: { "X-User-Id": "00000000-0000-0000-0000-000000000000", "X-MFA-Verified": "true" } });
  expect(forged.status()).toBe(401);
});

test("[E-NET-2] extra pages and popups are captured too; an injected page request to core is detected", async ({ page, context }) => {
  await signIn(page, ALICE);
  const extra = await context.newPage();
  await extra.goto("/account");
  const popupPromise = context.waitForEvent("page");
  await page.evaluate(() => window.open("/sign-in", "_blank"));
  const popup = await popupPromise;
  await popup.waitForLoadState();
  expect(pathOf(popup.url())).toBe("/sign-in");
  expect([...tracking.origins]).toContain(ORIGIN_A);
  // Negative control: a page navigating to core is captured, and the allow-list would fail it.
  const probe = await context.newPage();
  await probe.goto(`${CORE}/healthz`).catch(() => undefined);
  expect([...tracking.origins]).toContain(CORE);
  expect([...tracking.origins].filter((o) => !tracking.allowed.has(o))).toEqual([CORE]);
  tracking.origins.delete(CORE); // the control is spent here; the after-test assertion stays strict
});

test("[E-PRIVACY] a hostile display name renders as text for its owner only; the email never reaches the app", async ({ page, context, browser }, testInfo) => {
  await signIn(page, HOSTILE);
  await page.goto("/account");
  const expected = `${HOSTILE.first_name} ${HOSTILE.last_name}`;
  await expect(page.getByTestId("display-name")).toHaveText(expected);
  expect(await page.locator("img[src='x']").count()).toBe(0);
  expect(await page.title()).not.toContain(SEED.canaries.script);
  const html = await page.content();
  expect(html).not.toContain(SEED.canaries.email);
  expect((await account(context)).body.display_name).toBe(expected);
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await alice.page.goto("/account");
  expect(await alice.page.content()).not.toContain(SEED.canaries.display);
  expect(JSON.stringify((await account(alice.context)).body)).not.toContain(SEED.canaries.display);
});

// Hands the harness one live and one revoked credential for its restart, outage and forged-header probes
// (B-IDENTITY-PROBES, E-LO-5). The file sits beside the report (readable by the harness's user; protected by the
// report's 0700 parent); the harness moves it into its 0700 probe inputs, registers the values as secrets and deletes
// it after use. The live session is Carol's: no later test (in either project) signs her out everywhere or disables
// her, so it is still live when the probes run.
test("[E-HANDOFF] a live and a revoked session for the harness probes", async ({ page, context }, testInfo) => {
  await signIn(page, BOB);
  const revokedValue = await sessionValue(context);
  await page.goto("/account");
  await signOutButton(page, "local").click();
  await page.waitForURL((u) => statusOf(u.href) === "signed_out");
  await signIn(page, CAROL);
  const live = await sessionValue(context);
  await page.goto("/account");
  const csrf = await csrfOf(page);
  const report = dirname(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? "/tmp/playwright/results.json");
  const file = `${report}/handoff-${testInfo.project.name}.json`;
  writeFileSync(file, JSON.stringify({ origin: ORIGIN_A, cookie: "__Host-sid", live, csrf, revoked: revokedValue }) + "\n", { mode: 0o644 });
});

// =======================================================================================================================
// G016 hostname resolution (Plan r4 §1, §1.7; E-DOM-1..5) and the G057 opaque platform address (Plan r5 §3.4, §5.2 T8;
// E-DOM-6), in the domain-platform and domain-custom projects only. The harness seeds Organization A (platform label
// org-a, friendly slug alpha-agency, the routing custom host portal.acme.test and the removed host old.acme.test), B
// (label org-b, slug bravo-agency) and C (label org-c, slug charlie-agency) with every sign-in user a member
// (infra/identity/mcp-seed.sql; G057 D-2: org-a/b/c are fixed synthetic test labels, the slugs are metadata and route
// nowhere). The edge
// passes every *.localhost and *.acme.test name to web; web's host gate and core decide what each one is. Chromium maps
// *.acme.test to the edge (playwright.config.ts). localhost and www.localhost are the public entry: G062 (Plan r5 §1.1,
// SUP-16) replaced the marketing redirect with the root landing, whose only action is Sign Up to the platform root's
// /signup (www canonicalizes to the root); the root signup flow itself is signup.spec.ts.

const ORIGIN_C = "https://org-c.localhost:543";
const PORTAL = "https://portal.acme.test:543";
const AUTH = "https://auth.localhost:543";
const ROOT = "https://localhost:543";
// OS002: the default product mark and the favicon (byte-identical files; infra/validation/lib.sh WEB_PUBLIC_PINS).
const PRODUCT_ASSETS = ["/brand/mark.png", "/icon.png"];
const PRODUCT_MARK_SHA256 = "8b8238b26a7974148b2ef47db42c4c5200537bfa583de5426ff8acbe9aebcacd";
// OS002: the four font files the auth host's /sign-in page loads (lib/host.ts authAssetAllows), and shipped files it must not serve.
// (Their SHA-256 values are the pins of docs/foundation/WEB-SHELL.md.)
const AUTH_FONT_SHA256: Record<string, string> = {
  "/fonts/geist/geist-wght.ttf": "73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659",
  "/fonts/oswald/oswald-wght.ttf": "5b38c246e255a12f5712d640d56bcced0472466fc68983d2d0410ec0457c2817",
  "/fonts/barlow-condensed/barlow-condensed-400.ttf": "583cec5da3b84bc4dc7c9c72e2a565c94d34e431518b19d7e250b7830ad5f996",
  "/fonts/barlow-condensed/barlow-condensed-600.ttf": "7b619d14bc2327509a9ef32b0890f709626f7ecc9ff61191c2a4314c5499d2d9",
};
const AUTH_FONTS = Object.keys(AUTH_FONT_SHA256);
const UNLISTED_FONTS = [
  "/fonts/geist-mono/geist-mono-wght.ttf",
  "/fonts/geist/OFL.txt",
  "/fonts/oswald/OFL.txt",
  "/fonts",
  "/fonts/",
  "/fonts/geist/missing.ttf",
  "/fonts/geist/OFL.txt/",
  "/fonts/geist-mono/geist-mono-wght.ttf/",
];
// Next canonicalizes a trailing slash with its own 308 before the host gate runs. This follows such a same-host redirect
// (it must keep the request's own host) to the answer at the canonical path, which is the gate's own answer.
async function gateAnswer(d: APIRequestContext, host: string, path: string): Promise<{ status: number; target: string; body: Buffer }> {
  let target = path;
  for (let hop = 0; hop < 3; hop++) {
    const r = await d.get(`${WEB_DIRECT}${target}`, { headers: { Host: host }, maxRedirects: 0 });
    if (![301, 302, 303, 307, 308].includes(r.status())) return { status: r.status(), target, body: await r.body() };
    const location = new URL(r.headers()["location"] ?? "", `http://${host}`);
    expect(location.host, `${host}${target}: the redirect keeps the request's own host`).toBe(host);
    target = location.pathname + location.search;
  }
  throw new Error(`${host}${path}: more than 3 redirects`);
}

// An extra page of the context answering an error status (the default page's S-ERRORS check stays on normal pages).
async function statusAt(context: BrowserContext, url: string): Promise<{ status: number; text: string }> {
  const p = await context.newPage();
  const r = await p.goto(url);
  const out = { status: r?.status() ?? 0, text: (await p.locator("body").textContent()) ?? "" };
  await p.close();
  return out;
}

// A sign-in start on HOST as the browser's form post arrives at web through the edge (the Node client cannot resolve
// the test names): the status and Location of web's answer.
async function loginStart(host: string): Promise<{ status: number; location: string }> {
  const d = await driver();
  const r = await d.fetch(`${WEB_DIRECT}/auth/login`, {
    method: "POST",
    headers: { Host: host, Origin: `https://${host}`, "Content-Type": FORM },
    data: "return_to=%2Faccount",
    maxRedirects: 0,
  });
  return { status: r.status(), location: r.headers()["location"] ?? "" };
}

test("[E-DOM-1] a third platform host signs in with its own callback and host-only cookie; the same account as on org-a @domain-platform", async ({ page, context }) => {
  tracking.allowed.add(ORIGIN_C);
  const authorize: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(`${EMULATOR}/user_management/authorize?`)) authorize.push(r.url());
  });
  await signIn(page, ALICE, ORIGIN_C);
  expect(new URL(page.url()).origin).toBe(ORIGIN_C);
  expect(pathOf(page.url())).toBe("/account");
  expect(statusOf(page.url())).toBe("signed_in");
  expect(authorize).toHaveLength(1);
  expect(new URL(authorize[0]).searchParams.get("redirect_uri")).toBe(`${ORIGIN_C}/auth/callback`);
  const sid = await sessionCookie(context, ORIGIN_C);
  expect(sid).toMatchObject({ domain: "org-c.localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
  expect(await sessionCookie(context, ORIGIN_A)).toBeUndefined();
  const idC = await accountId(context, ORIGIN_C);
  await signIn(page, ALICE, ORIGIN_A);
  expect(await accountId(context, ORIGIN_A)).toBe(idC);
  expect((await sessionCookie(context, ORIGIN_A))?.value).not.toBe(sid?.value);
});

test("[E-DOM-2] a custom host signs in through the shared callback relay; host-only cookie, same account, local sign-out @domain-custom", async ({ page, context, browser }, testInfo) => {
  for (const o of [PORTAL, AUTH, ORIGIN_A]) tracking.allowed.add(o);
  const authorize: string[] = [];
  const hops: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(`${EMULATOR}/user_management/authorize?`)) authorize.push(r.url());
  });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if ([AUTH, PORTAL].includes(u.origin) && u.pathname === "/auth/callback") {
      hops.push(`${u.origin} ${r.status()} ${(r.headers()["location"] ?? "-").split("?")[0]}`);
    }
  });
  await signIn(page, ALICE, PORTAL);
  expect(new URL(page.url()).origin).toBe(PORTAL);
  expect(pathOf(page.url())).toBe("/account");
  expect(statusOf(page.url())).toBe("signed_in");
  // The provider returns to the shared auth host, which relays the unchanged query to the custom host's callback.
  expect(authorize).toHaveLength(1);
  expect(new URL(authorize[0]).searchParams.get("redirect_uri")).toBe(`${AUTH}/auth/callback`);
  expect(hops).toEqual([`${AUTH} 303 ${PORTAL}/auth/callback`, `${PORTAL} 303 /account`]);
  const sid = await sessionCookie(context, PORTAL);
  expect(sid).toMatchObject({ domain: "portal.acme.test", path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
  expect(sid?.value).toMatch(SECRET);
  expect((await context.cookies(AUTH)).map((c) => c.name)).toEqual([]);
  const idPortal = await accountId(context, PORTAL);
  // G016 A2: the portal session value replayed as org-a's cookie (same Organization A, another origin) is refused; the
  // same replay at the portal works.
  expect((await replayAt(browser, testInfo, sid!.value, ORIGIN_A)).status).toBe(401);
  const control = await replayAt(browser, testInfo, sid!.value, PORTAL);
  expect(control.status).toBe(200);
  expect(control.body.id).toBe(idPortal);
  await signIn(page, ALICE, ORIGIN_A);
  expect(await accountId(context, ORIGIN_A)).toBe(idPortal);
  // Local sign-out on the custom host ends that session only.
  await page.goto(`${PORTAL}/account`);
  await signOutButton(page, "local").click();
  await page.waitForURL((u) => u.origin === PORTAL && statusOf(u.href) === "signed_out");
  expect(await sessionCookie(context, PORTAL)).toBeUndefined();
  expect((await account(context, PORTAL)).status).toBe(401);
  expect(await accountId(context, ORIGIN_A)).toBe(idPortal);
  // The auth host serves only its fixed sign-in page; any other page there is the fixed 404.
  expect((await statusAt(context, `${AUTH}/account`)).status).toBe(404);
});

test("[E-DOM-3] an unknown platform-shaped or custom host is the fixed 404 and cannot start a sign-in @domain-platform", async ({ context }) => {
  const d = await driver();
  for (const origin of ["https://org-z.localhost:543", "https://unknown.acme.test:543"]) {
    tracking.allowed.add(origin);
    for (const path of ["/", "/sign-in", "/account", "/connections/mcp"]) {
      const r = await statusAt(context, `${origin}${path}`);
      expect(r.status, `${origin}${path}`).toBe(404);
      expect(r.text).toContain("There is nothing at this address.");
    }
    expect(await loginStart(new URL(origin).host)).toEqual({ status: 403, location: "" });
    // OS002: the default product mark and the favicon are no exception on an unknown host.
    for (const path of PRODUCT_ASSETS) {
      const asset = await d.get(`${WEB_DIRECT}${path}`, { headers: { Host: new URL(origin).host }, maxRedirects: 0 });
      expect(asset.status(), `${origin}${path}`).toBe(404);
    }
    // OS002: and the auth host's font files are no exception either.
    for (const path of AUTH_FONTS) {
      const font = await d.get(`${WEB_DIRECT}${path}`, { headers: { Host: new URL(origin).host }, maxRedirects: 0 });
      expect(font.status(), `${origin}${path}`).toBe(404);
      // Its trailing-slash spelling canonicalizes to the same path on the same host and ends at the same 404, no asset.
      const slashed = await gateAnswer(d, new URL(origin).host, `${path}/`);
      expect(slashed.status, `${origin}${path}/ (canonical ${slashed.target})`).toBe(404);
      expect(slashed.body.toString("utf8"), `${origin}${path}/`).toContain("There is nothing at this address.");
    }
  }
});

test("[E-DOM-4] the platform domain and www serve the landing with one Sign Up to the root, no marketing hop; protocol paths stay exempt @domain-platform", async ({ page, context }) => {
  for (const origin of [ROOT, "https://www.localhost:543"]) {
    tracking.allowed.add(origin);
    const p = await context.newPage();
    const r = await p.goto(`${origin}/`);
    // Served in place: no redirect hop and no other origin.
    expect(r?.status()).toBe(200);
    expect(r?.request().redirectedFrom()).toBeNull();
    expect(p.url()).toBe(`${origin}/`);
    // The only authentication or acquisition action is Sign Up, an absolute link to the root's /signup.
    await expect(p.getByTestId("root-sign-up")).toHaveCount(1);
    expect(await p.getByTestId("root-sign-up").getAttribute("href")).toBe(`${ROOT}/signup`);
    await expect(p.getByRole("link", { name: /sign in|account/i })).toHaveCount(0);
    await expect(p.getByRole("button", { name: /sign in/i })).toHaveCount(0);
    await p.close();
    // Every other page of the public entry is the fixed 404 (no sign-in, account, directory or tenant page).
    for (const path of ["/account", "/sign-in", "/connections/mcp", "/groups"]) {
      const answer = await statusAt(context, `${origin}${path}`);
      expect(answer.status, `${origin}${path}`).toBe(404);
      expect(answer.text).toContain("There is nothing at this address.");
    }
    // The protocol paths stay exempt from the gate.
    const health = await context.newPage();
    expect((await health.goto(`${origin}/api/health`))?.status()).toBe(200);
    await health.close();
  }
  // The signup surface exists only on the root itself; www has no /signup.
  expect((await statusAt(context, `${ROOT}/signup`)).status).toBe(200);
  expect((await statusAt(context, "https://www.localhost:543/signup")).status).toBe(404);
  // OS002: on the root, www and the shared auth host the gate passes exactly a GET or HEAD of the default product mark and
  // the favicon (the pinned bytes, image/png); another method or another /brand/ file stays the fixed 404 there.
  const d = await driver();
  for (const host of ["localhost:543", "www.localhost:543", "auth.localhost:543"]) {
    for (const path of PRODUCT_ASSETS) {
      const got = await d.get(`${WEB_DIRECT}${path}`, { headers: { Host: host }, maxRedirects: 0 });
      expect(got.status(), `GET ${host}${path}`).toBe(200);
      expect(got.headers()["content-type"], `GET ${host}${path}`).toMatch(/^image\/png(;|$)/);
      expect(createHash("sha256").update(await got.body()).digest("hex"), `GET ${host}${path} bytes`).toBe(PRODUCT_MARK_SHA256);
      const head = await d.fetch(`${WEB_DIRECT}${path}`, { method: "HEAD", headers: { Host: host }, maxRedirects: 0 });
      expect(head.status(), `HEAD ${host}${path}`).toBe(200);
      expect(head.headers()["content-type"], `HEAD ${host}${path}`).toMatch(/^image\/png(;|$)/);
      const post = await d.fetch(`${WEB_DIRECT}${path}`, { method: "POST", headers: { Host: host }, maxRedirects: 0 });
      expect(post.status(), `POST ${host}${path}`).toBe(404);
    }
    const other = await d.get(`${WEB_DIRECT}/brand/other.png`, { headers: { Host: host }, maxRedirects: 0 });
    expect(other.status(), `GET ${host}/brand/other.png`).toBe(404);
  }
  // OS002: the auth host's sign-in page loads four font files. The gate passes exactly a GET or HEAD of those four shipped files
  // there (the pinned bytes); another method, any other shipped font file, the /fonts/ prefix or a missing
  // file stays the fixed 404, and the public entry's own /fonts/ answer is unchanged.
  for (const path of AUTH_FONTS) {
    const got = await d.get(`${WEB_DIRECT}${path}`, { headers: { Host: "auth.localhost:543" }, maxRedirects: 0 });
    expect(got.status(), `GET auth${path}`).toBe(200);
    expect(createHash("sha256").update(await got.body()).digest("hex"), `GET auth${path} bytes`).toBe(AUTH_FONT_SHA256[path]);
    const head = await d.fetch(`${WEB_DIRECT}${path}`, { method: "HEAD", headers: { Host: "auth.localhost:543" }, maxRedirects: 0 });
    expect(head.status(), `HEAD auth${path}`).toBe(200);
    const post = await d.fetch(`${WEB_DIRECT}${path}`, { method: "POST", headers: { Host: "auth.localhost:543" }, maxRedirects: 0 });
    expect(post.status(), `POST auth${path}`).toBe(404);
  }
  // An unlisted path, with or without Next's trailing-slash 308 in front, ends at the fixed 404 and serves no font bytes.
  for (const path of UNLISTED_FONTS) {
    const refused = await gateAnswer(d, "auth.localhost:543", path);
    expect(refused.status, `GET auth${path} (canonical ${refused.target})`).toBe(404);
    expect(refused.body.toString("utf8"), `GET auth${path}`).toContain("There is nothing at this address.");
  }
  // A trailing slash on an allowed font canonicalizes, in its own host, to that same allowed file: the pinned bytes.
  for (const path of AUTH_FONTS) {
    const canonical = await gateAnswer(d, "auth.localhost:543", `${path}/`);
    expect(canonical.target, `auth${path}/ canonicalizes to the file`).toBe(path);
    expect(canonical.status, `GET auth${path}/`).toBe(200);
    expect(createHash("sha256").update(canonical.body).digest("hex"), `GET auth${path}/ bytes`).toBe(AUTH_FONT_SHA256[path]);
  }
  const entryOnly = await d.get(`${WEB_DIRECT}${UNLISTED_FONTS[0]}`, { headers: { Host: "localhost:543" }, maxRedirects: 0 });
  expect(entryOnly.status(), "the public entry still serves its /fonts/ files").toBe(200);
  // The header of the root and www landing and of the auth host's sign-in page shows the mark, loaded (S-ERRORS also
  // holds the default page free of a failed image, favicon or font load, the auth sign-in page's four fonts included).
  for (const url of [`${ROOT}/`, "https://www.localhost:543/", `${AUTH}/sign-in`]) {
    tracking.allowed.add(new URL(url).origin);
    expect((await page.goto(url))?.status(), url).toBe(200);
    const mark = page.getByTestId("product-mark");
    await expect(mark, url).toHaveCount(1);
    await expect
      .poll(() => mark.evaluate((img) => ((img as HTMLImageElement).complete ? (img as HTMLImageElement).naturalWidth : 0)), { message: `${url}: mark loaded` })
      .toBeGreaterThan(0);
  }
});

test("[E-DOM-5] a removed custom host routes nowhere: pages are the fixed 404 and a sign-in cannot start @domain-custom", async ({ context }) => {
  const removed = "https://old.acme.test:543";
  for (const o of [removed, PORTAL]) tracking.allowed.add(o);
  for (const path of ["/", "/sign-in", "/account"]) {
    const r = await statusAt(context, `${removed}${path}`);
    expect(r.status, `${removed}${path}`).toBe(404);
    expect(r.text).toContain("There is nothing at this address.");
  }
  expect(await loginStart("old.acme.test:543")).toEqual({ status: 403, location: "" });
  // The gate's refusals stay no-store; a gated JSON route gets its 404 as JSON, a page the fixed HTML page.
  const d = await driver();
  const api = await d.get(`${WEB_DIRECT}/api/account`, { headers: { Host: "old.acme.test:543" } });
  expect(api.status()).toBe(404);
  expect(await api.json()).toEqual({ error: "not_found" });
  expect(api.headers()["cache-control"]).toBe("no-store");
  const pageAnswer = await d.get(`${WEB_DIRECT}/`, { headers: { Host: "old.acme.test:543" } });
  expect(pageAnswer.status()).toBe(404);
  expect(pageAnswer.headers()["content-type"]).toContain("text/html");
  expect(pageAnswer.headers()["cache-control"]).toBe("no-store");
  // The routing custom host of the same Organization still serves its sign-in page.
  expect((await statusAt(context, `${PORTAL}/sign-in`)).status).toBe(200);
});

test("[E-DOM-6] a friendly slug's host routes nowhere: the fixed 404 in place, no Location, no sign-in, nothing disclosed @domain-platform", async ({ context }) => {
  // G057 (Plan r5 §3.4, §5.2 T8; the amendment's "no slug-host redirect discloses the random address"): Organization A's
  // friendly slug alpha-agency is metadata; only its label host org-a routes. The slug host is no alias of it.
  const slugHost = "alpha-agency.localhost:543";
  const slugOrigin = `https://${slugHost}`;
  tracking.allowed.add(slugOrigin);
  for (const path of ["/", "/sign-in", "/account"]) {
    const r = await statusAt(context, `${slugOrigin}${path}`);
    expect(r.status, `${slugOrigin}${path}`).toBe(404);
    expect(r.text).toContain("There is nothing at this address.");
    expect(r.text).not.toContain("org-a");
  }
  // web's own answer on the slug host: the fixed no-store 404 with no Location (no redirect to the label host).
  const d = await driver();
  for (const path of ["/", "/sign-in", "/account"]) {
    const answer = await d.get(`${WEB_DIRECT}${path}`, { headers: { Host: slugHost }, maxRedirects: 0 });
    expect(answer.status(), `web ${path}`).toBe(404);
    expect(answer.headers()["location"], `no Location for ${path}`).toBeUndefined();
    expect(answer.headers()["cache-control"]).toBe("no-store");
    expect(await answer.text()).not.toContain("org-a");
  }
  expect(await loginStart(slugHost)).toEqual({ status: 403, location: "" });
  // core resolves the slug host to nothing and the label host to Organization A.
  const slug = await d.get(`${CORE}/internal/v1/hosts/resolve?origin=${encodeURIComponent(slugOrigin)}`);
  expect(slug.status()).toBe(404);
  expect(await slug.json()).toEqual({ error: "unknown_host" });
  const label = await d.get(`${CORE}/internal/v1/hosts/resolve?origin=${encodeURIComponent(ORIGIN_A)}`);
  expect(label.status()).toBe(200);
  const resolved = (await label.json()) as { kind: string; organization_id?: string };
  expect(resolved.kind).toBe("platform");
  expect(resolved.organization_id).toMatch(UUID);
});

// --- OS008 Organization address shortcut (Plan r3 §6.2 E-DOM-7..10) ------------------------------------------------------
// Organization C is the one opt-in fixture (binding §2): carol owns it, frank administers it, alice is a member; bob is a
// member of A only. A's short host stays off throughout (E-DOM-6). Each scenario that turns C's friendly address on
// restores it to off in its own cleanup, through the same web route an owner uses.

const FRIENDLY_C_HOST = "charlie-agency.localhost:543";
const FRIENDLY_C = `https://${FRIENDLY_C_HOST}`;
const DOMAINS_PAGE = "/organization/domains";
const DOMAINS_ACTION = "/organization/domains/action";
const FRIENDLY_ON = "Friendly address is on. Visitors to it are taken to your generated address.";
const GENERATED_ON = "Generated address is on. The friendly address no longer redirects.";

// web's own answer for a path on C's friendly host (the gate runs before any page).
async function friendlyAnswer(path: string, method: "GET" | "HEAD" | "POST" = "GET"): Promise<{ status: number; location: string | undefined; cacheControl: string | undefined }> {
  const d = await driver();
  const r = await d.fetch(`${WEB_DIRECT}${path}`, { method, headers: { Host: FRIENDLY_C_HOST }, maxRedirects: 0 });
  return { status: r.status(), location: r.headers()["location"], cacheControl: r.headers()["cache-control"] };
}

// The native (no-script) set as the signed-in viewer of context on C: the CSRF token of its own /account, then the form
// post; a stored choice is the 303 back to the Domains page (an opaque redirect to fetch).
async function setAddressC(context: BrowserContext, address: "generated" | "friendly"): Promise<Posted> {
  const p = await context.newPage();
  await p.goto(`${ORIGIN_C}/account`);
  const csrf = await csrfOf(p);
  await p.close();
  return browserPost(context, DOMAINS_ACTION, `csrf_token=${encodeURIComponent(csrf)}&address=${address}`, FORM, ORIGIN_C);
}

test("[E-DOM-7] an owner turns the friendly address on from Account > Domains; only GET or HEAD of / redirects, 307 to the generated address @domain-platform", async ({ page, context }) => {
  tracking.allowed.add(ORIGIN_C);
  tracking.allowed.add(FRIENDLY_C);
  expect((await friendlyAnswer("/")).status, "off before the scenario").toBe(404);
  await signIn(page, CAROL, ORIGIN_C);
  try {
    await page.goto(`${ORIGIN_C}/account`);
    await page.getByTestId("account-domains-link").click();
    await page.waitForURL((u) => u.origin === ORIGIN_C && u.pathname === DOMAINS_PAGE);
    await expect(page.getByTestId("domains-explanation")).toHaveText(
      "Your generated address is harder to guess. A friendly address uses your workspace's short name and takes visitors to your generated address.",
    );
    await expect(page.getByTestId("domains-generated-host")).toHaveText("org-c.localhost:543");
    await expect(page.getByTestId("domains-friendly-host")).toHaveText(FRIENDLY_C_HOST);
    await expect(page.getByTestId("domains-generated")).toBeChecked();
    await expect(page.getByTestId("domains-friendly")).toBeEnabled();
    await page.getByTestId("domains-friendly").check();
    await page.getByTestId("domains-save").click();
    // With script: the closed JSON answer in the status region, the same URL, then the page re-reads core.
    await expect(page.getByTestId("domains-status")).toHaveText(FRIENDLY_ON);
    expect(pathOf(page.url())).toBe(DOMAINS_PAGE);
    await expect(page.getByTestId("domains-friendly")).toBeChecked();
    // The friendly root is a no-store 307 to the generated origin's root; nothing else on the friendly host answers.
    await expect.poll(async () => (await friendlyAnswer("/")).status).toBe(307);
    for (const method of ["GET", "HEAD"] as const) {
      expect(await friendlyAnswer("/", method), method).toEqual({ status: 307, location: `${ORIGIN_C}/`, cacheControl: "no-store" });
    }
    // The query is discarded: the root with a query is the same 307 to the canonical root, with no query forwarded.
    expect(await friendlyAnswer("/?x=1"), "GET /?x=1").toEqual({ status: 307, location: `${ORIGIN_C}/`, cacheControl: "no-store" });
    for (const [path, method] of [["/account", "GET"], ["/sign-in", "GET"], [DOMAINS_PAGE, "GET"], ["/", "POST"]] as const) {
      const r = await friendlyAnswer(path, method);
      expect(r.status, `${method} ${path}`).toBe(404);
      expect(r.location, `no Location for ${method} ${path}`).toBeUndefined();
    }
    // A browser visit to the friendly root lands on the generated address.
    const visit = await context.newPage();
    await visit.goto(`${FRIENDLY_C}/`);
    expect(new URL(visit.url()).origin).toBe(ORIGIN_C);
    await visit.close();
  } finally {
    expect((await setAddressC(context, "generated")).redirected, "cleanup: C back to off").toBe(true);
  }
});

test("[E-DOM-8] an admin turns the friendly address off; the friendly root is the fixed 404 again @domain-platform", async ({ page, context }) => {
  tracking.allowed.add(ORIGIN_C);
  await signIn(page, FRANK, ORIGIN_C);
  try {
    // Without script: the native post is a 303 to the Domains page naming the stored choice.
    expect((await setAddressC(context, "friendly")).redirected).toBe(true);
    await page.goto(`${ORIGIN_C}${DOMAINS_PAGE}?status=friendly`);
    await expect(page.locator("#domains")).toContainText(FRIENDLY_ON);
    await expect(page.getByTestId("domains-friendly")).toBeChecked();
    await expect.poll(async () => (await friendlyAnswer("/")).status).toBe(307);
    await page.getByTestId("domains-generated").check();
    await page.getByTestId("domains-save").click();
    await expect(page.getByTestId("domains-status")).toHaveText(GENERATED_ON);
    await expect(page.getByTestId("domains-generated")).toBeChecked();
    await expect.poll(async () => (await friendlyAnswer("/")).status).toBe(404);
    const r = await friendlyAnswer("/");
    expect(r.location).toBeUndefined();
    expect(r.cacheControl).toBe("no-store");
  } finally {
    expect((await setAddressC(context, "generated")).redirected, "cleanup: C stays off").toBe(true);
  }
});

test("[E-DOM-9] isolation: a member gets the fixed 404 and cannot set; A's short host stays off while C's is on; bob on org-a has no Domains @domain-platform", async ({ page, context, browser }, testInfo) => {
  tracking.allowed.add(ORIGIN_C);
  const owner = await open(browser, testInfo);
  await signIn(owner.page, CAROL, ORIGIN_C);
  expect((await setAddressC(owner.context, "friendly")).redirected).toBe(true);
  try {
    // alice is a member of C: no Domains link, the page is the fixed 404, and core refuses her set.
    await signIn(page, ALICE, ORIGIN_C);
    await page.goto(`${ORIGIN_C}/account`);
    await expect(page.getByTestId("account-domains-link")).toHaveCount(0);
    const asMember = await statusAt(context, `${ORIGIN_C}${DOMAINS_PAGE}`);
    expect(asMember.status).toBe(404);
    expect(asMember.text).not.toContain(FRIENDLY_C_HOST);
    // The member's 404 stays in place (no redirect to the canonical or friendly address) and shows no setting controls.
    // A separate page, as statusAt: the 404 document's own resource error is expected and is not the S-ERRORS page's.
    const refusedPage = await context.newPage();
    await refusedPage.goto(`${ORIGIN_C}${DOMAINS_PAGE}`);
    expect(new URL(refusedPage.url()).origin).toBe(ORIGIN_C);
    expect(pathOf(refusedPage.url())).toBe(DOMAINS_PAGE);
    for (const id of ["domains-generated", "domains-friendly", "domains-save"]) {
      await expect(refusedPage.getByTestId(id), id).toHaveCount(0);
    }
    await refusedPage.close();
    const refused = await setAddressC(context, "generated");
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("Only an owner or admin of this workspace can change its addresses.");
    await expect.poll(async () => (await friendlyAnswer("/")).status, "C stays on").toBe(307);
    // A's and B's short hosts route nowhere while C's is on.
    const d = await driver();
    for (const host of ["alpha-agency.localhost:543", "bravo-agency.localhost:543"]) {
      const r = await d.get(`${WEB_DIRECT}/`, { headers: { Host: host }, maxRedirects: 0 });
      expect(r.status(), host).toBe(404);
      expect(r.headers()["location"], host).toBeUndefined();
    }
    // bob is a member of A only: no Domains on org-a, and C's page is not his.
    const other = await open(browser, testInfo);
    await signIn(other.page, BOB, ORIGIN_A);
    await other.page.goto(`${ORIGIN_A}/account`);
    await expect(other.page.getByTestId("account-domains-link")).toHaveCount(0);
    expect((await statusAt(other.context, `${ORIGIN_A}${DOMAINS_PAGE}`)).status).toBe(404);
  } finally {
    expect((await setAddressC(owner.context, "generated")).redirected, "cleanup: C back to off").toBe(true);
  }
});

test("[E-DOM-10] Account shows the address to share: the friendly host while on, the generated host while off; Copy writes the full origin @domain-platform", async ({ page, context, browser }, testInfo) => {
  tracking.allowed.add(ORIGIN_C);
  await signIn(page, CAROL, ORIGIN_C);
  const member = await open(browser, testInfo);
  await signIn(member.page, ALICE, ORIGIN_C);
  const shown = async (p: Page) => {
    await p.goto(`${ORIGIN_C}/account`);
    return p.getByTestId("account-workspace-address-value");
  };
  await expect(await shown(page)).toHaveText("org-c.localhost:543");
  await expect(await shown(member.page)).toHaveText("org-c.localhost:543");
  expect((await setAddressC(context, "friendly")).redirected).toBe(true);
  try {
    await expect(await shown(page)).toHaveText(FRIENDLY_C_HOST);
    await expect(await shown(member.page)).toHaveText(FRIENDLY_C_HOST);
    await member.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN_C });
    await member.page.getByTestId("account-workspace-address-copy").click();
    await expect(member.page.getByTestId("account-workspace-address-status")).toHaveText("Address copied.");
    expect(await member.page.evaluate(() => navigator.clipboard.readText())).toBe(FRIENDLY_C);
  } finally {
    expect((await setAddressC(context, "generated")).redirected, "cleanup: C back to off").toBe(true);
  }
  await expect(await shown(page)).toHaveText("org-c.localhost:543");
  await expect(await shown(member.page)).toHaveText("org-c.localhost:543");
});

// OS009 (Plan r3 §4.2 M-11, §6.2): with C's friendly address on, an invitation link issued on the generated host stays
// on the generated host (invitationLink takes the request's own origin), and the same path on the friendly host is the
// fixed 404 with no Location and no cookie; the friendly root still answers 307. OS005 r5 (Plan §5.6 J1): the link the
// Copy link button writes is that same one-time link, keeps its #fragment and is on the generated host, never the
// friendly host (the exact copy success first, then the Show link path reads the same link, as membership.spec.ts does).
test("[E-DOM-11] with the friendly address on, an address invitation link is on the generated host; its path on the friendly host is the fixed 404 with no cookie @domain-platform", async ({ page, context }) => {
  tracking.allowed.add(ORIGIN_C);
  await signIn(page, CAROL, ORIGIN_C);
  expect((await setAddressC(context, "friendly")).redirected).toBe(true);
  try {
    await expect.poll(async () => (await friendlyAnswer("/")).status, "the friendly root redirects").toBe(307);
    // carol (owner of C) creates a Group on the generated host and issues an address invitation there.
    await page.goto(`${ORIGIN_C}/groups/new`);
    await page.getByRole("textbox", { name: "Group name" }).fill(`Shortcut ${randomBytes(4).toString("hex")}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose its address");
    await page.getByRole("button", { name: "Create Workspace" }).click();
    await page.waitForURL((u) => u.origin === ORIGIN_C && /^\/groups\/[0-9a-f-]{36}\/onboarding$/.test(u.pathname));
    const groupId = new URL(page.url()).pathname.split("/")[2];
    const address = `invitee-${randomBytes(6).toString("hex")}@identity.test`;
    observe(address);
    // The Group's Invite page, reached from the members page's Invite entry (support/invitation-link.ts's issuance steps).
    await page.goto(`${ORIGIN_C}/groups/${groupId}/members`);
    await page.getByTestId("members-invite").click();
    await page.waitForURL((u) => u.origin === ORIGIN_C && u.pathname === `/groups/${groupId}/members/invite`);
    const form = page.getByTestId("invitation-address-form");
    await form.getByLabel("Email address", { exact: true }).fill(address);
    await chooseOption(form.getByLabel("Role"), "Member");
    await form.getByRole("button", { name: "Create invitation" }).click();
    await expect(page.getByRole("heading", { name: "Invitation created" })).toBeVisible();
    // J1: the Copy link success writes the link into window.__copied (checked by pattern only; never echoed).
    await copiedAddressLink(page);
    const copied = await page.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? "");
    const { id, link, token } = await issuedAddressLink(page);
    expect(copied === link, "the copied link is the issued one-time link").toBe(true);
    const written = new URL(copied);
    expect(written.hash === `#${token}`, "the copied link keeps its #fragment").toBe(true);
    expect(written.origin === ORIGIN_C, "the copied link's origin is the generated host").toBe(true);
    expect(written.host === FRIENDLY_C_HOST, "the copied link is not on the friendly host").toBe(false);
    expect(written.origin === FRIENDLY_C, "the copied link's origin is not the friendly origin").toBe(false);
    const issued = new URL(link);
    expect(issued.origin === ORIGIN_C, "the link is on the generated host").toBe(true);
    expect(issued.host === FRIENDLY_C_HOST, "the link is not on the friendly host").toBe(false);
    expect(issued.pathname, "the enrollment entry").toBe(`/join/invitations/${id}`);
    // The same path on the friendly host: the gate's fixed 404, no Location, no cookie (GET and HEAD).
    const d = await driver();
    for (const method of ["GET", "HEAD"] as const) {
      const r = await d.fetch(`${WEB_DIRECT}${issued.pathname}`, { method, headers: { Host: FRIENDLY_C_HOST }, maxRedirects: 0 });
      expect(r.status(), `${method} friendly ${issued.pathname}`).toBe(404);
      expect(r.headers()["location"], `${method}: no Location`).toBeUndefined();
      expect(r.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie"), `${method}: no cookie`).toEqual([]);
    }
    // The root still answers 307 to the generated origin.
    expect(await friendlyAnswer("/"), "the friendly root").toEqual({ status: 307, location: `${ORIGIN_C}/`, cacheControl: "no-store" });
  } finally {
    expect((await setAddressC(context, "generated")).redirected, "cleanup: C back to off").toBe(true);
  }
});

// --- G017 Organization branding (Plan r2 §6.2 E-BRD-1..6) -------------------------------------------------------------
// The overlay seed (infra/identity/mcp-seed.sql) brands Organization A (label with markup characters, a complete palette,
// no logo) and makes carol its owner; Organizations B and C stay unbranded. G069 (Plan S7, §2.5): a tenant page carries
// the Organization's palette at the document root, in the head's <style data-tenant-branding> (html:root:not(.dark) for
// Light, html.dark:root for Dark); an unbranded host renders that element empty.

const SEED_LABEL = 'Acme <Works> & "Sons"';
// G069 S23 / D-M3a (i) (Codex P0 disposition, 2026-10-26): the seeded Light primary is #0a5a4d (was #0f6b5c, whose white
// label on the kit's 80 % hover measured about 4.27:1); infra/identity/mcp-seed.sql carries the same test input.
const SEED_COLOURS = {
  light: { primary: "rgb(10, 90, 77)", background: "rgb(241, 245, 244)" },
  dark: { primary: "rgb(63, 184, 163)", background: "rgb(11, 21, 20)" },
};
// The platform primary per appearance: the kit's own --vx-blue #0075ff, which its primary follows, in both appearances
// (G069 owner direction, exact kit: the app's former #004fb4 Light / #0062d6 Dark correction is removed; Core's platform
// defaults match, core/internal/branding/colors.go).
const PLATFORM_PRIMARY = { light: "rgb(0, 117, 255)", dark: "rgb(0, 117, 255)" };
const BRANDING_PAGE = "/organization/branding";
const LOGO_IMMUTABLE = "public, max-age=86400, immutable";

const schemeOf = (testInfo: TestInfo) => (testInfo.project.use.colorScheme === "dark" ? "dark" : "light");

// One semantic token as the document root resolves it in the current appearance (a probe element in the body inherits
// the root's variables; its computed colour).
async function tenantColour(page: Page, token: string): Promise<string> {
  return page.evaluate((t) => {
    const probe = document.createElement("span");
    probe.style.color = `var(--${t})`;
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);
}

// The text of the tenant stylesheet in the head (exactly one such element on every page).
async function tenantStylesheet(page: Page): Promise<string> {
  const style = page.locator("head > style[data-tenant-branding]");
  await expect(style).toHaveCount(1);
  return (await style.textContent()) ?? "";
}

type LogoAnswer = { status: number; type: string | null; cache: string | null; nosniff: string | null; etag: string | null; disposition: string | null; size: number };
// Fetched from the context's API page of the same origin, so an expected 404 never reaches the test page's S-ERRORS.
async function logoAt(page: Page, path: string): Promise<LogoAnswer> {
  const api = await apiPage(page.context(), new URL(page.url()).origin);
  return api.evaluate(async (p) => {
    const r = await fetch(p, { cache: "no-store" });
    const body = new Uint8Array(await r.arrayBuffer());
    const h = r.headers;
    return {
      status: r.status,
      type: h.get("content-type"),
      cache: h.get("cache-control"),
      nosniff: h.get("x-content-type-options"),
      etag: h.get("etag"),
      disposition: h.get("content-disposition"),
      size: body.byteLength,
    };
  }, path);
}

// Submits one management form on the branding page and waits for the page's answer (?status=...).
async function submitBranding(page: Page, form: string, button: string): Promise<URL> {
  await page.getByTestId(form).getByRole("button", { name: button }).click();
  await page.waitForURL((u) => u.pathname === BRANDING_PAGE && u.searchParams.has("status"));
  return new URL(page.url());
}

async function currentLogoVersion(page: Page): Promise<string> {
  const src = await page.getByTestId("branding-logo-preview").getAttribute("src");
  const v = new URL(src ?? "", page.url()).searchParams.get("v") ?? "";
  expect(v).toMatch(/^[0-9a-f]{12}$/);
  return v;
}

test("[E-BRD-1] the branded custom host renders its label escaped and its palette in Light and Dark @domain-custom", async ({ page }) => {
  tracking.allowed.add(PORTAL);
  const r = await page.goto(`${PORTAL}/`);
  expect(r?.status()).toBe(200);
  expect(r?.headers()["cache-control"]).toContain("no-store");
  const html = (await r?.text()) ?? "";
  expect(html).toContain("Acme &lt;Works&gt; &amp;");
  expect(html).not.toContain("<Works>");
  await expect(page.getByTestId("tenant-name")).toHaveText(SEED_LABEL);
  await expect(page.getByTestId("brand-label")).toHaveText(SEED_LABEL);
  await expect(page.getByTestId("brand-logo")).toHaveCount(0);
  await expect(page.getByTestId("entry-sign-in")).toBeVisible();
  await expect(page.getByTestId("platform-attribution")).toBeVisible();
  // Both appearances' saved values are in the first HTML, at the document root (Light block, then Dark block).
  const sheet = await tenantStylesheet(page);
  expect(sheet, "Light block carries the seeded primary").toMatch(/^html:root:not\(\.dark\)\{[^}]*--primary:#0a5a4d[;}]/);
  expect(sheet, "Dark block carries the seeded primary").toMatch(/html\.dark:root\{[^}]*--primary:#3fb8a3[;}]/);
  // OS005 r5 (E9, Codex 1c2bb62b): an unset preference is Dark and does not follow the OS, so the portal origin stores the
  // System choice first (the stylesheet checks above are from the first HTML and unaffected).
  await page.evaluate((key) => window.localStorage.setItem(key, "system"), APPEARANCE_STORAGE_KEY);
  await page.reload();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // The stored System choice: the theme provider follows the OS and re-classes <html>.
    await expect.poll(() => page.evaluate((s) => document.documentElement.classList.contains(s), scheme), { message: `<html> class follows OS ${scheme}` }).toBe(true);
    expect(await tenantColour(page, "primary"), `${scheme} primary`).toBe(SEED_COLOURS[scheme].primary);
    expect(await tenantColour(page, "background"), `${scheme} background`).toBe(SEED_COLOURS[scheme].background);
  }
});

test("[E-BRD-2] an unbranded platform host falls back to the product name and platform palette @domain-platform", async ({ page }, testInfo) => {
  tracking.allowed.add(ORIGIN_C);
  const r = await page.goto(`${ORIGIN_C}/`);
  expect(r?.status()).toBe(200);
  const name = (await page.getByTestId("tenant-name").textContent()) ?? "";
  expect(name.length).toBeGreaterThan(0);
  expect(name).not.toBe(SEED_LABEL);
  await expect(page.getByTestId("brand-label")).toHaveText(name);
  await expect(page.getByTestId("brand-logo")).toHaveCount(0);
  // No saved palette: the tenant stylesheet is empty, so the kit's defaults apply.
  expect(await tenantStylesheet(page), "no tenant values").toBe("");
  expect(await tenantColour(page, "primary")).toBe(PLATFORM_PRIMARY[schemeOf(testInfo)]);
  // OS002: the unbranded frame shows the default product mark before the product name; a tenant with a saved label
  // (Organization A) shows its label alone, without the mark.
  await expect(page.getByTestId("brand-label").getByTestId("product-mark")).toHaveCount(1);
  expect((await page.goto(`${ORIGIN_A}/`))?.status()).toBe(200);
  await expect(page.getByTestId("brand-label")).toHaveText(SEED_LABEL);
  await expect(page.getByTestId("product-mark")).toHaveCount(0);
});

test("[E-BRD-3] unknown hosts stay the fixed 404 for the branding routes; a stale logo version is a no-store 404 @domain-platform", async ({ context }) => {
  for (const origin of ["https://org-z.localhost:543", "https://unknown.acme.test:543"]) {
    tracking.allowed.add(origin);
    for (const path of [BRANDING_PAGE, "/branding/logo?v=0123456789ab"]) {
      const r = await statusAt(context, `${origin}${path}`);
      expect(r.status, `${origin}${path}`).toBe(404);
    }
  }
  const d = await driver();
  for (const host of ["org-c.localhost:543", "org-a.localhost:543", "old.acme.test:543"]) {
    const logo = await d.get(`${WEB_DIRECT}/branding/logo?v=0123456789ab`, { headers: { Host: host } });
    expect(logo.status(), host).toBe(404);
    expect(logo.headers()["cache-control"], host).toBe("no-store");
  }
  // Anonymous on a routing host: the management page asks to sign in first.
  tracking.allowed.add(ORIGIN_C);
  const anon = await statusAt(context, `${ORIGIN_C}${BRANDING_PAGE}`);
  expect(anon.status).toBe(200);
  expect(anon.text).toContain("Sign in to this workspace to manage its branding.");
});

test("[E-BRD-4] a signed-in member sees the member indicator; a non-manager gets 404 and no account link @domain-platform", async ({ page }) => {
  tracking.allowed.add(ORIGIN_C);
  await signIn(page, ALICE, ORIGIN_C);
  await page.goto(`${ORIGIN_C}/`);
  const indicator = page.getByTestId("context-indicator");
  await expect(indicator).toHaveAttribute("data-membership", "member");
  await expect(indicator).toContainText("member of");
  await expect(page.getByTestId("entry-sign-in")).toHaveCount(0);
  await page.goto(`${ORIGIN_C}/account`);
  await expect(page.getByTestId("display-name")).toBeVisible();
  await expect(page.getByTestId("account-branding-link")).toHaveCount(0);
  expect((await statusAt(page.context(), `${ORIGIN_C}${BRANDING_PAGE}`)).status).toBe(404);
});

test("[E-BRD-5] the owner manages the logo: PNG accepted, SVG refused, replacement changes v, stale v 404; contrast and version refusals @domain-platform", async ({ page, browser }, testInfo) => {
  await signIn(page, CAROL, ORIGIN_A);
  await page.goto(`${ORIGIN_A}/account`);
  await page.getByTestId("account-branding-link").click();
  await page.waitForURL((u) => u.pathname === BRANDING_PAGE);
  await expect(page.getByTestId("branding-logo-none")).toBeVisible();
  await expect(page.locator("#display_label")).toHaveValue(SEED_LABEL);
  // G068, retyped to the kit Input (G069 S22): the branding fields and the logo file input ease their focus state in as
  // every kit field does (with and without a reduced-motion preference) and settle on the kit's ring.
  await expectFocusMotion(page, page.locator("#display_label"), "workspace name");
  await expectFocusMotion(page, page.locator("#light-primary"), "light primary colour");
  await expectFocusMotion(page, page.locator("#logo-file"), "logo file");
  try {
    // An SVG is refused and changes nothing.
    await page.locator("#logo-file").setInputFiles("tests/fixtures/branding/logo-vector.svg");
    expect((await submitBranding(page, "branding-logo-upload", "Upload logo")).searchParams.get("status")).toBe("logo_invalid");
    await expect(page.getByTestId("branding-logo-none")).toBeVisible();
    // A PNG is accepted: normalized bytes behind a versioned, immutable URL that the public entry references.
    await page.locator("#logo-file").setInputFiles("tests/fixtures/branding/logo-teal.png");
    expect((await submitBranding(page, "branding-logo-upload", "Upload logo")).searchParams.get("status")).toBe("logo_set");
    const v1 = await currentLogoVersion(page);
    const first = await logoAt(page, `/branding/logo?v=${v1}`);
    expect(first).toMatchObject({ status: 200, type: "image/png", cache: LOGO_IMMUTABLE, nosniff: "nosniff" });
    expect(first.etag).toBeTruthy();
    expect(first.size).toBeGreaterThan(0);
    expect(first.size).not.toBe(readFileSync("tests/fixtures/branding/logo-teal.png").byteLength);
    await page.goto(`${ORIGIN_A}/`);
    expect(await page.getByTestId("brand-logo").getAttribute("src")).toBe(`/branding/logo?v=${v1}`);
    // OS005 (Plan r5 §3.1, brand-mark.tsx): the logo is decorative; the visible label beside it names the brand once.
    expect(await page.getByTestId("brand-logo").getAttribute("alt")).toBe("");
    await expect(page.getByTestId("brand-mark").getByTestId("brand-label")).toHaveText(SEED_LABEL);
    // OS002: a tenant logo replaces the default product mark.
    await expect(page.getByTestId("product-mark")).toHaveCount(0);
    // A replacement changes v; the old v is refused at the origin (no-store) and the old object is listed as an upload.
    await page.goto(`${ORIGIN_A}${BRANDING_PAGE}`);
    await page.locator("#logo-file").setInputFiles("tests/fixtures/branding/logo-amber.png");
    expect((await submitBranding(page, "branding-logo-upload", "Upload logo")).searchParams.get("status")).toBe("logo_set");
    const v2 = await currentLogoVersion(page);
    expect(v2).not.toBe(v1);
    expect(await logoAt(page, `/branding/logo?v=${v1}`)).toMatchObject({ status: 404, cache: "no-store" });
    expect((await logoAt(page, `/branding/logo?v=${v2}`)).status).toBe(200);
    await expect(page.getByTestId("branding-upload")).toHaveCount(1);
    // The replacement is a legal extreme aspect ratio (2048×16): at 320px its preview stays inside its box and the
    // viewport, aspect ratio kept by containment, alt text unchanged, and the page does not scroll sideways.
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 640 });
    const preview = page.getByTestId("branding-logo-preview");
    await expect(preview).toHaveAttribute("alt", /^Current logo of /);
    await expect.poll(() => preview.evaluate((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth)).toBe(2048);
    const fit = await preview.evaluate((img) => {
      const r = img.getBoundingClientRect();
      const b = img.parentElement!.getBoundingClientRect();
      return { natural: [(img as HTMLImageElement).naturalWidth, (img as HTMLImageElement).naturalHeight], objectFit: getComputedStyle(img).objectFit, imgLeft: r.left, imgRight: r.right, boxLeft: b.left, boxRight: b.right, scrollWidth: document.documentElement.scrollWidth, innerWidth };
    });
    expect(fit.natural).toEqual([2048, 16]);
    expect(fit.objectFit).toBe("contain");
    expect(fit.boxLeft, "preview box inside the viewport").toBeGreaterThanOrEqual(-0.5);
    expect(fit.boxRight, "preview box inside the viewport").toBeLessThanOrEqual(fit.innerWidth + 0.5);
    expect(fit.imgLeft, "image inside its box").toBeGreaterThanOrEqual(fit.boxLeft - 0.5);
    expect(fit.imgRight, "image inside its box").toBeLessThanOrEqual(fit.boxRight + 0.5);
    expect(fit.scrollWidth, "no horizontal page scroll at 320px").toBeLessThanOrEqual(fit.innerWidth);
    await page.setViewportSize(viewport);
    // An unreadable palette is refused with the failing pair; nothing changes. G069 kit-baseline floor (Core requires
    // min(threshold, the kit's own ratio) per pair): #0f6b5c on the seeded Light primary #0a5a4d is about 1.27:1, below
    // the T8 at-rest floor (the kit's 4.2097:1, OWNER-WAIVED below 4.5), and no earlier pair involves the label colour,
    // so T8:light is still the first failing pair.
    await page.locator('input[name="light.primary-foreground"]').fill("#0f6b5c");
    const refused = await submitBranding(page, "branding-update", "Save branding");
    expect(refused.searchParams.get("status")).toBe("contrast_failed");
    expect(refused.searchParams.get("field")).toBe("T8:light");
    await expect(page.getByText(/Failed check T8 in Light/)).toBeVisible();
    await expect(page.locator('input[name="light.primary-foreground"]')).toHaveValue("#ffffff");
    // A stale form (another tab loaded before a change) is refused as version_conflict.
    const other = await browser.newContext({ baseURL: ORIGIN_A, colorScheme: testInfo.project.use.colorScheme, storageState: await page.context().storageState() });
    track(other);
    tracking.contexts.push(other);
    const stale = await other.newPage();
    await stale.goto(`${ORIGIN_A}${BRANDING_PAGE}`);
    expect((await submitBranding(page, "branding-logo-remove", "Remove logo")).searchParams.get("status")).toBe("logo_removed");
    expect((await submitBranding(stale, "branding-update", "Save branding")).searchParams.get("status")).toBe("version_conflict");
    expect(await logoAt(page, `/branding/logo?v=${v2}`)).toMatchObject({ status: 404, cache: "no-store" });
    // A non-manager member gets the fixed 404 on the management page.
    const member = await open(browser, testInfo);
    await signIn(member.page, ALICE, ORIGIN_A);
    expect((await statusAt(member.context, `${ORIGIN_A}${BRANDING_PAGE}`)).status).toBe(404);
  } finally {
    // Restore the seeded visible state: no logo, no uploads (the label and colours never changed).
    await page.goto(`${ORIGIN_A}${BRANDING_PAGE}`);
    if ((await page.getByTestId("branding-logo-remove").count()) > 0) await submitBranding(page, "branding-logo-remove", "Remove logo");
    for (let i = 0; i < 4 && (await page.getByTestId("branding-upload").count()) > 0; i++) {
      await page.getByTestId("branding-upload").first().getByRole("button", { name: "Delete this upload" }).click();
      await page.waitForURL((u) => u.pathname === BRANDING_PAGE && u.searchParams.has("status"));
    }
  }
  await expect(page.getByTestId("branding-logo-none")).toBeVisible();
  await expect(page.getByTestId("branding-uploads-empty")).toBeVisible();
});

test("[E-BRD-6] interleaved hosts and viewers get exactly their own pages; HTML is never cacheable @domain-custom", async ({ page, browser }, testInfo) => {
  for (const o of [PORTAL, AUTH, ORIGIN_B]) tracking.allowed.add(o);
  const anonA = await page.goto(`${PORTAL}/`);
  expect(anonA?.headers()["cache-control"]).toContain("no-store");
  await expect(page.getByTestId("tenant-name")).toHaveText(SEED_LABEL);
  await expect(page.getByTestId("context-indicator")).toHaveCount(0);
  const b = await open(browser, testInfo);
  const anonB = await b.page.goto(`${ORIGIN_B}/`);
  expect(anonB?.headers()["cache-control"]).toContain("no-store");
  await expect(b.page.getByTestId("tenant-name")).not.toHaveText(SEED_LABEL);
  expect(await tenantStylesheet(b.page), "B: no tenant values").toBe("");
  expect(await tenantColour(b.page, "primary")).toBe(PLATFORM_PRIMARY[schemeOf(testInfo)]);
  const m = await open(browser, testInfo);
  await signIn(m.page, ALICE, PORTAL);
  const memberA = await m.page.goto(`${PORTAL}/`);
  expect(memberA?.headers()["cache-control"]).toContain("no-store");
  await expect(m.page.getByTestId("context-indicator")).toHaveAttribute("data-membership", "member");
  await expect(m.page.getByTestId("tenant-name")).toHaveText(SEED_LABEL);
  const again = await page.goto(`${PORTAL}/`);
  expect(again?.headers()["cache-control"]).toContain("no-store");
  await expect(page.getByTestId("context-indicator")).toHaveCount(0);
  await expect(page.getByTestId("entry-sign-in")).toBeVisible();
  expect(await tenantColour(page, "primary")).toBe(SEED_COLOURS.dark.primary);
  expect(await logoAt(page, "/branding/logo?v=0123456789ab")).toMatchObject({ status: 404, cache: "no-store" });
});

// --- OS005 E4 signed-in Workspace shell (Plan r5 §10.2 E4) -----------------------------------------------------------
// The Workspace shell of a signed-in member of the host's Organization (components/layout/workspace-shell.tsx and its
// rail, drawer, launcher, profile menu, page bar and search): an expanded rail beside main from 1024px, a phone header
// with a Sheet drawer below it, exactly one of the two drawn at each width. Ported from the Beginify workspace.spec.ts
// and settings.spec.ts shell cases whose subject exists here; every selector, role, label and text is the L2 shell's own.
// The seeded Research Group of Organization A (infra/identity/mcp-seed.sql) is the selected Workspace; bob holds a role
// in it. These cases only read: no sign-out, Workspace or membership write is submitted. The anonymous frame cases above
// are unchanged. The Light/Dark appearance is the project's.

const SHELL_GROUP = "0f14a000-0000-4000-8000-0000000000a1"; // Organization A's Research Group (slug research)
const SHELL_GROUP_NAME = "Research";
const SHELL_DESKTOP = { width: 1440, height: 900 };
const SHELL_PHONE = { width: 390, height: 844 };
const SHELL_ROOT = '[data-testid="workspace-shell"]';
const shellIn = (state: "selected" | "none" | "unavailable") => `${SHELL_ROOT}[data-workspace-state="${state}"]`;
type ShellLocator = ReturnType<Page["getByTestId"]>;

// Signs in on org-a at the viewport and opens path; any other answer than a completed sign-in and a 200 page stops the
// case at once (setup, not the subject).
async function shellAt(page: Page, who: Credentials, path: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await signIn(page, who);
  expect(statusOf(page.url()), "setup: the sign-in completed").toBe("signed_in");
  const r = await page.goto(path);
  expect(r?.status(), `setup: ${path} answers`).toBe(200);
}

async function shellNoHorizontalScroll(page: Page, label: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no horizontal scroll (${label})`).toBe(true);
}

// Inside root (the drawer or the desktop rail) no element reaches past its right edge, and root and every scroll
// container in it have scrollWidth <= clientWidth with an attempted horizontal scroll leaving scrollLeft at 0.
async function shellNoSidewaysScroll(page: Page, root: ShellLocator, label: string) {
  const found = await root.evaluate((r) => {
    const rb = r.getBoundingClientRect();
    const problems: string[] = [];
    const name = (e: Element) => `${e.tagName.toLowerCase()}${e.getAttribute("data-testid") ? `[${e.getAttribute("data-testid")}]` : ""}`;
    for (const e of [r, ...Array.from(r.querySelectorAll("*"))] as HTMLElement[]) {
      const b = e.getBoundingClientRect();
      if (e !== r && b.width > 0 && b.right > rb.right + 0.5) problems.push(`${name(e)} right ${Math.round(b.right)} past ${Math.round(rb.right)}`);
      const ox = getComputedStyle(e).overflowX;
      if (ox === "auto" || ox === "scroll") {
        if (e.scrollWidth > e.clientWidth) problems.push(`${name(e)} scrollWidth ${e.scrollWidth} > clientWidth ${e.clientWidth}`);
        e.scrollLeft = 400;
        if (e.scrollLeft !== 0) problems.push(`${name(e)} scrolled sideways to ${e.scrollLeft}`);
        e.scrollLeft = 0;
      }
    }
    return problems;
  });
  expect(found, `no sideways scroll (${label})`).toEqual([]);
  await shellNoHorizontalScroll(page, label);
}

// The selected Workspace's rail body (desktop rail or drawer): the Workspace named, its one Home destination current.
async function expectSelectedRail(body: ShellLocator, label: string) {
  const areas = body.getByRole("navigation", { name: "Workspace areas" });
  await expect(areas, label).toBeVisible();
  await expect(areas.getByTestId("workspace-name"), label).toHaveText(SHELL_GROUP_NAME);
  const destinations = areas.getByTestId("workspace-destinations").locator("a[data-destination]");
  await expect(destinations, `${label}: one destination`).toHaveCount(1);
  await expect(destinations, label).toHaveAttribute("data-destination", "home");
  await expect(destinations, label).toHaveText("Home");
  await expect(destinations, label).toHaveAttribute("href", `/groups/${SHELL_GROUP}`);
  await expect(destinations, `${label}: Home is the current page`).toHaveAttribute("aria-current", "page");
  await expect(body.getByTestId("workspace-none"), `${label}: no no-Workspace layout`).toHaveCount(0);
}

test("[E-WSH-RAIL] desktop: a selected Workspace draws the expanded rail beside main, naming the Workspace with Home current; no phone header", async ({ page }) => {
  await shellAt(page, BOB, `/groups/${SHELL_GROUP}`, SHELL_DESKTOP);
  await expect(page.locator(shellIn("selected"))).toHaveCount(1);
  const rail = page.getByTestId("workspace-rail");
  await expect(rail).toBeVisible();
  await expectSelectedRail(rail.getByTestId("workspace-rail-body"), "desktop rail");
  // Exactly one banner per width: the phone header's drawer toggle is not drawn from 1024px.
  await expect(page.getByTestId("workspace-drawer-toggle")).toBeHidden();
  await expect(page.getByTestId("workspace-drawer")).toBeHidden();
  // The retained skip link targets the one main landmark.
  await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
  await expect(page.locator("main#main")).toHaveCount(1);
  await expect(page.getByTestId("platform-attribution")).toBeVisible();
  await shellNoSidewaysScroll(page, rail, "desktop rail");
});

test("[S-DRAWER] 390: Open navigation opens the drawer with the same Workspace rail; Close and Escape dismiss it and return focus to the toggle", async ({ page }) => {
  await shellAt(page, BOB, `/groups/${SHELL_GROUP}`, SHELL_PHONE);
  await expect(page.locator(shellIn("selected"))).toHaveCount(1);
  // Exactly one banner per width: the desktop rail is not drawn at 390.
  await expect(page.getByTestId("workspace-rail")).toBeHidden();
  const toggle = page.getByRole("button", { name: "Open navigation", exact: true });
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toHaveAttribute("data-testid", "workspace-drawer-toggle");
  await expect(toggle).toBeVisible();
  const drawer = page.getByTestId("workspace-drawer");
  await expect(drawer).toBeHidden();
  for (const dismiss of ["close", "escape"] as const) {
    await shellOpen(toggle, drawer, dismiss);
    await expect(page.getByRole("dialog", { name: `${SHELL_GROUP_NAME} navigation` }), `${dismiss}: the drawer is the named dialog`).toBeVisible();
    await expectSelectedRail(drawer.getByTestId("workspace-drawer-body"), `drawer (${dismiss})`);
    const close = drawer.getByTestId("workspace-drawer-close");
    await expect(close, `${dismiss}: one visible Close`).toBeVisible();
    await expect(close).toHaveAccessibleName("Close");
    await shellNoSidewaysScroll(page, drawer, `drawer (${dismiss})`);
    if (dismiss === "close") await close.click();
    else await page.keyboard.press("Escape");
    await expect(drawer, `${dismiss} closes the drawer`).toBeHidden();
    await expect(toggle, `${dismiss}: focus returns to the toggle`).toBeFocused();
  }
  expect(new URL(page.url()).pathname, "opening and closing navigates nowhere").toBe(`/groups/${SHELL_GROUP}`);
});

// Opens target through trigger, tolerating a click that lands before hydration (retried only while target is hidden).
async function shellOpen(trigger: ShellLocator, target: ShellLocator, label: string) {
  await expect(async () => {
    if (!(await target.isVisible())) await trigger.click();
    await expect(target, label).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

// Types into a client field, tolerating input that lands before hydration (refilled until shown appears).
async function shellType(input: ShellLocator, text: string, shown: ShellLocator) {
  await expect(async () => {
    await input.fill("");
    await input.fill(text);
    await expect(shown).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

// Every non-GET request the page sends from now on (the shell cases below only read).
function shellWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

// The open launcher card for the selected Research Workspace: the permitted Workspaces (no counts) with Research the one
// current row, Create Workspace (the existing /groups/new), then the profile part.
async function expectLauncherList(popup: ShellLocator, label: string) {
  const list = popup.getByTestId("launcher-workspaces");
  await expect(list, label).toBeVisible();
  const current = list.locator('a[aria-current="true"]');
  await expect(current, `${label}: one current Workspace`).toHaveCount(1);
  await expect(current, label).toHaveAttribute("href", `/groups/${SHELL_GROUP}`);
  await expect(current, label).toHaveText(SHELL_GROUP_NAME);
  const links = list.getByRole("link");
  for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) expect(href, `${label}: a Workspace link`).toMatch(/^\/groups\/[0-9a-f-]{36}$/);
  for (const text of await links.allInnerTexts()) expect(text, `${label}: picker row without a count`).not.toMatch(/^\s*\d+\s*$/);
  await expect(popup.getByTestId("launcher-workspaces-empty"), label).toHaveCount(0);
  await expect(popup.getByTestId("launcher-workspaces-unavailable"), label).toHaveCount(0);
  const create = popup.getByTestId("launcher-create-workspace");
  await expect(create, label).toHaveAttribute("href", "/groups/new");
  await expect(create, label).toHaveText("Create Workspace");
  await expect(popup.getByTestId("profile-menu"), `${label}: the profile part`).toHaveCount(1);
}

test("[E-WSH-LAUNCHER] 1440 and 390: the launcher names the Workspace and lists the permitted Workspaces with Research current and Create Workspace; Escape closes it with focus return; in the drawer Escape closes only the picker", async ({ page }) => {
  await shellAt(page, BOB, `/groups/${SHELL_GROUP}`, SHELL_DESKTOP);
  const writes = shellWrites(page);
  const rail = page.getByTestId("workspace-rail");
  const launcher = rail.getByTestId("workspace-launcher");
  await expect(launcher.getByTestId("workspace-launcher-title")).toHaveText(SHELL_GROUP_NAME);
  await expect(launcher).toHaveAccessibleName(new RegExp(`^${SHELL_GROUP_NAME}, .+ · .+: Workspaces and profile$`));
  const popup = page.getByTestId("workspace-launcher-popup");
  await expect(popup).toBeHidden();
  await shellOpen(launcher, popup, "desktop launcher");
  await expectLauncherList(popup, "desktop");
  await shellNoSidewaysScroll(page, rail, "desktop rail, picker open");
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(launcher, "focus returns to the launcher").toBeFocused();
  await shellNoSidewaysScroll(page, rail, "desktop rail, picker closed");

  await page.setViewportSize(SHELL_PHONE);
  const toggle = page.getByTestId("workspace-drawer-toggle");
  const drawer = page.getByTestId("workspace-drawer");
  await shellOpen(toggle, drawer, "phone drawer");
  const drawerLauncher = drawer.getByTestId("workspace-launcher");
  await expect(drawerLauncher.getByTestId("workspace-launcher-title")).toHaveText(SHELL_GROUP_NAME);
  const drawerPopup = page.locator('[data-testid="workspace-launcher-popup"]:visible');
  await shellOpen(drawerLauncher, drawerPopup, "drawer launcher");
  await expectLauncherList(drawerPopup, "drawer");
  // Polled: the kit positioner places the card a frame after it opens.
  await expect
    .poll(async () => {
      const b = await drawerPopup.boundingBox();
      return b !== null && b.x >= 0 && b.x + b.width <= SHELL_PHONE.width + 0.5;
    }, { message: "the picker card stays inside the 390 viewport" })
    .toBe(true);
  await shellNoSidewaysScroll(page, drawer, "drawer, picker open");
  await page.keyboard.press("Escape");
  await expect(drawerPopup).toHaveCount(0);
  await expect(drawer, "Escape closes only the picker").toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  expect(writes, "opening the launcher sends no non-GET request").toEqual([]);
});

test("[E-WSH-3] 1440: the profile part is one Settings row (Settings link, Appearance control beside it), the native current-session Sign out form with CSRF, and Sign-out options with both existing POST routes; opening them sends nothing", async ({ page }) => {
  await shellAt(page, BOB, `/groups/${SHELL_GROUP}`, SHELL_DESKTOP);
  const writes = shellWrites(page);
  const launcher = page.getByTestId("workspace-rail").getByTestId("workspace-launcher");
  const popup = page.getByTestId("workspace-launcher-popup");
  await shellOpen(launcher, popup, "launcher");
  const menu = popup.getByTestId("profile-menu");
  const row = menu.getByTestId("profile-settings-row");
  // The Settings hub link carrying the resolved current Workspace as its closed identity hint.
  const settings = row.getByTestId("profile-settings");
  await expect(settings).toHaveAccessibleName("Settings");
  await expect(settings).toHaveAttribute("href", new RegExp(`^/settings\\?(.*&)?workspace=${SHELL_GROUP}(&|$)`));
  await expect(settings.locator("button, [role=combobox]"), "no control inside the Settings link").toHaveCount(0);
  const appearance = row.getByLabel("Appearance", { exact: true });
  await expect(appearance).toHaveCount(1);
  expect(await appearance.evaluate((el) => el.closest("a") === null), "the Appearance control is a sibling of the link").toBe(true);
  const [linkBox, controlBox] = [await settings.boundingBox(), await appearance.boundingBox()];
  expect(linkBox !== null && controlBox !== null && controlBox.x >= linkBox.x + linkBox.width - 0.5, "Appearance at the row's right edge, after the link").toBe(true);

  // Sign out: the existing native current-session POST /auth/logout with this render's CSRF token; not submitted here.
  const form = menu.getByTestId("profile-sign-out");
  await expect(form).toHaveCount(1);
  await expect(form).toHaveAttribute("method", "post");
  await expect(form).toHaveAttribute("action", "/auth/logout");
  expect(await form.evaluate((f) => f.parentElement?.closest("form") ?? null), "no nested form").toBeNull();
  const csrf = await form.locator('input[type="hidden"][name="csrf_token"]').inputValue();
  expect(csrf).toMatch(SECRET);
  observe(csrf);
  await expect(form.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(1);
  await expect(page.locator('a[href^="/auth/logout"]'), "no GET sign-out link").toHaveCount(0);
  await expect(page.locator('form[action="/auth/logout-all"]'), "no every-session form until the options open").toHaveCount(0);

  // Sign-out options: the icon button opens a nested popup (no request) with one native form per existing route.
  const options = menu.getByRole("button", { name: "Sign-out options", exact: true });
  await expect(options).toHaveAttribute("data-testid", "profile-sign-out-options");
  const optionsPopup = page.getByTestId("profile-sign-out-popup");
  await shellOpen(options, optionsPopup, "sign-out options");
  await expect(optionsPopup.locator("form")).toHaveCount(2);
  for (const [key, action, label, caption] of [
    ["this", "/auth/logout", "Sign out", "End this session in this browser."],
    ["everywhere", "/auth/logout-all", "Sign out everywhere", "End all your sessions on every device."],
  ] as const) {
    const choice = optionsPopup.getByTestId(`profile-sign-out-${key}`);
    await expect(choice, key).toHaveAttribute("method", "post");
    await expect(choice, key).toHaveAttribute("action", action);
    await expect(choice.locator('input[type="hidden"][name="csrf_token"]'), key).toHaveValue(csrf);
    const button = choice.getByRole("button", { name: label, exact: true });
    await expect(button, key).toHaveCount(1);
    await expect(button, key).toHaveAccessibleDescription(caption);
  }
  await page.keyboard.press("Escape");
  await expect(optionsPopup).toBeHidden();
  await expect(popup, "the launcher stays open after the options popup closes").toBeVisible();
  await expect(options).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(launcher).toBeFocused();
  expect(writes, "opening the profile menu sends no non-GET request").toEqual([]);
});

test("[S-WSH-REFLOW] 1440 and 390: one banner by width (rail or phone header), one main, no horizontal overflow; the unleveled phone page bar holds only the Menu toggle and the Workspace title, no Back", async ({ page }) => {
  await shellAt(page, BOB, `/groups/${SHELL_GROUP}`, SHELL_DESKTOP);
  for (const [path, state, title] of [
    [`/groups/${SHELL_GROUP}`, "selected", SHELL_GROUP_NAME],
    ["/groups", "none", "No Workspace"],
  ] as const) {
    for (const viewport of [SHELL_DESKTOP, SHELL_PHONE]) {
      const label = `${path} at ${viewport.width}`;
      await page.setViewportSize(viewport);
      const r = await page.goto(path);
      expect(r?.status(), `setup: ${label} answers`).toBe(200);
      await expect(page.locator(shellIn(state)), label).toHaveCount(1);
      await expect(page.getByRole("main"), label).toHaveCount(1);
      await expect(page.getByRole("banner"), `${label}: one banner`).toHaveCount(1);
      await expect(page.getByTestId("platform-attribution"), label).toBeVisible();
      const rail = page.getByTestId("workspace-rail");
      const header = page.getByTestId("workspace-header");
      if (viewport === SHELL_DESKTOP) {
        await expect(page.getByRole("banner"), label).toHaveAttribute("data-testid", "workspace-rail");
        await expect(rail, label).toBeVisible();
        await expect(header, label).toBeHidden();
        await expect(rail.getByTestId("workspace-launcher-title"), label).toHaveText(title);
        if (state === "none") {
          const none = rail.getByTestId("workspace-none");
          await expect(none, label).toBeVisible();
          await expect(none.getByTestId("rail-create-workspace"), label).toHaveAttribute("href", "/groups/new");
          for (const id of ["workspace-name", "workspace-destinations", "shell-search"]) await expect(rail.getByTestId(id), `${label}: no ${id}`).toHaveCount(0);
        }
        await shellNoSidewaysScroll(page, rail, label);
      } else {
        await expect(page.getByRole("banner"), label).toHaveAttribute("data-testid", "workspace-header");
        await expect(rail, label).toBeHidden();
        await expect(header, label).toBeVisible();
        await expect(header.getByTestId("workspace-header-title"), label).toHaveText(title);
        await expect(header.getByRole("button"), `${label}: the Menu toggle is the header's one button`).toHaveCount(1);
        await expect(header.getByRole("button", { name: "Open navigation", exact: true }), label).toBeVisible();
        expect(await header.getAttribute("data-page-header"), `${label}: no leveled page bar`).toBeNull();
        await expect(page.getByTestId("workspace-dedicated-back"), `${label}: no Back`).toHaveCount(0);
        await expect(page.getByTestId("workspace-page-head"), label).toHaveCount(0);
        await shellNoHorizontalScroll(page, label);
      }
    }
  }
  // The retained skip link is the first stop at the phone width.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
});

test("[E-WSH-SEARCH] 1440 and 390: Search this Workspace filters only the shell's authorized targets in this browser; keyboard, empty state and clear; nothing is submitted", async ({ page }) => {
  await shellAt(page, BOB, `/groups/${SHELL_GROUP}`, SHELL_DESKTOP);
  const writes = shellWrites(page);
  const search = page.getByTestId("workspace-rail").getByTestId("shell-search");
  const input = search.getByRole("searchbox", { name: "Search this Workspace", exact: true });
  await expect(input).toHaveAttribute("data-testid", "shell-search-input");
  await expect(input).toHaveAttribute("placeholder", "Search this Workspace");
  await expect(search.getByTestId("shell-search-limitation")).toHaveText("Content search is not available yet.");
  expect(await input.evaluate((el) => el.closest("form") === null && !el.hasAttribute("name")), "the field has no name and sits in no form").toBe(true);
  // Desktop: a typed query opens the drawn results view beside the rail.
  const view = page.getByTestId("shell-search-view");
  const results = view.getByTestId("shell-search-result");
  await expect(view, "no results view until something is typed").toHaveCount(0);
  await shellType(input, "Home", view);
  const home = view.locator('[data-testid="shell-search-result"][data-search-section="destination"]');
  await expect(home).toHaveCount(1);
  await expect(home).toContainText("Home");
  await expect(home).toHaveAttribute("href", `/groups/${SHELL_GROUP}`);
  for (const href of await results.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) expect(href, "an app path, never foreign").toMatch(/^\/(?!\/)/);
  await expect(search.getByTestId("shell-search-status")).toHaveText(/^\d+ match(es)?$/);
  // Keyboard: ArrowDown into the list, ArrowUp back to the field, Escape in the list to the field, Escape in the field clears.
  await input.focus();
  await page.keyboard.press("ArrowDown");
  await expect(results.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(input).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(results.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Home");
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("");
  await expect(view).toHaveCount(0);
  // No match: the empty state; Enter is never a submission or a navigation.
  await page.keyboard.type("zzzqx");
  await expect(view.getByTestId("shell-search-empty")).toHaveText("No page, Workspace or setting matches.");
  await page.keyboard.press("Enter");
  expect(new URL(page.url()).pathname, "Enter with no match stays put").toBe(`/groups/${SHELL_GROUP}`);
  expect(new URL(page.url()).search, "the query enters no URL").toBe("");
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("");

  // 390: the drawer's field lists the results inline, with the drawn Esc control that clears.
  await page.setViewportSize(SHELL_PHONE);
  const toggle = page.getByTestId("workspace-drawer-toggle");
  const drawer = page.getByTestId("workspace-drawer");
  await shellOpen(toggle, drawer, "phone drawer");
  const drawerInput = drawer.getByTestId("shell-search-input");
  await expect(drawerInput).toHaveAccessibleName("Search this Workspace");
  await drawerInput.fill("Home");
  const drawerHome = drawer.locator('[data-testid="shell-search-result"][data-search-section="destination"]');
  await expect(drawerHome).toHaveCount(1);
  await expect(drawerHome).toHaveAttribute("href", `/groups/${SHELL_GROUP}`);
  await expect(page.getByTestId("shell-search-view"), "no desktop results view at 390").toHaveCount(0);
  const clear = drawer.getByRole("button", { name: "Clear search", exact: true });
  await expect(clear).toBeVisible();
  await shellNoSidewaysScroll(page, drawer, "drawer with results");
  await clear.click();
  await expect(drawerInput).toHaveValue("");
  await expect(drawerInput).toBeFocused();
  await expect(drawer.getByTestId("shell-search-result")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  expect(writes, "searching sends no non-GET request").toEqual([]);
});
