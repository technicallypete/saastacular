// The pure No-Workspace decision and its authored copy. Pure: no JSX, no server import, no side effect. The inputs are
// facts the Workspace shell already read for this request (lib/shell-data.ts workspacePicker and organizationAdmin,
// React-cached per request) and the shell-mode rule (components/layout/shell-context.ts shellMode); nothing here reads,
// grants or widens anything, and every link target asks core again.
//
// Zero-Workspace proof is exactly a successful complete first page of the existing authorized Group list:
// { kind: "ok", groups.length === 0, more === false }, for a viewer whose session membership fact is "member" (shellMode
// "workspace"). onboardingRequest().ready (a usable session), a missing selected Workspace, the indicator's signed-in
// state, an unavailable or paged list and a malformed answer are never that proof: each maps to a truthful non-empty
// state instead. Administrator cards follow only organizationAdmin === true (an actual Organization owner/admin
// self-membership read); false, a missing value or anything else hides them (an ordinary member sees heading, lead and
// Create Workspace only).
//
// Visible "Organization" and "Workspace" are authored display copy only: canonical Organization/Group payloads, roles,
// routes and error codes are unchanged.

export type NoGroupPickerInput =
  | Readonly<{ kind: "ok"; groups: readonly Readonly<{ id: string; name: string }>[]; more: boolean }>
  | Readonly<{ kind: "unavailable" }>
  | undefined;

export type NoGroupInput = Readonly<{
  // shellMode(viewer): "workspace" only for a successful session read whose membership fact is exactly "member".
  mode: "workspace" | "legacy" | undefined;
  picker: NoGroupPickerInput;
  // organizationAdmin(): true only for an actual Organization owner/admin.
  admin: boolean | undefined;
}>;

export type NoGroupView =
  // The member's authorized Group list is complete and empty: the No-Workspace body.
  | Readonly<{ kind: "no-group"; admin: boolean }>
  // The member can see at least one Group (or a further page exists): truthful links, never an empty claim.
  | Readonly<{ kind: "workspaces"; groups: readonly Readonly<{ id: string; name: string }>[]; more: boolean }>
  // The list read failed, or its answer is not a recognised shape: a bounded "not available right now" state.
  | Readonly<{ kind: "unavailable" }>
  // Not a member (membership none, session unavailable or refused, absent session): not this body's state at all.
  | Readonly<{ kind: "not-member" }>;

function validGroups(value: unknown): value is readonly Readonly<{ id: string; name: string }>[] {
  return (
    Array.isArray(value) &&
    value.every((g) => typeof g === "object" && g !== null && typeof (g as { id?: unknown }).id === "string" && typeof (g as { name?: unknown }).name === "string")
  );
}

export function noGroupView(input: NoGroupInput): NoGroupView {
  if (input.mode !== "workspace") return { kind: "not-member" };
  const picker: unknown = input.picker;
  if (typeof picker !== "object" || picker === null) return { kind: "unavailable" };
  const p = picker as { kind?: unknown; groups?: unknown; more?: unknown };
  if (p.kind !== "ok" || !validGroups(p.groups) || typeof p.more !== "boolean") return { kind: "unavailable" };
  if (p.groups.length === 0 && p.more === false) return { kind: "no-group", admin: input.admin === true };
  return { kind: "workspaces", groups: p.groups, more: p.more };
}

// Authored copy of the No-Workspace body: no example names or people. organization is the tenant's display name the
// shell already shows (brand label or the configured product name); it is plain text, rendered escaped.
export const NO_GROUP_COPY = {
  kicker: "Getting started",
  headingLead: "Create your first",
  headingAccent: "Workspace",
  lead: "Nothing here yet. Create a Workspace, then bring in the people who will work in it.",
  create: {
    title: "Create Workspace",
    description: "A shared space for the people who work together.",
  },
  members: {
    title: (organization: string) => `Invite members to ${organization}`,
    // The phone's shorter title, same destination and accessible meaning.
    shortTitle: "Invite members",
    description: "They see a Workspace once they join it.",
  },
  settings: {
    title: "Organization settings",
    description: "Branding, members and Workspaces.",
  },
  adminBadge: "Admin",
  // The one shared admin footnote, a fixed literal with no Organization name (entry-copy.ts reuses it).
  footnote: "As an admin, you can manage this Organization. You'll see Workspace work only once you hold a role in one.",
  // The fixed role guidance for a proven ordinary Organization member (never for an unknown role).
  memberFootnote: "You'll see Workspace work only once you hold a role in one.",
} as const;

// The existing destinations: links only, every target page asks core again.
export const NO_GROUP_LINKS = {
  create: "/groups/new",
  members: "/organization/members",
  settings: "/organization/branding",
} as const;
