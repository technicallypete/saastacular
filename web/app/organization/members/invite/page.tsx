import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { PageHeading } from "@/components/layout/page-heading";
import { SETTINGS_PAGE_COLUMN } from "@/components/layout/surfaces";
import { VIEW_BACK } from "@/components/membership/field-styles";
import { OrganizationInviteFields, roleLabelsOf } from "@/components/membership/invitation-form";
import { InvitationBarTitle } from "@/components/membership/invitation-bar-title";
import { InvitationPage } from "@/components/membership/invitation-page";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { Text } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { selfMembership } from "@/lib/membership-client";
import { readNav, withNav } from "@/lib/settings-model";

// OS005 L4j2 (Plan r5 §5.1 Invite rows, §5.2, §5.3): the dedicated Organization Invite view (port of Beginify G115 E08).
// It reads only what the members page already reads for its administrators: the caller's own membership, whose
// can_manage hint gates the view (core still decides the POST). The form posts the unchanged fields to the unchanged
// members action route: without script that answers the direct no-store "Invitation created" page; with script the
// Created view replaces this view in place (no URL change; the one-time link is held in the view's state only, masked,
// and dropped on Done, page exit and history restoration). The Settings hint the members page reads for its Back is
// carried to Back, Cancel and Done here. Tenant hosts only; server-rendered and never cached.
// This repository has no workspace timezone read, so the Created view shows core's expiry instant in UTC (timeZone null).
export const dynamic = "force-dynamic";

const MEMBERS = "/organization/members";
const TITLE = "Invite a member";
// Plan r5 §9.2: the Organization is named "this Organization", never another noun.
const SCOPE_NAME = "this Organization";

export default async function OrganizationInvitePage({ searchParams }: { searchParams: SearchParams }) {
  const search = await searchParams;
  // The members page's Settings hint (Settings › Organization › Members, or Settings › Membership), identity only.
  const nav = readNav(search, ["organization-members", "membership"], "organization-members");
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Members", nav: [{ href: "#invite", label: TITLE }] });
  if (!r.ready) return r.page;
  const self = await selfMembership(r.lookup(), r.credential, r.origin, { kind: "organization" });
  if (!self.ok) return r.refused(asOnboardingError(self.error));
  const membersHref = withNav(MEMBERS, nav, "organization-members") as `/${string}`;
  const backLabel = "Members";
  // Below 1024px the task-level page bar carries the one Back and the view title (the Created view swaps the fixed
  // "Invitation created" in place through InvitationBarTitle); from 1024px the view draws its own Back link.
  const bar = <PageHeader level="task" title={<InvitationBarTitle initial={TITLE} />} back={{ href: membersHref, label: "Back to Members" }} desktop={false} />;
  // OS005 R2 F2: in the Workspace frame the shell draws this bar in place of its standard phone header (and, with
  // desktopBar, from 1024px inside the content column); the legacy frame keeps the in-content bar.
  const workspace = r.mode === "workspace";
  const head: WorkspacePageHead = { title: <InvitationBarTitle initial={TITLE} />, back: { href: membersHref, label: "Back to Members" }, level: "task", desktopBar: false };
  const frame = (body: ReactNode) =>
    r.frame(
      <>
        {workspace ? null : bar}
        <section id="invite" className={SETTINGS_PAGE_COLUMN}>
          {body}
        </section>
      </>,
      undefined,
      undefined,
      undefined,
      workspace ? head : undefined,
    );
  if (!self.value.canManage) {
    return frame(
      <>
        <Link href={membersHref} className={VIEW_BACK} data-testid="invite-back">
          <ChevronLeft aria-hidden="true" className="size-4" />
          {backLabel}
        </Link>
        <PageHeading level={1} scale="app" id="invite-title" className="m-0">
          {TITLE}
        </PageHeading>
        <Text className="mt-6" data-testid="invite-not-administered">
          Only the administrators of {SCOPE_NAME} can invite members.
        </Text>
      </>,
    );
  }
  return frame(
    <InvitationPage
      action={`${MEMBERS}/action`}
      scope="organization"
      membersHref={membersHref}
      backLabel={backLabel}
      scopeName={SCOPE_NAME}
      timeZone={null}
      roleLabels={roleLabelsOf("organization")}
      title={TITLE}
      workspace
    >
      <OrganizationInviteFields csrfToken={r.csrfToken} />
    </InvitationPage>,
  );
}
