import { StatusMessage } from "@/components/account/status-message";
import { ButtonLink } from "@/components/controls/button-link";
import { PolicyForm } from "@/components/enrollment/policy-form";
import { RequestList } from "@/components/enrollment/request-list";
import { PageHeading } from "@/components/layout/page-heading";
import { PAGE_PLAIN_COLUMN, TITLE_BLOCK_END } from "@/components/layout/surfaces";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { D31_H2, D31_HINT, D31_LINK, D31_NOTE, D31_PILL } from "@/components/settings/draft-face";
import { SettingsBackLink } from "@/components/settings/settings-back-link";
import { runtimeConfig } from "@/lib/config";
import { getPolicy, isId, listRequests, MANAGE_NOTICES } from "@/lib/enrollment-client";
import { ROLES, selfMembership } from "@/lib/membership-client";
import { readNav } from "@/lib/settings-model";

// G058 (Plan r3 §1.5–§1.6; selected-design addendum §A.5): the workspace's enrollment page. Every member reads the mode
// (organization.read); the owner changes it (the form is a hint: core decides organization.manage_policy);
// administrators see one page of access requests with Approve/Deny and Revoke on approvals (organization.manage_members;
// a member without it sees no list). Tenant hosts only; server-rendered and never cached.
export const dynamic = "force-dynamic";

// A Settings page on the shared plain column with an 18px rhythm: the Back link, the quiet breadcrumb line, the
// application-scale title, the explainer, the toned notice, the policy card, the "Access requests" title over the
// hairline request list, then a secondary button to the Members page. Same forms, ids, test ids, actions and routes.
const PAGE = `flex flex-col gap-[18px] ${PAGE_PLAIN_COLUMN.form}`;

export default async function OrganizationEnrollmentPage({ searchParams }: { searchParams: SearchParams }) {
  const search = await searchParams;
  // The Settings return hint, validated once; it only chooses the Back link's closed destination, never authority.
  const nav = readNav(search, ["organization-workspaces"], "organization-workspaces");
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Enrollment", nav: [{ href: "#enrollment", label: "Enrollment" }] });
  if (!r.ready) return r.page;
  const status = param(search.status);
  const after = param(search.after);
  const policy = await getPolicy(r.lookup(), r.credential, r.origin);
  if (!policy.ok) {
    const e = policy.error;
    return r.refused(e === "not_available" || e === "forbidden" || e === "unauthenticated" || e === "not_found" ? e : "onboarding_unavailable");
  }
  const self = await selfMembership(r.lookup(), r.credential, r.origin, { kind: "organization" });
  const owner = self.ok && self.value.role === ROLES.organization.owner;
  const manager = self.ok && self.value.canManage;
  const requests = manager ? await listRequests(r.lookup(), r.credential, r.origin, isId(after) ? { after } : {}) : undefined;
  const notice = status !== undefined && Object.hasOwn(MANAGE_NOTICES, status) ? MANAGE_NOTICES[status] : undefined;
  return r.frame(
    <section id="enrollment" aria-labelledby="enrollment-title" className={PAGE}>
      <div className="flex">
        <SettingsBackLink nav={nav} />
      </div>
      <p className={`${D31_HINT} -mt-2`} data-testid="enrollment-breadcrumb">
        Settings › Organization › Workspaces › Enrollment
      </p>
      <PageHeading level={1} scale="app" id="enrollment-title" className={`mx-0 mt-0 ${TITLE_BLOCK_END}`}>
        Enrollment
      </PageHeading>
      <div className={`${D31_NOTE} flex flex-col gap-1.5 text-sm`} data-testid="enrollment-explainer">
        <p className="m-0">Enrollment decides how new people join this Organization. It applies to the whole Organization, not to one Workspace.</p>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
          <li data-testid="enrollment-explainer-open">Open: a signed-in person joins immediately.</li>
          <li>Request access: a person asks to join and an administrator approves or denies the request.</li>
          <li>Invite only: people join only through an invitation.</li>
        </ul>
      </div>
      {notice === undefined ? null : <StatusMessage message={notice} tone="ok" />}
      <PolicyForm policy={policy.value} canChange={owner} csrfToken={r.csrfToken} />
      {requests === undefined ? null : (
        <div className="flex min-w-0 flex-col gap-3.5">
          <h2 className={D31_H2}>Access requests</h2>
          {requests.ok ? (
            <>
              <RequestList requests={requests.value.requests} csrfToken={r.csrfToken} />
              {requests.value.next === null ? null : (
                <p className="m-0 text-xs">
                  <a href={`/organization/enrollment?after=${requests.value.next}`} className={D31_LINK}>
                    Next page
                  </a>
                </p>
              )}
            </>
          ) : (
            <StatusMessage message="The access requests cannot be shown right now." tone="bad" />
          )}
        </div>
      )}
      <div className="flex">
        <ButtonLink href="/organization/members" variant="outline" className={D31_PILL}>
          View all members
        </ButtonLink>
      </div>
    </section>,
  );
}
