// OS005 (Plan r5 §3.1): the pure rules of the Workspace shell's navigation. Pure: no JSX, no DOM, no server import and
// no side effect. Every link is navigation, never authority: each target page asks core. Labels are the accepted fixed
// UX aliases (Workspace = Group). The Group Members route is membership administration, labelled "Members"; it is not a
// rail destination (see workspaceMembersHref below).

export type GroupRoleFact = "group_owner" | "group_admin" | "group_member" | null;

export type WorkspaceDestinationKey = "home";

export type WorkspaceDestination = Readonly<{ key: WorkspaceDestinationKey; href: `/${string}`; label: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NIL = "00000000-0000-0000-0000-000000000000";

export function isWorkspaceId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value) && value !== NIL;
}

// The rail's destinations for a selected Workspace (Plan r5): Home only. Home is always shown (the Group page is
// readable metadata for Organization staff too). No Members item (see workspaceMembersHref below). A malformed id has
// no destination.
export function workspaceDestinations(groupId: string): WorkspaceDestination[] {
  if (!isWorkspaceId(groupId)) return [];
  const base = `/groups/${groupId}` as const;
  return [{ key: "home", href: base, label: "Home" }];
}

// Members is not a rail destination; it is reached from Settings and the Group page. The eligibility rule is a Group
// role or the members-administration fact canManage, for callers that link the Group Members route. A malformed id has
// no href.
export function workspaceMembersHref(groupId: string, selfRole: GroupRoleFact, canManage: boolean): `/${string}` | null {
  if (!isWorkspaceId(groupId)) return null;
  return selfRole !== null || canManage === true ? `/groups/${groupId}/members` : null;
}

// The destination the current pathname belongs to within this Workspace, or null (marked aria-current="page" in the
// rail). /groups/{id} is Home. Another Group's path, a deeper path, a malformed path or an unknown route is null.
export function activeDestination(pathname: string, groupId: string): WorkspaceDestinationKey | null {
  if (typeof pathname !== "string" || !isWorkspaceId(groupId)) return null;
  const parts = pathname.split("?")[0].split("#")[0].split("/").filter((p) => p.length > 0);
  return parts.length === 2 && parts[0] === "groups" && parts[1] === groupId ? "home" : null;
}

// The rail marks exactly one item as the current page. The selected destination is the active destination of the
// pathname when the rail actually shows it (the most specific match), else null.
export function selectedDestination(
  pathname: string,
  groupId: string,
  shown: readonly WorkspaceDestinationKey[],
): WorkspaceDestinationKey | null {
  const active = activeDestination(pathname, groupId);
  return active !== null && shown.includes(active) ? active : null;
}

// The avatar letters of a display name (at most two, upper case); "?" when there is none.
export function initials(displayName: string | null | undefined): string {
  if (typeof displayName !== "string") return "?";
  const words = displayName.trim().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return "?";
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}
