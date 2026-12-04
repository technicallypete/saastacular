import "server-only";

import { cache } from "react";

import { organizationFriendlyAddress } from "./friendly-address-client";
import { lookupContext } from "./host";
import { ROLES, selfMembership } from "./membership-client";
import { getGroup, listGroups, type GroupView, type OnboardingError } from "./onboarding-client";
import type { OrganizationRole } from "./settings-model";

export type { OrganizationRole };

// The per-request context type, taken from the existing lookup helper (no direct context-module import here).
type ShellCtx = Parameters<typeof lookupContext>[0];

// OS005 (Plan r5 §3.1, §4.1; lane L2): the Workspace shell's server reads, through the existing clients only (the same
// Group, Group list, Organization self-membership and friendly-address reads the onboarding pages already make). No new
// core contract. Each read carries a fresh lookup request ID and is memoised per request with React cache (ctx is the
// per-request TenantRequest.ctx object). The shell never trusts a label from the page context: it re-reads the Group
// itself. A refusal shows no Workspace identity and substitutes no other Group; an unknown outcome is neutral
// "unavailable". Nothing here grants anything: every target page asks core again.

export type WorkspaceResolution =
  | Readonly<{ kind: "none"; refusedGroupId?: string }>
  | Readonly<{ kind: "selected"; group: GroupView }>
  | Readonly<{ kind: "unavailable" }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REFUSALS: ReadonlySet<OnboardingError> = new Set<OnboardingError>([
  "not_found",
  "forbidden",
  "not_available",
  "unauthenticated",
  "origin_rejected",
]);

// Resolution table: absent or non-UUID id => none without a read; ok => selected; a refusal => none (the requested id
// is returned, identity only); any other outcome => unavailable.
export const resolveWorkspace = cache(
  async (ctx: ShellCtx, credential: string, origin: string, groupId: string | undefined): Promise<WorkspaceResolution> => {
    if (groupId === undefined || !UUID.test(groupId)) return { kind: "none" };
    const g = await getGroup(lookupContext(ctx), credential, origin, groupId);
    if (g.ok) return { kind: "selected", group: g.value };
    if (REFUSALS.has(g.error)) return { kind: "none", refusedGroupId: groupId };
    return { kind: "unavailable" };
  },
);

export const PICKER_LIMIT = 20;

export type WorkspacePicker =
  | Readonly<{ kind: "ok"; groups: readonly Readonly<{ id: string; name: string }>[]; more: boolean }>
  | Readonly<{ kind: "unavailable" }>;

// The picker's permitted Workspaces: the first page of the existing authorized Group list (no counts, no other
// Organization). more: a next page exists (the picker then links the existing /groups list).
export const workspacePicker = cache(async (ctx: ShellCtx, credential: string, origin: string): Promise<WorkspacePicker> => {
  const page = await listGroups(lookupContext(ctx), credential, origin, { limit: PICKER_LIMIT });
  if (!page.ok) return { kind: "unavailable" };
  return { kind: "ok", groups: page.value.groups.map((g) => ({ id: g.id, name: g.name })), more: page.value.next !== null };
});

// The Organization role from one self-membership read, mapped through ROLES.organization. Fail closed: a failed read,
// a missing value or any role string outside the three constants is "unknown". OrganizationRole is the Settings
// model's closed union (type-only import; nothing else is taken from that module).
function roleOf(read: Readonly<{ ok: boolean; role?: unknown }>): OrganizationRole {
  if (read.ok !== true) return "unknown";
  if (read.role === ROLES.organization.owner) return "owner";
  if (read.role === ROLES.organization.admin) return "admin";
  if (read.role === ROLES.organization.member) return "member";
  return "unknown";
}

// The viewer's Organization role from the same Organization self-membership read the Settings page makes, memoised per
// request (one read per render, shared by the no-Workspace rail and the search's Settings rows; no per-search fan-out).
export const organizationRole = cache(async (ctx: ShellCtx, credential: string, origin: string): Promise<OrganizationRole> => {
  const self = await selfMembership(lookupContext(ctx), credential, origin, { kind: "organization" });
  return roleOf(self.ok ? { ok: true, role: self.value.role } : { ok: false });
});

// The picker's Organization address (Plan r5 §3.1 organization-address): core's friendly origin while the
// Organization's friendly address is on and routable (the same read the Domains page makes), memoised per request.
// Fail closed to null: off, ineligible, a refusal or an unknown outcome keeps the picker's own-origin address.
export const friendlyOrigin = cache(async (ctx: ShellCtx, credential: string, origin: string): Promise<string | null> => {
  const r = await organizationFriendlyAddress(lookupContext(ctx), credential, origin);
  return r.ok ? r.value.friendlyOrigin : null;
});

// Actual Organization owner/admin authority: true only for a successful self-membership read whose role is
// ROLES.organization owner or admin. A Group role, canManage, the session member fact, an unknown outcome or a refusal
// is false. Derived from the memoised organizationRole read above.
export const organizationAdmin = cache(async (ctx: ShellCtx, credential: string, origin: string): Promise<boolean> => {
  const role = await organizationRole(ctx, credential, origin);
  return role === "owner" || role === "admin";
});
