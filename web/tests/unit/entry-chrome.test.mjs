// Source-contract unit for the entry chrome: the entry components (components/entry/entry-frame.tsx), the recipient
// entry (components/enrollment/invitation-recipient.tsx and its two pages), the tenant /join page and landing join card
// (app/join/page.tsx, components/enrollment/join-form.tsx), the tenant landing (app/page.tsx), the tenant /sign-in and the
// platform /signup start. The JSX is browser-rendered; these pin the source contracts only (no render, no network).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const WEB = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, WEB), "utf8");
const sources = (dir) =>
  readdirSync(new URL(dir, WEB), { recursive: true })
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .map((f) => ({ path: `${dir}${f}`, text: readFileSync(new URL(`${dir}${f}`, WEB), "utf8") }));

const frame = read("components/entry/entry-frame.tsx");

describe("recipient entry chrome", () => {
  it("recipientEntry is set only by the two invitation recipient paths and the onboarding frame that forwards it", () => {
    const all = [...sources("app/"), ...sources("components/")].filter((s) => s.path !== "components/layout/app-shell.tsx");
    const callers = all.filter((s) => /\brecipientEntry(: true,|=\{)|\bentryChrome recipientEntry>/.test(s.text)).map((s) => s.path).sort();
    assert.deepEqual(callers, ["app/invitations/[id]/page.tsx", "app/join/invitations/[id]/page.tsx", "components/onboarding/onboarding-frame.tsx"]);
    assert.match(read("app/join/invitations/[id]/page.tsx"), /<AppShell\b[^>]*\bentryChrome recipientEntry>/);
  });

  it("recipient band inset and title pitch are recipient-only; the shared card band is unchanged", () => {
    const recipientSrc = read("components/enrollment/invitation-recipient.tsx");
    assert.match(recipientSrc, /export const RECIPIENT_INSET = "max-sm:pt-4 sm:pt-\[3\.25rem\]";/);
    assert.match(recipientSrc, /const TITLE_AFTER_KICKER = "-mt-\[1\.125rem\]";/);
    const invitation = recipientSrc.slice(recipientSrc.indexOf("export function RecipientInvitation("), recipientSrc.indexOf("export function RecipientCodeField("));
    assert.match(invitation, /<h1 id=\{titleId\} className=\{`\$\{TITLE_AFTER_KICKER\} \$\{TITLE\}`\}>/);
    // The Accepted view's title keeps its own class (no kicker above it).
    assert.match(recipientSrc, /export function RecipientAccepted\([^)]*\) \{\s*return \(\s*<div className=\{COLUMN\} data-testid="recipient-accepted">\s*<h1 id=\{titleId\} className=\{TITLE\}>/);
    // No negative band margin: the band starts under the bar.
    assert.doesNotMatch(recipientSrc, /RECIPIENT_FRAME|max-sm:-mt-3/);
    // The shared card band is unchanged; the inset is applied only by the two recipient pages, via insetClassName.
    assert.match(frame, /layout === "card" \? "flex justify-center px-4 py-7 sm:px-\[var\(--vx-gutter\)\] sm:py-14"/);
    const all = [...sources("app/"), ...sources("components/")].filter((s) => s.path !== "components/enrollment/invitation-recipient.tsx");
    assert.deepEqual(all.filter((s) => /\bRECIPIENT_INSET\b/.test(s.text)).map((s) => s.path).sort(), ["app/invitations/[id]/page.tsx", "app/join/invitations/[id]/page.tsx"]);
    for (const p of ["app/invitations/[id]/page.tsx", "app/join/invitations/[id]/page.tsx"]) {
      const bands = read(p).match(/<EntryFrame\b[^>]*>/g) ?? [];
      assert.ok(bands.length > 0, p);
      for (const tag of bands) assert.match(tag, / layout="card" insetClassName=\{RECIPIENT_INSET\}>$/, `${p}: ${tag}`);
    }
    assert.doesNotMatch(read("components/signup/landing.tsx"), /RECIPIENT_INSET|TITLE_AFTER_KICKER/);
  });
});

describe("tenant /join and the landing join card", () => {
  it("/join keeps the visible Join label and names its card band by its title; the CTAs read Sign in to join or request access", () => {
    const join = read("app/join/page.tsx");
    assert.match(join, /<EntryFrame id="join" labelledBy="join-title" layout="card">/);
    assert.match(join, /<Kicker className="text-\[13px\]">Join<\/Kicker>/);
    assert.match(join, /<Heading level=\{1\} id="join-title" className="[^"]*">\s*\{`Join \$\{name\}`\}\s*<\/Heading>/);
    assert.match(join, /<JoinForm label="Sign in to join" testId="join-start" className="" \/>/);
    assert.match(join, /<JoinForm label="Sign in to request access" request testId="join-start" className="" \/>/);
  });

  it("the Sign in beside a join action is its own guarded /auth/login form with no enrollment field; /join itself offers none", () => {
    const join = read("app/join/page.tsx");
    assert.doesNotMatch(join, /<HaveAccessSignIn\b/);
    const form = read("components/enrollment/join-form.tsx");
    const start = form.indexOf("export function HaveAccessSignIn");
    assert.ok(start > 0);
    const block = form.slice(start, form.indexOf("\n}\n", start) + 3);
    // Its own form: the guarded /auth/login POST with no field, never /join/start or an enrollment field.
    assert.match(block, /<form method="post" action="\/auth\/login">\n\s*<PendingSubmit label="Sign in" pendingLabel="Signing in…" className=\{SIGN_IN_INLINE\} data-testid="entry-sign-in" \/>\n\s*<\/form>/);
    assert.doesNotMatch(block, /join\/start|<input\b|name="request"/);
    assert.match(block, /\{TENANT_LANDING\.haveAccess\}/);
  });

  it("the landing card's join action is the /join link for open and request access; otherwise the guarded Sign in is the card's CTA", () => {
    const form = read("components/enrollment/join-form.tsx");
    const card = form.slice(form.indexOf("export function TenantJoinCard"));
    assert.match(card, /const joinable = mode === "open" \|\| mode === "request_access";/);
    assert.match(card, /<ButtonLink href="\/join" data-testid="entry-join" className=\{`mt-\[18px\] \$\{JOIN_CTA\}`\}>\s*\{copy\.join\[mode\]\}\s*<\/ButtonLink>/);
    assert.equal(card.match(/data-testid="entry-join"/g)?.length, 1);
    assert.match(card, /<HaveAccessSignIn className="mt-\[18px\] max-sm:justify-center" \/>/);
    assert.match(card, /<form method="post" action="\/auth\/login" className="mt-\[18px\]">\n\s*<PendingSubmit label="Sign in" pendingLabel="Signing in…" className=\{JOIN_CTA\} data-testid="entry-sign-in" \/>/);
    // The card starts no enrollment itself and carries no field.
    assert.doesNotMatch(card, /<input\b|action="\/join\/start"/);
  });

  it("invite-only body: membership by invitation, never a join form; the enrollment-unavailable body offers no form either", () => {
    const join = read("app/join/page.tsx");
    const invite = join.slice(join.indexOf("} else {\n"), join.indexOf("// Presentation:"));
    assert.match(invite, /<p className=\{BODY\} data-testid="join-invite-only">/);
    assert.doesNotMatch(invite, /<JoinForm|<HaveAccessSignIn|<form/);
    assert.equal(join.match(/<JoinForm\b/g)?.length, 2);
    const unavailable = join.slice(join.indexOf("if (!pub.ok) {\n"), join.indexOf('} else if (pub.value.mode === "open")'));
    assert.match(unavailable, /<StatusMessage message="Joining is unavailable right now\. Please try again later\." \/>/);
    assert.doesNotMatch(unavailable, /<JoinForm|<HaveAccessSignIn|<form/);
    assert.match(join, /if \(!pub\.ok && pub\.error === "unknown_host"\) notFound\(\);/);
  });
});

describe("tenant landing title face", () => {
  it("the entry-title Heading sets the entry sans heading over the kit heading face, size and pitch as drawn", () => {
    const page = read("app/page.tsx");
    assert.match(page, /id="entry-title" className=\{`\$\{ENTRY_HEADING\} text-\[38px\] leading-\[1\.02\] sm:text-\[clamp\(2\.4rem,5vw,4\.4rem\)\] sm:leading-none \[overflow-wrap:anywhere\]`\}/);
    assert.match(frame, /export const ENTRY_HEADING = "font-sans font-bold tracking-\[-1px\]";/);
    assert.doesNotMatch(page, /id="entry-title"\s+className="[^"]*font-heading/);
  });
});

describe("tenant sign-in and landing: no header Sign in", () => {
  it("tenant /sign-in passes no Primary links; the generic frame keeps its #sign-in section link; the body form is unchanged", () => {
    const page = read("app/sign-in/page.tsx");
    assert.match(page, /const NAV: ShellNavItem\[\] = \[\{ href: "#sign-in", label: "Sign in" \}\];/);
    assert.match(page, /const TENANT_NAV: ShellNavItem\[\] = \[\];/);
    assert.match(page, /nav=\{brand === undefined \? NAV : TENANT_NAV\}\s*brand=\{brand && \{ \.\.\.brand, entry: true \}\}\s*entryChrome\s*>/);
    assert.equal(page.match(/<AppShell\b/g)?.length, 1);
    assert.match(page, /<form method="post" action="\/auth\/login" className="mt-10">[\s\S]*?<PendingSubmit size="lg" label="Sign in" pendingLabel="Signing in…" \/>/);
  });

  it("the signed-out tenant landing keeps its quiet Workspace link and the entry brand", () => {
    const page = read("app/page.tsx");
    assert.match(page, /const TENANT_NAV: ShellNavItem\[\] = \[\{ href: "#entry", label: "Workspace" \}\];/);
    assert.match(page, /nav=\{TENANT_NAV\} brand=\{brand && \{ \.\.\.brand, entry: true \}\} quietPrimary entryChrome>/);
  });
});

describe("root signup: the resume link", () => {
  it("a browser that still holds a signup credential keeps the plain resume link to /signup/details", () => {
    const page = read("app/signup/page.tsx");
    assert.match(page, /const resumable = readCookie\(r\.cookie, "signup", r\.profile\) !== undefined;/);
    assert.match(page, /\{resumable \? \(\s*<div className="mt-6">\s*<TextLink href="\/signup\/details" data-testid="signup-resume">\s*Continue your sign-up/);
  });
});
