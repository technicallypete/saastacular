import { readFileSync } from "node:fs";

import { expect, type Page } from "@playwright/test";

import { chooseOption } from "./modes";
import { observe } from "./sanitize";

// OS009 (Plan r3 §6.3; the port of Beginify G120 support/invitation-link.ts, adapted to the destination's members page). A
// Group-only manager (a Group owner or admin with no Organization management role) has no Organization member picker
// after the invite directory privacy change; such issuers invite by address on the Group's Invite page, reached from the
// members page's Invite entry since OS005 (W4: data-testid invitation-address-form, label "Email address", button "Create invitation"). An address
// invitation's link opens the enrollment entry /join/invitations/<id>#<token>, not the picker invitation's
// /invitations/<id>. Every check on the secret-bearing text is a Boolean or a pattern match: a failure message never
// echoes the link, token or page text; the token is registered with the report sanitizer.

const EMULATOR_ORIGIN = "http://emulator:4100";
const ADDRESS_LINK = /https:\/\/[a-z0-9.-]+(?::\d+)?\/join\/invitations\/([0-9a-f-]{36})#([A-Za-z0-9_-]{43})/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export type AddressRecipient = { email: string; password: string };
export type IssuedAddressLink = { id: string; link: string; token: string };

// A seeded recipient by its display name ("Dave Example" -> the seed user "dave", verified in the emulator seed), so a
// spec wrapper that names its recipient keeps its signature.
type SeedUser = AddressRecipient & { name: string };
let seedUsers: SeedUser[] | undefined;
export function seededRecipient(displayName: string): AddressRecipient {
  seedUsers ??= (JSON.parse(readFileSync("/identity/browser/users.json", "utf8")) as { users: SeedUser[] }).users;
  const key = displayName.split(" ")[0].toLowerCase();
  const found = seedUsers.find((u) => u.name === key);
  if (!found) throw new Error(`seed user ${key} missing`);
  return { email: found.email, password: found.password };
}

// The Created view's sentence after a Copy link press the clipboard refused (invitation-submit-form.tsx useInviteSubmission).
const COPY_FAILED = "The link could not be copied automatically. Use Show link to copy it by hand.";

// OS005 (invitation-page.tsx CreatedView, ported with Plan r5 §5.2): after a successful copy the copy button reads
// "Copied" (check mark, outline) until the next copy, share or reset; any other state reads "Copy link". The button is
// the same control in both states, so a later press (the simulated denial below, after copiedAddressLink) finds it by
// either name.
const COPY_BUTTON = /^(?:Copy link|Copied)$/;

// Reads the one-time link from the hydrated Created view ("Invitation created") and registers its token with the
// sanitizer. OS005 L4m4: the Created view draws the link masked only (invitation-link-masked); the full link is drawn only
// in the read-only manual-copy field (invitation-link-manual) that the person's own Show link reveals, and Show link is
// offered only after Copy link fails. No clipboard permission is granted: before the Copy link press this document's
// clipboard write is made to refuse (navigator.clipboard.writeText rejects; an absent clipboard already fails), so every
// browser takes the drawn fallback: the failure sentence, Show link, then the manual field. pattern names the link's
// shape (capturing its id, then its token); each caller asserts its own path.
export async function revealedLink(page: Page, pattern: RegExp, label: string): Promise<IssuedAddressLink> {
  await expect(page.getByRole("heading", { name: "Invitation created" })).toBeVisible();
  const created = page.getByTestId("invitation-created");
  await expect(created, "the hydrated Created view (the direct page is read by directAddressLink)").toBeVisible();
  await page.evaluate(() => {
    const refuse = () => Promise.reject(new DOMException("The clipboard write was refused.", "NotAllowedError"));
    if (navigator.clipboard) Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: refuse });
  });
  // OS005: "Copied" after an earlier successful copy (COPY_BUTTON); the refused press returns it to "Copy link".
  await created.getByRole("button", { name: COPY_BUTTON }).click();
  await expect(created.getByTestId("invitation-copy-status")).toHaveText(COPY_FAILED);
  await expect(created.getByRole("button", { name: "Copy link", exact: true }), "a refused copy reads Copy link again").toBeVisible();
  await created.getByRole("button", { name: "Show link", exact: true }).click();
  const manual = created.getByTestId("invitation-link-manual");
  await expect(manual).toBeVisible();
  const m = pattern.exec(await manual.inputValue());
  expect(m !== null, label).toBe(true);
  const [link, id, token] = m as RegExpExecArray;
  expect(SECRET.test(token), "the invitation secret's shape").toBe(true);
  observe(token);
  expect((await created.getByTestId("invitation-link-masked").innerText()).includes(token), "the masked link does not show the token").toBe(false);
  expect((await page.title()).includes(token), "the token is not in the title").toBe(false);
  expect(new URL(page.url()).hash).toBe("");
  return { id, link, token };
}

// The one-time address link (the enrollment entry /join/invitations/<id>) from the hydrated Created view.
export async function issuedAddressLink(page: Page): Promise<IssuedAddressLink> {
  return revealedLink(page, ADDRESS_LINK, "the one-time address invitation link");
}

// OS005 r5 (Plan §5.6 J5; Codex 44aeb36a): the direct no-script receipt. Without script the native POST is answered by the
// direct no-store "Invitation created" page, which has no Created view and prints the link once in its main text. Kept
// separate from issuedAddressLink (the hydrated receipt) so each proof names the path it reads.
export async function directAddressLink(page: Page): Promise<IssuedAddressLink> {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Invitation created");
  await expect(page.getByTestId("invitation-created"), "the direct page has no hydrated Created view").toHaveCount(0);
  const m = ADDRESS_LINK.exec(await page.locator("main").innerText());
  expect(m !== null, "the one-time address invitation link on the direct page").toBe(true);
  const [link, id, token] = m as RegExpExecArray;
  expect(SECRET.test(token), "the invitation secret's shape").toBe(true);
  observe(token);
  expect((await page.title()).includes(token), "the token is not in the title").toBe(false);
  expect(new URL(page.url()).hash).toBe("");
  return { id, link, token };
}

// OS005 r5 (Codex 44aeb36a): the exact Copy link success path, separate from issuedAddressLink's simulated denial. The
// document's clipboard write is made to succeed and keep the written text in the page; the status reads "Link copied.",
// the link stays masked with no Show link offered, and the written text is checked by pattern only (never echoed).
export async function copiedAddressLink(page: Page): Promise<void> {
  const created = page.getByTestId("invitation-created");
  await expect(created).toBeVisible();
  await page.evaluate(() => {
    const keep = (text: string) => {
      (window as unknown as { __copied?: string }).__copied = text;
      return Promise.resolve();
    };
    if (navigator.clipboard) Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: keep });
    else Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: keep } });
  });
  await created.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(created.getByTestId("invitation-copy-status")).toHaveText("Link copied.");
  // OS005 (CreatedView): the successful copy's own feedback, the same button now reading "Copied".
  await expect(created.getByRole("button", { name: "Copied", exact: true }), "the copy button confirms the copy").toBeVisible();
  await expect(created.getByRole("button", { name: "Show link", exact: true })).toHaveCount(0);
  await expect(created.getByTestId("invitation-link-manual")).toHaveCount(0);
  const written = await page.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? "");
  const m = ADDRESS_LINK.exec(written);
  expect(m !== null && m[0] === written, "Copy link wrote exactly the one-time link").toBe(true);
  observe((m as RegExpExecArray)[2]);
  expect((await created.getByTestId("invitation-link-masked").innerText()).includes((m as RegExpExecArray)[2]), "the link stays masked after Copy").toBe(false);
}

// A Group manager invites an address from the Group Invite page (OS005 L4j2: reached from the members page's Invite entry)
// and returns the one-time link (id, link, token).
export async function issueGroupAddressInvitation(page: Page, membersPath: string, email: string, role: "Admin" | "Member" = "Member"): Promise<IssuedAddressLink> {
  await page.goto(membersPath);
  await page.getByTestId("members-invite").click();
  await page.waitForURL((u) => u.pathname === `${membersPath}/invite`);
  const form = page.getByTestId("invitation-address-form");
  await form.getByLabel("Email address", { exact: true }).fill(email);
  await chooseOption(form.getByLabel("Role"), role);
  await form.getByRole("button", { name: "Create invitation" }).click();
  return issuedAddressLink(page);
}

// The emulator's hosted sign-in with the given seeded or newcomer identity (verified address).
export async function atEmulator(page: Page, who: AddressRecipient): Promise<void> {
  await page.waitForURL((u) => u.origin === EMULATOR_ORIGIN);
  await page.locator("#email").fill(who.email);
  await page.getByRole("button", { name: "Continue" }).click();
  const password = page.locator('input[name="password"]');
  await password.fill(who.password);
  await password.press("Enter");
}

// The recipient of a Group address invitation opens the link on the enrollment entry (the fragment fills the code and is
// removed), signs in at the emulator with the invited address and lands on /join/status with core's answer (admitted or
// already a member); when the status page offers the ordinary sign-in, it takes it. The recipient ends signed in on the
// tenant origin. Returns the /join/status outcome.
// signedIn: the recipient already holds a live session on the tenant origin (Plan r3 §5 step 5, M-7). The acceptance
// keeps that session and mints none; the status page's ordinary sign-in is then required, and its guard answers
// /account?status=already_signed_in without a provider round trip (no second emulator sign-in).
export async function acceptAddressInvitation(page: Page, link: string, who: AddressRecipient, opts: { signedIn?: boolean } = {}): Promise<"admitted" | "already_member"> {
  const origin = new URL(link).origin;
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Join \S/);
  await expect(page.getByLabel("Invitation code")).not.toHaveValue("");
  await expect.poll(() => new URL(page.url()).hash === "", { message: "the fragment is removed" }).toBe(true);
  await page.getByTestId("join-invitation-submit").click();
  await atEmulator(page, who);
  await page.waitForURL((u) => u.origin === origin && u.pathname === "/join/status" && /^(admitted|already_member)$/.test(u.searchParams.get("status") ?? ""));
  const outcome = new URL(page.url()).searchParams.get("status") as "admitted" | "already_member";
  const signInAgain = page.getByTestId("join-sign-in");
  if (opts.signedIn) {
    await expect(signInAgain, "the status page offers the ordinary sign-in").toBeVisible();
    await signInAgain.click();
    await page.waitForURL((u) => u.origin === origin && u.pathname === "/account" && u.searchParams.get("status") === "already_signed_in");
  } else if (await signInAgain.isVisible()) {
    await signInAgain.click();
    await atEmulator(page, who);
    await page.waitForURL((u) => u.origin === origin && u.pathname === "/" && u.searchParams.get("status") === "signed_in");
  }
  return outcome;
}
