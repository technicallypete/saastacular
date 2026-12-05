// Unit tests for the Workspace shell's navigation rules (OS005 Plan r5 §10.2 N4; components/layout/workspace-nav.ts),
// stack-free: the Workspace id check, the rail destinations (Home only), the Members link eligibility kept off the rail,
// the active and selected destination of a pathname, and avatar initials. The module has no import, so it loads directly.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { isWorkspaceId, workspaceDestinations, workspaceMembersHref, activeDestination, selectedDestination, initials } = await import(
  "../../components/layout/workspace-nav.ts"
);

const uuid = (n) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const G1 = uuid(10);
const G2 = uuid(11);
const NIL = "00000000-0000-0000-0000-000000000000";

describe("isWorkspaceId", () => {
  it("accepts a lower-case UUID other than the nil id", () => {
    assert.equal(isWorkspaceId(G1), true);
    assert.equal(isWorkspaceId(NIL), false);
    assert.equal(isWorkspaceId(G1.toUpperCase()), false);
    for (const other of ["x", "", undefined, null, 1, [G1], `${G1} `]) assert.equal(isWorkspaceId(other), false, String(other));
  });
});

describe("workspaceDestinations", () => {
  it("a Workspace gets Home only", () => {
    assert.deepEqual(
      workspaceDestinations(G1).map((x) => [x.key, x.href, x.label]),
      [["home", `/groups/${G1}`, "Home"]],
    );
  });
  it("workspaceMembersHref keeps the Members eligibility rule (a Group role or canManage) off the rail", () => {
    assert.equal(workspaceMembersHref(G1, "group_member", false), `/groups/${G1}/members`);
    assert.equal(workspaceMembersHref(G1, null, true), `/groups/${G1}/members`);
    assert.equal(workspaceMembersHref(G1, null, false), null);
    assert.equal(workspaceMembersHref("x", "group_owner", true), null);
    assert.equal(workspaceMembersHref(NIL, "group_owner", true), null);
    assert.ok(!workspaceDestinations(G1).some((x) => x.href.endsWith("/members")));
  });
  it("a malformed or nil Group id yields nothing", () => {
    assert.deepEqual(workspaceDestinations("x"), []);
    assert.deepEqual(workspaceDestinations(NIL), []);
  });
});

describe("activeDestination", () => {
  it("maps the Group route to Home, ignoring a trailing slash, query and fragment", () => {
    assert.equal(activeDestination(`/groups/${G1}`, G1), "home");
    assert.equal(activeDestination(`/groups/${G1}/`, G1), "home");
    assert.equal(activeDestination(`/groups/${G1}?x=1#y`, G1), "home");
  });
  it("another Group, a deeper or unknown route, or a malformed path is null", () => {
    assert.equal(activeDestination(`/groups/${G2}`, G1), null);
    assert.equal(activeDestination(`/groups/${G1}/labels`, G1), null);
    assert.equal(activeDestination(`/groups/${G1}/members`, G1), null);
    assert.equal(activeDestination(`/groups/${G1}/projects/new`, G1), null);
    assert.equal(activeDestination("/organization/members", G1), null);
    assert.equal(activeDestination("/projects/not-an-id", G1), null);
    assert.equal(activeDestination(`/groups/${G1}`, "x"), null);
  });
  it("one selected rail item: Home selects Home; the Group Members page (no rail item) and a page with no shown destination select none", () => {
    const all = workspaceDestinations(G1).map((x) => x.key);
    assert.equal(selectedDestination(`/groups/${G1}/members`, G1, all), null);
    assert.equal(selectedDestination(`/groups/${G1}`, G1, all), "home");
    // No shown destination for the page (the Groups list, an unknown Group route, a destination the rail does not show).
    assert.equal(selectedDestination("/groups", G1, all), null);
    assert.equal(selectedDestination(`/groups/${G1}/labels`, G1, all), null);
    assert.equal(selectedDestination(`/groups/${G1}/goals`, G1, ["home"]), null);
    assert.equal(selectedDestination(`/groups/${G1}`, G1, []), null);
  });
});

describe("initials", () => {
  it("at most two upper-case letters, ? without a name", () => {
    assert.equal(initials("Dana Ruiz"), "DR");
    assert.equal(initials("  dana  "), "D");
    assert.equal(initials("Ana María de la Cruz"), "AC");
    assert.equal(initials(null), "?");
    assert.equal(initials(""), "?");
  });
});
