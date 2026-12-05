import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { MEMBERS_SUBTITLE, membersView } from "@/components/membership/members-view";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { isId } from "@/lib/membership-client";
import { getGroup } from "@/lib/onboarding-client";
import { settingsBack } from "@/lib/settings-model";

// G019 (Plan r1 §1.6): the Group members page, the Organization page's twin for one Group. The Group's name comes from
// core's Group read; after the caller leaves, that read is refused and the closed "left" status is shown instead.
// Unknown and foreign ids are the fixed 404. Server-rendered and never cached. G060 (Plan r0 §1.6; r1 C7): the same
// read supplies core's self_role, can_manage and management_source hints, which choose the view (members-view.tsx).
// OS005 L4i (Plan r5 §5.1, §5.3): a Settings-level page. It draws the shared settings-level page bar (a round Back to
// Settings › Workspace › Members for this path Workspace, assembled from closed parts by settingsBack, and the one-line
// "Members" title) above the members view, which carries the §5.3 subtitle. Every read, hint, form action, paging link
// and route below is unchanged.
export const dynamic = "force-dynamic";

export default async function GroupMembersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  const r = await onboardingRequest({ config: runtimeConfig(), area: "groups", kicker: "Group members", nav: [{ href: "#members", label: "Members" }] });
  if (!r.ready) return r.page;
  const search = await searchParams;
  const g = await getGroup(r.lookup(), r.credential, r.origin, id);
  if (!g.ok && param(search.status) !== "left") return r.refused(g.error);
  // The path id is a validated identifier (isId); settingsBack re-validates it as the Workspace hint. Identity only.
  const bar = <PageHeader level="settings" title="Members" back={{ href: settingsBack({ workspace: id, pane: "workspace-members" }) as `/${string}`, label: "Back to Settings" }} desktop />;
  // OS005 R2 F2: in the Workspace frame the shell draws this bar in place of its standard phone header (and, with
  // desktopBar, from 1024px inside the content column); the legacy frame keeps the in-content bar.
  const workspace = r.mode === "workspace";
  const head: WorkspacePageHead = { title: "Members", back: { href: settingsBack({ workspace: id, pane: "workspace-members" }) as `/${string}`, label: "Back to Settings" }, level: "settings", desktopBar: true };
  const frame = (children: ReactNode) =>
    r.frame(
      <>
        {workspace ? null : bar}
        {children}
      </>,
      // OS005: the core-confirmed Workspace (the shell re-reads it) selects the Workspace rail and launcher.
      g.ok ? { groupId: g.value.id } : undefined,
      undefined,
      undefined,
      workspace ? head : undefined,
    );
  return membersView({
    r: { ...r, frame },
    scope: { kind: "group", groupId: id },
    title: g.ok ? `Members of ${g.value.name}` : "Group members",
    where: "this Group",
    path: `/groups/${id}/members`,
    search,
    subtitle: MEMBERS_SUBTITLE,
    // OS005-J (owner): no body link back to the Workspace page; the shared Back to Settings bar returns from this Settings page.
    // When the Workspace cannot be read (or after leaving) the body keeps its All Groups recovery link.
    back: g.ok ? undefined : <TextLink href="/groups">All Groups</TextLink>,
    authority: g.ok
      ? {
          selfRole: g.value.selfRole,
          canManage: g.value.canManage,
          managementSource: g.value.managementSource,
          // OS009 (Plan r3 §4.1): core's invite hints choose the picker and the address section (members-view.tsx).
          canInviteOrganizationMembers: g.value.canInviteOrganizationMembers,
          canInviteByAddress: g.value.canInviteByAddress,
        }
      : undefined,
  });
}
