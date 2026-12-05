// OS005 polish (Beginify 18696f8 parity, backlog 0df73d20b): source-text pins for the four presentation findings.
// Presentation only: routes, form actions, test IDs and core reads are unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("OS005 polish: Create Workspace wizard copy", () => {
  const page = read("app/groups/new/page.tsx");
  it("titles step 1 and labels the submit Create Workspace", () => {
    assert.match(page, /step2 === undefined \? "Create Workspace" : "Choose its address"/);
    assert.match(page, /<PendingSubmit label="Create Workspace" pendingLabel="Creating the Workspace…"/);
    assert.doesNotMatch(page, /Name your Group|Create Group|Creating the Group/);
  });
});

describe("OS005 polish: Profile in the Settings frame", () => {
  const page = read("app/account/page.tsx");
  const sections = read("components/account/account-sections.tsx");
  it("uses the Workspace-shell frame for a proven member, with Back to Settings and no in-page navigation", () => {
    assert.match(page, /await sessionFrame\(\{ config: \{ productName, platformBaseDomain \}, area: "members", nav: \[\] \}, \{ req, viewer: result, credential, origin \}\)/);
    assert.match(page, /readNav\(params, \["account"\], "account"\)/);
    assert.match(page, /back: \{ href: settingsBack\(nav\) as `\/\$\{string\}`, label: "Back to Settings" \}, level: "settings"/);
    assert.match(page, /sections\(nav, true\)/);
  });
  it("keeps the legacy AppShell fallback with its navigation", () => {
    assert.match(page, /<AppShell productName=\{productName\} platformBaseDomain=\{platformBaseDomain\} nav=\{result\.ok \? NAV : NAV\.slice\(0, 1\)\}/);
  });
  it("draws the Settings Back link in the header only when a carrier is given, hidden below lg with the page bar", () => {
    assert.match(sections, /nav === undefined \? null : \(\s*<div className=\{phoneBar \? "flex max-lg:hidden" : "flex"\}>\s*<SettingsBackLink nav=\{nav\} \/>/);
  });
});

describe("OS005 polish: Workspace Home", () => {
  const page = read("app/groups/[id]/page.tsx");
  it("draws the details only for an incomplete Workspace and no Business Profile card", () => {
    assert.match(page, /\{group\.complete \? null : \(\s*<WorkspaceDetails>/);
    assert.doesNotMatch(page, /data-testid="group-profile"|getProfile/);
  });
  it("has no Members, Labels or All Workspaces shortcuts", () => {
    assert.doesNotMatch(page, /group-labels-link|<TextLink href=\{`\/groups\/\$\{group\.id\}\/members`\}>|<TextLink href="\/groups">/);
    assert.doesNotMatch(page, /TextLink/);
  });
  it("keeps the Organization-label section and the onboarding entry or notice", () => {
    assert.match(page, /<GroupLabelsSection /);
    assert.match(page, /Resume onboarding/);
    assert.match(page, /data-testid="onboarding-not-administered"/);
  });
  it("shows the confirmed completion as the success note", () => {
    assert.match(page, /message === STATUS\.completed \? <StatusMessage message=\{message\} tone="ok" className="mt-8 mb-8" \/>/);
  });
});

describe("OS005 polish: Business Profile onboarding", () => {
  const page = read("app/groups/[id]/onboarding/page.tsx");
  const firstUse = page.slice(page.indexOf("\n  const page = await listPage();"));
  it("renders the choices as the segmented control with one panel shown at a time", () => {
    assert.match(firstUse, /<div className=\{`group\/ob \$\{column\}`\}>/);
    assert.match(firstUse, /<ul className=\{SEG\}>/);
    assert.match(firstUse, /className=\{`\$\{SEG_ITEM\} \$\{itemTone\[c\.href\]\}`\}/);
    // The selected segment's state text follows the same selector (no server-only aria-current).
    assert.match(firstUse, /<span className=\{itemState\[c\.href\]\} data-testid="onboarding-choice-state">\s*\{" \(selected\)"\}\s*<\/span>/);
    assert.match(page, /existingState: "sr-only group-has-\[#new-profile:target\]\/ob:hidden"/);
    assert.match(page, /newState: "sr-only hidden group-has-\[#new-profile:target\]\/ob:inline"/);
    assert.match(page, /existingState: "sr-only hidden group-has-\[#existing-profile:target\]\/ob:inline"/);
    assert.match(page, /newState: "sr-only group-has-\[#existing-profile:target\]\/ob:hidden"/);
    assert.doesNotMatch(page, /aria-current=/);
    assert.match(firstUse, /const panels = profiles\.length > 0 && refusal === undefined \? PANELS\.existing : PANELS\.new;/);
    assert.match(firstUse, /<section id="existing-profile" aria-labelledby="existing-profile-title" className=\{existingSection\}>/);
    assert.match(firstUse, /<section id="new-profile" aria-labelledby="new-profile-title" className=\{newSection\}>/);
  });
  it("draws Skip as the outlined pill beside each panel's primary action, still a plain link to the Workspace", () => {
    assert.match(firstUse, /const skip = \(\s*<ButtonLink href=\{`\/groups\/\$\{group\.id\}`\} variant="outline" className=\{PILL\} data-testid="onboarding-skip">\s*Skip\s*<\/ButtonLink>/);
    assert.match(firstUse, /<div className=\{ACTIONS\} data-testid="onboarding-actions">\s*<PendingSubmit label="Attach selected"[^>]*\/>\s*\{skip\}\s*<\/div>/);
    assert.match(firstUse, /<div className=\{ACTIONS\} data-testid="onboarding-actions">\s*<PendingSubmit label="Create and attach"[^>]*\/>\s*\{skip\}\s*<\/div>/);
    // The existing panel without a form still offers Skip; no singleton Skip row follows the panels.
    assert.match(firstUse, /<div className=\{ACTIONS\} data-testid="onboarding-actions">\s*\{skip\}\s*<\/div>/);
    assert.doesNotMatch(firstUse, /<div data-testid="onboarding-skip">/);
  });
});
