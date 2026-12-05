// Unit tests for the pure layout rules (OS005 Plan r5 §10.2 N4; components/layout/layout-state.ts), stack-free: the panel
// scopeKey (account | Workspace | exact subject), the closed/aside/sheet attributes of the one mounted panel, the focus
// wrap of the phone sheet, the read-state presentation set, the panel tablist rules, the opener active state, the
// no-Workspace rail rules and the sample badge. The module has no import, so it loads directly.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const {
  PANEL_DESKTOP_QUERY,
  panelScopeKey,
  panelAttributes,
  wrapFocusIndex,
  readStatePresentation,
  PANEL_TABS,
  PANEL_TAB_LABELS,
  visiblePanelTabs,
  resolvePanelTab,
  rovingTabIndex,
  panelOpenerActive,
  offersWorkspaceListLink,
  railShowsSearch,
  railPickerState,
  RAIL_PICKER_COPY,
  sampleBadge,
} = await import("../../components/layout/layout-state.ts");

const USER = "00000000-0000-4000-8000-0000000000f2";
const GROUP = "00000000-0000-4000-8000-0000000000a2";

describe("panel scopeKey", () => {
  it("joins account, Workspace and exact subject", () => {
    assert.equal(panelScopeKey(USER, GROUP, "plan:d1:r2"), `${USER}|${GROUP}|plan:d1:r2`);
  });
  it("marks a missing Workspace explicitly", () => {
    assert.equal(panelScopeKey(USER, undefined, "x"), `${USER}|-|x`);
  });
  it("differs when any of the three parts differs", () => {
    const base = panelScopeKey(USER, GROUP, "plan:d1:r2");
    assert.notEqual(panelScopeKey("00000000-0000-4000-8000-0000000000f3", GROUP, "plan:d1:r2"), base);
    assert.notEqual(panelScopeKey(USER, "00000000-0000-4000-8000-0000000000a3", "plan:d1:r2"), base);
    assert.notEqual(panelScopeKey(USER, GROUP, "plan:d1:r3"), base);
    assert.notEqual(panelScopeKey(USER, undefined, "plan:d1:r2"), base);
  });
  it("refuses empty or separator-bearing ids and an empty subject", () => {
    assert.throws(() => panelScopeKey("", GROUP, "x"));
    assert.throws(() => panelScopeKey("a|b", GROUP, "x"));
    assert.throws(() => panelScopeKey(USER, "", "x"));
    assert.throws(() => panelScopeKey(USER, "g|h", "x"));
    assert.throws(() => panelScopeKey(USER, GROUP, ""));
  });
});

describe("panel attributes", () => {
  it("uses the shell's desktop breakpoint", () => {
    assert.equal(PANEL_DESKTOP_QUERY, "(min-width: 64rem)");
  });
  it("is hidden and inert when closed at either width", () => {
    for (const p of ["aside", "sheet"]) {
      const a = panelAttributes(false, p);
      assert.equal(a.hidden, true);
      assert.equal(a.inert, true);
      assert.equal(a.modal, false);
    }
  });
  it("is a nonmodal complementary pane when open on desktop", () => {
    assert.deepEqual(panelAttributes(true, "aside"), { hidden: false, inert: false, role: "complementary", modal: false });
  });
  it("is a modal dialog when open on a phone", () => {
    assert.deepEqual(panelAttributes(true, "sheet"), { hidden: false, inert: false, role: "dialog", modal: true });
  });
});

describe("sheet focus wrap", () => {
  it("wraps Tab from the last item to the first and leaves inner moves to the browser", () => {
    assert.equal(wrapFocusIndex(2, 3, false), 0);
    assert.equal(wrapFocusIndex(0, 3, false), null);
    assert.equal(wrapFocusIndex(1, 3, false), null);
    assert.equal(wrapFocusIndex(-1, 3, false), null);
  });
  it("wraps Shift+Tab from the first item or the sheet itself to the last", () => {
    assert.equal(wrapFocusIndex(0, 3, true), 2);
    assert.equal(wrapFocusIndex(-1, 3, true), 2);
    assert.equal(wrapFocusIndex(2, 3, true), null);
  });
  it("has nothing to wrap to without items", () => {
    assert.equal(wrapFocusIndex(-1, 0, false), null);
    assert.equal(wrapFocusIndex(-1, 0, true), null);
  });
});

describe("read-state presentation", () => {
  it("shows content only for current and partial", () => {
    const content = ["loading", "empty", "partial", "unavailable", "restricted", "current"].filter((k) => readStatePresentation(k).content);
    assert.deepEqual(content, ["partial", "current"]);
  });
  it("shows a notice for every state but current", () => {
    assert.equal(readStatePresentation("current").notice, false);
    for (const k of ["loading", "empty", "partial", "unavailable", "restricted"]) assert.equal(readStatePresentation(k).notice, true);
  });
  it("is busy only while loading", () => {
    for (const k of ["empty", "partial", "unavailable", "restricted", "current"]) assert.equal(readStatePresentation(k).busy, false);
    assert.equal(readStatePresentation("loading").busy, true);
  });
});

describe("panel tabs", () => {
  it("keeps the drawn order", () => {
    assert.deepEqual([...PANEL_TABS], ["details", "links", "activity", "discussion"]);
  });
  it("labels every tab with its fixed name", () => {
    assert.deepEqual(PANEL_TAB_LABELS, { details: "Details", links: "Links", activity: "Activity", discussion: "Discussion" });
  });
  it("hides a tab whose content the host did not supply", () => {
    assert.deepEqual(visiblePanelTabs({ details: true, links: false, discussion: true }), ["details", "discussion"]);
    assert.deepEqual(visiblePanelTabs({ discussion: true, details: true }), ["details", "discussion"]);
    assert.deepEqual(visiblePanelTabs({}), []);
  });
  it("selects the requested tab only when rendered, otherwise the first rendered tab", () => {
    assert.equal(resolvePanelTab("discussion", ["details", "discussion"]), "discussion");
    assert.equal(resolvePanelTab("links", ["details", "discussion"]), "details");
    assert.equal(resolvePanelTab(undefined, ["activity", "discussion"]), "activity");
    assert.equal(resolvePanelTab("details", []), undefined);
  });
  it("moves roving focus with arrows (wrapping), Home and End", () => {
    assert.equal(rovingTabIndex(0, 4, "ArrowRight"), 1);
    assert.equal(rovingTabIndex(3, 4, "ArrowRight"), 0);
    assert.equal(rovingTabIndex(0, 4, "ArrowLeft"), 3);
    assert.equal(rovingTabIndex(2, 4, "ArrowLeft"), 1);
    assert.equal(rovingTabIndex(2, 4, "Home"), 0);
    assert.equal(rovingTabIndex(1, 4, "End"), 3);
    assert.equal(rovingTabIndex(1, 4, "Enter"), null);
    assert.equal(rovingTabIndex(0, 0, "ArrowRight"), null);
  });
});

describe("panel opener active state", () => {
  const ALL = ["details", "links", "activity", "discussion"];
  it("is active only for an open panel on the opener's own resolved tab", () => {
    // The panel trigger (no tab of its own) owns Details; the Discussion opener owns Discussion.
    assert.equal(panelOpenerActive(true, undefined, "details", ALL), true);
    assert.equal(panelOpenerActive(true, "discussion", "details", ALL), false);
    assert.equal(panelOpenerActive(true, "discussion", "discussion", ALL), true);
    assert.equal(panelOpenerActive(true, undefined, "discussion", ALL), false);
    // A first open with no tab chosen yet shows the first rendered tab.
    assert.equal(panelOpenerActive(true, undefined, undefined, ALL), true);
    assert.equal(panelOpenerActive(true, "discussion", undefined, ALL), false);
  });
  it("follows a tab switch from inside the panel and clears for Links and Activity", () => {
    for (const t of ["links", "activity"]) {
      assert.equal(panelOpenerActive(true, undefined, t, ALL), false);
      assert.equal(panelOpenerActive(true, "discussion", t, ALL), false);
    }
  });
  it("is never active while the panel is closed", () => {
    for (const t of [undefined, ...ALL]) {
      assert.equal(panelOpenerActive(false, undefined, t, ALL), false);
      assert.equal(panelOpenerActive(false, "discussion", t, ALL), false);
    }
  });
  it("names the one shown tab on a single-tab host and nothing without a rendered tab", () => {
    assert.equal(panelOpenerActive(true, "discussion", "discussion", ["details"]), true);
    assert.equal(panelOpenerActive(true, undefined, undefined, ["details"]), true);
    assert.equal(panelOpenerActive(true, "discussion", "discussion", []), false);
    assert.equal(panelOpenerActive(true, undefined, undefined, []), false);
  });
});

describe("no-Workspace rail", () => {
  it("offers the compact no-JS Workspace list link only when the picker lists a Workspace", () => {
    assert.equal(offersWorkspaceListLink({ kind: "ok", groups: [{ id: "g1", name: "Harbor Labs" }] }), true);
    assert.equal(offersWorkspaceListLink({ kind: "ok", groups: [] }), false);
    assert.equal(offersWorkspaceListLink({ kind: "unavailable" }), false);
  });
  it("shows Search this Workspace only with a selected Workspace", () => {
    assert.equal(railShowsSearch("selected"), true);
    assert.equal(railShowsSearch("none"), false);
    assert.equal(railShowsSearch("unavailable"), false);
  });
});

describe("no-Workspace rail picker line", () => {
  it("distinguishes unavailable, empty and populated pickers", () => {
    assert.equal(railPickerState({ kind: "unavailable" }), "unavailable");
    assert.equal(railPickerState({ kind: "ok", groups: [] }), "empty");
    assert.equal(railPickerState({ kind: "ok", groups: [{ id: "g1" }] }), "some");
  });
  it("never gives the unavailable and empty states the same copy, and unavailable claims no picker contents", () => {
    assert.notEqual(RAIL_PICKER_COPY.unavailable, RAIL_PICKER_COPY.empty);
    assert.equal(RAIL_PICKER_COPY.unavailable, "Workspaces unavailable right now.");
    assert.doesNotMatch(RAIL_PICKER_COPY.unavailable, /picker/);
    assert.equal(RAIL_PICKER_COPY.empty, "You are not in a Workspace yet. Workspaces you join appear in the picker below.");
  });
  it("gives a populated picker only the picker hint", () => {
    assert.equal(RAIL_PICKER_COPY.some, "Workspaces you join appear in the picker below.");
    assert.deepEqual(Object.keys(RAIL_PICKER_COPY).sort(), ["empty", "some", "unavailable"]);
  });
});

describe("Discussion trigger sample badge", () => {
  it("renders only for a supplied sample count, never a default", () => {
    assert.equal(sampleBadge(undefined), null);
    assert.equal(sampleBadge(3), "3");
    assert.equal(sampleBadge(0), "0");
  });
  it("rejects values that are not a non-negative integer", () => {
    assert.equal(sampleBadge(-1), null);
    assert.equal(sampleBadge(1.5), null);
    assert.equal(sampleBadge(Number.NaN), null);
  });
});
