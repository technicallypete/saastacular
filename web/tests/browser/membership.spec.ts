import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { type Browser, type BrowserContext, type Locator, type Page, request as playwrightRequest, type Route, type TestInfo } from "@playwright/test";

import { computedColor, cssToRgba, distance, hex, rgb } from "./support/color";
import { box, expectAxeClean } from "./support/contrast";
import { acceptAddressInvitation, atEmulator, copiedAddressLink, directAddressLink, issueGroupAddressInvitation, issuedAddressLink, revealedLink } from "./support/invitation-link";
import { chooseOption, SELECT_POPUP } from "./support/modes";
import { expect, test } from "./support/page-errors";
import { observe } from "./support/sanitize";
import { contextAppearanceState } from "./support/appearance-seed";

// G019 invitations, membership and ownership (Plan r1 §1.6, §6.3 E-MEM-1..7; r2 addendum §7) in the disposable HTTPS
// identity environment (infra/compose/identity.yml), projects membership-light and membership-dark. The harness seeds the
// fixture first (infra/identity/mcp-seed.sql): carol owns Organization A, frank is its admin, alice a plain member of A,
// bob owns research (A), dave is a member of research; the G019 rows give every Organization and Group an owner (design
// is owned by a seeded user who never signs in) and add a second admin of A. Both projects run against the same database
// one after the other, so every scenario that changes membership or ownership acts on a Group the test itself creates
// (its creator is its owner, G018) with a per-run suffix, and the Organization-level scenario only issues and revokes
// its own invitation. Pages that answer an error status are reached only from extra pages, so the default page's
// S-ERRORS check covers every page the user sees succeed. Core decides every read and action; these tests observe the UI.
// G060 (Plan r0 §5.2 T11; r1 C7) adds E-MEM-8 (the owner-only Group-administration setting) and E-MEM-9 (override
// administration of a Group the test creates, and its revocation); each ends with the override off (the default).
// The G060 owner amendment (Option B) adds E-MEM-10: one generic invalid-invitation presentation, recipient success kept.

const ORIGIN_A = "https://org-a.localhost:543";
const EMULATOR = "http://emulator:4100";
const FORM = "application/x-www-form-urlencoded";
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// G058 scope amendment04: an Organization invitation's link opens the enrollment entry /join/invitations/<id>; a Group
// invitation's link keeps /invitations/<id>. Each caller asserts its own path.
const LINK = /https:\/\/org-a\.localhost:543\/(?:join\/)?invitations\/([0-9a-f-]{36})#([A-Za-z0-9_-]{43})/;
const GROUP_LINK = /^https:\/\/org-a\.localhost:543\/invitations\//;
const ORGANIZATION_LINK = /^https:\/\/org-a\.localhost:543\/join\/invitations\//;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Seeded rows (infra/identity/mcp-seed.sql).
const RESEARCH = "0f14a000-0000-4000-8000-0000000000a1";
const DESIGN = "0f14a000-0000-4000-8000-0000000000a2";
const ALICE_ID = "0f16e000-0000-4000-8000-0000000000a1";
// G075 (Plan r2 §3.7, C10; Q7): a member table's name links to the composite profile page /profiles/<id>; a Group's
// members page carries that Group as ?context=, the Organization members page no selector.
const PROFILE_LINK = /^\/profiles\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const profileLinks = (page: Page) => page.getByTestId("member-profile-link").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));

type Credentials = { email: string; password: string };
type SeedUser = Credentials & { name: string };
const SEED = JSON.parse(readFileSync("/identity/browser/users.json", "utf8")) as { users: SeedUser[] };
function seeded(name: string): SeedUser {
  const found = SEED.users.find((u) => u.name === name);
  if (!found) throw new Error(`seed user ${name} missing`);
  return found;
}
const ALICE = seeded("alice");
const BOB = seeded("bob");
const CAROL = seeded("carol");
const DAVE = seeded("dave");
const FRANK = seeded("frank");
const ALICE_NAME = "Alice Example";

function suffix(testInfo: TestInfo): string {
  return `${testInfo.project.name.endsWith("dark") ? "d" : "l"}${randomBytes(3).toString("hex")}`;
}

// --- page traffic and extra contexts ------------------------------------------------------------------------------------
type Tracking = { origins: Set<string>; contexts: BrowserContext[] };
let tracking: Tracking;

function track(context: BrowserContext) {
  context.on("request", (request) => {
    const url = request.url();
    if (/^https?:/.test(url)) tracking.origins.add(new URL(url).origin);
  });
}

test.beforeEach(async ({ context }) => {
  tracking = { origins: new Set(), contexts: [] };
  track(context);
});

test.afterEach(async () => {
  for (const c of tracking.contexts) await c.close();
  const outside = [...tracking.origins].filter((o) => ![ORIGIN_A, EMULATOR].includes(o));
  expect(outside, "page requests outside the app origin under test and the emulator").toEqual([]);
});

async function open(browser: Browser, testInfo: TestInfo): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: ORIGIN_A, colorScheme: testInfo.project.use.colorScheme, viewport: testInfo.project.use.viewport, storageState: contextAppearanceState(testInfo, ORIGIN_A) });
  track(context);
  tracking.contexts.push(context);
  return { context, page: await context.newPage() };
}

async function signIn(page: Page, who: Credentials) {
  await page.goto(`${ORIGIN_A}/sign-in?return_to=/account`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === EMULATOR);
  await page.locator("#email").fill(who.email);
  await page.getByRole("button", { name: "Continue" }).click();
  const password = page.locator('input[name="password"]');
  await password.fill(who.password);
  await password.press("Enter");
  await page.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/account");
}

// Same-origin requests from an extra page of the context, so an expected error status never reaches S-ERRORS.
type Answer = { status: number; redirected: boolean; text: string };
async function fromPage(context: BrowserContext, path: string, body?: string): Promise<Answer> {
  const p = await context.newPage();
  await p.goto(`${ORIGIN_A}/api/health`);
  const r = await p.evaluate(
    async ({ path, body, type }) => {
      const init: RequestInit = body === undefined ? { redirect: "manual", cache: "no-store" } : { method: "POST", body, headers: { "content-type": type }, redirect: "manual", cache: "no-store" };
      const res = await fetch(path, init);
      const redirected = res.type === "opaqueredirect";
      return { status: res.status, redirected, text: redirected ? "" : await res.text() };
    },
    { path, body, type: FORM },
  );
  await p.close();
  return r;
}

async function tabTo(page: Page, target: Locator, label: string) {
  for (let i = 0; i < 80 && !(await target.evaluate((t) => t === document.activeElement).catch(() => false)); i++) await page.keyboard.press("Tab");
  await expect(target, `keyboard focus on ${label}`).toBeFocused();
}

// The highlighted option of an open kit Select list: the kit item marks it (data-highlighted) and the list moves focus
// to it.
async function highlightedOption(popup: Locator): Promise<number> {
  return popup.getByRole("option").evaluateAll((els) => els.findIndex((el) => el.hasAttribute("data-highlighted") || el === document.activeElement));
}

async function audit(page: Page, label: string) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 800 });
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    // G069: only the kit's white label on its #0075ff primary (where no tenant palette applies) is an OWNER-WAIVED
    // color-contrast node, recorded with its ratio; every other violation fails (support/contrast.ts expectAxeClean).
    expectAxeClean(results.violations, `axe (${width} ${label})`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no horizontal scroll at ${width} (${label})`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

// --- membership steps ---------------------------------------------------------------------------------------------------

// Creates a Group through G018's New Group flow (the creator becomes its owner) and returns its id; onboarding is not
// needed for membership.
async function createOwnGroup(page: Page, name: string): Promise<string> {
  await page.goto("/groups/new");
  await page.getByRole("textbox", { name: "Group name" }).fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose its address");
  await page.getByRole("button", { name: "Create Workspace" }).click();
  await page.waitForURL((u) => /^\/groups\/[0-9a-f-]{36}\/onboarding$/.test(u.pathname));
  const id = new URL(page.url()).pathname.split("/")[2];
  expect(id).toMatch(UUID);
  return id;
}

const membersOf = (groupId: string) => `/groups/${groupId}/members`;
const memberRow = (page: Page, name: string) => page.getByTestId("member-row").filter({ hasText: name });
// The role pill only (OS005 L4i: the member list has no table cells; the row menu's role selects also contain every role
// label).
const roleCell = (page: Page, name: string) => memberRow(page, name).getByTestId("member-role");
const status = (page: Page, message: string) => expect(page.getByText(message, { exact: true })).toBeVisible();
// OS005 L4i: a member row's actions sit in its "…" row menu, opened before an action is reached.
const openRowMenu = (page: Page, name: string) => memberRow(page, name).getByTestId("row-menu-trigger").click();
// OS005 L4j2: the invite forms live only on the dedicated Invite view, reached from the members page's Invite entry.
async function openInvite(page: Page, membersPath: string): Promise<void> {
  await page.goto(membersPath);
  await page.getByTestId("members-invite").click();
  await page.waitForURL((u) => u.pathname === `${membersPath}/invite`);
}

// Reads the one-time link from the invitation result page; the token is registered with the report sanitizer.
// OS005 L4m4: the hydrated Created view draws the link masked only, so main's text no longer carries it; the link is read
// from the manual-copy field that Show link reveals after a refused Copy link (support/invitation-link.ts revealedLink,
// which also checks the token's shape, the masked text, the title and the empty hash). Each caller asserts its path.
async function issuedLink(page: Page): Promise<{ id: string; link: string; token: string }> {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Invitation created");
  return revealedLink(page, LINK, "the one-time invitation link");
}

// The Group owner invites a co-member of the Organization by candidate and returns the one-time link.
async function inviteToGroup(page: Page, groupId: string, name: string, role: "Admin" | "Member"): Promise<string> {
  await openInvite(page, membersOf(groupId));
  const form = page.getByTestId("invitation-form");
  await chooseOption(form.getByLabel("Organization member"), name);
  await chooseOption(form.getByLabel("Role"), role);
  await form.getByRole("button", { name: "Create invitation" }).click();
  const { link } = await issuedLink(page);
  expect(link, "a Group invitation keeps the member acceptance page").toMatch(GROUP_LINK);
  return link;
}

// The recipient opens the link (the fragment prefills the code and is removed) and accepts; returns the outcome status.
async function accept(page: Page, link: string, expected: "joined" | "already_member", groupId: string) {
  await page.goto(link);
  const code = page.getByLabel("Invitation code");
  await expect(code).not.toHaveValue("");
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await page.waitForURL((u) => u.pathname === `/groups/${groupId}` && u.searchParams.get("status") === expected);
}

// OS009 (Plan r3 §6.2; the port of Beginify G120/G124 E-MEM-16..20 as E-MEM-11..15, errata E2): a Group-only manager
// issues by address in their own Group (the picker is closed to them); the link opens the enrollment entry. The token
// is registered with the report sanitizer (support/invitation-link.ts); every check on it is a Boolean.
async function inviteToGroupByAddress(page: Page, groupId: string, who: Credentials, role: "Admin" | "Member"): Promise<string> {
  const { link } = await issueGroupAddressInvitation(page, membersOf(groupId), who.email, role);
  expect(ORGANIZATION_LINK.test(link), "an address invitation opens the enrollment entry").toBe(true);
  return link;
}

// The signed-in address recipient accepts through the enrollment entry and the emulator (admitted; the existing session
// is kept, and the status page's ordinary sign-in answers already_signed_in), then opens the Group.
async function acceptByAddress(page: Page, link: string, who: Credentials, groupId: string) {
  expect(await acceptAddressInvitation(page, link, who, { signedIn: true }), "the address invitation admits").toBe("admitted");
  await page.goto(`/groups/${groupId}`);
  expect(new URL(page.url()).pathname, "the recipient opens the Group").toBe(`/groups/${groupId}`);
}

// A fresh emulator identity with a verified address and no account in the application.
async function newcomer(testInfo: TestInfo, first: string): Promise<Credentials & { name: string }> {
  const tag = suffix(testInfo);
  const who = { email: `newcomer-${tag}@identity.test`, password: `Pw-${randomBytes(18).toString("base64url")}` };
  observe(who.password);
  const key = (JSON.parse(readFileSync("/identity/browser/users.json", "utf8")) as { emulator_api_key: string }).emulator_api_key;
  const driver = await playwrightRequest.newContext();
  try {
    const r = await driver.post(`${EMULATOR}/user_management/users`, {
      headers: { Authorization: `Bearer ${key}` },
      data: { ...who, first_name: first, last_name: `Newcomer ${tag}`, email_verified: true },
    });
    expect(r.status(), "emulator user creation").toBe(201);
  } finally {
    await driver.dispose();
  }
  return { ...who, name: `${first} Newcomer ${tag}` };
}

// Neither secret is in the location or in the visible text of the given locator.
async function expectNoSecret(page: Page, where: Locator, secrets: readonly string[], label: string) {
  const url = page.url();
  const text = await where.innerText();
  for (const [i, s] of secrets.entries()) {
    expect(url.includes(s) || url.includes(encodeURIComponent(s)), `${label}: secret ${i} is not in the location`).toBe(false);
    expect(text.includes(s), `${label}: secret ${i} is not in the visible text`).toBe(false);
  }
}

const tokenOf = (link: string) => (LINK.exec(link) as RegExpExecArray)[2];
const RECIPIENT_INELIGIBLE = "That person cannot receive this role or invitation here (for example, they are not a current member or their account is disabled).";

// The next auth callback of this page reaches web and core for real (the acceptance commits) and only its answer is
// lost. Installed on the emulator's password step. Playwright never routes a redirect hop, so when the emulator answers
// the submission with a redirect to /auth/callback, that submission is routed instead: route.fetch() sends it unchanged
// (no redirect followed) and the callback it names is requested from web's own port with the tenant Host and the
// context's tenant cookies (the test process cannot resolve the tenant host; identity.spec.ts WEB_DIRECT precedent).
// The browser's navigation is aborted, so it keeps nothing of the answer. Resolves with web's status and Location.
const WEB_DIRECT = "http://127.0.0.1:3000";
type LostCallback = { status: number; location: string; failure: string };
const isCallback = (u: URL) => u.origin === ORIGIN_A && u.pathname === "/auth/callback";
async function towardWeb(context: BrowserContext, target: URL, from: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...from, host: target.host };
  for (const name of ["content-length", "content-type", "origin", "accept-encoding", "cookie"]) delete headers[name];
  const jar = await context.cookies(target.href);
  if (jar.length > 0) headers.cookie = jar.map((c) => `${c.name}=${c.value}`).join("; ");
  return headers;
}
async function loseCallbackOnce(context: BrowserContext, page: Page): Promise<{ lost: Promise<LostCallback> }> {
  let settle: (lost: LostCallback) => void = () => undefined;
  const settled = new Promise<LostCallback>((resolve) => {
    settle = resolve;
  });
  let taken = false;
  const match = (u: URL) => u.origin === EMULATOR || isCallback(u);
  const handler = async (route: Route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (taken || !req.isNavigationRequest()) return route.continue();
    const out: LostCallback = { status: 0, location: "", failure: "" };
    try {
      if (isCallback(u)) {
        taken = true;
        const response = await route.fetch({ url: `${WEB_DIRECT}${u.pathname}${u.search}`, headers: await towardWeb(context, u, req.headers()), maxRedirects: 0 });
        out.status = response.status();
        out.location = response.headers()["location"] ?? "";
      } else {
        const submitted = await route.fetch({ maxRedirects: 0 });
        const hop = submitted.headers()["location"];
        const next = hop === undefined ? undefined : new URL(hop, u);
        if (next === undefined || !isCallback(next)) return route.fulfill({ response: submitted });
        taken = true;
        const from = { ...req.headers(), referer: `${u.origin}/`, "sec-fetch-site": "cross-site" };
        const response = await context.request.get(`${WEB_DIRECT}${next.pathname}${next.search}`, { headers: await towardWeb(context, next, from), maxRedirects: 0 });
        out.status = response.status();
        out.location = response.headers()["location"] ?? "";
        await response.dispose().catch(() => undefined);
      }
    } catch (error) {
      taken = true;
      // The first line only: Playwright's call log would print the headers, the cookie included.
      out.failure = String((error as Error).message).split("\n")[0] || "the forwarded callback failed";
    }
    await route.abort("failed").catch(() => undefined);
    settle(out);
  };
  await page.route(match, handler);
  const lost = settled.then(async (out) => {
    await page.unroute(match, handler);
    return out;
  });
  return { lost };
}

// A fresh login opens a link and completes the provider sign-in as who; the callback's landing is the caller's.
async function reopen(browser: Browser, testInfo: TestInfo, link: string, who: Credentials): Promise<Page> {
  const again = await open(browser, testInfo);
  await again.page.goto(link);
  await expect(again.page.getByRole("heading", { level: 1 })).toHaveText(/^Join \S/);
  await expect.poll(() => new URL(again.page.url()).hash === "", { message: "the fragment is removed" }).toBe(true);
  await again.page.getByTestId("join-invitation-submit").click();
  await atEmulator(again.page, who);
  return again.page;
}

// A fresh Group owned by frank (default page) with alice as a Group admin who accepted through her own context.
async function groupWithAdmin(page: Page, browser: Browser, testInfo: TestInfo, label: string): Promise<{ groupId: string; alice: Page }> {
  await signIn(page, FRANK);
  const groupId = await createOwnGroup(page, `${label} ${suffix(testInfo)}`);
  const link = await inviteToGroup(page, groupId, ALICE_NAME, "Admin");
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await accept(alice.page, link, "joined", groupId);
  await page.goto(membersOf(groupId));
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Admin");
  return { groupId, alice: alice.page };
}

// --- E-MEM-1..7 ---------------------------------------------------------------------------------------------------------

test("[E-MEM-1] the Organization owner invites by address, sees the link once, and revokes the pending invitation", async ({ page }, testInfo) => {
  const address = `invitee-${suffix(testInfo)}@example.test`;
  await signIn(page, CAROL);
  await page.goto("/organization/members");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workspace members");
  // OS005 L4j2: the invite form is on the Invite view, opened from the members page's Invite entry.
  await page.getByTestId("members-invite").click();
  await page.waitForURL((u) => u.pathname === "/organization/members/invite");
  const form = page.getByTestId("invitation-form");
  await form.getByLabel("Email address", { exact: true }).fill(address);
  await chooseOption(form.getByLabel("Role"), "Member");
  await form.getByRole("button", { name: "Create invitation" }).click();
  const { link, token } = await issuedLink(page);
  expect(link, "an Organization invitation opens the enrollment entry").toMatch(ORGANIZATION_LINK);
  // OS005 (invitation-page.tsx CreatedView): the hydrated view states it in its once-warning note ("Shown only once."); the
  // direct page's sentence "... it is shown only once." is read by E-MEM-J5.
  await expect(page.getByTestId("invitation-once-warning")).toContainText("Shown only once.");
  // The Created view's Done returns to the members page.
  await page.getByTestId("invitation-done").click();
  await page.waitForURL((u) => u.pathname === "/organization/members");
  // The members page never shows the token again; the pending row names the address.
  expect(await page.content()).not.toContain(token);
  const row = page.getByTestId("invitation-row").filter({ hasText: address });
  await expect(row).toContainText("pending", { ignoreCase: true });
  // OS005 L4i: Revoke asks first in its confirm sheet.
  await row.getByRole("button", { name: `Revoke the invitation for ${address}` }).click();
  await page.getByTestId("invitation-revoke-confirm-submit").click();
  await page.waitForURL((u) => u.pathname === "/organization/members" && u.searchParams.get("status") === "revoked");
  await status(page, "The invitation was revoked.");
  await expect(page.getByTestId("invitation-row").filter({ hasText: address })).not.toContainText("pending", { ignoreCase: true });
});

test("[E-MEM-2] a Group owner invites a co-member who accepts through the link and appears in the Group; a second visit changes nothing", async ({ page, browser }, testInfo) => {
  await signIn(page, FRANK);
  const groupId = await createOwnGroup(page, `Invite ${suffix(testInfo)}`);
  const link = await inviteToGroup(page, groupId, ALICE_NAME, "Member");
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await alice.page.goto("/invitations");
  await expect(alice.page.getByTestId("my-invitations")).toContainText("Group invitation");
  // A second tab opens the same link while the invitation is still pending: its accept form is the stale duplicate
  // submission below (core answers a same-recipient replay already_member while the binding is current).
  const stale = await alice.context.newPage();
  await stale.goto(link);
  await expect(stale.getByLabel("Invitation code")).not.toHaveValue("");
  await expect.poll(() => new URL(stale.url()).hash).toBe("");
  await accept(alice.page, link, "joined", groupId);
  // OS005 (groups/[id]/page.tsx STATUS): the Group page's status names the Workspace.
  await expect(alice.page.getByText("You joined this Workspace.")).toBeVisible();
  await page.goto(membersOf(groupId));
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Member");
  // G074 (Plan r3.1 §3.10): each name leads with its thumbnail; a member without an avatar shows initials and no image.
  const thumbnail = memberRow(page, ALICE_NAME).getByTestId("member-avatar");
  await expect(thumbnail).toHaveText("AE");
  await expect(thumbnail).toHaveAttribute("aria-hidden", "true");
  await expect(thumbnail.getByTestId("member-avatar-image")).toHaveCount(0);
  // G075: the name links to her composite profile page in this Group's selected context.
  const profileLink = memberRow(page, ALICE_NAME).getByTestId("member-profile-link");
  await expect(profileLink).toHaveText(ALICE_NAME);
  await expect(profileLink).toHaveAttribute("href", `/profiles/${ALICE_ID}?context=${groupId}`);
  // Revisiting the consumed invitation states it and offers no acceptance form.
  await alice.page.goto(link);
  await expect(alice.page.getByText("This invitation can no longer be accepted (it has expired, was revoked or was already used).")).toBeVisible();
  await expect(alice.page.getByLabel("Invitation code")).toHaveCount(0);
  await expect(alice.page.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
  // The stale pending form submits the duplicate: nothing changes and the closed already_member status is shown.
  await stale.getByRole("button", { name: "Accept invitation" }).click();
  await stale.waitForURL((u) => u.pathname === `/groups/${groupId}` && u.searchParams.get("status") === "already_member");
  // OS005 (groups/[id]/page.tsx STATUS): the status names the Workspace.
  await expect(stale.getByText("You already have this role or a higher one in this Workspace, so nothing was changed.")).toBeVisible();
  await stale.close();
  await page.reload();
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Member");
});

test("[E-MEM-3] the owner promotes an admin, demotes the new owner and transfers ownership", async ({ page, browser }, testInfo) => {
  const { groupId, alice } = await groupWithAdmin(page, browser, testInfo, "Owners");
  await openRowMenu(page, ALICE_NAME);
  await memberRow(page, ALICE_NAME).getByRole("button", { name: `Make ${ALICE_NAME} an owner` }).click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId) && u.searchParams.get("status") === "promoted");
  await status(page, "The member is now an owner.");
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Owner");
  const row = memberRow(page, ALICE_NAME);
  await openRowMenu(page, ALICE_NAME);
  await chooseOption(row.getByLabel(`Role for ${ALICE_NAME} after stepping down as owner`), "Admin");
  await row.getByRole("button", { name: "Remove owner role" }).click();
  await page.waitForURL((u) => u.searchParams.get("status") === "demoted");
  await status(page, "The owner's role was changed.");
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Admin");
  // Transfer (OS005 L4m1): the self card's entry opens the Transfer view; the eligible admin is a radio choice by name,
  // frank stays as Member, and the action confirms in its sheet before the unchanged transfer POST.
  await expect(page.getByTestId("transfer-form"), "no inline Transfer form on the members page").toHaveCount(0);
  await page.getByTestId("self-card").getByTestId("transfer-open").click();
  await page.waitForURL((u) => u.pathname === `${membersOf(groupId)}/transfer`);
  const transfer = page.getByTestId("transfer-form");
  await transfer.getByRole("radio", { name: ALICE_NAME }).check();
  await transfer.getByRole("group", { name: "Stay as" }).getByRole("radio", { name: "Member" }).check();
  await transfer.getByRole("button", { name: "Transfer ownership" }).click();
  await page.getByTestId("transfer-confirm-submit").click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId) && u.searchParams.get("status") === "transferred");
  await status(page, "Ownership was transferred.");
  await expect(page.getByTestId("self-card")).toContainText("Your role in this Group: Member");
  // The new owner sees the transfer from her own members page (frank, now a plain Member, no longer sees the list).
  await alice.goto(membersOf(groupId));
  await expect(alice.getByTestId("self-card")).toContainText("Your role in this Group: Owner");
  // G060 (Plan r0 §1.6, AC2; supersedes the G019 oracle here): frank's Group role is now Member and his Organization
  // admin role confers no Group management while the override is off (the default). He keeps his self card with Leave,
  // and sees no member list, no invitation form and no owner control.
  await expect(page.getByTestId("transfer-form")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Make .+ an owner$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove owner role" })).toHaveCount(0);
  await expect(page.getByTestId("member-table")).toHaveCount(0);
  await expect(page.getByTestId("invitation-form")).toHaveCount(0);
  // OS005 L4j2: nor the members page's Invite entry.
  await expect(page.getByTestId("members-invite-entry")).toHaveCount(0);
  await expect(page.getByTestId("self-card").getByRole("button", { name: "Leave" })).toBeVisible();
  await expect(page.getByTestId("override-admin-member-notice")).toHaveCount(0);
  // OS009 (binding r1 E1; Beginify 4eed81d4, G120 roster): a plain Group member now reads the read-only roster instead of
  // the withheld-list sentence; the roster carries his own "You" row.
  await expect(page.getByText("Only the administrators of this Group can see and manage its members.")).toHaveCount(0);
  await expect(page.getByTestId("roster-directory")).toBeVisible();
  await expect(page.getByTestId("roster-self")).toBeVisible();
  await page.goto("/organization/members");
  await expect(page.getByTestId("member-table")).toBeVisible();
  await expect(page.getByTestId("self-card")).toContainText("Admin");
});

test("[E-MEM-4] the last owner cannot leave and is told why; after promoting another owner, leaving succeeds", async ({ page, browser }, testInfo) => {
  await signIn(page, FRANK);
  const groupId = await createOwnGroup(page, `Leave ${suffix(testInfo)}`);
  await page.goto(membersOf(groupId));
  const card = page.getByTestId("self-card");
  await expect(card.getByTestId("last-owner-notice")).toHaveText(
    "You are the last owner of this Group, so you cannot leave yet. Make another member an owner or transfer ownership first.",
  );
  await expect(card.getByRole("button", { name: "Leave" })).toHaveCount(0);
  const link = await inviteToGroup(page, groupId, ALICE_NAME, "Admin");
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await accept(alice.page, link, "joined", groupId);
  await page.goto(membersOf(groupId));
  await openRowMenu(page, ALICE_NAME);
  await memberRow(page, ALICE_NAME).getByRole("button", { name: `Make ${ALICE_NAME} an owner` }).click();
  await page.waitForURL((u) => u.searchParams.get("status") === "promoted");
  await expect(card.getByTestId("last-owner-notice")).toHaveCount(0);
  await card.getByRole("button", { name: "Leave" }).click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId) && u.searchParams.get("status") === "left");
  await expect(page.getByText("You have left this Group.")).toBeVisible();
});

test("[E-MEM-5] an admin sees no owner controls, an Organization owner none on a Group it does not own, and a stale action changes nothing", async ({ page, context, browser }, testInfo) => {
  // frank (signed in by groupWithAdmin) administers Organization A without owning it.
  const { groupId, alice } = await groupWithAdmin(page, browser, testInfo, "Stale");
  await page.goto("/organization/members");
  await expect(page.getByTestId("member-table")).toBeVisible();
  await expect(page.getByTestId("transfer-form")).toHaveCount(0);
  // OS005 L4m1: an admin who is not an owner gets no Transfer entry either.
  await expect(page.getByTestId("transfer-entry")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Make .+ an owner$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove owner role" })).toHaveCount(0);
  // OS005 L4i (member-table.tsx): a row with no allowed action has no menu; its visually hidden text reads "No actions".
  await expect(memberRow(page, "Carol Example")).toContainText("No actions");
  await expect(memberRow(page, "Carol Example").getByTestId("row-menu-trigger")).toHaveCount(0);
  // G060 (Plan r0 D-10, AC1/AC2; supersedes the G019 404 oracle for this case only): carol owns Organization A and frank
  // administers it, and neither holds a binding in design. design is readable metadata for both, so its members page
  // answers 200 with the truthful notice while the override is off (the default): no member list, no invitation form,
  // no self card, no Leave and no owner control.
  const carol = await open(browser, testInfo);
  await signIn(carol.page, CAROL);
  for (const [who, label] of [
    [carol.page, "carol (Organization owner) on design"],
    [page, "frank (Organization admin) on design"],
  ] as const) {
    await who.goto(membersOf(DESIGN));
    await expect(who.getByRole("heading", { level: 1 }), label).toHaveText("Members of Design");
    await expect(who.getByTestId("members-not-administered"), label).toBeVisible();
    for (const id of ["member-table", "invitation-form", "members-invite-entry", "self-card", "transfer-form", "transfer-entry", "override-admin-notice"]) {
      await expect(who.getByTestId(id), `${label}: ${id}`).toHaveCount(0);
    }
    await expect(who.getByRole("button", { name: "Leave" }), label).toHaveCount(0);
  }
  // The restrictions stay the fixed 404 with no member list, self card or owner control (a 500 or unavailable page would
  // fail here): alice, a plain member of Organization A without a design binding; an absent Group; Organization B's
  // Group from Organization A's host, for carol and for frank.
  const OPERATIONS = "0f14b000-0000-4000-8000-0000000000b1"; // Organization B (infra/identity/mcp-seed.sql)
  const denied: [BrowserContext, string, string][] = [
    [alice.context(), DESIGN, "alice (plain member, no binding) on design"],
    [carol.context, "0f14a000-0000-4000-8000-0000000000ff", "an absent Group"],
    [carol.context, OPERATIONS, "carol on Organization B's Group"],
    [context, OPERATIONS, "frank on Organization B's Group"],
  ];
  for (const [who, id, label] of denied) {
    const answer = await fromPage(who, membersOf(id));
    expect(answer.status, label).toBe(404);
    expect(answer.redirected, label).toBe(false);
    for (const control of ['data-testid="member-table"', 'data-testid="self-card"', 'data-testid="transfer-form"', 'data-testid="transfer-entry"', 'data-testid="invitation-form"', 'data-testid="members-invite-entry"', "Remove owner role", 'an owner"']) {
      expect(answer.text, `${label}: ${control}`).not.toContain(control);
    }
  }
  // Stale action: a second tab still shows alice after the first removed her; its change answers a fixed page (an
  // extra page, so its error status stays outside S-ERRORS).
  await page.goto(membersOf(groupId));
  const stale = await context.newPage();
  await stale.goto(membersOf(groupId));
  // OS005 L4i: Remove sits in the row menu and asks first in its confirm sheet; the confirm sends the unchanged POST.
  await openRowMenu(page, ALICE_NAME);
  await memberRow(page, ALICE_NAME).getByRole("button", { name: `Remove ${ALICE_NAME}` }).click();
  await page.getByTestId("member-remove-submit").click();
  await page.waitForURL((u) => u.searchParams.get("status") === "removed");
  await status(page, "The member was removed.");
  await expect(memberRow(page, ALICE_NAME)).toHaveCount(0);
  const row = memberRow(stale, ALICE_NAME);
  await openRowMenu(stale, ALICE_NAME);
  await chooseOption(row.getByLabel(`New role for ${ALICE_NAME}`), "Member");
  await row.getByRole("button", { name: "Change role" }).click();
  await expect(stale.getByRole("heading", { level: 1 })).not.toHaveText("Workspace members");
  await expect(stale.locator("main")).toContainText("Nothing was changed.");
  await expect(stale.getByRole("link", { name: "Back to the members page" })).toBeVisible();
  await stale.close();
  await page.reload();
  await expect(memberRow(page, ALICE_NAME)).toHaveCount(0);
});

test("[E-MEM-6] keyboard-only Group invitation and acceptance; axe at 1280 and 320 on every membership page", async ({ page, browser }, testInfo) => {
  const frank = await open(browser, testInfo);
  await signIn(frank.page, FRANK);
  const groupId = await createOwnGroup(frank.page, `Keys ${suffix(testInfo)}`);
  await frank.page.goto(membersOf(groupId));
  await audit(frank.page, "Group members (owner)");
  // OS005 L4j2: the picker form lives on the Invite page, reached from the members page's Invite entry.
  await openInvite(frank.page, membersOf(groupId));
  await audit(frank.page, "Group invite (owner)");
  const form = frank.page.getByTestId("invitation-form");
  const recipient = form.getByLabel("Organization member");
  await tabTo(frank.page, recipient, "Organization member");
  // The kit Select by keyboard (G069 r3; the browser's list and its type-ahead are gone): ArrowDown opens the list with
  // the chosen candidate highlighted, the arrow keys move the highlight one option per press, Enter chooses and closes,
  // and focus returns to the trigger, which shows the chosen name.
  const popup = frank.page.locator(SELECT_POPUP);
  await frank.page.keyboard.press("ArrowDown");
  await expect(popup).toBeVisible();
  const names = (await popup.getByRole("option").allTextContents()).map((t) => t.trim());
  const want = names.indexOf(ALICE_NAME);
  expect(want, `${ALICE_NAME} among the candidates ${JSON.stringify(names)}`).toBeGreaterThanOrEqual(0);
  await expect.poll(() => highlightedOption(popup), { message: "an option is highlighted once the list opens" }).toBeGreaterThanOrEqual(0);
  for (let at = await highlightedOption(popup); at !== want; at = await highlightedOption(popup)) {
    const next = want > at ? at + 1 : at - 1;
    await frank.page.keyboard.press(want > at ? "ArrowDown" : "ArrowUp");
    await expect.poll(() => highlightedOption(popup), { message: `the highlight moves to ${names[next]}` }).toBe(next);
  }
  await frank.page.keyboard.press("Enter");
  await expect(popup).toBeHidden();
  await expect(recipient).toHaveText(ALICE_NAME, { useInnerText: true });
  await expect(recipient).toBeFocused();
  await tabTo(frank.page, form.getByRole("button", { name: "Create invitation" }), "Create invitation");
  await frank.page.keyboard.press("Enter");
  const { link } = await issuedLink(frank.page);
  await audit(frank.page, "invitation created");
  // alice (the default page, under S-ERRORS) accepts by keyboard.
  await signIn(page, ALICE);
  await page.goto("/invitations");
  await audit(page, "your invitations");
  await page.goto(link);
  await expect(page.getByLabel("Invitation code")).not.toHaveValue("");
  await audit(page, "invitation");
  await tabTo(page, page.getByRole("button", { name: "Accept invitation" }), "Accept invitation");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === `/groups/${groupId}` && u.searchParams.get("status") === "joined");
  await page.goto("/organization/members");
  await audit(page, "workspace members (member)");
  await page.goto(membersOf(groupId));
  await audit(page, "Group members (member)");
  // G075: the member table (and its name links) is rendered only for a caller who administers the scope, so frank (the
  // Organization admin who issued the invitation and administers this Group) reads the links: on the Organization
  // members page every name link opens the profile without a Group selector ...
  await frank.page.goto("/organization/members");
  const orgLinks = await profileLinks(frank.page);
  expect(orgLinks.length).toBeGreaterThan(0);
  for (const href of orgLinks) expect(href, "an Organization members page link carries no selector").toMatch(PROFILE_LINK);
  await frank.page.goto(membersOf(groupId));
  // ... and on this Group's members page each carries exactly this Group as its selected context.
  const groupLinks = await profileLinks(frank.page);
  expect(groupLinks.length).toBeGreaterThan(0);
  for (const href of groupLinks) {
    const [path, query] = href.split("?");
    expect(path, "a Group members page link names a profile").toMatch(PROFILE_LINK);
    expect(query, "a Group members page link carries this Group").toBe(`context=${groupId}`);
  }
});

test("[E-MEM-7] membership navigation leaves the member's MCP connections unchanged", async ({ page }) => {
  await signIn(page, DAVE);
  const connections = async () => {
    await page.goto("/connections/mcp");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your AI client connections");
    return page.getByTestId("mcp-connection").evaluateAll((rows) => rows.map((r) => `${r.getAttribute("data-state")} ${r.textContent}`));
  };
  const before = await connections();
  expect(before.length).toBeGreaterThan(0);
  // OS005: the connections page is the legacy frame (no Workspace rail), so Settings opens by its address; its
  // Organization membership link reaches the members page (Members is not a rail destination).
  await page.goto("/settings");
  await page.getByRole("main").getByRole("link", { name: "Organization membership" }).click();
  await page.waitForURL((u) => u.pathname === "/organization/members");
  await expect(page.getByTestId("self-card")).toBeVisible();
  await page.goto("/invitations");
  // OS005 polish: Workspace Home has no Members shortcut (Settings › Workspace › Members links the page).
  await page.goto(`/groups/${RESEARCH}`);
  await page.goto(membersOf(RESEARCH));
  await page.waitForURL((u) => u.pathname === membersOf(RESEARCH));
  expect(await connections()).toEqual(before);
});

// --- G069 r3 (owner finding) S-SELECT-KIT: every form dropdown is the kit Select ----------------------------------------

// The members page's role dropdown stands for every form dropdown (components/controls/form-select over the kit Select,
// never the browser's option list): a combobox named by the row's visible label whose closed trigger shows the chosen
// label in the kit's own field treatment (G069 owner direction, exact kit: a transparent 1px border on the kit's
// bg-input/50 fill, superseding the app's solid input boundary of S22); its popup is the kit's select-content in the
// document body, its items
// inside the kit's padded group and inset >= 4px from every popup edge, the chosen item marked with the kit's check
// indicator, ground and ink the palette's popover pair of this project's appearance (the light and dark projects both
// run it); the kit's hidden input posts name=value with the chosen value, and the form's submission changes the role.
test("[S-SELECT-KIT] the role dropdown is the kit Select: labelled trigger, inset items, check mark, popover palette, posted value", async ({ page, browser }, testInfo) => {
  const { groupId } = await groupWithAdmin(page, browser, testInfo, "Kit select");
  const row = memberRow(page, ALICE_NAME);
  const form = row.locator("form", { has: page.getByRole("button", { name: "Change role" }) });
  const trigger = row.getByLabel(`New role for ${ALICE_NAME}`);
  const token = (name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  const near = async (got: string, want: string, what: string) => {
    const g = rgb(await cssToRgba(page, got));
    const w = rgb(await cssToRgba(page, want));
    expect(distance(g, w), `${what}: ${hex(g)} vs ${hex(w)}`).toBeLessThanOrEqual(1);
  };
  expect(await row.locator("select").count(), "no native select in the row").toBe(0);
  // G075 (OS005 L4i: the list row's name link replaces the table's Name cell): the row's name is a link to the profile in
  // this Group's context; the role pill and the row's role dropdown are unchanged.
  await expect(row.getByTestId("member-profile-link")).toHaveAttribute("href", `/profiles/${ALICE_ID}?context=${groupId}`);
  await expect(row.getByRole("link", { name: ALICE_NAME, exact: true })).toHaveAttribute("href", `/profiles/${ALICE_ID}?context=${groupId}`);
  await expect(trigger, "the row's label names the kit trigger, a combobox").toHaveAttribute("role", "combobox");
  await expect(trigger).toHaveAttribute("data-slot", "select-trigger");
  // OS005 L4i: the role dropdown sits in the row's menu; it draws (and shows its label) once that menu is open.
  await openRowMenu(page, ALICE_NAME);
  await expect(trigger, "the closed trigger shows the chosen label").toHaveText("Member", { useInnerText: true });
  // OS005 (G115 owner decision 2026-11-23; components/controls/field-variants.ts FIELD, through the kit trigger's own
  // className merge): the app field replaces the kit's border-transparent and bg-input/50 with a 1px border of the
  // foreground at 18 % (border-foreground/[0.18]) and the page fill (bg-background), each computed by the browser beside
  // the trigger from the same expression.
  const closed = await trigger.evaluate((el) => {
    const probe = document.createElement("span");
    el.parentElement!.append(probe);
    probe.style.backgroundColor = "color-mix(in oklab, var(--foreground) 18%, transparent)";
    const fieldBorder = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = "var(--background)";
    const fieldFill = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const c = getComputedStyle(el);
    return { border: c.borderTopColor, width: c.borderTopWidth, fill: c.backgroundColor, fieldBorder, fieldFill };
  });
  const [border, fieldBorder] = [await cssToRgba(page, closed.border), await cssToRgba(page, closed.fieldBorder)];
  expect(distance(rgb(border), rgb(fieldBorder)), `closed trigger: the field's foreground/18 border (${closed.border} vs ${closed.fieldBorder})`).toBeLessThanOrEqual(1);
  expect(Math.abs(border[3] - fieldBorder[3]), `closed trigger: the border's alpha (${closed.border} vs ${closed.fieldBorder})`).toBeLessThanOrEqual(1);
  expect(closed.width, "closed trigger: the 1px border").toBe("1px");
  const [fill, fieldFill] = [await cssToRgba(page, closed.fill), await cssToRgba(page, closed.fieldFill)];
  expect(distance(rgb(fill), rgb(fieldFill)), `closed trigger: the field's page fill (${closed.fill} vs ${closed.fieldFill})`).toBeLessThanOrEqual(1);
  expect(Math.abs(fill[3] - fieldFill[3]), `closed trigger: the fill's alpha (${closed.fill} vs ${closed.fieldFill})`).toBeLessThanOrEqual(1);
  // The hidden input the kit posts: name=role with the chosen role's value.
  const posted = () => form.evaluate((f) => String(new FormData(f as HTMLFormElement).get("role")));
  expect(await posted(), "the default choice").toBe("group_member");
  const popup = page.locator(SELECT_POPUP);
  await expect(popup).toHaveCount(0);
  await trigger.click();
  await expect(popup).toBeVisible();
  await expect(popup).toHaveCount(1);
  expect(await popup.evaluate((el) => el.closest("form") === null), "the popup is portalled out of the form").toBe(true);
  const group = popup.locator("[data-slot=select-group]");
  await expect(group).toHaveCount(1);
  const items = group.locator("[data-slot=select-item]");
  await expect(items).toHaveText(["Admin", "Member"]);
  const selected = popup.getByRole("option", { name: "Member", exact: true });
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(selected.locator("svg.lucide-check"), "the chosen item carries the kit's check indicator").toHaveCount(1);
  await expect(popup.getByRole("option", { name: "Admin", exact: true }).locator("svg.lucide-check")).toHaveCount(0);
  // The items are inset from every popup edge by the kit group's padding (p-1: 4px), so none touches the edge. The kit
  // popup's open motion (fade and zoom-in-95, 100ms) scales its box, so it is measured once that has settled.
  await popup.evaluate((e) => Promise.allSettled(e.getAnimations({ subtree: true }).map((a) => a.finished)));
  const pb = await box(popup);
  const first = await box(items.first());
  const last = await box(items.last());
  expect(first.y - pb.y, "first item inset from the top edge").toBeGreaterThanOrEqual(4);
  expect(first.x - pb.x, "first item inset from the left edge").toBeGreaterThanOrEqual(4);
  expect(pb.x + pb.width - (last.x + last.width), "last item inset from the right edge").toBeGreaterThanOrEqual(4);
  expect(pb.y + pb.height - (last.y + last.height), "last item inset from the bottom edge").toBeGreaterThanOrEqual(4);
  // The popover palette: the popup's ground and ink, and an item at rest (the first, never the highlighted chosen one).
  const surface = await popup.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
  await near(surface.background, await token("--popover"), "popup ground (popover)");
  await near(surface.color, await token("--popover-foreground"), "popup ink (popover-foreground)");
  await near(await computedColor(items.first(), "color"), await token("--popover-foreground"), "item ink (popover-foreground)");
  // A pointer choice closes the list; the trigger and the hidden input follow it.
  await popup.getByRole("option", { name: "Admin", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(trigger).toHaveText("Admin", { useInnerText: true });
  expect(await posted(), "the chosen value").toBe("group_admin");
  // Back to Member through the shared helper; the form posts it and core changes alice's role.
  await chooseOption(trigger, "Member");
  expect(await posted()).toBe("group_member");
  await form.getByRole("button", { name: "Change role" }).click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId) && u.searchParams.get("status") === "role_changed");
  await status(page, "The member's role was changed.");
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Member");
});

// --- G060 E-MEM-8..9: the owner-only Group-administration setting and override administration -------------------------

const GROUP_AUTHORITY = "/organization/group-authority";
const OVERRIDE_ON = "Group administration by Organization staff is now on.";
const OVERRIDE_OFF = "Group administration by Organization staff is now off. Organization owners and admins keep only the Group roles they actually hold.";

// The CSRF token of the current page's forms (registered with the report sanitizer).
async function csrfOf(page: Page): Promise<string> {
  const value = await page.locator('input[name="csrf_token"]').first().inputValue();
  expect(value).toMatch(SECRET);
  observe(value);
  return value;
}

// OS005: the setting is the on/off Switch (GroupAuthorityCard: one SwitchField, test id group-authority-form, whose single
// role="switch" button posts the opposite state as the enabled field and is named by its visible label; its description
// is the current choice's sentence). It replaces the G060 radio pair (group-authority-on/-off) and its Save button.
const OVERRIDE_SWITCH = "Organization owners and admins manage every Workspace";
const OVERRIDE_LABEL = {
  on: "On: Organization owners and admins may also administer every Workspace",
  off: "Off: each Workspace is administered only by its own owners and admins",
} as const;
const overrideSwitch = (page: Page) => page.getByTestId("group-authority-form").getByRole("switch", { name: OVERRIDE_SWITCH, exact: true });

// carol (the Organization owner, signed in on OWNER) sets the override through the settings form and sees core's state.
// OS005: a switch press always asks for the other state, so it is pressed only when core's current state differs; the
// route's answer then carries the status sentence, and the switch reports core's state either way.
async function setOverride(owner: Page, state: "on" | "off") {
  await owner.goto(GROUP_AUTHORITY);
  const toggle = overrideSwitch(owner);
  await expect(toggle).toBeVisible();
  const checked = state === "on" ? "true" : "false";
  if ((await toggle.getAttribute("aria-checked")) !== checked) {
    await toggle.click();
    await owner.waitForURL((u) => u.pathname === GROUP_AUTHORITY && u.searchParams.get("status") === (state === "on" ? "enabled" : "disabled"));
    await status(owner, state === "on" ? OVERRIDE_ON : OVERRIDE_OFF);
  }
  await expect(toggle).toHaveAttribute("aria-checked", checked);
}

test("[E-MEM-8] only the Organization owner changes Group administration (by keyboard); an admin reads it, a member gets the fixed 404 and a forged change is refused", async ({ page, browser }, testInfo) => {
  const carol = await open(browser, testInfo);
  await signIn(carol.page, CAROL);
  try {
    // The owner reaches the page from her account and from the members page; the default is off.
    await expect(carol.page.getByTestId("account-group-authority-link")).toBeVisible();
    await carol.page.goto("/organization/members");
    await carol.page.getByTestId("members-group-authority-link").click();
    await carol.page.waitForURL((u) => u.pathname === GROUP_AUTHORITY);
    // OS005: the page title is "Workspace administration"; the setting is one Switch, off by default.
    await expect(carol.page.getByRole("heading", { level: 1 })).toHaveText("Workspace administration");
    const toggle = overrideSwitch(carol.page);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    // OS005: the fieldset is named by the card title and described by the short scope, the trust sentence and the rest
    // of the scope; the trust sentence ("can grant access to other people") moved out of group-authority-scope.
    const fieldset = carol.page.getByRole("group", { name: "Workspace administration by Organization owners and admins" });
    expect(await fieldset.getAttribute("aria-describedby")).toBe("group-authority-short-scope group-authority-trust group-authority-scope");
    await expect(carol.page.getByTestId("group-authority-scope")).toContainText("never gives access to a Workspace's content or files");
    await expect(carol.page.getByTestId("group-authority-trust")).toContainText("can grant access to other people");
    await audit(carol.page, "Group administration (owner)");
    // OS005 (replaces G068/G069 expectRadioOptions): the one kit Switch in the fieldset, named by its visible label and
    // described by the current choice, posting the opposite state as the form's enabled field, its 44x24 (2.75rem x
    // 1.5rem) track drawn whole inside the viewport in this appearance and at 320px (the label wraps beside it).
    await expect(fieldset.getByRole("switch")).toHaveCount(1);
    await expect(toggle).toHaveAccessibleName(OVERRIDE_SWITCH);
    await expect(toggle).toHaveAccessibleDescription(OVERRIDE_LABEL.off);
    await expect(toggle).toHaveAttribute("name", "enabled");
    await expect(toggle).toHaveAttribute("value", "on");
    const rootFont = await carol.page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    for (const width of [1280, 320]) {
      await carol.page.setViewportSize({ width, height: width === 320 ? 640 : 800 });
      await toggle.scrollIntoViewIfNeeded();
      const b = await toggle.boundingBox();
      if (b === null) throw new Error(`switch not drawn at ${width}`);
      expect(b.width, `switch track width at ${width}`).toBeCloseTo(rootFont * 2.75, 0);
      expect(b.height, `switch track height at ${width}`).toBeCloseTo(rootFont * 1.5, 0);
      expect(b.x >= 0 && b.x + b.width <= width, `switch inside the viewport at ${width}`).toBe(true);
    }
    await carol.page.setViewportSize({ width: 1280, height: 800 });
    // Keyboard only (OS005): focus the switch, see its focus-visible outline, then Space (the switch pattern's key; the
    // native submit button) asks for On.
    await tabTo(carol.page, toggle, "Workspace administration switch");
    const focus = await toggle.evaluate((e) => ({ visible: e.matches(":focus-visible"), outline: getComputedStyle(e).outlineStyle }));
    expect(focus.visible, "switch keyboard focus is focus-visible").toBe(true);
    expect(focus.outline, "switch focus outline drawn").not.toBe("none");
    await carol.page.keyboard.press("Space");
    await carol.page.waitForURL((u) => u.searchParams.get("status") === "enabled");
    await status(carol.page, OVERRIDE_ON);
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(toggle).toHaveAccessibleDescription(OVERRIDE_LABEL.on);

    // frank, an Organization admin (the default page, under S-ERRORS): the effective state read-only, no form.
    await signIn(page, FRANK);
    await expect(page.getByTestId("account-group-authority-link")).toBeVisible();
    await page.goto(GROUP_AUTHORITY);
    await expect(page.getByTestId("group-authority-readonly")).toBeVisible();
    // OS005: the read-only state names Workspaces; no switch (and no radio) is offered.
    await expect(page.getByTestId("group-authority-state")).toHaveText(`Current setting: ${OVERRIDE_LABEL.on}.`);
    await expect(page.getByTestId("group-authority-form")).toHaveCount(0);
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expect(page.getByRole("radio")).toHaveCount(0);
    await audit(page, "Group administration (admin)");
    // A forged change by the admin with his own valid CSRF token: "Not permitted", nothing changed.
    await page.goto("/organization/members");
    const csrf = await csrfOf(page);
    const forged = await fromPage(page.context(), `${GROUP_AUTHORITY}/action`, new URLSearchParams({ csrf_token: csrf, enabled: "off" }).toString());
    expect(forged.status).toBe(403);
    expect(forged.text).toContain("Not permitted");
    expect(forged.text).toContain("Nothing was changed.");
    await carol.page.reload();
    // OS005: the switch still reports On (nothing changed).
    await expect(overrideSwitch(carol.page)).toHaveAttribute("aria-checked", "true");

    // alice, a plain member: no link and the fixed 404.
    const alice = await open(browser, testInfo);
    await signIn(alice.page, ALICE);
    await expect(alice.page.getByTestId("account-group-authority-link")).toHaveCount(0);
    await alice.page.goto("/organization/members");
    await expect(alice.page.getByTestId("members-group-authority-link")).toHaveCount(0);
    const memberRead = await fromPage(alice.context, GROUP_AUTHORITY);
    expect(memberRead.status).toBe(404);
    expect(memberRead.text).not.toContain("group-authority-form");
  } finally {
    // The default (off) for every later scenario and project, even after a failure above.
    await setOverride(carol.page, "off");
  }
});

test("[E-MEM-9] with the override on an Organization admin administers a Group without joining it; turning it off removes only that path", async ({ page, browser }, testInfo) => {
  const sfx = suffix(testInfo);
  // A Group of bob's (a plain Organization member), in which frank and carol hold no binding.
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  const groupId = await createOwnGroup(bob.page, `Override ${sfx}`);
  const carol = await open(browser, testInfo);
  await signIn(carol.page, CAROL);
  await signIn(page, FRANK);
  try {
    // Off (the default): metadata only. OS005 polish: Home offers no Members shortcut to anyone; Settings lists
    // Workspace › Members only for a Group role or core's can_manage (lib/settings-model.ts), so with the override off
    // that entry is absent for frank and the members route itself refuses him.
    await page.goto(`/groups/${groupId}`);
    await expect(page.getByRole("main").locator(`a[href^="${membersOf(groupId)}"]`)).toHaveCount(0);
    await page.goto(`/settings?workspace=${groupId}&section=workspace-members`);
    await expect(page.locator('[data-section="workspace-members"]')).toHaveCount(0);
    await page.goto(membersOf(groupId));
    await expect(page.getByTestId("members-not-administered")).toBeVisible();

    await setOverride(carol.page, "on");
    // On: frank administers the Group's members through the setting; he is told he is not a member and gets no self
    // card, no Leave and no ownership control. OS005 polish: he reaches the page by its Settings › Workspace › Members
    // entry, listed now that core reports can_manage.
    await page.goto(`/settings?workspace=${groupId}&section=workspace-members`);
    await page.locator('[data-testid="settings-pane"][data-section="workspace-members"] li[data-entry="members"] a').click();
    await page.waitForURL((u) => u.pathname === membersOf(groupId));
    await expect(page.getByTestId("override-admin-notice")).toHaveText(
      "You administer this Group's members through the Organization setting Group administration by Organization staff. You are not a member of this Group.",
    );
    await expect(page.getByTestId("member-table")).toBeVisible();
    // OS005 L4j2: the members page offers the Invite entry; the picker form is on the Invite page (checked below).
    await expect(page.getByTestId("members-invite-entry")).toBeVisible();
    for (const id of ["self-card", "transfer-form", "members-not-administered", "override-admin-member-notice"]) {
      await expect(page.getByTestId(id), id).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: "Leave" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Make .+ an owner$/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove owner role" })).toHaveCount(0);
    await audit(page, "Group members (override administrator)");
    await openInvite(page, membersOf(groupId));
    await expect(page.getByTestId("invitation-form")).toBeVisible();
    // frank invites alice; alice joins through her own link.
    const link = await inviteToGroup(page, groupId, ALICE_NAME, "Member");
    const alice = await open(browser, testInfo);
    await signIn(alice.page, ALICE);
    await accept(alice.page, link, "joined", groupId);
    await page.goto(membersOf(groupId));
    await expect(roleCell(page, ALICE_NAME)).toHaveText("Member");

    // An actual member who also administers through the setting: carol invites frank as Member; frank's own card and
    // Leave come from his real role, with the one-line notice beside the administration. OS009 (Plan A6/I-14; Beginify
    // G124): bob, a plain Organization member, may no longer pick Organization members, so carol (the Organization owner)
    // issues it under the override, still on.
    const frankLink = await inviteToGroup(carol.page, groupId, "Frank Example", "Member");
    await accept(page, frankLink, "joined", groupId);
    await page.goto(membersOf(groupId));
    await expect(page.getByTestId("self-card")).toContainText("Your role in this Group: Member");
    await expect(page.getByTestId("self-card").getByRole("button", { name: "Leave" })).toBeVisible();
    await expect(page.getByTestId("override-admin-member-notice")).toHaveText("You also administer this Group's members through the Organization setting.");
    await expect(page.getByTestId("member-table")).toBeVisible();
    await expect(page.getByTestId("override-admin-notice")).toHaveCount(0);
    await expect(page.getByTestId("transfer-form")).toHaveCount(0);

    // Off again: frank's next request has no administration path; his genuine membership and alice's survive.
    await setOverride(carol.page, "off");
    await page.reload();
    await expect(page.getByTestId("self-card")).toContainText("Your role in this Group: Member");
    await expect(page.getByTestId("member-table")).toHaveCount(0);
    await expect(page.getByTestId("invitation-form")).toHaveCount(0);
    await expect(page.getByTestId("members-invite-entry")).toHaveCount(0);
    await expect(page.getByTestId("override-admin-member-notice")).toHaveCount(0);
    await page.goto(membersOf(DESIGN));
    await expect(page.getByTestId("members-not-administered")).toBeVisible();
    await alice.page.goto(membersOf(groupId));
    await expect(alice.page.getByTestId("self-card")).toContainText("Your role in this Group: Member");
  } finally {
    await setOverride(carol.page, "off");
  }
});

// --- G060 owner amendment (Option B) E-MEM-10: one generic invalid-invitation presentation ------------------------------

const INVALID_INVITATION = "Invalid invitation link. Switch to a different account, or ask for a new invitation link.";

test("[E-MEM-10] a wrong account, a nonexistent and a malformed invitation id show one generic invalid-link message; the intended recipient still accepts", async ({ page, browser }, testInfo) => {
  await signIn(page, FRANK);
  const groupId = await createOwnGroup(page, `Invalid link ${suffix(testInfo)}`);
  const link = await inviteToGroup(page, groupId, ALICE_NAME, "Member");
  // dave: a plain member of Organization A who is neither the recipient nor an administrator of frank's Group.
  const dave = await open(browser, testInfo);
  await signIn(dave.page, DAVE);
  const seen: string[] = [];
  for (const [label, target] of [
    ["wrong account", link],
    ["nonexistent id", `/invitations/${randomUUID()}`],
    ["malformed id", "/invitations/not-an-invitation"],
  ] as const) {
    const answer = await dave.page.goto(target);
    expect(answer?.status(), label).toBe(200);
    await expect(dave.page.getByRole("heading", { level: 1 }), label).toHaveText("Invitation");
    await expect(dave.page.getByTestId("status-message"), label).toHaveText(INVALID_INVITATION);
    await expect(dave.page.getByLabel("Invitation code"), label).toHaveCount(0);
    await expect(dave.page.getByRole("button", { name: "Accept invitation" }), label).toHaveCount(0);
    const main = await dave.page.getByRole("main").innerText();
    for (const secret of [ALICE_NAME, ALICE.email, "alice"]) expect(main.toLowerCase(), `${label} discloses no recipient`).not.toContain(secret.toLowerCase());
    seen.push(main);
  }
  expect(new Set(seen).size, "one identical presentation for the three cases").toBe(1);
  await audit(dave.page, "invalid invitation");
  // The intended recipient accepts through the same link.
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await accept(alice.page, link, "joined", groupId);
  // OS005 (groups/[id]/page.tsx STATUS): the Group page's status names the Workspace.
  await expect(alice.page.getByText("You joined this Workspace.")).toBeVisible();
  await page.goto(membersOf(groupId));
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Member");
});

// --- OS009 (Plan r3 §6.2; errata E2): Group address invitations, the read-only roster and invite directory privacy -----
// membership-dark is the focused project. Each case acts on a Group it creates, except E-MEM-11, which only reads
// research and is refused a forged write. OS005: the picker and the address form render on the Group's Invite page,
// reached from the members page's Invite entry, and the issued link on its "Invitation created" view.

test("[E-MEM-11] a Group-only manager's members page offers only the address form, reads no Organization directory and cannot issue by user id; an Organization admin keeps the picker", async ({ page, browser }, testInfo) => {
  // bob: a plain member of Organization A and the seeded owner of research (infra/identity/mcp-seed.sql).
  await signIn(page, BOB);
  await page.goto(membersOf(RESEARCH));
  const pendingRows = page.getByTestId("invitation-row").filter({ hasText: "Pending" });
  const pendingBefore = await pendingRows.count();
  const csrf = await csrfOf(page);
  // Organization members outside research (research holds bob and dave): none of them may be named to bob.
  const outside = [ALICE_NAME, "Carol Example", "Frank Example"];
  // OS005 L4j2: the forms moved to the Invite page; the members page (open here) still names none of `outside`.
  const membersHtml = await page.content();
  for (const name of outside) expect(membersHtml.includes(name), `members page: ${name} is not disclosed`).toBe(false);
  // path null: the Invite page reached through the members page's Invite entry.
  const addressOnly = async (path: string | null, label: string): Promise<string> => {
    if (path === null) await openInvite(page, membersOf(RESEARCH));
    else await page.goto(path);
    await expect(page.getByTestId("invitation-form"), `${label}: no picker form`).toHaveCount(0);
    await expect(page.getByLabel("Organization member"), `${label}: no Organization member field`).toHaveCount(0);
    await expect(page.locator('[name="intended_user_id"]'), `${label}: no user-id field`).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "Invite by email address" }), label).toBeVisible();
    const form = page.getByTestId("invitation-address-form");
    await expect(form, `${label}: the address form`).toBeVisible();
    await expect(form.getByLabel("Email address", { exact: true }), `${label}: Email address`).toBeVisible();
    await expect(form.getByLabel("Role"), `${label}: Role`).toBeVisible();
    await expect(form.getByRole("button", { name: "Create invitation" }), `${label}: Create invitation`).toBeVisible();
    await expect(form.getByRole("option"), `${label}: no people listed`).toHaveCount(0);
    const html = await page.content();
    for (const name of outside) expect(html.includes(name), `${label}: ${name} is not disclosed`).toBe(false);
    return form.innerText();
  };
  const plain = await addressOnly(null, "Invite page");
  // A followed candidates cursor changes nothing: the page reads no candidates at all.
  const cursored = await addressOnly(`${membersOf(RESEARCH)}/invite?candidates_after=${ALICE_ID}`, "Invite page with a cursor");
  expect(cursored, "the cursor answers the same form").toBe(plain);
  // A forged issue by user id with bob's own valid token is refused before any recipient check: an Organization member's
  // id and a random id answer the same refusal, so the write path is no membership oracle either.
  const forged: Answer[] = [];
  for (const userId of [ALICE_ID, randomUUID()]) {
    const answer = await fromPage(
      page.context(),
      `${membersOf(RESEARCH)}/action`,
      new URLSearchParams({ csrf_token: csrf, action: "invite", role: "group_member", intended_user_id: userId, expires_in_hours: "168" }).toString(),
    );
    expect(answer.status, "the forged issue is refused").toBe(403);
    expect(answer.text).toContain("Nothing was changed.");
    expect(answer.text.includes(RECIPIENT_INELIGIBLE), "no recipient answer").toBe(false);
    forged.push(answer);
  }
  expect(forged[0].status, "member and random ids answer alike").toBe(forged[1].status);
  await page.goto(membersOf(RESEARCH));
  await expect(pendingRows, "no pending invitation was created").toHaveCount(pendingBefore);

  // frank, an Organization admin, owns the Group he creates and keeps the picker with a current member in it.
  const frank = await open(browser, testInfo);
  await signIn(frank.page, FRANK);
  const groupId = await createOwnGroup(frank.page, `Picker ${suffix(testInfo)}`);
  await openInvite(frank.page, membersOf(groupId));
  const form = frank.page.getByTestId("invitation-form");
  await expect(form).toBeVisible();
  await chooseOption(form.getByLabel("Organization member"), ALICE_NAME);
});

test("[E-MEM-12] a Group owner issues an address invitation by keyboard only; the address appears nowhere after submission and the token only on the one-time result page", async ({ page }, testInfo) => {
  // bob: a plain Organization member who owns the Group he creates.
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Address ${suffix(testInfo)}`);
  const address = `invitee-${suffix(testInfo)}@identity.test`;
  observe(address);
  await openInvite(page, membersOf(groupId));
  await expect(page.getByTestId("invitation-form"), "no picker for a Group-only manager").toHaveCount(0);
  const form = page.getByTestId("invitation-address-form");
  await tabTo(page, form.getByLabel("Email address", { exact: true }), "the Email address field");
  await page.keyboard.type(address);
  await expect(form.getByLabel("Role")).toHaveText(/Member/);
  await tabTo(page, form.getByRole("button", { name: "Create invitation" }), "Create invitation");
  await page.keyboard.press("Enter");
  // The "Invitation created" view masks the link; issuedAddressLink reads it through Show link (OS005).
  const { link, token } = await issuedAddressLink(page);
  expect(SECRET.test(token), "the token has the one-time shape").toBe(true);
  expect(ORGANIZATION_LINK.test(link), "an address invitation opens the enrollment entry").toBe(true);
  await expectNoSecret(page, page.locator("main"), [address], "created page");
  expect((await page.title()).includes(token), "the title holds no token").toBe(false);
  expect((await page.content()).includes(address), "the created page holds no address").toBe(false);
  // The pending list: one row, recipient "Invited by email", no address or token.
  await page.goto(membersOf(groupId));
  const pending = page.getByTestId("invitation-row").filter({ hasText: "Pending" });
  await expect(pending).toHaveCount(1);
  await expect(pending).toContainText("Invited by email");
  await expectNoSecret(page, page.locator("main"), [address, token], "members page");
  expect((await page.content()).includes(address), "the members page holds no address").toBe(false);
});

test("[E-MEM-13] Invite only: a newcomer's Group address acceptance commits although its callback answer is lost; re-opening the link replays the accepted outcome with no new grant, and after the Group access is removed it reads as no longer current", async ({ page, browser }, testInfo) => {
  // Organization A is Invite only (its seeded mode). bob owns the Group; the newcomer has no account in the app.
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Newcomer ${suffix(testInfo)}`);
  const who = await newcomer(testInfo, "Nora");
  const link = await inviteToGroupByAddress(page, groupId, who, "Member");
  const token = tokenOf(link);
  // The replayed, current outcome on /join/status; the ordinary sign-in then opens the Group; no second grant.
  const replayAccepted = async (replayed: Page, label: string) => {
    await replayed.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/join/status" && u.searchParams.get("status") === "invitation_replayed");
    await status(replayed, "You opened this invitation again. Nothing new was granted.");
    const accepted = replayed.getByTestId("join-state-invitation-accepted");
    await expect(accepted, label).toContainText("Your invitation was accepted. Sign in to continue.");
    await expect(replayed.getByTestId("join-state-invitation-not-current"), label).toHaveCount(0);
    await expectNoSecret(replayed, replayed.locator("main"), [who.email, token], label);
    await accepted.getByTestId("join-sign-in").click();
    await atEmulator(replayed, who);
    await replayed.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/" && u.searchParams.get("status") === "signed_in");
    await replayed.goto(`/groups/${groupId}`);
    expect(new URL(replayed.url()).pathname, `${label}: the Group is present`).toBe(`/groups/${groupId}`);
    await page.goto(membersOf(groupId));
    await expect(memberRow(page, who.name), `${label}: no second grant`).toHaveCount(1);
    await expect(roleCell(page, who.name), label).toHaveText("Member");
  };
  // An ACTUAL lost success response: the callback reaches web and core and the acceptance commits, but the answer never
  // reaches the browser (loseCallbackOnce).
  const first = await open(browser, testInfo);
  // The busy refusal's notice (B-2): core wrote nothing; the entry asks to open the link again.
  await first.page.goto("/join?status=acceptance_busy");
  await status(first.page, "Your invitation could not be completed just now. Nothing was changed. Open the invitation link again.");
  await first.page.goto(link);
  await expect(first.page.getByRole("heading", { level: 1 })).toHaveText(/^Join \S/);
  await expect.poll(() => new URL(first.page.url()).hash === "", { message: "the fragment is removed" }).toBe(true);
  await first.page.getByTestId("join-invitation-submit").click();
  // atEmulator's steps, with the loss installed on the password step only.
  await first.page.waitForURL((u) => u.origin === EMULATOR);
  await first.page.locator("#email").fill(who.email);
  await first.page.getByRole("button", { name: "Continue" }).click();
  const password = first.page.locator('input[name="password"]');
  await password.fill(who.password);
  const { lost } = await loseCallbackOnce(first.context, first.page);
  await password.press("Enter");
  const answer = await lost;
  expect(answer.failure, "the forwarded callback reached web").toBe("");
  // callbackEnrollment answers an admission with seeOther (web/lib/session.ts): 303.
  expect(answer.status, "web answered the callback with its redirect").toBe(303);
  const landing = new URL(answer.location, ORIGIN_A);
  expect([landing.pathname, landing.searchParams.get("status")], "the committed admission the browser never saw").toEqual(["/join/status", "admitted"]);
  // The commit is real: the newcomer is a Member and the invitation is consumed; the list itself is readable.
  await page.goto(membersOf(groupId));
  await expect(roleCell(page, who.name)).toHaveText("Member");
  await expect(page.getByTestId("invitation-row").filter({ hasText: "Pending" }), "the invitation is consumed").toHaveCount(0);
  await expect(page.getByRole("main").getByText(/cannot be shown right now/), "the lists are shown").toHaveCount(0);
  await expect(page.getByTestId("invitation-row").filter({ hasText: "Accepted" }), "the consumed address row is listed").toHaveCount(1);
  // The same browser repeats the callback through the same link: the replay (nothing granted again), then the Group.
  await first.page.goto(link);
  await expect(first.page.getByRole("heading", { level: 1 })).toHaveText(/^Join \S/);
  await first.page.getByTestId("join-invitation-submit").click();
  await atEmulator(first.page, who);
  await replayAccepted(first.page, "repeat after the lost response");
  // A fresh login with the consumed link before its deadline: the same replay (expiry stays at the facade).
  await replayAccepted(await reopen(browser, testInfo, link, who), "replay, access current");
  // A manager removes the Group access only: the link re-opened states the accepted outcome as no longer current and
  // creates no binding.
  // OS005 L4i: Remove sits in the row menu and asks first in its confirm sheet; the confirm sends the unchanged POST.
  await openRowMenu(page, who.name);
  await memberRow(page, who.name).getByRole("button", { name: `Remove ${who.name}` }).click();
  await page.getByTestId("member-remove-submit").click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId) && u.searchParams.get("status") === "removed");
  const removed = await reopen(browser, testInfo, link, who);
  await removed.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/join/status" && u.searchParams.get("status") === "invitation_replayed");
  await expect(removed.getByTestId("join-state-invitation-not-current")).toContainText("no longer current");
  await expect(removed.getByTestId("join-state-invitation-accepted")).toHaveCount(0);
  await expect(removed.getByTestId("join-sign-in"), "no Group step is offered").toHaveCount(0);
  await expectNoSecret(removed, removed.locator("main"), [who.email, token], "replay, access not current");
  await page.goto(membersOf(groupId));
  await expect(memberRow(page, who.name), "no binding was created").toHaveCount(0);
});

// The wrong-account contract of a Group address invitation: on a pending link another account's acceptance is the
// closed not_found (nothing written; /join/status?status=not_found, no invitation outcome); on the consumed link another
// account is refused at T1 with the existing enrollment_closed (/join?status=closed).
test("[E-MEM-14] an existing Organization member accepts while signed in and can then create a Group; another account gets not_found before acceptance and closed after it", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Existing ${suffix(testInfo)}`);
  const link = await inviteToGroupByAddress(page, groupId, ALICE, "Member");
  const token = tokenOf(link);
  const wrong = await reopen(browser, testInfo, link, DAVE);
  await wrong.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/join/status" && u.searchParams.get("status") === "not_found");
  await status(wrong, "That invitation or request is not available. Ask for a new invitation.");
  for (const id of ["join-state-invitation-accepted", "join-state-invitation-not-current"]) {
    await expect(wrong.getByTestId(id), `wrong account: no invitation outcome (${id})`).toHaveCount(0);
  }
  await expectNoSecret(wrong, wrong.locator("main"), [ALICE.email, token], "wrong account");
  await page.goto(membersOf(groupId));
  await expect(page.getByTestId("invitation-row").filter({ hasText: "Pending" }), "the invitation stays pending").toHaveCount(1);
  // alice, signed in, accepts: the Group opens; then she creates her own Group.
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await acceptByAddress(alice.page, link, ALICE, groupId);
  await page.goto(membersOf(groupId));
  await expect(roleCell(page, ALICE_NAME)).toHaveText("Member");
  const own = await createOwnGroup(alice.page, `Own ${suffix(testInfo)}`);
  expect(UUID.test(own), "alice created a Group").toBe(true);
  const late = await reopen(browser, testInfo, link, DAVE);
  await late.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/join" && u.searchParams.get("status") === "closed");
  await status(late, "This workspace is not accepting new members this way right now. Nothing was changed.");
  await expectNoSecret(late, late.locator("main"), [ALICE.email, token], "consumed link, another account");
  await page.goto(membersOf(groupId));
  await expect(memberRow(page, "Dave Example"), "dave was not added").toHaveCount(0);
});

// The roster is server-rendered from core's internal roster read (web/lib/group-roster-client.ts); web exposes no roster
// route to the browser, so the non-member refusal is asserted on the members page itself.
test("[E-MEM-15] an ordinary Group member reads the roster: every member's name and role, a you marker on her own row, and no invite, pending or manage controls; an authenticated non-member reads no roster", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Roster ${suffix(testInfo)}`);
  const link = await inviteToGroupByAddress(page, groupId, ALICE, "Member");
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await acceptByAddress(alice.page, link, ALICE, groupId);
  // A second invitation stays pending: an ordinary member must not see it.
  await inviteToGroupByAddress(page, groupId, CAROL, "Member");
  await alice.page.goto(membersOf(groupId));
  const main = alice.page.getByRole("main");
  await expect(main.getByTestId("roster-directory")).toBeVisible();
  // OS005 L4i: the roster is a list (roster-table) labelled by its "Members" heading, no longer a table.
  const roster = main.getByRole("list", { name: "Members" });
  await expect(roster).toBeVisible();
  await expect(roster).toHaveAttribute("data-testid", "roster-table");
  const row = (name: string) => roster.getByTestId("roster-row").filter({ hasText: name });
  await expect(roster.getByTestId("roster-row")).toHaveCount(2);
  await expect(row("Bob Example").getByTestId("roster-role")).toContainText("Owner");
  await expect(row(ALICE_NAME).getByTestId("roster-role")).toContainText("Member");
  await expect(row(ALICE_NAME).getByTestId("roster-self")).toBeVisible();
  await expect(row("Bob Example").getByTestId("roster-self")).toHaveCount(0);
  for (const id of ["invitation-address-form", "invitation-form", "members-invite-entry", "invitation-row", "member-table"]) await expect(main.getByTestId(id), `alice: no ${id}`).toHaveCount(0);
  await expect(main.getByText("Invited by email"), "no pending invitation").toHaveCount(0);
  await expect(main.getByText("Pending", { exact: true }), "no pending invitation").toHaveCount(0);
  await expect(main.getByRole("button", { name: /^(Remove|Make|Change role|Revoke)/ }), "no manage controls").toHaveCount(0);
  await expect(main.getByRole("combobox"), "no role menus").toHaveCount(0);

  // dave (a plain Organization member, a member of research only): the members page is the fixed 404 with no roster
  // markup or member name (read from an extra page).
  const dave = await open(browser, testInfo);
  await signIn(dave.page, DAVE);
  const refused = await fromPage(dave.context, membersOf(groupId));
  expect(refused.status, "dave: the fixed 404").toBe(404);
  for (const marker of ['data-testid="roster-table"', 'data-testid="roster-row"', 'data-testid="member-table"', ALICE_NAME]) {
    expect(refused.text.includes(marker), `dave: no ${marker}`).toBe(false);
  }
  // carol (the Organization owner, no binding in this Group, override off): the truthful not-administered notice and no
  // roster or member list.
  const carol = await open(browser, testInfo);
  await signIn(carol.page, CAROL);
  await carol.page.goto(membersOf(groupId));
  await expect(carol.page.getByTestId("members-not-administered")).toBeVisible();
  for (const id of ["roster-directory", "roster-row", "member-table", "member-row"]) await expect(carol.page.getByTestId(id), `carol: ${id}`).toHaveCount(0);
});

test("[S-MEM-A11Y] the address form and the read-only roster: keyboard reach, axe and no horizontal scroll at 1280 and 320", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `A11y ${suffix(testInfo)}`);
  const link = await inviteToGroupByAddress(page, groupId, ALICE, "Member");
  await openInvite(page, membersOf(groupId));
  const form = page.getByTestId("invitation-address-form");
  await tabTo(page, form.getByLabel("Email address", { exact: true }), "Email address");
  await tabTo(page, form.getByLabel("Role"), "Role");
  await tabTo(page, form.getByRole("button", { name: "Create invitation" }), "Create invitation");
  await audit(page, "address form");
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await acceptByAddress(alice.page, link, ALICE, groupId);
  await alice.page.goto(membersOf(groupId));
  await expect(alice.page.getByRole("main").getByRole("list", { name: "Members" })).toBeVisible();
  await audit(alice.page, "roster");
});

// --- members-page landmarks and navigation (S-LANDMARKS and S-NAV with the Members area) ---------------------------------

// OS005: the Workspace shell's rail is the Workspace areas navigation. The Group's Members page selects Research, whose
// one destination is Home (shown, not current there); the Organization pages select no Workspace and show none.
const MEMBERSHIP_PAGES: readonly { path: string; selected: boolean }[] = [
  { path: "/organization/members", selected: false },
  { path: "/invitations", selected: false },
  { path: membersOf(RESEARCH), selected: true },
];

test("[S-LANDMARKS] membership pages: one banner, Primary and Workspace areas navigation, main and contentinfo; heading order", async ({ page }) => {
  await signIn(page, BOB);
  for (const { path, selected } of MEMBERSHIP_PAGES) {
    await page.goto(path);
    await expect(page.getByRole("banner"), path).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Primary" }), path).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Workspace areas" }), path).toHaveCount(1);
    await expect(page.getByRole("main"), path).toHaveCount(1);
    await expect(page.getByRole("contentinfo"), path).toHaveCount(1);
    const areas = page.getByRole("navigation", { name: "Workspace areas" });
    const destinations = areas.locator("a[data-destination]");
    await expect(destinations, path).toHaveCount(selected ? 1 : 0);
    if (selected) {
      await expect(areas.getByTestId("workspace-name"), path).toHaveText("Research");
      await expect(destinations, path).toHaveAttribute("data-destination", "home");
      await expect(destinations, path).toHaveText("Home");
      await expect(destinations, path).toHaveAttribute("href", `/groups/${RESEARCH}`);
    }
    const current = await areas.getByRole("link").evaluateAll((as) => as.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("href")));
    expect(current, `${path}: no rail destination is this page`).toEqual([]);
    const levels = await page.locator("h1, h2, h3, h4, h5, h6").evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])));
    expect(levels.filter((l) => l === 1), path).toHaveLength(1);
    expect(levels[0], path).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1], `${path} heading order ${levels.join(",")}`).toBeLessThanOrEqual(1);
    });
  }
});

test("[S-NAV] membership pages: Primary links reach their sections and the Members area link its page, by keyboard", async ({ page }) => {
  await signIn(page, BOB);
  for (const { path } of MEMBERSHIP_PAGES) {
    await page.goto(path);
    const links = page.getByRole("navigation", { name: "Primary" }).getByRole("link");
    const count = await links.count();
    expect(count, path).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const href = await links.nth(i).getAttribute("href");
      expect(href, path).toMatch(/^#[a-z-]+$/);
      await links.nth(i).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect(page.locator(`${href} h1, ${href} h2`).first(), `${path} ${href}`).toBeInViewport();
    }
  }
  // OS005: Members is not a rail destination. The rail's one destination, Home, by keyboard from the Group's Members page
  // becomes current on the Group page. OS005 polish: Home has no Members link; the Settings › Workspace › Members entry
  // reaches the Members page by keyboard.
  await page.goto(membersOf(RESEARCH));
  const home = () => page.getByRole("navigation", { name: "Workspace areas" }).locator('a[data-destination="home"]');
  await expect(home()).not.toHaveAttribute("aria-current", "page");
  await home().focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === `/groups/${RESEARCH}`);
  await expect(home()).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("main").locator(`a[href^="${membersOf(RESEARCH)}"]`), "Home draws no Members link").toHaveCount(0);
  await page.goto(`/settings?workspace=${RESEARCH}&section=workspace-members`);
  const members = page.locator('[data-testid="settings-pane"][data-section="workspace-members"] li[data-entry="members"] a');
  await expect(members).toHaveAttribute("href", membersOf(RESEARCH));
  await members.focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === membersOf(RESEARCH));
  await expect(home(), "the Members page is not a rail destination").not.toHaveAttribute("aria-current", "page");
});

// --- OS005 r5 (Plan §5.6 N7 J2-J6): the hydrated invite submission on the Group Invite page ----------------------------
// Each case acts on a Group the test creates and bob (a plain Organization member) owns, so the Invite page offers the
// address form only (OS009). Every check on the one-time link or its token is a Boolean or a pattern match and the token
// is registered with the report sanitizer (issuedAddressLink). Answers that log a console error in the browser (J4's
// aborted request and 503, J6's refusals) are made on an extra page of bob's, outside S-ERRORS (the default page's check
// covers every page the user sees succeed).

const actionOf = (groupId: string) => `${membersOf(groupId)}/action`;
// A full one-time address link (its id and fragment token).
const FULL_LINK = /\/join\/invitations\/[0-9a-f-]{36}#[A-Za-z0-9_-]{43}/;
// no-store as one Cache-Control directive.
const NO_STORE = /(?:^|,)\s*no-store\s*(?:,|$)/;
const pendingInvitations = (page: Page) => page.getByTestId("invitation-row").filter({ hasText: "Pending" });

// The next POST to this Group's members action route (the scripted request or the native form navigation).
const actionPost = (page: Page, groupId: string) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === actionOf(groupId));

// A context of the same signed-in user with script disabled: its forms post natively.
async function openNoScript(browser: Browser, testInfo: TestInfo, from: BrowserContext): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: ORIGIN_A,
    colorScheme: testInfo.project.use.colorScheme,
    viewport: testInfo.project.use.viewport,
    javaScriptEnabled: false,
    storageState: await from.storageState(),
  });
  track(context);
  tracking.contexts.push(context);
  return { context, page: await context.newPage() };
}

// The Group's address form on its Invite page, filled with an address (the role keeps its default, Member), not submitted.
async function addressForm(page: Page, groupId: string, address: string): Promise<Locator> {
  await openInvite(page, membersOf(groupId));
  const form = page.getByTestId("invitation-address-form");
  await form.getByLabel("Email address", { exact: true }).fill(address);
  return form;
}

test("[E-MEM-J2] the scripted invite's JSON answer and the direct no-script invitation page are both Cache-Control no-store", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `No store ${suffix(testInfo)}`);
  const address = `nostore-${suffix(testInfo)}@identity.test`;
  const second = `nostore-native-${suffix(testInfo)}@identity.test`;
  observe(address);
  observe(second);
  // With script: one same-origin POST asking for JSON, answered by the closed created object, no-store, no Location.
  const form = await addressForm(page, groupId, address);
  const answered = actionPost(page, groupId);
  await form.getByRole("button", { name: "Create invitation" }).click();
  const json = await answered;
  expect(json.status(), "the JSON answer's status").toBe(200);
  expect(json.request().isNavigationRequest(), "the scripted submission is no navigation").toBe(false);
  expect(json.request().headers()["accept"], "the scripted submission asks for JSON").toBe("application/json");
  expect(json.headers()["content-type"] ?? "", "the answer is JSON").toMatch(/^application\/json/);
  expect(json.headers()["cache-control"] ?? "", "the JSON answer is no-store").toMatch(NO_STORE);
  expect(json.headers()["location"], "the JSON answer has no Location").toBeUndefined();
  expect(Object.keys((await json.json()) as object).sort(), "the closed created object").toEqual(["expires_at", "link", "outcome"]);
  // The exact Copy link success first (Codex 44aeb36a), then the simulated denial's Show link path reads the same link.
  await copiedAddressLink(page);
  await issuedAddressLink(page);
  // Without script: the same form posts natively and the direct "Invitation created" page answers, no-store too.
  const bare = await openNoScript(browser, testInfo, page.context());
  const nativeForm = await addressForm(bare.page, groupId, second);
  const directAnswered = actionPost(bare.page, groupId);
  await nativeForm.getByRole("button", { name: "Create invitation" }).click();
  const direct = await directAnswered;
  expect(direct.status(), "the direct page's status").toBe(200);
  expect(direct.request().isNavigationRequest(), "the native submission is a navigation").toBe(true);
  expect(direct.request().headers()["accept"] === "application/json", "the native submission does not ask for JSON").toBe(false);
  expect(direct.headers()["content-type"] ?? "", "the direct page is HTML").toMatch(/^text\/html/);
  expect(direct.headers()["cache-control"] ?? "", "the direct page is no-store").toMatch(NO_STORE);
  await directAddressLink(bare.page);
  await page.goto(membersOf(groupId));
  await expect(pendingInvitations(page), "both invitations are pending").toHaveCount(2);
});

test("[E-MEM-J4] an aborted and a 503 invite answer show Outcome unknown and no link, and the action route is hit exactly once each", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Unknown ${suffix(testInfo)}`);
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  const isAction = (u: URL) => u.pathname === actionOf(groupId);
  for (const answer of ["aborted", "503"] as const) {
    const address = `unknown-${answer}-${suffix(testInfo)}@identity.test`;
    observe(address);
    let posts = 0;
    const handler = async (route: Route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (answer === "aborted") return route.abort("failed");
      return route.fulfill({ status: 503, contentType: "application/json", headers: { "cache-control": "no-store" }, body: JSON.stringify({ outcome: "unknown" }) });
    };
    await bob.page.route(isAction, handler);
    const form = await addressForm(bob.page, groupId, address);
    await form.getByRole("button", { name: "Create invitation" }).click();
    const unknown = bob.page.getByTestId("invitation-unknown");
    await expect(unknown, answer).toBeVisible();
    await expect(unknown.getByRole("heading", { level: 1 }), answer).toHaveText("Outcome unknown");
    await expect(unknown.getByRole("alert"), answer).toContainText("The invitation may have been created.");
    for (const id of ["invitation-created", "invitation-link-masked", "invitation-link-manual", "invite-view"]) {
      await expect(bob.page.getByTestId(id), `${answer}: no ${id}`).toHaveCount(0);
    }
    expect(FULL_LINK.test(await bob.page.content()), `${answer}: no link in the page`).toBe(false);
    expect(posts, `${answer}: one POST`).toBe(1);
    // "Check pending invitations" returns to the members page; the unknown outcome is never retried on the way.
    await unknown.getByRole("button", { name: "Check pending invitations" }).click();
    await bob.page.waitForURL((u) => u.pathname === membersOf(groupId));
    await expect(bob.page.getByTestId("invitation-unknown")).toHaveCount(0);
    expect(posts, `${answer}: still exactly one POST`).toBe(1);
    await bob.page.unroute(isAction, handler);
  }
  // Neither request reached web, so nothing was created.
  await page.goto(membersOf(groupId));
  await expect(pendingInvitations(page), "no invitation was created").toHaveCount(0);
});

// What the browser kept: the address, history.state, both storages and the drawn HTML (compared in Node, so no check echoes
// them).
async function traces(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const all = (s: Storage) =>
      Array.from({ length: s.length }, (_, i) => {
        const k = s.key(i) ?? "";
        return `${k}=${s.getItem(k) ?? ""}`;
      }).join("\n");
    return { url: location.href, state: JSON.stringify(history.state) ?? "", localStorage: all(localStorage), sessionStorage: all(sessionStorage), html: document.documentElement.outerHTML };
  });
}

// No trace of a one-time link: neither its token nor any full link is in the kept places (the drawn HTML is skipped while
// the Created view itself shows the link).
async function expectNoLinkTrace(page: Page, token: string, where: string, withHtml = true): Promise<void> {
  for (const [name, text] of Object.entries(await traces(page))) {
    if (name === "html" && !withHtml) continue;
    expect(text.includes(token), `${where}: the token is not in ${name}`).toBe(false);
    expect(FULL_LINK.test(text), `${where}: no full link in ${name}`).toBe(false);
  }
}

test("[E-MEM-J3] after Done, leaving and back-forward restoration, the one-time link is not shown again and nothing kept it", async ({ page }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Once ${suffix(testInfo)}`);
  const invitePath = `${membersOf(groupId)}/invite`;
  const gone = async (where: string) => {
    for (const id of ["invitation-created", "invitation-link-masked", "invitation-link-manual"]) await expect(page.getByTestId(id), `${where}: no ${id}`).toHaveCount(0);
  };
  const first = `once-${suffix(testInfo)}@identity.test`;
  const second = `once-left-${suffix(testInfo)}@identity.test`;
  observe(first);
  observe(second);
  // Done: the Created view hands over to the members page; the link was kept nowhere, not even while it was shown.
  const form = await addressForm(page, groupId, first);
  await form.getByRole("button", { name: "Create invitation" }).click();
  const done = await issuedAddressLink(page);
  expect(new URL(page.url()).pathname, "the Created view keeps the Invite page's address").toBe(invitePath);
  await expectNoLinkTrace(page, done.token, "while Created is shown", false);
  await page.getByTestId("invitation-done").click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId));
  await gone("after Done");
  await expectNoLinkTrace(page, done.token, "after Done");
  // Away and back to the members page, back again to the Invite page's form, then forward to the members page.
  await page.goto("/account");
  await page.goBack();
  await page.waitForURL((u) => u.pathname === membersOf(groupId));
  await gone("back to the members page");
  await expectNoLinkTrace(page, done.token, "back to the members page");
  await page.goBack();
  await page.waitForURL((u) => u.pathname === invitePath);
  await expect(page.getByTestId("invite-view"), "back on the Invite page: its form").toBeVisible();
  await gone("back on the Invite page");
  await expectNoLinkTrace(page, done.token, "back on the Invite page");
  await page.goForward();
  await page.waitForURL((u) => u.pathname === membersOf(groupId));
  await gone("forward to the members page");
  await expectNoLinkTrace(page, done.token, "forward to the members page");
  // Leaving while the Created view is shown: the restored Invite page shows its form, never the Created view again.
  const again = await addressForm(page, groupId, second);
  await again.getByRole("button", { name: "Create invitation" }).click();
  const left = await issuedAddressLink(page);
  await page.goto("/account");
  await page.goBack();
  await page.waitForURL((u) => u.pathname === invitePath);
  await expect(page.getByTestId("invite-view"), "the restored Invite page shows its form").toBeVisible();
  await gone("restored after leaving the Created view");
  await expectNoLinkTrace(page, left.token, "restored after leaving the Created view");
  await expectNoLinkTrace(page, done.token, "restored after leaving the Created view (the first link)");
  await page.goto(membersOf(groupId));
  await expect(pendingInvitations(page), "both invitations are pending").toHaveCount(2);
  await expectNoLinkTrace(page, left.token, "the members page");
});

test("[E-MEM-J5] without script the same Invite form posts natively and the direct Invitation created page prints the link once", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `No script ${suffix(testInfo)}`);
  const address = `noscript-${suffix(testInfo)}@identity.test`;
  observe(address);
  const bare = await openNoScript(browser, testInfo, page.context());
  const form = await addressForm(bare.page, groupId, address);
  await expect(form, "the form posts").toHaveAttribute("method", /^post$/i);
  await expect(form, "to the members action route").toHaveAttribute("action", new RegExp(`${actionOf(groupId)}$`));
  const answered = actionPost(bare.page, groupId);
  await form.getByRole("button", { name: "Create invitation" }).click();
  const direct = await answered;
  expect(direct.request().isNavigationRequest(), "a native form navigation").toBe(true);
  expect(direct.request().headers()["content-type"] ?? "", "a native form body").toMatch(/^application\/x-www-form-urlencoded/);
  const sent = new URLSearchParams(direct.request().postData() ?? "");
  expect(sent.get("action"), "the invite action").toBe("invite");
  expect(sent.get("intended_address") === address, "the typed address is sent").toBe(true);
  expect(direct.status(), "the direct page's status").toBe(200);
  await bare.page.waitForURL((u) => u.pathname === actionOf(groupId));
  // The direct no-script receipt: no Created view, the link printed in main.
  const issued = await directAddressLink(bare.page);
  await expect(bare.page.getByTestId("invitation-created"), "no scripted Created view").toHaveCount(0);
  expect(FULL_LINK.test(issued.link), "the one-time address link").toBe(true);
  const text = await bare.page.locator("main").innerText();
  expect(text.split(issued.token).length - 1, "the link is printed once").toBe(1);
  await page.goto(membersOf(groupId));
  await expect(pendingInvitations(page), "the invitation is pending").toHaveCount(1);
});

test("[E-MEM-J6] a forged role and an unreadable invite form get the closed refused answer with its status; the form returns with the sentence and nothing is created", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  const groupId = await createOwnGroup(page, `Refused ${suffix(testInfo)}`);
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  const isAction = (u: URL) => u.pathname === actionOf(groupId);
  const UNREADABLE = "This request could not be read. Nothing was changed.";
  // readMemberAction reads the invite's shape only: an owner role is no ordinary role and a lifetime that is no offered
  // number is no action; both are answered as the closed bad_request refusal (400) before core is asked.
  const cases = [
    {
      name: "forged role",
      forge: (b: URLSearchParams) => {
        b.set("role", "group_owner");
      },
    },
    {
      name: "unreadable form",
      forge: (b: URLSearchParams) => {
        b.set("expires_in_hours", "soon");
      },
    },
  ];
  for (const { name, forge } of cases) {
    const address = `refused-${name.split(" ")[0]}-${suffix(testInfo)}@identity.test`;
    observe(address);
    let posts = 0;
    const handler = async (route: Route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      posts += 1;
      const body = new URLSearchParams(request.postData() ?? "");
      forge(body);
      return route.continue({ postData: body.toString() });
    };
    await bob.page.route(isAction, handler);
    const form = await addressForm(bob.page, groupId, address);
    const answered = actionPost(bob.page, groupId);
    await form.getByRole("button", { name: "Create invitation" }).click();
    const answer = await answered;
    const body = (await answer.json()) as { outcome?: unknown; status?: unknown; message?: unknown };
    expect(Object.keys(body).sort(), `${name}: the closed refused object`).toEqual(["message", "outcome", "status"]);
    expect(body.outcome, name).toBe("refused");
    expect(answer.status(), `${name}: refused as unreadable`).toBe(400);
    expect(body.status, `${name}: the body carries the response status`).toBe(answer.status());
    expect(body.message, name).toBe(UNREADABLE);
    expect(answer.headers()["cache-control"] ?? "", `${name}: no-store`).toMatch(NO_STORE);
    expect(answer.headers()["location"], `${name}: no Location`).toBeUndefined();
    // The view returns to the same form with the fixed sentence; no Created view, no unknown outcome, no link.
    await expect(bob.page.getByTestId("invite-view"), name).toBeVisible();
    const refused = bob.page.getByTestId("invitation-address-form").getByTestId("invitation-refused");
    await expect(refused, name).toHaveText(UNREADABLE);
    await expect(refused, name).toHaveAttribute("role", "alert");
    for (const id of ["invitation-created", "invitation-unknown", "invitation-link-manual"]) await expect(bob.page.getByTestId(id), `${name}: no ${id}`).toHaveCount(0);
    expect(FULL_LINK.test(await bob.page.content()), `${name}: no link in the page`).toBe(false);
    expect(posts, `${name}: one POST`).toBe(1);
    await bob.page.unroute(isAction, handler);
  }
  await page.goto(membersOf(groupId));
  await expect(pendingInvitations(page), "no refused invitation was created").toHaveCount(0);
});

// --- OS005 r5 (Plan §10.2 N5): Invite sections by hint, Transfer with and without Leave after, the ordinary member -------

// A context of the same signed-in user at a fixed viewport (the desktop rail or the phone drawer).
async function openSized(browser: Browser, testInfo: TestInfo, from: BrowserContext, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({ baseURL: ORIGIN_A, colorScheme: testInfo.project.use.colorScheme, viewport, storageState: await from.storageState() });
  track(context);
  tracking.contexts.push(context);
  return context.newPage();
}

// Core's two hints (http_test; access/policy.go inviteOrganizationMembers and sponsorByAddress): the picker needs an
// Organization owner or admin who may manage the Group's members; the address section needs the caller's own Group owner
// or admin binding. A caller who may manage members has one of the two (his own binding, or the override, which needs an
// Organization owner or admin), so the fourth combination is reached by a caller who may not manage members: the Invite
// page then states that only the administrators invite, with neither form.
test("[E-MEM-N5a] the Group Invite page offers exactly the sections the two hints allow", async ({ page, browser }, testInfo) => {
  const sections = async (p: Page, where: string, picker: boolean, address: boolean) => {
    await expect(p.getByRole("heading", { level: 1 }), where).toBeVisible();
    await expect(p.getByTestId("invitation-form"), `${where}: the member picker`).toHaveCount(picker ? 1 : 0);
    await expect(p.getByTestId("invite-address-section"), `${where}: the address section`).toHaveCount(address ? 1 : 0);
    await expect(p.getByTestId("invitation-address-form"), `${where}: the address form`).toHaveCount(address ? 1 : 0);
  };
  // Both: frank, an Organization admin, in a Group he owns.
  await signIn(page, FRANK);
  const franks = await createOwnGroup(page, `Hints both ${suffix(testInfo)}`);
  await openInvite(page, membersOf(franks));
  await sections(page, "frank in his own Group", true, true);
  // Address only: bob, a plain Organization member, in a Group he owns.
  const bob = await open(browser, testInfo);
  await signIn(bob.page, BOB);
  const bobs = await createOwnGroup(bob.page, `Hints address ${suffix(testInfo)}`);
  await openInvite(bob.page, membersOf(bobs));
  await sections(bob.page, "bob in his own Group", false, true);
  // Neither: dave, an ordinary member of research, may not manage its members.
  const dave = await open(browser, testInfo);
  await signIn(dave.page, DAVE);
  await dave.page.goto(`${membersOf(RESEARCH)}/invite`);
  await expect(dave.page.getByTestId("invite-not-administered")).toContainText("can invite members.");
  await sections(dave.page, "dave in research", false, false);
  // Picker only: frank administers bob's Group through the Organization override, with no Group role of his own.
  const carol = await open(browser, testInfo);
  await signIn(carol.page, CAROL);
  try {
    await setOverride(carol.page, "on");
    await openInvite(page, membersOf(bobs));
    await sections(page, "frank through the override", true, false);
  } finally {
    await setOverride(carol.page, "off");
  }
});

test("[E-MEM-N5b] Transfer without Leave after: the owner stays as Admin by default and the new owner leads", async ({ page, browser }, testInfo) => {
  const { groupId, alice } = await groupWithAdmin(page, browser, testInfo, "Stay");
  await page.getByTestId("self-card").getByTestId("transfer-open").click();
  await page.waitForURL((u) => u.pathname === `${membersOf(groupId)}/transfer`);
  const transfer = page.getByTestId("transfer-form");
  await transfer.getByRole("radio", { name: ALICE_NAME }).check();
  await expect(transfer.getByLabel("Leave after the transfer")).not.toBeChecked();
  await expect(page.getByTestId("transfer-former")).toBeVisible();
  await expect(transfer.getByRole("group", { name: "Stay as" }).getByRole("radio", { name: "Admin" })).toBeChecked();
  await expect(page.getByTestId("transfer-summary-stay")).toBeVisible();
  await expect(page.getByTestId("transfer-summary-leave")).toBeHidden();
  await transfer.getByRole("button", { name: "Transfer ownership" }).click();
  await page.getByTestId("transfer-confirm-submit").click();
  await page.waitForURL((u) => u.pathname === membersOf(groupId) && u.searchParams.get("status") === "transferred");
  await status(page, "Ownership was transferred.");
  await expect(page.getByTestId("self-card")).toContainText("Your role in this Group: Admin");
  await alice.goto(membersOf(groupId));
  await expect(roleCell(alice, ALICE_NAME)).toHaveText("Owner");
});

test("[E-MEM-N5c] Transfer with Leave after: the staying choice is hidden, the summary says the owner leaves, and he is no longer a member", async ({ page, browser }, testInfo) => {
  const { groupId, alice } = await groupWithAdmin(page, browser, testInfo, "Leave");
  await page.getByTestId("self-card").getByTestId("transfer-open").click();
  await page.waitForURL((u) => u.pathname === `${membersOf(groupId)}/transfer`);
  const transfer = page.getByTestId("transfer-form");
  await transfer.getByRole("radio", { name: ALICE_NAME }).check();
  await transfer.getByLabel("Leave after the transfer").check();
  await expect(page.getByTestId("transfer-former"), "Stay as is hidden while leaving").toBeHidden();
  await expect(page.getByTestId("transfer-summary-leave")).toContainText("after the transfer.");
  await expect(page.getByTestId("transfer-summary-stay")).toBeHidden();
  await transfer.getByRole("button", { name: "Transfer ownership" }).click();
  await page.getByTestId("transfer-confirm-submit").click();
  await page.waitForURL((u) => !u.pathname.endsWith("/transfer") && !u.pathname.endsWith("/action"));
  await alice.goto(membersOf(groupId));
  await expect(roleCell(alice, ALICE_NAME)).toHaveText("Owner");
  await expect(alice.getByTestId("member-row"), "the former owner left after the transfer").toHaveCount(1);
  await page.goto(membersOf(groupId));
  await expect(page.getByTestId("self-card"), "frank is no longer a member").toHaveCount(0);
});

test("[E-MEM-N5d] an ordinary member reads the read-only roster, and the rail and drawer offer Home only, with no Invite Consultant", async ({ page, browser }, testInfo) => {
  await signIn(page, DAVE);
  await page.goto(membersOf(RESEARCH));
  const main = page.getByRole("main");
  await expect(main.getByTestId("roster-directory")).toBeVisible();
  await expect(main.getByTestId("roster-self")).toHaveCount(1);
  for (const id of ["members-invite-entry", "member-table", "invitation-form", "invitation-address-form", "invitation-row", "transfer-entry", "transfer-open"]) {
    await expect(main.getByTestId(id), `dave: no ${id}`).toHaveCount(0);
  }
  await expect(main.getByRole("button", { name: /^Make .+ an owner$/ })).toHaveCount(0);
  for (const [name, viewport] of [
    ["desktop rail", { width: 1280, height: 800 }],
    ["phone drawer", { width: 390, height: 844 }],
  ] as const) {
    const sized = await openSized(browser, testInfo, page.context(), viewport);
    await sized.goto(membersOf(RESEARCH));
    if (name === "phone drawer") {
      // OS005 F2: at 390 Members draws ONE header, the shared Settings-level page bar with its one Back to the Settings
      // Members section, and no Menu bar in addition; the phone drawer is reached from Workspace Home, whose shared
      // shell header carries the Menu trigger.
      const headers = sized.locator('[data-testid="workspace-header"]:visible');
      await expect(headers, "Members at 390: one visible header").toHaveCount(1);
      await expect(headers, "Members at 390: the Settings-level bar").toHaveAttribute("data-page-header", "settings");
      await expect(headers.getByRole("link", { name: "Back to Settings", exact: true }), "Members at 390: the one Back").toHaveAttribute(
        "href",
        `/settings?workspace=${RESEARCH}&section=workspace-members`,
      );
      await expect(sized.getByTestId("workspace-drawer-toggle"), "Members at 390: no Menu bar in addition").toHaveCount(0);
      await expect(sized.getByRole("main").getByTestId("roster-directory"), "Members at 390: the read-only roster").toBeVisible();
      await sized.goto(`/groups/${RESEARCH}`);
      await sized.getByTestId("workspace-drawer-toggle").click();
    }
    const nav = sized.getByTestId(name === "phone drawer" ? "workspace-drawer-body" : "workspace-rail-body");
    await expect(nav, name).toBeVisible();
    await expect(nav.locator("[data-destination]"), `${name}: one destination`).toHaveCount(1);
    await expect(nav.locator("[data-destination]"), `${name}: Home`).toHaveAttribute("data-destination", "home");
    await expect(nav.getByText(/invite consultant/i), `${name}: no Invite Consultant`).toHaveCount(0);
    await expect(nav.getByRole("link", { name: /invite/i }), `${name}: no invite link`).toHaveCount(0);
  }
});
