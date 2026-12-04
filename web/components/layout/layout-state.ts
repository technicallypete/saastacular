// The pure rules behind the detail panel and the read-state
// presentation. No import, no JSX, no DOM, no side effect: tests/unit/layout-state.test.mjs loads this module directly.

// The panel's presentation follows one media query: at and above the shell's desktop breakpoint (the rail's lg) the
// panel is a nonmodal complementary pane; below it the same element is a modal sheet.
export const PANEL_DESKTOP_QUERY = "(min-width: 64rem)";

// The rail's picker as far as these rules need it. Create Workspace is one
// neutral outlined row in every state; the rail has no prominent Choose a Workspace row (selection lives in the launcher),
// so no primary-action rule remains here.
export type RailPicker = Readonly<{ kind: "ok"; groups: readonly unknown[] }> | Readonly<{ kind: "unavailable" }>;

// "Search this Workspace" is scoped to a selected Workspace: with none selected (or the Workspace unavailable) there is
// nothing for it to search, so the rail omits it. Settings and the Workspace list stay reachable by navigation.
export function railShowsSearch(kind: "selected" | "none" | "unavailable"): boolean {
  return kind === "selected";
}

// Whether the rail's compact no-JS fallback link to the Workspace list (/groups) is offered: only when the picker already
// lists at least one permitted Workspace. The launcher's popover that normally lists them is JS-only.
export function offersWorkspaceListLink(picker: RailPicker): boolean {
  return picker.kind === "ok" && picker.groups.length > 0;
}

// Codex condition on 2a311444a: an unavailable picker and an empty picker never share copy. The line names only what
// this render knows: unavailable claims no picker contents, empty says so, and a picker with Workspaces needs no line
// beyond the picker hint.
export const RAIL_PICKER_COPY = {
  unavailable: "Workspaces unavailable right now.",
  empty: "You are not in a Workspace yet. Workspaces you join appear in the picker below.",
  some: "Workspaces you join appear in the picker below.",
} as const;
export type RailPickerState = keyof typeof RAIL_PICKER_COPY;
export function railPickerState(picker: RailPicker): RailPickerState {
  if (picker.kind === "unavailable") return "unavailable";
  return picker.groups.length > 0 ? "some" : "empty";
}

export type PanelPresentation = "aside" | "sheet";

// Retention identity (Plan r1 §8): account | Workspace | exact subject. The host computes it on the server from the
// session it read and the subject it renders (for example `plan:<docId>:<revisionId>`); a different key discards the
// panel content's client state. The separator never appears inside an account or Group id.
export function panelScopeKey(userId: string, groupId: string | undefined, subjectKey: string): string {
  if (userId === "" || userId.includes("|")) throw new Error("panelScopeKey: invalid account id");
  if (groupId !== undefined && (groupId === "" || groupId.includes("|"))) throw new Error("panelScopeKey: invalid Workspace id");
  if (subjectKey === "") throw new Error("panelScopeKey: empty subject");
  return `${userId}|${groupId ?? "-"}|${subjectKey}`;
}

// The one panel's tabs, in drawn order (Draft 3.1 S-Panel / S-Discussion). A host supplies content per tab;
// a tab whose content is undefined is not rendered at all (no tab, no tabpanel).
export const PANEL_TABS = ["details", "links", "activity", "discussion"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

export const PANEL_TAB_LABELS: Readonly<Record<PanelTab, string>> = {
  details: "Details",
  links: "Links",
  activity: "Activity",
  discussion: "Discussion",
};

// The host header's two openers of the ONE panel (rendered by DetailPanelTriggers in the host's header): `panel` opens
// the last-used tab (first rendered tab initially); `discussion` opens the Discussion tab of the same panel/sheet.
// D-B5: `discussion.sampleCount` is the labelled SAMPLE badge of a preview (a host literal), rendered only
// when supplied and announced as a sample; never a live count, no default.
export type PanelTriggers = Readonly<{ panel: Readonly<{ label: string }>; discussion?: Readonly<{ label: string; sampleCount?: number }> }>;

// The sample badge text, or null when no sample count is supplied (or it is not a non-negative integer).
export function sampleBadge(sampleCount: number | undefined): string | null {
  if (sampleCount === undefined || !Number.isInteger(sampleCount) || sampleCount < 0) return null;
  return String(sampleCount);
}

// The tabs to render, in drawn order, from which tabs the host supplied.
export function visiblePanelTabs(supplied: Readonly<Partial<Record<PanelTab, boolean>>>): PanelTab[] {
  return PANEL_TABS.filter((tab) => supplied[tab] === true);
}

// The selected tab: the requested one when it is rendered, otherwise the first rendered tab (undefined when none is).
export function resolvePanelTab(requested: PanelTab | undefined, visible: readonly PanelTab[]): PanelTab | undefined {
  if (requested !== undefined && visible.includes(requested)) return requested;
  return visible[0];
}

// Whether a panel opener draws its active (highlighted) state. An opener is active only while
// the panel is open on the opener's own resolved tab: the tab it opens (`openerTab`; the panel trigger without a tab
// owns the first rendered tab, Details where supplied) resolved against the rendered tabs exactly as the panel resolves
// the requested tab. So "Version details" is active only while Details is shown, "Discussions" only while Discussion is
// shown, neither while Links or Activity is shown or the panel is closed, and on a single-tab host every opener names
// the one shown tab. With no rendered tab (no panel mounted yet) nothing is active. aria-expanded is a separate rule.
export function panelOpenerActive(
  open: boolean,
  openerTab: PanelTab | undefined,
  requestedTab: PanelTab | undefined,
  visible: readonly PanelTab[],
): boolean {
  if (!open) return false;
  const own = resolvePanelTab(openerTab, visible);
  return own !== undefined && own === resolvePanelTab(requestedTab, visible);
}

// Roving focus across the tablist (APG tabs, manual activation off: arrows select): the index the key moves to, or
// null when the key is not a tablist navigation key.
export function rovingTabIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return current < 0 || current >= count - 1 ? 0 : current + 1;
    case "ArrowLeft":
      return current <= 0 ? count - 1 : current - 1;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

export type PanelAttributes = Readonly<{
  hidden: boolean;
  inert: boolean;
  role: "complementary" | "dialog";
  modal: boolean;
}>;

// Closed (either presentation): hidden and inert, still mounted. Open: a nonmodal complementary pane on desktop, a modal
// dialog on phone.
export function panelAttributes(open: boolean, presentation: PanelPresentation): PanelAttributes {
  if (!open) return { hidden: true, inert: true, role: "complementary", modal: false };
  if (presentation === "sheet") return { hidden: false, inert: false, role: "dialog", modal: true };
  return { hidden: false, inert: false, role: "complementary", modal: false };
}

// Focus containment inside the open phone sheet: the index to move focus to when Tab (or Shift+Tab) would leave the
// sheet, or null when the browser's own order stays inside it. `current` is -1 when focus is on the sheet itself.
export function wrapFocusIndex(current: number, count: number, backward: boolean): number | null {
  if (count <= 0) return null;
  if (backward) return current <= 0 ? count - 1 : null;
  return current >= count - 1 ? 0 : null;
}

// The read-state presentation set (r0 §3): the host maps its read outcome (ok → current/empty/partial; an unknown
// outcome → unavailable; a refusal the page itself hides → it renders no ReadState at all). A count belongs to the host
// and only from a complete result of the same scope as its label.
export type ReadKind = "loading" | "empty" | "partial" | "unavailable" | "restricted" | "current";

export type ReadPresentation = Readonly<{ notice: boolean; content: boolean; busy: boolean }>;

export function readStatePresentation(kind: ReadKind): ReadPresentation {
  switch (kind) {
    case "loading":
      return { notice: true, content: false, busy: true };
    case "empty":
    case "unavailable":
    case "restricted":
      return { notice: true, content: false, busy: false };
    case "partial":
      return { notice: true, content: true, busy: false };
    case "current":
      return { notice: false, content: true, busy: false };
  }
}
