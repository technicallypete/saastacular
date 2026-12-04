import { StatusMessage } from "@/components/account/status-message";
import { GroupAuthorityCard } from "@/components/enrollment/group-authority-card";
import { PageHeading } from "@/components/layout/page-heading";
import { SETTINGS_PAGE_COLUMN, TITLE_BLOCK_END_14 } from "@/components/layout/surfaces";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { D31_NOTE } from "@/components/settings/draft-face";
import { SettingsBackLink } from "@/components/settings/settings-back-link";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { GROUP_AUTHORITY_STATUS, groupAuthority, ROLES, selfMembership } from "@/lib/membership-client";
import { readNav } from "@/lib/settings-model";

// G060 (Plan r0 §1.6, D-11; Spec R2, R4): the Organization's Group-administration setting. Core's read gives the current
// state and the owner hint; the caller's own Organization role chooses the view: an owner gets the form (core still
// decides the write: organization.manage_policy, owner only), an admin the read-only effective state, anyone else the
// fixed 404 (the page is Organization administration, not member content). Tenant hosts only; server-rendered and never
// cached.
export const dynamic = "force-dynamic";

export default async function GroupAuthorityPage({ searchParams }: { searchParams: SearchParams }) {
  const search = await searchParams;
  // The Settings return hint, validated once; it chooses the Back link's closed destination and the Workspace hint the
  // setting card carries on its form route. Never authority.
  const nav = readNav(search, ["organization-workspaces"], "organization-workspaces");
  const r = await onboardingRequest({
    config: runtimeConfig(),
    area: "members",
    kicker: "Workspace administration",
    nav: [{ href: "#group-authority", label: "Workspace administration" }],
  });
  if (!r.ready) return r.page;
  const [authority, self] = await Promise.all([
    groupAuthority(r.lookup(), r.credential, r.origin),
    selfMembership(r.lookup(), r.credential, r.origin, { kind: "organization" }),
  ]);
  if (!self.ok) return r.refused(asOnboardingError(self.error));
  const owner = self.value.role === ROLES.organization.owner;
  if (!owner && self.value.role !== ROLES.organization.admin) return r.refused("not_found");
  if (!authority.ok) return r.refused(asOnboardingError(authority.error));
  const status = param(search.status);
  const notice = status !== undefined && Object.hasOwn(GROUP_AUTHORITY_STATUS, status) ? GROUP_AUTHORITY_STATUS[status] : undefined;
  // A Settings page on the shared Settings column: the Back link leads, then the application-scale title (no eyebrow),
  // the scope sentence, the closed status notice and the setting card. The card posts to the unchanged owner-only route
  // (/organization/group-authority/action) with the same CSRF field; an admin sees the read-only state.
  return r.frame(
    <section id="group-authority" aria-labelledby="group-authority-title" className={SETTINGS_PAGE_COLUMN}>
      <div className="flex">
        <SettingsBackLink nav={nav} />
      </div>
      <PageHeading level={1} scale="app" id="group-authority-title" className={`m-0 ${TITLE_BLOCK_END_14}`}>
        Workspace administration
      </PageHeading>
      <p className={D31_NOTE}>
        Owners and admins of this Organization can always see every Workspace and its Business Profile. By default only a Workspace&apos;s own
        owners and admins manage it.
      </p>
      <StatusMessage message={notice} />
      <GroupAuthorityCard authority={authority.value} owner={owner} csrfToken={r.csrfToken} nav={nav} />
      <div className="flex flex-wrap items-center gap-x-9 gap-y-3">
        <TextLink href="/organization/members">Members</TextLink>
        <TextLink href="/groups">Workspaces</TextLink>
      </div>
    </section>,
  );
}
