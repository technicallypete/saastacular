import { tenantRequest } from "@/components/branding/tenant-frame";
import { onboardingRequest, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { RoleSummary, ViewingAs } from "@/components/settings/role-summary";
import { SettingsView, settingsSectionUnavailable } from "@/components/settings/settings-view";
import { runtimeConfig } from "@/lib/config";
import { ROLE_LABELS, ROLES, selfMembership } from "@/lib/membership-client";
import {
  organizationRoleOf,
  selectedSection,
  settingsHref,
  settingsSections,
  workspaceHint,
  type OrganizationRole,
  type SettingsFacts,
  type SettingsWorkspace,
} from "@/lib/settings-model";
import { resolveWorkspace } from "@/lib/shell-data";

// Plan r5 §3.4 and §4.2 (copied): the Settings hub, one tenant page route. Every listed section comes from the closed
// allowlist in lib/settings-model.ts (settingsSections); nothing outside it is rendered. `workspace` is a Workspace
// identity hint only (workspaceHint): resolved through the Workspace shell's own cached resolver with this request's
// cached tenantRequest().ctx and the frame's credential/origin strings. A refused, malformed, repeated or unavailable
// value shows no Workspace identity and never 404s the hub. `section` is an allowlisted presentation key only. One
// Organization self-membership read (fresh lookup request ID) decides the Organization administration entries; anything
// but a successful read is "unknown". No roster or invitation read happens here. Tenant hosts only (the frame);
// server-rendered and never cached.
export const dynamic = "force-dynamic";

// The Organization "Viewing as" label, from the organizationRole fact alone (no further read); "unknown" claims no role.
const ORGANIZATION_ROLE_LABELS: Readonly<Record<OrganizationRole, string | null>> = {
  owner: ROLE_LABELS[ROLES.organization.owner],
  admin: ROLE_LABELS[ROLES.organization.admin],
  member: ROLE_LABELS[ROLES.organization.member],
  unknown: null,
};

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Settings", nav: [] });
  if (!r.ready) return r.page;
  const params = await searchParams;
  const req = await tenantRequest();
  // Adapted: the source frame reports its own shell mode; the target frame does not, so the mode is the model's own
  // definition of it ("workspace": a proven member of the host Organization; anything else "legacy"), from the one
  // Organization self-membership read. Fail closed: a failed or unrecognised read is "unknown" and "legacy".
  const self = await selfMembership(r.lookup(), r.credential, r.origin, { kind: "organization" });
  const organizationRole = organizationRoleOf(self, ROLES.organization);
  const mode: SettingsFacts["mode"] = organizationRole === "unknown" ? "legacy" : "workspace";
  let workspace: SettingsWorkspace = { kind: "none" };
  let workspaceName: string | undefined;
  // The Organization kicker names the tenant's public brand label this request's cached tenantRequest() already holds
  // (the same label the rail's wordmark shows); none is shown without one.
  let organizationName: string | undefined;
  if (mode === "workspace") {
    const label = req.tenant?.label;
    if (typeof label === "string" && label.trim() !== "") organizationName = label;
    // Every displayed name, role and authority fact comes only from a successful resolution.
    const resolution = await resolveWorkspace(req.ctx, r.credential, r.origin, workspaceHint(params.workspace));
    if (resolution.kind === "selected") {
      const g = resolution.group;
      workspace = {
        kind: "selected",
        identity: { id: g.id, businessProfileId: g.businessProfileId },
        authority: { selfRole: g.selfRole, canManage: g.canManage === true },
      };
      workspaceName = g.name;
    } else {
      workspace = { kind: resolution.kind };
    }
  }
  const shellHost = mode === "workspace";
  const organizationAdmin = organizationRole === "owner" || organizationRole === "admin";
  const workspaceRole = workspace.kind === "selected" && workspace.authority.selfRole !== null ? ROLE_LABELS[workspace.authority.selfRole] : null;
  const facts: SettingsFacts = { mode, organizationRole, workspace };
  // The §4.2 allowlist, in its order: the Organization group only for a proven Organization owner/admin; a viewer
  // without it sees no notice, the group is simply not listed.
  const groups = settingsSections(facts);
  const groupContext: Partial<Record<"workspace" | "organization", string>> = {
    ...(workspaceName === undefined ? {} : { workspace: workspaceName }),
    ...(organizationName === undefined ? {} : { organization: organizationName }),
  };
  const workspaceId = workspace.kind === "selected" ? workspace.identity.id : undefined;
  const summary =
    workspace.kind === "selected" ? (
      <RoleSummary
        kind="selected"
        name={workspaceName ?? ""}
        roleLabel={workspace.authority.selfRole === null ? null : ROLE_LABELS[workspace.authority.selfRole]}
        canManage={workspace.authority.canManage}
      />
    ) : workspace.kind === "unavailable" ? (
      <RoleSummary kind="unavailable" />
    ) : shellHost ? (
      <RoleSummary kind="none" organizationAdmin={organizationAdmin} />
    ) : undefined;
  // /settings opens the index at every width (no default section). A section value this viewer cannot open (unknown,
  // malformed, repeated, empty or unlisted) shows the same index with the one fixed notice; the value is never echoed.
  const selected = selectedSection(params.section, facts);
  const indexHref = settingsHref(workspaceId);
  return r.frame(
    <SettingsView
      groups={groups}
      selected={selected}
      indexHref={indexHref}
      workspaceSummary={summary}
      viewingAs={<ViewingAs organizationRole={ORGANIZATION_ROLE_LABELS[organizationRole]} workspaceRole={workspaceRole} />}
      groupContext={groupContext}
      sectionUnavailable={settingsSectionUnavailable(params.section, facts)}
      workspace={shellHost}
    />,
    undefined,
    undefined,
    undefined,
    // OS005 R2 F1: an open section's one phone Back is the shell's Settings-level page bar, back to the index (the view
    // draws none and hides the index below 1024px). The legacy frame ignores it; the index view keeps the standard bar.
    selected === undefined ? undefined : { title: "Settings", back: { href: indexHref as `/${string}`, label: "Back to Settings" }, level: "settings" },
  );
}
