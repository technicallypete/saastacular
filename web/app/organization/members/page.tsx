import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { MEMBERS_SUBTITLE, membersView } from "@/components/membership/members-view";
import { onboardingRequest, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { readNav, settingsBack, withNav } from "@/lib/settings-model";

// G019 (Plan r1 §1.6; r2 addendum §7): the Organization members page. Every member sees their own membership card
// (role, Leave, the last-owner notice); administrators also see the members, pending invitations, the Invite form and,
// for an owner, Transfer ownership. Tenant hosts only; server-rendered and never cached.
// OS005 L4i (Plan r5 §5.1, §5.3): a Settings-level page. It draws the shared settings-level page bar (a round Back to the
// Settings section it was opened from, assembled from closed parts by settingsBack, and the one-line "Members" title)
// above the members view, which carries the §5.3 subtitle. The Settings hint is read for that Back link only: every
// read, form action, paging link and route below is unchanged.
export const dynamic = "force-dynamic";

export default async function OrganizationMembersPage({ searchParams }: { searchParams: SearchParams }) {
  const search = await searchParams;
  // Settings › Organization › Members opens this page (the pane is its default, so not serialized); Settings › Membership
  // links it too. Identity only: the Settings page re-resolves the hint.
  const nav = readNav(search, ["organization-members", "membership"], "organization-members");
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Members", nav: [{ href: "#members", label: "Members" }] });
  if (!r.ready) return r.page;
  const bar = <PageHeader level="settings" title="Members" back={{ href: settingsBack(nav) as `/${string}`, label: "Back to Settings" }} desktop />;
  // OS005 R2 F2: in the Workspace frame the shell draws this bar in place of its standard phone header (and, with
  // desktopBar, from 1024px inside the content column); the legacy frame keeps the in-content bar.
  const workspace = r.mode === "workspace";
  const head: WorkspacePageHead = { title: "Members", back: { href: settingsBack(nav) as `/${string}`, label: "Back to Settings" }, level: "settings", desktopBar: true };
  // G058 (Plan r3 §3): one Enrollment link below the members view (core decides what the enrollment page shows).
  const frame = (children: ReactNode) =>
    r.frame(
      <>
        {workspace ? null : bar}
        {children}
        <div className="mx-auto w-full max-w-6xl px-4 py-10">
          <TextLink href="/organization/enrollment" data-testid="members-enrollment-link">
            Enrollment
          </TextLink>
        </div>
      </>,
      undefined,
      undefined,
      undefined,
      workspace ? head : undefined,
    );
  return membersView({
    r: { ...r, frame },
    scope: { kind: "organization" },
    title: "Workspace members",
    where: "this workspace",
    path: "/organization/members",
    search,
    subtitle: MEMBERS_SUBTITLE,
    // OS005 L4m1: the owner's Transfer ownership entry carries the Settings hint (the Transfer page carries it to Back,
    // Cancel and candidate paging), as organization/members/transfer/page.tsx reads it.
    transferHref: withNav("/organization/members/transfer", nav, "organization-members") as `/${string}`,
    // G060 (Plan r0 §1.6): the Group-administration setting, linked for Organization owners and admins only.
    // G020 (Plan r2 §1.5): the Organization's labels, for the same audience.
    staffLinks: (
      <div className="flex flex-wrap gap-x-9 gap-y-3">
        <TextLink href="/organization/group-authority" data-testid="members-group-authority-link">
          Group administration
        </TextLink>
        <TextLink href="/organization/labels" data-testid="members-labels-link">
          Labels
        </TextLink>
      </div>
    ),
  });
}
