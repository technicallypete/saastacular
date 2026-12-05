// The pure No-Workspace decision of lib/no-group-model.ts. The body is the member's state only when the existing
// authorized Group list is complete and empty; every other input maps to a truthful non-empty state. Administrator cards
// follow organizationAdmin === true only. This file covers the branches a fixture cannot cheaply reach (no render, no
// network).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { noGroupView, NO_GROUP_COPY, NO_GROUP_LINKS } = await import("../../lib/no-group-model.ts");

const EMPTY = { kind: "ok", groups: [], more: false };
const ONE = { kind: "ok", groups: [{ id: "00000000-0000-4000-8000-000000000001", name: "Research" }], more: false };
const PAGED_EMPTY = { kind: "ok", groups: [], more: true };

describe("noGroupView: the member-empty-complete rule", () => {
  it("member, complete empty list: the No-Group body (admin from organizationAdmin only)", () => {
    assert.deepEqual(noGroupView({ mode: "workspace", picker: EMPTY, admin: true }), { kind: "no-group", admin: true });
    assert.deepEqual(noGroupView({ mode: "workspace", picker: EMPTY, admin: false }), { kind: "no-group", admin: false });
  });

  it("admin unknown (undefined) or not exactly true hides the administrator cards", () => {
    assert.deepEqual(noGroupView({ mode: "workspace", picker: EMPTY, admin: undefined }), { kind: "no-group", admin: false });
    for (const admin of ["true", 1, null, {}]) {
      assert.deepEqual(noGroupView({ mode: "workspace", picker: EMPTY, admin }), { kind: "no-group", admin: false }, String(admin));
    }
  });

  it("member with a Group: truthful links, never the empty claim", () => {
    assert.deepEqual(noGroupView({ mode: "workspace", picker: ONE, admin: true }), { kind: "workspaces", groups: ONE.groups, more: false });
  });

  it("member whose first page is empty but a next page exists (more): not complete, so never No-Group", () => {
    assert.deepEqual(noGroupView({ mode: "workspace", picker: PAGED_EMPTY, admin: true }), { kind: "workspaces", groups: [], more: true });
    const paged = { ...ONE, more: true };
    assert.equal(noGroupView({ mode: "workspace", picker: paged, admin: false }).kind, "workspaces");
  });

  it("picker unavailable, absent or malformed: the bounded unavailable state, never No-Group", () => {
    for (const picker of [
      { kind: "unavailable" },
      undefined,
      null,
      "ok",
      { kind: "ok" },
      { kind: "ok", groups: [], more: "false" },
      { kind: "ok", groups: [], more: undefined },
      { kind: "ok", groups: "[]", more: false },
      { kind: "ok", groups: [{ id: 1, name: "x" }], more: false },
      { kind: "ok", groups: [null], more: false },
      { kind: "other", groups: [], more: false },
    ]) {
      assert.deepEqual(noGroupView({ mode: "workspace", picker, admin: true }), { kind: "unavailable" }, JSON.stringify(picker));
    }
  });

  it("nonmember, session unavailable or absent (legacy or missing mode): not this body's state, even with an empty list", () => {
    for (const mode of ["legacy", undefined, "member", "none", ""]) {
      assert.deepEqual(noGroupView({ mode, picker: EMPTY, admin: true }), { kind: "not-member" }, String(mode));
    }
  });

  it("the signed-in indicator (none) or a ready onboarding request is not membership: only mode decides", () => {
    // A caller holding only indicator.kind "none" or onboardingRequest().ready has no "workspace" mode to pass.
    assert.equal(noGroupView({ mode: "legacy", picker: EMPTY, admin: false }).kind, "not-member");
  });

  it("does not mutate or copy-widen its inputs", () => {
    const picker = { kind: "ok", groups: [{ id: "a", name: "A" }], more: false };
    const frozen = JSON.stringify(picker);
    const view = noGroupView({ mode: "workspace", picker, admin: false });
    assert.equal(JSON.stringify(picker), frozen);
    assert.equal(view.kind === "workspaces" && view.groups, picker.groups);
  });
});

describe("NO_GROUP_COPY and NO_GROUP_LINKS", () => {
  it("links only the existing destinations", () => {
    assert.deepEqual({ ...NO_GROUP_LINKS }, { create: "/groups/new", members: "/organization/members", settings: "/organization/branding" });
  });

  it("names the Organization as plain text in the members title; the short title and the fixed footnotes omit it", () => {
    assert.equal(NO_GROUP_COPY.members.title("Org <A>"), "Invite members to Org <A>");
    assert.equal(NO_GROUP_COPY.members.shortTitle, "Invite members");
    assert.equal(NO_GROUP_COPY.footnote, "As an admin, you can manage this Organization. You'll see Workspace work only once you hold a role in one.");
    assert.equal(NO_GROUP_COPY.memberFootnote, "You'll see Workspace work only once you hold a role in one.");
    for (const fixed of [NO_GROUP_COPY.members.shortTitle, NO_GROUP_COPY.footnote, NO_GROUP_COPY.memberFootnote]) {
      assert.equal(fixed.includes("Org <A>"), false, fixed);
    }
  });

  it("carries no mock data or over-promise", () => {
    const text = JSON.stringify(NO_GROUP_COPY) + NO_GROUP_COPY.members.title("X") + NO_GROUP_COPY.footnote;
    for (const banned of ["Acme", "Dana", "Ruiz", "billing", "domain", "approve", "email", "free"]) {
      assert.equal(text.toLowerCase().includes(banned.toLowerCase()), false, banned);
    }
    assert.equal(`${NO_GROUP_COPY.headingLead} ${NO_GROUP_COPY.headingAccent}`, "Create your first Workspace");
  });
});
