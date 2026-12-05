import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";

import { expectAxeClean } from "./support/contrast";
import { expectRadioOptions } from "./support/form-controls";
import { expect, test } from "./support/page-errors";
import { observe } from "./support/sanitize";
import { contextAppearanceState } from "./support/appearance-seed";

// G018 Group creation and create-or-select Business Profile onboarding (Plan r5 §1.6, §6.2 E-ONB-1..7) in the
// disposable HTTPS identity environment (infra/compose/identity.yml), projects onboarding-light and onboarding-dark. The
// harness seeds the fixture first (infra/identity/mcp-seed.sql): frank is Organization A's admin, alice a plain member
// of A (owner D-1, superseding: every Organization role creates its own Group), bob the owner of research (A, onboarded
// with "Research Labs"), dave a member of research and, in Organization C, a Group-role-only subject without any
// Organization binding there (his tenant sign-in on C is refused, G016 D-2(a)). design (A) is onboarded with "Design
// Studio"; Organization B holds "Operations Partner". Both projects run against the same database one after the other,
// so every Group a test creates carries a per-run suffix. Pages that answer an error status are reached only through
// same-origin fetches from extra pages, so the default page's S-ERRORS check covers every page the user sees. Every
// member tenant page drawn in the Workspace shell carries the Workspace areas navigation (OS005: a selected Workspace's
// one Home destination; a member's /account is a Settings page in that frame, without in-page Primary links); the landmark and navigation checks below include
// it. G060 (r1 C6, correction02 C02-4) adds E-ONB-8: carol (Organization A's owner) and frank read an
// incomplete Group of alice's without onboarding it unless carol turns the Group-administration override on; the test
// always ends with the override off. OS005 L5d adds E-ONB-9: a completed Workspace's manager replaces its Business
// Profile on spec-created Workspaces and profiles only (the seeded associations are never changed).

const ORIGIN_A = "https://org-a.localhost:543";
const ORIGIN_C = "https://org-c.localhost:543";
const EMULATOR = "http://emulator:4100";
const FORM = "application/x-www-form-urlencoded";
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Seeded rows (infra/identity/mcp-seed.sql).
const RESEARCH = "0f14a000-0000-4000-8000-0000000000a1";
const DESIGN = "0f14a000-0000-4000-8000-0000000000a2";
const RESEARCH_LABS = "0f18b000-0000-4000-8000-0000000000a1";
const DESIGN_STUDIO = "0f18b000-0000-4000-8000-0000000000a2";
const ABSENT = "7f000000-0000-4000-8000-0000000000a9";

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

// A per-test suffix: the project's appearance letter and random hex (slug grammar: lowercase, digits, hyphens).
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
  const outside = [...tracking.origins].filter((o) => ![ORIGIN_A, ORIGIN_C, EMULATOR].includes(o));
  expect(outside, "page requests outside the app origins under test and the emulator").toEqual([]);
});

async function open(browser: Browser, testInfo: TestInfo): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: ORIGIN_A, colorScheme: testInfo.project.use.colorScheme, viewport: testInfo.project.use.viewport, storageState: contextAppearanceState(testInfo, ORIGIN_A) });
  track(context);
  tracking.contexts.push(context);
  return { context, page: await context.newPage() };
}

// --- sign-in through the emulator's hosted page ------------------------------------------------------------------------
// from "/" starts at the tenant entry's own Sign in (G018 M1 D1: the guarded login form, no intermediate page).
async function credentials(page: Page, who: Credentials, origin: string, from: "/sign-in" | "/" = "/sign-in") {
  if (from === "/") {
    await page.goto(`${origin}/`);
    await page.getByTestId("entry-sign-in").click();
  } else {
    await page.goto(`${origin}/sign-in?return_to=/account`);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await page.waitForURL((u) => u.origin === EMULATOR);
  await page.locator("#email").fill(who.email);
  await page.getByRole("button", { name: "Continue" }).click();
  const password = page.locator('input[name="password"]');
  await password.fill(who.password);
  await password.press("Enter");
}

async function signIn(page: Page, who: Credentials, origin = ORIGIN_A) {
  await credentials(page, who, origin);
  await page.waitForURL((u) => u.origin === origin && u.pathname === "/account");
}

// A sign-in that the membership rule refuses (G016 D-2(a)): back on ORIGIN's sign-in page with the not-member notice.
async function signInRefused(page: Page, who: Credentials, origin: string) {
  await credentials(page, who, origin);
  await page.waitForURL((u) => u.origin === origin && u.pathname === "/sign-in" && u.searchParams.get("status") === "not_member");
}

// The CSRF token rendered into every form of the current page (all forms carry the same value).
async function csrfOf(page: Page): Promise<string> {
  const values = await page.locator('input[name="csrf_token"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(values.length).toBeGreaterThan(0);
  expect(new Set(values).size).toBe(1);
  expect(values[0]).toMatch(SECRET);
  observe(values[0]);
  return values[0];
}

// Same-origin requests from an extra page of the context (the browser adds Origin and the cookies itself), so an
// expected error status never reaches the test page's S-ERRORS.
// OS005 E-ONB-9: `follow` lets a POST follow its 303 so `url` names the page it landed on (default: manual, as before).
type Answer = { status: number; redirected: boolean; location: string; text: string; url: string };
async function fromPage(context: BrowserContext, origin: string, path: string, body?: string, redirect: "manual" | "follow" = "manual"): Promise<Answer> {
  const p = await context.newPage();
  await p.goto(`${origin}/api/health`);
  const r = await p.evaluate(
    async ({ path, body, type, redirect }) => {
      const init: RequestInit = body === undefined ? { redirect, cache: "no-store" } : { method: "POST", body, headers: { "content-type": type }, redirect, cache: "no-store" };
      const res = await fetch(path, init);
      const redirected = res.type === "opaqueredirect" || res.redirected;
      return { status: res.status, redirected, location: res.headers.get("location") ?? "", text: res.type === "opaqueredirect" ? "" : await res.text(), url: res.url };
    },
    { path, body, type: FORM, redirect },
  );
  await p.close();
  return r;
}

// --- onboarding steps ---------------------------------------------------------------------------------------------------
const nameField = (page: Page) => page.getByRole("textbox", { name: "Group name" });
const slugField = (page: Page) => page.getByRole("textbox", { name: "Group address (slug)" });
const advisory = (page: Page) => page.getByTestId("address-advisory");
// The advisory copy (lib/onboarding-client.ts ADDRESS_ADVISORY) and the inline conflict (G018 M1 D2, D3).
const IN_USE = "A Group you can see already uses this address. Choose another one.";
const NOT_SEEN = "No Group you can see uses this address. The final check happens when you create the Group.";
const NOTHING_CREATED = "Nothing was created by this request.";

// Fills the slug field and leaves it with the keyboard (the advisory check runs on blur).
async function blurSlug(page: Page, value: string) {
  await slugField(page).fill(value);
  await page.keyboard.press("Tab");
}

// Step 1 and step 2 of New Group, from the Workspaces list's New Workspace link (the /groups/new pages keep their Group
// wording); returns the suggested address shown in step 2.
async function startGroup(page: Page, name: string, origin = ORIGIN_A): Promise<string> {
  await page.goto(`${origin}/groups`);
  await page.getByRole("link", { name: "New Workspace", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/groups/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create Workspace");
  await nameField(page).fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose its address");
  await expect(nameField(page)).toHaveValue(name);
  const suggested = await slugField(page).inputValue();
  expect(suggested).toMatch(SLUG);
  return suggested;
}

// Submits step 2 (optionally with an edited address) and returns the new Group's id from its onboarding page.
async function createGroup(page: Page, slug?: string): Promise<string> {
  if (slug !== undefined) await slugField(page).fill(slug);
  await page.getByRole("button", { name: "Create Workspace" }).click();
  await page.waitForURL((u) => /^\/groups\/[0-9a-f-]{36}\/onboarding$/.test(u.pathname));
  const id = new URL(page.url()).pathname.split("/")[2];
  expect(id).toMatch(UUID);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Onboard /);
  return id;
}

const newProfileForm = (page: Page) => page.getByTestId("profile-new-form");
// OS005 polish (Beginify G115 E-Onboard parity): the first use's segmented choice shows one panel at a time (CSS :target,
// no script); "Create new" opens the create panel, which is hidden by default whenever core offers a selectable profile.
// Following the anchor is harmless when the create panel is already the default.
async function showCreateNew(page: Page) {
  await page.getByRole("navigation", { name: "Business Profile choice" }).getByRole("link", { name: "Create new" }).click();
  await expect(page).toHaveURL(/#new-profile$/);
  await expect(newProfileForm(page)).toBeVisible();
}

// The completion notice on the Workspace Home (app/groups/[id]/page.tsx STATUS.completed).
const COMPLETED = "Onboarding is complete: the Business Profile is attached to this Workspace.";

// OS005 polish (Beginify G115 parity): a complete Workspace's Home draws no Workspace details (no onboarding state badge,
// slug or Business Profile card) and no Resume onboarding (both appear only while the Workspace is incomplete); its
// Business Profile is reached from the Workspace's picker (Settings › Workspace › Business Profiles).
async function expectCompletedHome(who: Page, label: string) {
  await expect(who.getByTestId("home-view"), label).toBeVisible();
  await expect(who.getByTestId("group-state"), label).toHaveCount(0);
  await expect(who.getByTestId("group-profile"), label).toHaveCount(0);
  await expect(who.getByRole("link", { name: "Resume onboarding" }), label).toHaveCount(0);
  await expect(who.getByRole("link", { name: /^(Edit|View) Business Profile$/ }), label).toHaveCount(0);
}

// A completed Workspace's picker (/groups/{id}/onboarding) row of core's attached profile, the one marked Current (the
// manager's replace rows and a non-manager's read row alike).
const currentRow = (who: Page) =>
  who.getByTestId("profile-read-list").getByTestId("profile-rows").locator(":scope > *").filter({ has: who.getByTestId("profile-row-current") });

// Core's attached profile as the Workspace's picker draws it: one Current row whose Open link names DISPLAY_NAME; returns
// that profile's id (the Open link's path, whatever picker carrier its query holds).
async function attachedProfile(who: Page, groupId: string, displayName: string, label = displayName): Promise<string> {
  await who.goto(`/groups/${groupId}/onboarding`);
  const row = currentRow(who);
  await expect(row, label).toHaveCount(1);
  const open = row.getByRole("link", { name: `Open ${displayName}`, exact: true });
  await expect(open, label).toHaveCount(1);
  const path = new URL((await open.getAttribute("href")) ?? "", ORIGIN_A).pathname;
  expect(path, label).toMatch(/^\/business-profiles\/[0-9a-f-]{36}$/);
  const pid = path.split("/")[2];
  expect(pid, label).toMatch(UUID);
  return pid;
}

// A complete Workspace (the current page is its Home): the completed Home, then its picker's Current row naming
// DISPLAY_NAME; ends back on the Workspace Home and returns the attached profile's id.
async function homeShowsComplete(page: Page, groupId: string, displayName: string, label = displayName): Promise<string> {
  await expectCompletedHome(page, label);
  const pid = await attachedProfile(page, groupId, displayName, label);
  await page.goto(`/groups/${groupId}`);
  await expectCompletedHome(page, label);
  return pid;
}

// The create-new branch on the onboarding page; ends on the Workspace Home (the completed status confirmed first).
async function completeWithNewProfile(page: Page, groupId: string, displayName: string) {
  await showCreateNew(page);
  const form = newProfileForm(page);
  await form.getByRole("textbox", { name: "Display name" }).fill(displayName);
  await form.getByRole("textbox", { name: "Industry" }).fill("Manufacturing");
  await form.getByRole("textbox", { name: "Website" }).fill("https://example.com");
  await form.getByRole("button", { name: "Create and attach" }).click();
  await page.waitForURL((u) => u.pathname === `/groups/${groupId}` && u.searchParams.get("status") === "completed");
  await expect(page.getByText(COMPLETED)).toBeVisible();
  await homeShowsComplete(page, groupId, displayName);
}

// The Workspaces list row whose name (data-testid="group-name") is exactly NAME.
function groupRow(page: Page, name: string): Locator {
  return page.getByTestId("group-row").filter({ has: page.getByTestId("group-name").filter({ hasText: new RegExp(`^${name}$`) }) });
}

// The Workspaces list draws NAME's one row with the Complete badge, opening the Workspace itself.
async function listShowsComplete(page: Page, groupId: string, name: string) {
  await page.goto("/groups");
  const row = groupRow(page, name);
  await expect(row, name).toHaveCount(1);
  await expect(row.getByTestId("group-state"), name).toHaveText("Complete");
  await expect(row, name).toHaveAttribute("href", `/groups/${groupId}`);
}

// The Workspace names of the current Workspaces list (each row's group-name; the rows draw no headings).
async function groupNames(page: Page): Promise<string[]> {
  const list = page.getByTestId("group-list");
  if ((await list.count()) === 0) return [];
  return list.getByTestId("group-name").allTextContents();
}

// Presses Tab until TARGET has the focus (keyboard-only navigation).
async function tabTo(page: Page, target: Locator, label: string) {
  for (let i = 0; i < 60 && !(await target.evaluate((t) => t === document.activeElement).catch(() => false)); i++) await page.keyboard.press("Tab");
  await expect(target, `keyboard focus on ${label}`).toBeFocused();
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

// --- E-ONB-1..7 --------------------------------------------------------------------------------------------------------

test("[E-ONB-1] an admin creates a Group with an edited suggested address and onboards it with a new Business Profile", async ({ page }, testInfo) => {
  const sfx = suffix(testInfo);
  // G018 M1 (D1): sign-in straight from the tenant entry's Sign in (the guarded login form), back on the entry.
  await credentials(page, FRANK, ORIGIN_A, "/");
  await page.waitForURL((u) => u.origin === ORIGIN_A && u.pathname === "/");
  await expect(page.getByText("You are signed in.")).toBeVisible();
  await page.goto("/groups");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workspaces");
  // An Organization admin reads every Group of the Organization.
  expect(await groupNames(page)).toEqual(expect.arrayContaining(["Research", "Design"]));
  const suggested = await startGroup(page, `Launch ${sfx}`);
  expect(suggested).toContain(sfx);
  const slug = `e1-${sfx}-edited`;
  // G018 M1 (D2): the advisory hint on blur. A controlled stale answer: the check for "research" is held, the person
  // edits and leaves the field with another value, and the held in_use answer arriving afterwards is never shown.
  const fieldHints = slugField(page);
  expect(((await fieldHints.getAttribute("aria-describedby")) ?? "").split(" ")).toContain("slug-advisory");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let heldSeen = false;
  await page.route(/\/groups\/address-check\?slug=research$/, async (route) => {
    heldSeen = true;
    await held;
    await route.continue().catch(() => undefined); // the browser has aborted it by now
  });
  await blurSlug(page, "research");
  await expect.poll(() => heldSeen).toBe(true);
  await blurSlug(page, slug);
  await expect(advisory(page)).toHaveText(NOT_SEEN);
  release();
  await page.unroute(/\/groups\/address-check\?slug=research$/);
  await page.waitForTimeout(500);
  await expect(advisory(page)).toHaveText(NOT_SEEN);
  // A readable holder: in_use, advisory only (the field is not marked invalid and the create stays available).
  await blurSlug(page, "research");
  await expect(advisory(page)).toHaveText(IN_USE);
  await expect(slugField(page)).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: "Create Workspace" })).toBeEnabled();
  // Editing clears the hint at once.
  await slugField(page).press("End");
  await page.keyboard.type("x");
  await expect(advisory(page)).toHaveText("");
  const id = await createGroup(page, slug);
  // A refused field is associated with its input (no submitted value echoed); nothing is attached.
  await showCreateNew(page);
  const form = newProfileForm(page);
  await form.getByRole("textbox", { name: "Display name" }).fill(`Launch Co ${sfx}`);
  // A URL the browser accepts but core refuses (only https:// and http:// web addresses are valid).
  await form.getByRole("textbox", { name: "Website" }).fill("ftp://example.com");
  await form.getByRole("button", { name: "Create and attach" }).click();
  await page.waitForURL((u) => u.pathname === `/groups/${id}/onboarding` && u.searchParams.get("error") === "invalid_website");
  const website = newProfileForm(page).getByRole("textbox", { name: "Website" });
  await expect(website).toHaveAttribute("aria-invalid", "true");
  expect(((await website.getAttribute("aria-describedby")) ?? "").split(" ")).toContain("website-error");
  await expect(page.locator("#website-error")).toContainText("https://");
  await expect(website).toBeFocused();
  await expect(website).toHaveValue("");
  await expect(page.getByText("A value was not in the accepted form, so nothing was changed.")).toBeVisible();
  await completeWithNewProfile(page, id, `Launch Co ${sfx}`);
  // The creator holds a Workspace role, so the Home is the first-use composition: its fixed title, the Workspace named
  // by the eyebrow (components/home/home-view.tsx).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Start with a Challenge");
  await expect(page.getByTestId("home-first-use")).toContainText(`New Workspace · Launch ${sfx}`);
  // OS005 polish: the Home has no Business Profile entry (completeWithNewProfile checked it); the creator may edit the
  // attached profile, so the Workspace's picker offers its Current row's Edit (core's can_update).
  await page.goto(`/groups/${id}/onboarding`);
  await expect(currentRow(page).getByRole("link", { name: `Edit Launch Co ${sfx}`, exact: true })).toBeVisible();
  // A complete Workspace's Home draws no slug; its list row carries the edited address.
  await listShowsComplete(page, id, `Launch ${sfx}`);
  await expect(groupRow(page, `Launch ${sfx}`).getByText(slug, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: `Open Launch ${sfx}` })).toHaveAttribute("href", `/groups/${id}`);
});

test("[E-ONB-2] a Group owner resumes an incomplete Group and selects an existing Business Profile", async ({ page }, testInfo) => {
  const sfx = suffix(testInfo);
  await signIn(page, BOB);
  await startGroup(page, `Resume ${sfx}`);
  const id = await createGroup(page);
  // Leaving the onboarding page leaves the Group incomplete: no false completion anywhere.
  await page.goto(`/groups/${id}`);
  await expect(page.getByTestId("group-state")).toHaveText("Incomplete");
  await expect(page.getByTestId("group-profile")).toHaveCount(0);
  // A forged completion marker in the URL never presents the incomplete Group as complete: core's state decides.
  for (const status of ["completed", "already_complete"]) {
    await page.goto(`/groups/${id}?status=${status}`);
    await expect(page.getByTestId("group-state")).toHaveText("Incomplete");
    await expect(page.getByRole("link", { name: "Resume onboarding" })).toBeVisible();
    await expect(page.getByTestId("status-message")).toHaveCount(0);
    await expect(page.getByText(/Onboarding is complete|already has a Business Profile/)).toHaveCount(0);
    await expect(page.getByTestId("group-profile")).toHaveCount(0);
  }
  await page.goto("/groups");
  await page.getByRole("link", { name: `Resume onboarding for Resume ${sfx}` }).click();
  await page.waitForURL((u) => u.pathname === `/groups/${id}/onboarding`);
  // Only profiles bob may select: the one attached to research, which he owns; not design's, not Organization B's.
  const existing = page.getByTestId("profile-existing-form");
  await expect(existing.getByRole("radio", { name: /Research Labs/ })).toHaveCount(1);
  await expect(existing.getByRole("radio", { name: /Design Studio|Operations Partner/ })).toHaveCount(0);
  // OS005 (Plan r4 §4.5): first use names its two choices and keeps the selectable rows inside the existing form.
  await expect(page.getByTestId("onboarding-choice").getByRole("link", { name: "Choose existing" })).toHaveAttribute("href", "#existing-profile");
  await expect(page.getByTestId("onboarding-choice").getByRole("link", { name: "Create new" })).toHaveAttribute("href", "#new-profile");
  // OS005 polish (Duo): the shown panel's segment names its state to assistive technology; the other does not.
  await expect(page.getByTestId("onboarding-choice").getByRole("link", { name: "Choose existing" })).toHaveAccessibleName("Choose existing (selected)");
  await expect(page.getByTestId("onboarding-choice").getByRole("link", { name: "Create new" })).toHaveAccessibleName("Create new");
  await expect(existing.getByTestId("profile-rows").getByRole("radio", { name: /Research Labs/ })).toHaveCount(1);
  await expect(page.getByTestId("onboarding-settings-back")).toHaveCount(0);
  // Skip is a plain link to the Workspace page, the outlined pill beside the shown panel's primary action (OS005 polish):
  // following it attaches nothing and the Workspace stays incomplete.
  const existingActions = existing.getByTestId("onboarding-actions");
  await expect(existingActions.getByRole("button", { name: "Attach selected" })).toBeVisible();
  await expect(existingActions.getByRole("link", { name: "Skip" })).toBeVisible();
  const shownSkip = page.getByTestId("onboarding-skip").filter({ visible: true });
  await expect(shownSkip).toHaveCount(1);
  await expect(shownSkip).toHaveText("Skip");
  await expect(shownSkip).toHaveAttribute("href", `/groups/${id}`);
  await shownSkip.click();
  await page.waitForURL((u) => u.pathname === `/groups/${id}` && u.search === "");
  await expect(page.getByTestId("group-state")).toHaveText("Incomplete");
  // Opened with a Settings carrier for this Workspace, the confirmed first use shows the Settings Back and keeps the
  // carrier on both form actions.
  await page.goto(`/groups/${id}/onboarding?workspace=${id}`);
  await expect(page.getByTestId("onboarding-settings-back").getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", `/settings?workspace=${id}&section=workspace`);
  await expect(existing).toHaveAttribute("action", `/groups/${id}/onboarding/complete?workspace=${id}`);
  await page.goto(`/groups/${id}/onboarding`);
  await existing.getByRole("radio", { name: /Research Labs/ }).check();
  // G068/G069: the kit radio treatment, label alignment, form value and focus state of the profile picker.
  await expectRadioOptions(page, testInfo, existing.getByRole("group", { name: "My Business Profiles" }), "My Business Profiles", "business_profile_id");
  await existing.getByRole("button", { name: "Attach selected" }).click();
  await page.waitForURL((u) => u.pathname === `/groups/${id}` && u.searchParams.get("status") === "completed");
  await expect(page.getByTestId("status-message")).toHaveText(COMPLETED);
  // OS005 polish: the Home has no Business Profile entry; the Workspace's picker draws Research Labs as its Current row.
  expect(await homeShowsComplete(page, id, "Research Labs")).toBe(RESEARCH_LABS);
  await listShowsComplete(page, id, `Resume ${sfx}`);
  // A completed Group's onboarding page shows its state and, for its manager (OS005 L5c), the replace picker: both forms
  // post to the replace route with core's attached profile checked and expected, Read-only rows draw no radio, Cancel
  // returns to the Workspace, and there is no Skip and no first-use action.
  await page.goto(`/groups/${id}/onboarding`);
  await expect(page.getByText("This Workspace's onboarding is already complete: it has a Business Profile.")).toBeVisible();
  // Scoped to the picker (the shell's own sign-out form is not the picker's).
  await expect(page.locator("#business-profile form")).toHaveCount(2);
  const replace = page.getByTestId("profile-existing-form");
  await expect(replace).toHaveAttribute("action", `/groups/${id}/onboarding/replace`);
  await expect(replace.getByRole("radio", { name: /Research Labs/ })).toBeChecked();
  await expect(replace.locator('input[name="expected_business_profile_id"]')).toHaveValue(RESEARCH_LABS);
  // bob owns the Workspace that uses Research Labs, so its Current row offers Edit (the Home's former Edit entry).
  await expect(currentRow(page).getByRole("link", { name: "Edit Research Labs", exact: true })).toHaveAttribute("href", new RegExp(`^/business-profiles/${RESEARCH_LABS}\\?.*#edit-profile$`));
  await expect(replace.getByTestId("profile-row-read-only").getByRole("radio")).toHaveCount(0);
  await expect(replace.getByTestId("profile-existing-actions").getByRole("button", { name: "Attach profile" })).toBeVisible();
  await expect(replace.getByTestId("profile-existing-actions").getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/groups/${id}`);
  await expect(newProfileForm(page)).toHaveAttribute("action", `/groups/${id}/onboarding/replace`);
  await expect(newProfileForm(page).locator('input[name="expected_business_profile_id"]')).toHaveValue(RESEARCH_LABS);
  await expect(page.getByRole("button", { name: "Attach selected" })).toHaveCount(0);
  await expect(page.getByTestId("onboarding-skip")).toHaveCount(0);
});

test("[E-ONB-3] both entry points reach the same shared Business Profile; a member sees it read-only", async ({ page, browser }, testInfo) => {
  await signIn(page, BOB);
  // From the Workspace. OS005 polish: its Home draws no Business Profile entry, so the Workspace's picker is the entry:
  // its Current row's Open (the Edit disclosure below then shows the form).
  await page.goto(`/groups/${RESEARCH}`);
  await expectCompletedHome(page, "bob on research");
  await page.goto(`/groups/${RESEARCH}/onboarding`);
  await currentRow(page).getByRole("link", { name: "Open Research Labs", exact: true }).click();
  await page.waitForURL((u) => u.pathname === `/business-profiles/${RESEARCH_LABS}`);
  // OS005 (Plan r4 §4.5): an editor opens on the read view; the mounted form is shown by the Edit disclosure (#edit-profile).
  const displayName = (p: Page) => p.locator('#edit-profile input[name="display_name"]');
  const viaGroup = { heading: await page.getByRole("heading", { level: 1 }).textContent(), name: await displayName(page).inputValue() };
  await expect(page.getByTestId("profile-summary")).toContainText("Research Labs");
  await expect(page.getByTestId("profile-edit-form")).toBeHidden();
  await page.getByTestId("profile-edit-toggle").click();
  await page.waitForURL((u) => u.pathname === `/business-profiles/${RESEARCH_LABS}` && u.hash === "#edit-profile");
  await expect(page.getByTestId("profile-edit-form")).toBeVisible();
  await expect(page.getByTestId("profile-summary")).toBeHidden();
  await expect(page.getByTestId("profile-edit-toggle")).toBeHidden();
  await expect(page.getByTestId("last-save-wins")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Display name" })).toHaveValue(viaGroup.name);
  // From the Business Profiles index: the same record. G060 (r1 C2): the index lists what bob may read — the profile of
  // the Group he owns, editable — and no other Group's or Organization's profile.
  await page.goto("/business-profiles");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Business Profiles");
  await expect(page.getByTestId("profile-list").getByRole("listitem").filter({ hasText: "Research Labs" }).getByTestId("profile-read-only")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Open (Design Studio|Operations Partner)$/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Open Research Labs" }).click();
  await page.waitForURL((u) => u.pathname === `/business-profiles/${RESEARCH_LABS}`);
  expect({ heading: await page.getByRole("heading", { level: 1 }).textContent(), name: await displayName(page).inputValue() }).toEqual(viaGroup);
  await expect(page.getByTestId("business-profiles-back-link")).toHaveAttribute("href", "/business-profiles");
  await expect(page.getByTestId("profile-picker-back-link")).toHaveCount(0);
  expect(viaGroup.name).toBe("Research Labs");

  // OS005 (Plan r4 §4.5): the third entry, the Workspace's Business Profiles picker carrier (workspace=<id>&via=picker,
  // plus pane=workspace when the picker was opened from Settings). Identity only: with a hint core confirms (bob reads
  // research) the page returns to that Workspace's picker and its save form carries the same carrier; every other hint
  // is dropped, never echoed, and the page is the plain one with its catalog link.
  const profilePath = `/business-profiles/${RESEARCH_LABS}`;
  const editForm = page.getByTestId("profile-edit-form");
  await page.goto(`${profilePath}?workspace=${RESEARCH}&via=picker`);
  await expect(page.getByTestId("profile-picker-back-link")).toHaveAttribute("href", `/groups/${RESEARCH}/onboarding`);
  await expect(page.getByTestId("business-profiles-back-link")).toHaveCount(0);
  await expect(editForm).toHaveAttribute("action", `${profilePath}/update?workspace=${RESEARCH}&via=picker`);
  await page.goto(`${profilePath}?workspace=${RESEARCH}&via=picker&pane=workspace#edit-profile`);
  await expect(page.getByTestId("profile-picker-back-link")).toHaveAttribute("href", `/groups/${RESEARCH}/onboarding?workspace=${RESEARCH}`);
  await expect(editForm).toHaveAttribute("action", `${profilePath}/update?workspace=${RESEARCH}&pane=workspace&via=picker`);
  for (const dropped of [
    `workspace=${RESEARCH}`,
    `workspace=${RESEARCH}&workspace=${RESEARCH}&via=picker`,
    `workspace=${RESEARCH}&via=settings`,
    `workspace=${RESEARCH}&via=picker&via=picker`,
    `workspace=${RESEARCH.toUpperCase()}&via=picker`,
    `workspace=not-a-uuid&via=picker`,
    // A well-formed id core does not answer for bob (absent here; another tenant's Group is the same not_found).
    `workspace=${ABSENT}&via=picker`,
  ]) {
    await page.goto(`${profilePath}?${dropped}`);
    await expect(page.getByTestId("business-profiles-back-link"), dropped).toHaveAttribute("href", "/business-profiles");
    await expect(page.getByTestId("business-profiles-back-link"), dropped).toHaveText("All Business Profiles");
    await expect(page.getByTestId("profile-picker-back-link"), dropped).toHaveCount(0);
    await expect(editForm, dropped).toHaveAttribute("action", `${profilePath}/update`);
    expect(await page.locator("#business-profile").innerHTML(), dropped).not.toMatch(/workspace=|via=picker/);
  }
  // The legacy catalog entry: a confirmed Workspace hint goes to that Workspace's picker (its Settings carrier kept for
  // pane=workspace); a dropped one is the catalog exactly as without it.
  await page.goto(`/business-profiles?workspace=${RESEARCH}&via=picker`);
  await page.waitForURL((u) => u.pathname === `/groups/${RESEARCH}/onboarding` && u.search === "");
  await page.goto(`/business-profiles?workspace=${RESEARCH}&pane=workspace`);
  await page.waitForURL((u) => u.pathname === `/groups/${RESEARCH}/onboarding` && u.search === `?workspace=${RESEARCH}`);
  for (const dropped of [`workspace=${ABSENT}&via=picker`, `workspace=${RESEARCH}&via=settings`, `workspace=${RESEARCH}&workspace=${RESEARCH}`]) {
    await page.goto(`/business-profiles?${dropped}`);
    expect(new URL(page.url()).pathname, dropped).toBe("/business-profiles");
    await expect(page.getByRole("heading", { level: 1 }), dropped).toHaveText("Business Profiles");
    await expect(page.getByRole("link", { name: "Open Research Labs" }), dropped).toHaveAttribute("href", profilePath);
  }
  // A save through a confirmed carrier returns to that Workspace's picker with the closed status (the unchanged values
  // are saved, so the shared record stays as seeded). Needs the update route's carrier handling (lane hand patch).
  await page.goto(`${profilePath}?workspace=${RESEARCH}&via=picker&pane=workspace#edit-profile`);
  await expect(editForm).toBeVisible();
  await expect(editForm.getByRole("textbox", { name: "Display name" })).toHaveValue("Research Labs");
  await editForm.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(
    (u) => u.pathname === `/groups/${RESEARCH}/onboarding` && u.searchParams.get("status") === "profile_updated" && u.searchParams.getAll("workspace").join() === RESEARCH,
  );
  // OS005 (Plan r4 §4.5; L5c): the completed Workspace's picker for its manager (bob owns research), opened from Settings:
  // the closed save status, the Settings Back, and the replace form (both forms and Cancel keep the Settings carrier)
  // whose row of core's attached profile is checked, expected and marked Current, and whose Open and Edit links carry the
  // picker carrier with the Settings pane.
  await expect(page.getByTestId("onboarding-profile-updated")).toHaveText("The Business Profile was saved.");
  await expect(page.getByTestId("onboarding-settings-back").getByRole("link", { name: "Back to Settings" })).toHaveAttribute(
    "href",
    `/settings?workspace=${RESEARCH}&section=workspace`,
  );
  const replace = page.getByTestId("profile-read-list").getByTestId("profile-existing-form");
  await expect(replace).toHaveAttribute("action", `/groups/${RESEARCH}/onboarding/replace?workspace=${RESEARCH}`);
  await expect(page.getByTestId("profile-new-form")).toHaveAttribute("action", `/groups/${RESEARCH}/onboarding/replace?workspace=${RESEARCH}`);
  await expect(replace.locator('input[name="expected_business_profile_id"]')).toHaveValue(RESEARCH_LABS);
  await expect(replace.getByTestId("profile-existing-actions").getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/settings?workspace=${RESEARCH}&section=workspace`);
  await expect(replace.getByTestId("profile-row-read-only").getByRole("radio")).toHaveCount(0);
  const researchRow = replace.getByTestId("profile-rows").locator(":scope > div").filter({ hasText: "Research Labs" });
  await expect(researchRow).toHaveCount(1);
  await expect(researchRow.getByRole("radio", { name: /Research Labs/ })).toBeChecked();
  await expect(researchRow.getByTestId("profile-row-current")).toHaveText("Current");
  await expect(researchRow.getByTestId("profile-read-only")).toHaveCount(0);
  await expect(researchRow.getByRole("link", { name: "Open Research Labs" })).toHaveAttribute("href", `${profilePath}?workspace=${RESEARCH}&pane=workspace&via=picker`);
  await expect(researchRow.getByTestId("profile-row-edit")).toHaveAttribute("href", `${profilePath}?workspace=${RESEARCH}&pane=workspace&via=picker#edit-profile`);
  await expect(page.getByRole("link", { name: /^(Open|Edit) (Design Studio|Operations Partner)$/ })).toHaveCount(0);
  // Opened directly: no Settings Back and no status; the row links carry the Workspace and via only. Each of the picker's
  // links leads to a profile page whose Back returns to this picker.
  await page.goto(`/groups/${RESEARCH}/onboarding`);
  await expect(page.getByTestId("onboarding-settings-back")).toHaveCount(0);
  await expect(page.getByTestId("onboarding-profile-updated")).toHaveCount(0);
  await expect(researchRow.getByRole("link", { name: "Open Research Labs" })).toHaveAttribute("href", `${profilePath}?workspace=${RESEARCH}&via=picker`);
  await researchRow.getByTestId("profile-row-edit").click();
  await page.waitForURL((u) => u.pathname === profilePath && u.hash === "#edit-profile");
  await expect(page.getByTestId("profile-picker-back-link")).toHaveAttribute("href", `/groups/${RESEARCH}/onboarding`);
  // A Settings carrier for another Workspace, a forged status value and a repeated hint are ignored and never echoed.
  for (const ignored of [`workspace=${DESIGN}`, `workspace=${RESEARCH}&workspace=${RESEARCH}`, "status=updated", `status=profile_updated&status=profile_updated`]) {
    await page.goto(`/groups/${RESEARCH}/onboarding?${ignored}`);
    await expect(page.getByTestId("onboarding-settings-back"), ignored).toHaveCount(0);
    await expect(page.getByTestId("onboarding-profile-updated"), ignored).toHaveCount(0);
    expect(await page.locator("#business-profile").innerHTML(), ignored).not.toMatch(/pane=workspace|status=/);
  }
  // A signed-in viewer's Settings carrier for a Workspace core does not answer (its path Group, so the hint counts by
  // syntax) is refused before any view: no Settings Back and no echo of that Workspace.
  // OS005: opened on its own page of the same context, so the fixed 404 document's console error stays out of this
  // page's S-ERRORS record (as membership.spec.ts and default-tenant.spec.ts do).
  const absent = await page.context().newPage();
  expect((await absent.goto(`/groups/${ABSENT}/onboarding?workspace=${ABSENT}`))?.status(), "core's not_found is the fixed 404").toBe(404);
  await expect(absent.getByTestId("onboarding-settings-back")).toHaveCount(0);
  expect(await absent.locator("body").innerHTML()).not.toContain(`/settings?workspace=${ABSENT}`);
  await absent.close();
  await page.goto(profilePath);

  // dave, a member of research: the Workspace's picker offers Open only (OS005 polish: the Home has no Business Profile
  // entry), the profile page is read-only, and a forged update is refused with nothing changed. G060 (r1 C2, supersedes
  // the G018 selectable-only list): his index lists the profile he may read, marked read-only.
  const member = await open(browser, testInfo);
  await signIn(member.page, DAVE);
  await member.page.goto(`/groups/${RESEARCH}`);
  await expectCompletedHome(member.page, "dave on research");
  await member.page.goto(`/groups/${RESEARCH}/onboarding`);
  await expect(currentRow(member.page).getByTestId("profile-row-edit")).toHaveCount(0);
  await currentRow(member.page).getByRole("link", { name: "Open Research Labs", exact: true }).click();
  await member.page.waitForURL((u) => u.pathname === `/business-profiles/${RESEARCH_LABS}`);
  await expect(member.page.getByTestId("profile-view")).toContainText("Research Labs");
  await expect(member.page.getByTestId("profile-edit-form")).toHaveCount(0);
  await expect(member.page.getByTestId("profile-edit-toggle")).toHaveCount(0);
  await expect(member.page.getByRole("textbox")).toHaveCount(0);
  // dave's own CSRF token from a form page he may use (step 2 of New Group renders it; nothing is submitted there).
  await member.page.goto(`/groups/new?name=${encodeURIComponent("Token probe")}`);
  const csrf = await csrfOf(member.page);
  const body = new URLSearchParams({ csrf_token: csrf, display_name: "Changed by a member", legal_name: "", description: "", industry: "", website: "" }).toString();
  const forged = await fromPage(member.context, ORIGIN_A, `/business-profiles/${RESEARCH_LABS}/update`, body);
  expect(forged.status).toBe(403);
  expect(forged.text).toContain("Not permitted");
  await member.page.goto("/business-profiles");
  const daveRow = member.page.getByTestId("profile-list").getByRole("listitem").filter({ hasText: "Research Labs" });
  await expect(daveRow.getByRole("link", { name: "Open Research Labs" })).toHaveAttribute("href", `/business-profiles/${RESEARCH_LABS}`);
  await expect(daveRow.getByTestId("profile-read-only")).toHaveText("Read-only");
  await expect(member.page.getByRole("link", { name: /^Open (Design Studio|Operations Partner)$/ })).toHaveCount(0);
  // OS005 (Plan r4 §4.5): dave on research's picker reads only the core-confirmed attached profile, marked Current and
  // Read-only, with an Open link carrying the picker carrier, no Edit link and no form (scoped to the picker section).
  await member.page.goto(`/groups/${RESEARCH}/onboarding`);
  await expect(member.page.getByTestId("onboarding-not-administered")).toBeVisible();
  await expect(member.page.locator("#new-profile form")).toHaveCount(0);
  await expect(member.page.getByTestId("profile-read-list").getByTestId("profile-row-read-only")).toHaveCount(1);
  const daveRead = member.page.getByTestId("profile-read-list").getByTestId("profile-row-read-only").filter({ hasText: "Research Labs" });
  await expect(daveRead.getByTestId("profile-row-current")).toHaveText("Current");
  await expect(daveRead.getByTestId("profile-read-only")).toHaveText("Read-only");
  await expect(daveRead.getByRole("link", { name: "Open Research Labs" })).toHaveAttribute("href", `/business-profiles/${RESEARCH_LABS}?workspace=${RESEARCH}&via=picker`);
  await expect(member.page.getByTestId("profile-row-edit")).toHaveCount(0);
  await page.reload();
  await expect(displayName(page)).toHaveValue("Research Labs");
  await expect(page.getByTestId("profile-summary")).toContainText("Research Labs");
});

test("[E-ONB-4] a plain member creates and onboards its own Group and sees no other Group; CSRF and Group-role-only refusals create nothing", async ({ page, context, browser }, testInfo) => {
  const sfx = suffix(testInfo);
  // Owner D-1 (superseding): alice, a plain Organization member of A, sees New Workspace and onboards her own Group.
  await signIn(page, ALICE);
  await page.goto("/groups");
  await expect(page.getByRole("link", { name: "New Workspace", exact: true })).toBeVisible();
  const memberSlug = await startGroup(page, `Member ${sfx}`);
  // G018 M1 (D2, D3): research is not readable for alice, so its address is "not seen" (a filtered absence, never
  // availability), and core's conflict on submit is the inline refusal with nothing created and no holder named.
  await blurSlug(page, "research");
  await expect(advisory(page)).toHaveText(NOT_SEEN);
  await page.getByRole("button", { name: "Create Workspace" }).click();
  await page.waitForURL((u) => u.pathname === "/groups/new" && u.searchParams.get("error") === "slug_taken");
  await expect(slugField(page)).toHaveValue("research");
  await expect(slugField(page)).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("field-error")).toHaveText(/already in use/);
  await expect(page.getByTestId("status-message")).toHaveText(NOTHING_CREATED);
  await expect(page.getByTestId("address-holder")).toHaveCount(0);
  await expect(page.getByText("Research", { exact: false })).toHaveCount(0);
  const id = await createGroup(page, memberSlug);
  await completeWithNewProfile(page, id, `Member Co ${sfx}`);
  await listShowsComplete(page, id, `Member ${sfx}`);
  const names = await groupNames(page);
  expect(names).toContain(`Member ${sfx}`);
  expect(names).not.toContain("Research");
  expect(names).not.toContain("Design");
  // Another member's Group, its profile and an absent id answer the same fixed 404 (no existence leak).
  for (const path of [`/groups/${RESEARCH}`, `/groups/${RESEARCH}/onboarding`, `/business-profiles/${RESEARCH_LABS}`, `/groups/${ABSENT}`, `/business-profiles/${ABSENT}`]) {
    const answer = await fromPage(context, ORIGIN_A, path);
    expect(answer.status, path).toBe(404);
    expect(answer.text, path).not.toContain("Research");
  }
  // A forged completion of another member's Group: refused, nothing attached.
  await page.goto(`/groups/new?name=${encodeURIComponent("Token probe")}`);
  const csrf = await csrfOf(page);
  const stolen = await fromPage(context, ORIGIN_A, `/groups/${DESIGN}/onboarding/complete`, new URLSearchParams({ csrf_token: csrf, mode: "existing", business_profile_id: DESIGN_STUDIO }).toString());
  expect([403, 404]).toContain(stolen.status);
  expect(stolen.text).toContain("Nothing was changed");
  // A create whose CSRF token is not the session's: the fixed refusal page, and no Group exists afterwards.
  const forged = await fromPage(context, ORIGIN_A, "/groups/create", new URLSearchParams({ csrf_token: "A".repeat(43), name: `Forged ${sfx}`, slug: `csrf-${sfx}` }).toString());
  expect(forged.status).toBe(403);
  expect(forged.text).toContain("Nothing was changed");
  await page.goto("/groups");
  expect(await groupNames(page)).not.toContain(`Forged ${sfx}`);

  // dave holds only a Group binding in Organization C (no Organization binding): his sign-in there is refused, the
  // Workspaces list offers no create action (no New Workspace), and a direct create is the fixed status page with nothing created.
  const groupOnly = await open(browser, testInfo);
  await signInRefused(groupOnly.page, DAVE, ORIGIN_C);
  expect((await groupOnly.context.cookies(ORIGIN_C)).find((c) => c.name === "__Host-sid")).toBeUndefined();
  await groupOnly.page.goto(`${ORIGIN_C}/groups`);
  await expect(groupOnly.page.getByTestId("onboarding-sign-in-first")).toBeVisible();
  // G018 M1 (D4): the notice's Sign in is the guarded login form, not a link to the intermediate page.
  await expect(groupOnly.page.locator('#onboarding form[method="post"][action="/auth/login"]').getByRole("button", { name: "Sign in" })).toHaveCount(1);
  await expect(groupOnly.page.locator("#onboarding").getByRole("link", { name: "Sign in" })).toHaveCount(0);
  // The advisory check without a session for C: 401 with the fixed error only.
  const unsigned = await fromPage(groupOnly.context, ORIGIN_C, "/groups/address-check?slug=research");
  expect(unsigned.status).toBe(401);
  expect(JSON.parse(unsigned.text)).toEqual({ error: "unauthenticated" });
  await expect(groupOnly.page.getByRole("link", { name: "New Workspace", exact: true })).toHaveCount(0);
  await expect(groupOnly.page.getByRole("navigation", { name: "Workspace areas" })).toHaveCount(0);
  const probeSlug = `group-only-${sfx}`;
  const direct = await fromPage(groupOnly.context, ORIGIN_C, "/groups/create", new URLSearchParams({ csrf_token: "A".repeat(43), name: `Group only ${sfx}`, slug: probeSlug }).toString());
  expect(direct.status).toBe(401);
  expect(direct.text).toContain("Nothing was changed");
  // Nothing holds that address in C: a member of C creates a Group with it and is not shown the inline conflict.
  const memberC = await open(browser, testInfo);
  await signIn(memberC.page, ALICE, ORIGIN_C);
  await startGroup(memberC.page, `Group only ${sfx}`, ORIGIN_C);
  await createGroup(memberC.page, probeSlug);
});

test("[E-ONB-5] keyboard-only Group creation and onboarding; axe at 1280 and 320 on every onboarding page", async ({ page }, testInfo) => {
  const sfx = suffix(testInfo);
  await page.goto("/groups");
  await expect(page.getByTestId("onboarding-sign-in-first")).toBeVisible();
  await audit(page, "sign-in first");
  await signIn(page, FRANK);
  await page.goto("/groups");
  await audit(page, "Workspaces");
  await tabTo(page, page.getByRole("link", { name: "New Workspace", exact: true }), "New Workspace");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === "/groups/new");
  await audit(page, "New Group step 1");
  await tabTo(page, nameField(page), "Group name");
  await page.keyboard.type(`Keyboard ${sfx}`);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose its address");
  await audit(page, "New Group step 2");
  await tabTo(page, page.getByRole("button", { name: "Create Workspace" }), "Create Workspace");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => /^\/groups\/[0-9a-f-]{36}\/onboarding$/.test(u.pathname));
  const id = new URL(page.url()).pathname.split("/")[2];
  await audit(page, "onboarding");
  // OS005 polish: one panel at a time; "Choose existing" opens first whenever frank has a selectable profile, so the
  // keyboard opens "Create new" through the choice (harmless when it is already the default panel).
  await tabTo(page, page.getByRole("navigation", { name: "Business Profile choice" }).getByRole("link", { name: "Create new" }), "Create new");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#new-profile$/);
  await expect(newProfileForm(page)).toBeVisible();
  await tabTo(page, newProfileForm(page).getByRole("textbox", { name: "Display name" }), "Display name");
  await page.keyboard.type(`Keyboard Co ${sfx}`);
  await tabTo(page, newProfileForm(page).getByRole("button", { name: "Create and attach" }), "Create and attach");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === `/groups/${id}` && u.searchParams.get("status") === "completed");
  await audit(page, "Group completed");
  // OS005 polish: the completed Home draws no Business Profile entry; the profile is reached from the Workspace's picker,
  // whose Current row's Open the keyboard reaches (the profile's read view, as the Home's former Edit link opened it).
  // OS005-P: the picker is opened by its address here (Settings › Workspace › Business Profiles is not scripted by
  // keyboard in this case); the keyboard journey resumes on the picker.
  await expectCompletedHome(page, "Group completed");
  await page.goto(`/groups/${id}/onboarding`);
  await tabTo(page, currentRow(page).getByRole("link", { name: `Open Keyboard Co ${sfx}`, exact: true }), "attached row Open");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname.startsWith("/business-profiles/"));
  await audit(page, "Business Profile");
  // OS005 (Plan r4 §4.5): the read view's Edit disclosure by keyboard, then its Back to details.
  await expect(page.getByTestId("profile-edit-toggle")).toHaveAccessibleName("Edit");
  await tabTo(page, page.getByTestId("profile-edit-toggle"), "Edit");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#edit-profile$/);
  await expect(page.getByTestId("profile-edit-form")).toBeVisible();
  await audit(page, "Business Profile editor");
  await tabTo(page, page.getByTestId("profile-edit-close"), "Back to details");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#profile-summary$/);
  await expect(page.getByTestId("profile-summary")).toBeVisible();
  await page.goto("/business-profiles");
  await audit(page, "Business Profiles");
  // The field-error state.
  await startGroup(page, `Keyboard two ${sfx}`);
  const second = await createGroup(page);
  // OS005: opened from Settings, the recoverable field error returns to the picker with the confirmed carrier kept.
  await page.goto(`/groups/${second}/onboarding?workspace=${second}`);
  await showCreateNew(page);
  await newProfileForm(page).getByRole("textbox", { name: "Display name" }).fill(`Keyboard Two ${sfx}`);
  await newProfileForm(page).getByRole("textbox", { name: "Website" }).fill("ftp://example.com");
  await newProfileForm(page).getByRole("button", { name: "Create and attach" }).click();
  await page.waitForURL(
    (u) => u.pathname === `/groups/${second}/onboarding` && u.searchParams.has("error") && u.searchParams.getAll("workspace").join() === second,
  );
  await expect(page.getByTestId("onboarding-settings-back").getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", `/settings?workspace=${second}&section=workspace`);
  await audit(page, "onboarding field error");
  // OS005 (Plan r4 §4.5; OS005 polish): the first use's two choices are native links, each showing its native form's
  // panel by keyboard, one panel at a time. With the create refusal shown, Create new is the default panel. In DOM order
  // the choice comes first, then the existing panel, then the create panel; each panel's action row ends with its own
  // Skip beside the primary action, and a hidden panel (its Skip included) takes no focus.
  // frank has a selectable profile here (Keyboard Co, attached above), so the existing panel holds its form.
  const choice = page.getByTestId("onboarding-choice");
  const existingForm = page.getByTestId("profile-existing-form");
  const skip = page.getByTestId("onboarding-skip").filter({ visible: true });
  await expect(existingForm).toHaveCount(1);
  await expect(newProfileForm(page)).toBeVisible();
  await expect(existingForm).toBeHidden();
  // The default (Create new, with the refusal shown) names its state; following the other segment moves it.
  await expect(choice.getByRole("link", { name: "Create new" })).toHaveAccessibleName("Create new (selected)");
  await expect(choice.getByRole("link", { name: "Choose existing" })).toHaveAccessibleName("Choose existing");
  await tabTo(page, choice.getByRole("link", { name: "Choose existing" }), "Choose existing");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#existing-profile$/);
  await expect(choice.getByRole("link", { name: "Choose existing" })).toHaveAccessibleName("Choose existing (selected)");
  await expect(choice.getByRole("link", { name: "Create new" })).toHaveAccessibleName("Create new");
  await expect(existingForm).toBeVisible();
  await expect(newProfileForm(page)).toBeHidden();
  await tabTo(page, existingForm.getByRole("button", { name: "Attach selected" }), "Attach selected");
  await tabTo(page, skip, "Skip beside Attach selected");
  await tabTo(page, choice.getByRole("link", { name: "Create new" }), "Create new");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#new-profile$/);
  await expect(choice.getByRole("link", { name: "Create new" })).toHaveAccessibleName("Create new (selected)");
  await expect(choice.getByRole("link", { name: "Choose existing" })).toHaveAccessibleName("Choose existing");
  await expect(newProfileForm(page)).toBeVisible();
  await expect(existingForm).toBeHidden();
  await tabTo(page, newProfileForm(page).getByRole("textbox", { name: "Display name" }), "Display name");
  await tabTo(page, newProfileForm(page).getByRole("button", { name: "Create and attach" }), "Create and attach");
  await tabTo(page, skip, "Skip beside Create and attach");
});

test("[E-ONB-6] a double submit creates one Group; the second answer is the inline authorized conflict", async ({ page, context, browser }, testInfo) => {
  const sfx = suffix(testInfo);
  await signIn(page, FRANK);
  const slug = await startGroup(page, `Double ${sfx}`);
  // The same step-2 form open twice (a second tab of the same session, here without script: the native form posts and
  // the conflict returns by post/redirect/get), then both submitted.
  const noScript = await browser.newContext({
    baseURL: ORIGIN_A,
    javaScriptEnabled: false,
    storageState: await context.storageState(),
    colorScheme: testInfo.project.use.colorScheme,
    viewport: testInfo.project.use.viewport,
  });
  track(noScript);
  tracking.contexts.push(noScript);
  const second = await noScript.newPage();
  await second.goto(page.url());
  await expect(slugField(second)).toHaveValue(slug);
  const id = await createGroup(page);
  await second.getByRole("button", { name: "Create Workspace" }).click();
  // G018 M1 (D3): back on step 2 with the closed field error, "Nothing was created by this request" and, from the fresh
  // authorized read, the readable holder with its Open link.
  await second.waitForURL((u) => u.pathname === "/groups/new" && u.searchParams.get("error") === "slug_taken");
  await expect(second.getByRole("heading", { level: 1 })).toHaveText("Choose its address");
  await expect(slugField(second)).toHaveValue(slug);
  await expect(slugField(second)).toHaveAttribute("aria-invalid", "true");
  const describedBy = ((await slugField(second).getAttribute("aria-describedby")) ?? "").split(" ");
  expect(describedBy).toEqual(expect.arrayContaining(["slug-error", "slug-hint", "slug-advisory"]));
  await expect(second.locator("#slug-error")).toHaveText(/already in use/);
  await expect(second.getByTestId("status-message")).toHaveText(NOTHING_CREATED);
  await expect(second.getByTestId("address-holder")).toContainText(`Double ${sfx}`);
  await expect(second.getByTestId("address-holder")).toContainText("If an earlier attempt was interrupted, this may be that Group.");
  await expect(second.getByRole("link", { name: `Open Double ${sfx}` })).toHaveAttribute("href", `/groups/${id}`);
  await expect(second.getByText(/was created\.|successfully/)).toHaveCount(0);
  await second.close();
  await page.goto("/groups");
  expect((await groupNames(page)).filter((n) => n === `Double ${sfx}`)).toHaveLength(1);
});

test("[E-ONB-7] onboarding navigation leaves the member's MCP connections unchanged", async ({ page }, testInfo) => {
  const sfx = suffix(testInfo);
  await signIn(page, DAVE);
  const connections = async () => {
    await page.goto("/connections/mcp");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your AI client connections");
    return page.getByTestId("mcp-connection").evaluateAll((rows) => rows.map((r) => `${r.getAttribute("data-state")} ${r.textContent}`));
  };
  const before = await connections();
  expect(before.length).toBeGreaterThan(0);
  // OS005: the connections page is the legacy frame (no Workspace rail), and dave's launcher lists his one Workspace with
  // no All Workspaces row, so the Workspaces list opens by its address here.
  await page.goto("/groups");
  expect(await groupNames(page)).toContain("Research");
  await page.goto(`/groups/${RESEARCH}`);
  // dave holds a Workspace role in research: the first-use Home, its fixed title and the Workspace named by the eyebrow.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Start with a Challenge");
  await expect(page.getByTestId("home-first-use")).toContainText("New Workspace · Research");
  // OS005 polish: the Home has no Business Profile entry; research's picker draws the attached profile's Current row,
  // whose Open path is the profile page (opened at that plain path so its own All Business Profiles link is drawn).
  await expectCompletedHome(page, "dave on research");
  const researchProfile = await attachedProfile(page, RESEARCH, "Research Labs");
  expect(researchProfile).toBe(RESEARCH_LABS);
  await page.goto(`/business-profiles/${researchProfile}`);
  // The Business Profile's own All Business Profiles link (the rail has no Business Profiles destination).
  await page.getByTestId("business-profiles-back-link").click();
  await page.waitForURL((u) => u.pathname === "/business-profiles");
  // Step 2 of New Group asks core for a suggested address only. dave creates no Group here: B-MCP-E2E, which runs
  // after this browser run, pins his selectable Groups of Organization A to research alone.
  await startGroup(page, `Context ${sfx}`);
  expect(await connections()).toEqual(before);
});

// --- G060 E-ONB-8: read-only onboarding for Organization staff ---------------------------------------------------------

const NOT_ADMINISTERED = "Onboarding is administered by this Group's owners and admins.";

// carol (the Organization owner, signed in on OWNER) sets the Group-administration override through its settings form
// (the steps E-MEM-8 scripts in membership.spec.ts; no cross-spec import).
// OS005: the setting is the on/off Switch (GroupAuthorityCard: one SwitchField, test id group-authority-form, whose single
// role="switch" button posts the opposite state and is named by its visible label), replacing the G060 radio pair and
// its Save button. A press always asks for the other state, so it is pressed only when core's current state differs;
// the switch reports core's state either way.
async function setGroupAuthority(owner: Page, state: "on" | "off") {
  await owner.goto("/organization/group-authority");
  const toggle = owner.getByTestId("group-authority-form").getByRole("switch", { name: "Organization owners and admins manage every Workspace", exact: true });
  await expect(toggle).toBeVisible();
  const checked = state === "on" ? "true" : "false";
  if ((await toggle.getAttribute("aria-checked")) !== checked) {
    await toggle.click();
    await owner.waitForURL((u) => u.pathname === "/organization/group-authority" && u.searchParams.get("status") === (state === "on" ? "enabled" : "disabled"));
  }
  await expect(toggle).toHaveAttribute("aria-checked", checked);
}

// The page's Primary navigation is exactly these [label, anchor] links, and each reaches its existing section by keyboard.
async function primaryNavReaches(who: Page, expected: readonly (readonly [string, string])[], label: string) {
  const links = who.getByRole("navigation", { name: "Primary" }).getByRole("link");
  await expect(links, label).toHaveText(expected.map(([text]) => text));
  for (const [i, [, href]] of expected.entries()) {
    await expect(links.nth(i), label).toHaveAttribute("href", href);
    await expect(who.locator(href), `${label} ${href}`).toHaveCount(1);
    await links.nth(i).focus();
    await who.keyboard.press("Enter");
    await expect(who, `${label} ${href}`).toHaveURL(new RegExp(`${href}$`));
    // OS005 polish: the first-use panels' h2s are visually hidden (the segmented choice names them), so the reached
    // section itself is what must be in view; it still carries its named heading.
    await expect(who.locator(`${href} h1, ${href} h2`), `${label} ${href}`).not.toHaveCount(0);
    await expect(who.locator(href), `${label} ${href}`).toBeInViewport();
  }
}

// The off-state view of an incomplete Group the viewer reads but does not manage.
async function readOnlyIncomplete(who: Page, groupId: string, name: string, label: string) {
  await who.goto(`/groups/${groupId}`);
  await expect(who.getByRole("heading", { level: 1 }), label).toHaveText(name);
  await expect(who.getByTestId("group-state"), label).toHaveText("Incomplete");
  await expect(who.getByTestId("onboarding-not-administered"), label).toHaveText(NOT_ADMINISTERED);
  await expect(who.getByRole("link", { name: "Resume onboarding" }), label).toHaveCount(0);
  // OS005 polish: Members is a Settings destination (the Home draws no shortcut). Settings offers it only for a Workspace
  // role or a manager, so this viewer is offered no link to the Workspace's Members page on the Home or in Settings.
  const membersLink = who.locator(`a[href="/groups/${groupId}/members"]`);
  await expect(membersLink, label).toHaveCount(0);
  await who.goto(`/settings?workspace=${groupId}`);
  await expect(who.getByTestId("settings-nav"), label).toHaveCount(1);
  await expect(membersLink, `${label}: Settings`).toHaveCount(0);
  await who.goto(`/groups/${groupId}/onboarding`);
  await expect(who.getByTestId("onboarding-not-administered"), label).toHaveText(NOT_ADMINISTERED);
  await expect(who.getByTestId("profile-new-form"), label).toHaveCount(0);
  await expect(who.getByTestId("profile-existing-form"), label).toHaveCount(0);
  await who.goto("/groups");
  const row = who.getByTestId("group-list").getByRole("listitem").filter({ hasText: name });
  await expect(row, label).toHaveCount(1);
  // Every row draws its state; an incomplete row the viewer does not manage carries the not-administered notice.
  await expect(row.getByTestId("group-state"), label).toHaveText("Incomplete");
  await expect(row.getByTestId("onboarding-not-administered"), label).toHaveText(NOT_ADMINISTERED);
  await expect(row.getByRole("link", { name: `Resume onboarding for ${name}` }), label).toHaveCount(0);
  await expect(row.getByRole("link", { name: `Open ${name}` }), label).toHaveAttribute("href", `/groups/${groupId}`);
}

test("[E-ONB-8] Organization staff read an incomplete Group's metadata without onboarding it; the override opens only ordinary onboarding", async ({ page, context, browser }, testInfo) => {
  const sfx = suffix(testInfo);
  const name = `Pending ${sfx}`;
  // A truly incomplete Group owned by alice only (a plain member; carol and frank hold no binding in it).
  const alice = await open(browser, testInfo);
  await signIn(alice.page, ALICE);
  await startGroup(alice.page, name);
  const groupId = await createGroup(alice.page);
  // OS005 polish: one panel at a time (Create new may be hidden behind Choose existing), so the forms are counted.
  await expect(alice.page.getByTestId("profile-new-form")).toHaveCount(1);
  const carol = await open(browser, testInfo);
  await signIn(carol.page, CAROL);
  await signIn(page, FRANK);
  try {
    // Off (the default): metadata and state only, for the owner and the admin alike.
    await readOnlyIncomplete(carol.page, groupId, name, "carol, override off");
    await readOnlyIncomplete(page, groupId, name, "frank, override off");
    await page.goto(`/groups/${groupId}/onboarding`);
    // S-NAV for this view: its Primary navigation offers only the section it renders (no absent #existing-profile).
    await primaryNavReaches(page, [["Workspace onboarding", "#new-profile"]], "read-only onboarding");
    await audit(page, "onboarding not administered");
    // A forged completion with frank's own CSRF token: refused, nothing attached.
    await page.goto(`/groups/new?name=${encodeURIComponent("Token probe")}`);
    const csrf = await csrfOf(page);
    const forged = await fromPage(context, ORIGIN_A, `/groups/${groupId}/onboarding/complete`, new URLSearchParams({ csrf_token: csrf, mode: "existing", business_profile_id: DESIGN_STUDIO }).toString());
    expect(forged.status).toBe(403);
    expect(forged.text).toContain("Not permitted");
    await page.goto(`/groups/${groupId}`);
    await expect(page.getByTestId("group-state")).toHaveText("Incomplete");
    // A completed Group (design) is readable metadata: its profile is a read-only view for both.
    for (const [who, label] of [
      [carol.page, "carol"],
      [page, "frank"],
    ] as const) {
      // OS005 polish: the Home has no Business Profile entry; design's picker draws Design Studio as its Current row,
      // Read-only, with Open and no Edit.
      await who.goto(`/groups/${DESIGN}`);
      await expectCompletedHome(who, label);
      expect(await attachedProfile(who, DESIGN, "Design Studio", label), label).toBe(DESIGN_STUDIO);
      await expect(currentRow(who).getByTestId("profile-read-only"), label).toHaveText("Read-only");
      await expect(currentRow(who).getByTestId("profile-row-edit"), label).toHaveCount(0);
      await who.goto("/business-profiles");
      const row = who.getByTestId("profile-list").getByRole("listitem").filter({ hasText: "Design Studio" });
      await expect(row.getByTestId("profile-read-only"), label).toHaveText("Read-only");
      await row.getByRole("link", { name: "Open Design Studio" }).click();
      await who.waitForURL((u) => u.pathname === `/business-profiles/${DESIGN_STUDIO}`);
      await expect(who.getByTestId("profile-view"), label).toContainText("Design Studio");
      await expect(who.getByTestId("profile-edit-form"), label).toHaveCount(0);
    }
    await page.goto("/business-profiles");
    await audit(page, "Business Profiles (read-only rows)");

    // On: the admin may onboard it (Resume, both forms, a picker of core's can_select rows); he does not complete it.
    await setGroupAuthority(carol.page, "on");
    await page.goto(`/groups/${groupId}`);
    await expect(page.getByRole("link", { name: "Resume onboarding" })).toBeVisible();
    await expect(page.getByTestId("onboarding-not-administered")).toHaveCount(0);
    await page.goto(`/groups/${groupId}/onboarding`);
    // OS005 polish: with selectable rows, Choose existing is the panel shown first; the create form is rendered behind it.
    await expect(page.getByTestId("profile-new-form")).toHaveCount(1);
    const existing = page.getByTestId("profile-existing-form");
    await expect(existing.getByRole("radio", { name: /Design Studio/ })).toHaveCount(1);
    await expect(existing.getByRole("radio", { name: /Research Labs/ })).toHaveCount(1);
    await expect(existing.getByRole("radio", { name: /Operations Partner/ })).toHaveCount(0);
    await expect(existing.getByRole("button", { name: "Attach selected" })).toBeVisible();
    // The manager view keeps the full navigation, each anchor reaching its rendered section.
    await primaryNavReaches(
      page,
      [
        ["Create new", "#new-profile"],
        ["Choose existing", "#existing-profile"],
      ],
      "manager onboarding",
    );
    await audit(page, "onboarding (override administrator)");

    // Off again: the admin's next request shows the notice and no form; the owner's own path is unchanged.
    await setGroupAuthority(carol.page, "off");
    await page.reload();
    await expect(page.getByTestId("onboarding-not-administered")).toHaveText(NOT_ADMINISTERED);
    await expect(page.getByTestId("profile-new-form")).toHaveCount(0);
    await expect(page.getByTestId("profile-existing-form")).toHaveCount(0);
    await alice.page.goto(`/groups/${groupId}`);
    await expect(alice.page.getByRole("link", { name: "Resume onboarding" })).toBeVisible();
    await alice.page.goto(`/groups/${groupId}/onboarding`);
    await expect(alice.page.getByTestId("profile-new-form")).toHaveCount(1);
  } finally {
    await setGroupAuthority(carol.page, "off");
  }
});

// --- OS005 E-ONB-9: a completed Workspace's manager replaces its Business Profile ----------------------------------------

test("[E-ONB-9] a completed Workspace's manager replaces its Business Profile with an existing and a new profile; a stale submit and forged or member posts change nothing", async ({ page, context, browser }, testInfo) => {
  const sfx = suffix(testInfo);
  // Spec-created data only (the seeded research and design associations are never touched): bob, a Group owner and an
  // ordinary Organization member, creates Workspace W onboarded with a new profile P1, a keeper Workspace K onboarded
  // with that same P1 through the existing select flow, and a source Workspace onboarded with a new P2. bob may select a
  // profile only through a Workspace he manages that uses it, so K keeps P1 selectable after W leaves it, and the source
  // keeps P2 selectable after W leaves it. Each setup step asserts its answer before the next one starts.
  const p1Name = `Swap One ${sfx}`;
  const p2Name = `Swap Two ${sfx}`;
  const p3Name = `Swap Three ${sfx}`;
  await signIn(page, BOB);
  // The complete Workspace's attached profile: the completed Home, then its picker's Current row named NAME and the id
  // its Open link's path names (OS005 polish: the Home draws no Business Profile card).
  const attachedId = async (groupId: string, name: string): Promise<string> => {
    await page.goto(`/groups/${groupId}`);
    return homeShowsComplete(page, groupId, name);
  };
  await startGroup(page, `Swap ${sfx}`);
  const w = await createGroup(page);
  await completeWithNewProfile(page, w, p1Name);
  const p1 = await attachedId(w, p1Name);
  // K: first use selects the existing P1 (offered because W, which bob manages, uses it).
  await startGroup(page, `Swap keeper ${sfx}`);
  const keeper = await createGroup(page);
  await page.goto(`/groups/${keeper}/onboarding`);
  const keeperPick = page.getByTestId("profile-existing-form");
  await expect(keeperPick).toHaveAttribute("action", `/groups/${keeper}/onboarding/complete`);
  await expect(keeperPick.getByRole("radio", { name: p1Name })).toHaveCount(1);
  await keeperPick.getByRole("radio", { name: p1Name }).check();
  await keeperPick.getByRole("button", { name: "Attach selected" }).click();
  await page.waitForURL((u) => u.pathname === `/groups/${keeper}` && u.searchParams.get("status") === "completed");
  expect(await attachedId(keeper, p1Name)).toBe(p1);
  await startGroup(page, `Swap source ${sfx}`);
  const source = await createGroup(page);
  await completeWithNewProfile(page, source, p2Name);
  const p2 = await attachedId(source, p2Name);
  expect(p2).not.toBe(p1);

  const picker = `/groups/${w}/onboarding`;
  const replaceUrl = `${picker}/replace`;
  const replaceForm = (p: Page) => p.getByTestId("profile-existing-form");
  const radio = (p: Page, name: string) => replaceForm(p).getByRole("radio", { name });
  const attachButton = (p: Page) => replaceForm(p).getByTestId("profile-existing-actions").getByRole("button", { name: "Attach profile" });
  // The picker as drawn: NAME's radio checked and PID the expected association of both forms.
  const showsAttached = async (p: Page, pid: string, name: string, label: string) => {
    await expect(radio(p, name), label).toBeChecked();
    await expect(replaceForm(p).locator('input[name="expected_business_profile_id"]'), label).toHaveValue(pid);
    await expect(newProfileForm(p).locator('input[name="expected_business_profile_id"]'), label).toHaveValue(pid);
  };
  // A fresh re-read of W's association: its picker's checked radio and expected id, then its Group page (OS005 polish: the
  // completed Home draws no profile card, so the picker's Current row, read afresh from the Home, names it).
  const associationIs = async (pid: string, name: string, label: string) => {
    await page.goto(picker);
    await showsAttached(page, pid, name, label);
    await page.goto(`/groups/${w}`);
    expect(await homeShowsComplete(page, w, name, label), label).toBe(pid);
  };
  const landed = (p: Page, key: "status" | "error", value: string) => p.waitForURL((u) => u.pathname === picker && u.searchParams.get(key) === value);
  const REPLACED = "The Business Profile was saved for this Workspace.";

  // (1) The completed manager picker: P1 checked and expected, P2 offered, no Read-only radio, Cancel to the Workspace.
  await page.goto(picker);
  await expect(replaceForm(page)).toHaveAttribute("action", replaceUrl);
  await expect(newProfileForm(page)).toHaveAttribute("action", replaceUrl);
  await showsAttached(page, p1, p1Name, "P1 attached");
  await expect(radio(page, p2Name)).toHaveCount(1);
  await expect(radio(page, p2Name)).not.toBeChecked();
  await expect(replaceForm(page).getByTestId("profile-row-read-only").getByRole("radio")).toHaveCount(0);
  await expect(replaceForm(page).getByTestId("profile-existing-actions").getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/groups/${w}`);
  await expect(page.getByTestId("onboarding-replace-status")).toHaveCount(0);
  await expect(page.getByTestId("onboarding-replace-stale")).toHaveCount(0);
  await audit(page, "completed manager picker");

  // (2) Replace with the existing P2.
  await radio(page, p2Name).check();
  await attachButton(page).click();
  await landed(page, "status", "replaced");
  await expect(page.getByTestId("onboarding-replace-status")).toContainText(REPLACED);
  await associationIs(p2, p2Name, "replaced with P2");
  // Prerequisite of (4) and (6): P1, no longer W's, stays selectable for W through K.
  await page.goto(picker);
  await expect(radio(page, p1Name), "P1 selectable through K").toHaveCount(1);
  await expect(radio(page, p1Name)).not.toBeChecked();

  // (3) The same choice again is core's no-op.
  await page.goto(picker);
  await attachButton(page).click();
  await landed(page, "status", "unchanged");
  await expect(page.getByTestId("onboarding-replace-status")).toContainText("This Workspace already uses that Business Profile; nothing changed.");
  await showsAttached(page, p2, p2Name, "unchanged");

  // (4) A stale picker: a second page of the session reads P2, the first page replaces it with P1, then the second page
  // submits its P2 choice: nothing is saved and the fresh selection (P1) is drawn.
  const second = await context.newPage();
  await second.goto(picker);
  await showsAttached(second, p2, p2Name, "second page");
  await page.goto(picker);
  await radio(page, p1Name).check();
  await attachButton(page).click();
  await landed(page, "status", "replaced");
  await attachButton(second).click();
  await landed(second, "error", "association_changed");
  await expect(second.getByTestId("onboarding-replace-stale")).toContainText("This Workspace's Business Profile changed since the page was opened, so nothing was saved.");
  await expect(second.getByTestId("onboarding-replace-status")).toHaveCount(0);
  await showsAttached(second, p1, p1Name, "stale submit");
  await second.close();
  await associationIs(p1, p1Name, "after the stale submit");

  // (5) Create new: a new profile P3 replaces P1.
  await page.goto(picker);
  const create = newProfileForm(page);
  await create.getByRole("textbox", { name: "Display name" }).fill(p3Name);
  await create.getByRole("textbox", { name: "Industry" }).fill("Manufacturing");
  await create.getByRole("textbox", { name: "Website" }).fill("https://example.com");
  await create.getByTestId("profile-new-actions").getByRole("button", { name: "Create and attach" }).click();
  await landed(page, "status", "replaced");
  await expect(page.getByTestId("onboarding-replace-status")).toContainText(REPLACED);
  await expect(radio(page, p3Name)).toBeChecked();
  const p3 = await replaceForm(page).locator('input[name="expected_business_profile_id"]').inputValue();
  expect(p3).toMatch(UUID);
  expect([p1, p2]).not.toContain(p3);
  await associationIs(p3, p3Name, "created and attached");

  // (6) Refusals change nothing. bob's post without a CSRF token is refused before core.
  await page.goto(picker);
  const csrf = await csrfOf(page);
  const noToken = await fromPage(context, ORIGIN_A, replaceUrl, new URLSearchParams({ mode: "existing", expected_business_profile_id: p3, business_profile_id: p1 }).toString());
  expect(noToken.status).toBe(400);
  expect(noToken.text).toContain("Nothing was changed");
  // A well-formed expected id that is not W's association (P2, still bob's through the source Workspace), choosing the
  // genuinely eligible P1 (through K): core's stale-association conflict, followed to the picker's stale notice, saves
  // nothing.
  await page.goto(picker);
  await expect(radio(page, p1Name), "P1 still eligible").toHaveCount(1);
  await expect(radio(page, p2Name), "P2 still eligible").toHaveCount(1);
  const wrongExpected = await fromPage(context, ORIGIN_A, replaceUrl, new URLSearchParams({ csrf_token: csrf, mode: "existing", expected_business_profile_id: p2, business_profile_id: p1 }).toString(), "follow");
  expect(wrongExpected.redirected).toBe(true);
  expect(wrongExpected.status).toBe(200);
  const stale = new URL(wrongExpected.url);
  expect(stale.pathname).toBe(picker);
  expect(stale.searchParams.get("error")).toBe("association_changed");
  // (The server-rendered HTML escapes the apostrophe, so the notice is matched from "Business Profile" on.)
  expect(wrongExpected.text).toContain("onboarding-replace-stale");
  expect(wrongExpected.text).toContain("Business Profile changed since the page was opened, so nothing was saved.");
  await associationIs(p3, p3Name, "after the forged posts");
  // alice (a plain member of A without any binding in W; the E-ONB-4 pattern) posts a well-formed body with her own CSRF
  // token: the fixed refusal page, nothing changed and nothing of W shown.
  const member = await open(browser, testInfo);
  await signIn(member.page, ALICE);
  await member.page.goto(`/groups/new?name=${encodeURIComponent("Token probe")}`);
  const memberCsrf = await csrfOf(member.page);
  const memberPost = await fromPage(member.context, ORIGIN_A, replaceUrl, new URLSearchParams({ csrf_token: memberCsrf, mode: "existing", expected_business_profile_id: p3, business_profile_id: p1 }).toString());
  expect([403, 404]).toContain(memberPost.status);
  expect(memberPost.text).toContain("Nothing was changed");
  expect(memberPost.text).not.toContain(p3Name);
  await associationIs(p3, p3Name, "after the member post");

  // (7) The replace route accepts POST only.
  const get = await fromPage(context, ORIGIN_A, replaceUrl);
  expect(get.status).toBe(405);
});

// --- member-page landmarks and navigation (S-LANDMARKS and S-NAV of the Workspace shell's rail) -----------------------
// OS005: the Workspace shell's rail is the Workspace areas navigation. A selected Workspace has exactly one destination,
// Home (/groups/{id}), current only on the Group page itself; a page without a selected Workspace has none. OS005 polish:
// a member's /account is a Settings page in the Workspace-shell frame (the rail, Back to Settings), which draws no
// in-page Primary navigation (its sections stay reachable by their ids).

const MEMBER_PAGES: readonly { path: string; rail: boolean; home: boolean; primary: boolean }[] = [
  { path: "/groups", rail: true, home: false, primary: true },
  { path: "/groups/new", rail: true, home: false, primary: true },
  { path: `/groups/${RESEARCH}`, rail: true, home: true, primary: true },
  { path: "/business-profiles", rail: true, home: false, primary: true },
  { path: `/business-profiles/${RESEARCH_LABS}`, rail: true, home: false, primary: true },
  { path: "/account", rail: true, home: false, primary: false },
];

test("[S-LANDMARKS] member tenant pages: one banner, Primary and Workspace areas navigation, main and contentinfo; heading order", async ({ page }) => {
  await page.goto("/groups");
  await expect(page.getByRole("navigation", { name: "Workspace areas" })).toHaveCount(0);
  await signIn(page, BOB);
  for (const { path, rail, home, primary } of MEMBER_PAGES) {
    await page.goto(path);
    await expect(page.getByRole("banner"), path).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Primary" }), path).toHaveCount(primary ? 1 : 0);
    await expect(page.getByRole("navigation", { name: "Workspace areas" }), path).toHaveCount(rail ? 1 : 0);
    await expect(page.getByRole("main"), path).toHaveCount(1);
    await expect(page.getByRole("contentinfo"), path).toHaveCount(1);
    if (rail) {
      const areas = page.getByRole("navigation", { name: "Workspace areas" });
      const destinations = areas.locator("a[data-destination]");
      const keys = await destinations.evaluateAll((as) => as.map((a) => a.getAttribute("data-destination")));
      expect(keys.length <= 1 && keys.every((k) => k === "home"), `${path}: at most the one Home destination (${keys.join(",")})`).toBe(true);
      const current = await areas.getByRole("link").evaluateAll((as) => as.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("href")));
      expect(current, path).toEqual(home ? [`/groups/${RESEARCH}`] : []);
      if (home) {
        await expect(areas.getByTestId("workspace-name"), path).toHaveText("Research");
        await expect(destinations, path).toHaveCount(1);
        await expect(destinations, path).toHaveText("Home");
        await expect(destinations, path).toHaveAttribute("href", `/groups/${RESEARCH}`);
      }
    }
    const levels = await page.locator("h1, h2, h3, h4, h5, h6").evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])));
    expect(levels.filter((l) => l === 1), path).toHaveLength(1);
    expect(levels[0], path).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1], `${path} heading order ${levels.join(",")}`).toBeLessThanOrEqual(1);
    });
  }
});

test("[S-NAV] member tenant pages: Primary links reach their sections and Workspace areas links their pages, by keyboard", async ({ page }) => {
  await signIn(page, BOB);
  for (const { path } of MEMBER_PAGES.filter((p) => p.rail && p.primary)) {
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
  // OS005: the rail's one destination, Home, by keyboard from the Group's Members page (Home shown, not current), then
  // current on the Group page.
  await page.goto(`/groups/${RESEARCH}/members`);
  const home = () => page.getByRole("navigation", { name: "Workspace areas" }).locator('a[data-destination="home"]');
  await expect(home()).toHaveCount(1);
  await expect(home()).not.toHaveAttribute("aria-current", "page");
  await home().focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === `/groups/${RESEARCH}`);
  await expect(home()).toHaveAttribute("aria-current", "page");
  // OS005-P: the Group page has no All Workspaces shortcut (a picker destination), so its absence is asserted and the
  // Workspaces list opens by its address; the Business Profile's All Business Profiles stays a keyboard link (the rail
  // has no list destinations).
  await expect(page.getByRole("main").getByRole("link", { name: "All Workspaces", exact: true })).toHaveCount(0);
  await page.goto("/groups");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.goto(`/business-profiles/${RESEARCH_LABS}`);
  await page.getByTestId("business-profiles-back-link").focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === "/business-profiles");
});
