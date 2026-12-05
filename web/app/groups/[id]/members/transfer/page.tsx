import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { transferView } from "@/components/membership/transfer-view";
import { onboardingRequest, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { runtimeConfig } from "@/lib/config";
import { isId } from "@/lib/membership-client";
import { getGroup } from "@/lib/onboarding-client";

// G115 (Draft 3 M-Transfer, desktop and phone): the dedicated Group Transfer ownership view (transfer-view.tsx), named
// from core's Group read. Unknown and foreign ids are the fixed 404.
// OS005 L4 (Plan r5 §5.1 Transfer, §5.2): a task-level page. It draws the shared page bar (a round Back to this Group's
// members page and the one-line "Transfer ownership" title) above the view, composed as the members page composes its
// frame. It makes the members page's reads for the transfer entry (the Group read and, for an actual Group role only, the
// caller's own membership, then core's owner candidates for an owner) and posts the unchanged native transfer action to
// the members action route; core decides every read and the POST.
export const dynamic = "force-dynamic";

export default async function GroupTransferPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  const r = await onboardingRequest({ config: runtimeConfig(), area: "groups", kicker: "Group members", nav: [{ href: "#transfer", label: "Transfer ownership" }] });
  if (!r.ready) return r.page;
  const search = await searchParams;
  const g = await getGroup(r.lookup(), r.credential, r.origin, id);
  if (!g.ok) return r.refused(g.error);
  const membersHref: `/${string}` = `/groups/${id}/members`;
  const bar = <PageHeader level="task" title="Transfer ownership" back={{ href: membersHref, label: "Back to Members" }} desktop />;
  // OS005 R2 F2: in the Workspace frame the shell draws this bar in place of its standard phone header (and, with
  // desktopBar, from 1024px inside the content column); the legacy frame keeps the in-content bar.
  const workspace = r.mode === "workspace";
  const head: WorkspacePageHead = { title: "Transfer ownership", back: { href: membersHref, label: "Back to Members" }, level: "task", desktopBar: true };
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
  return transferView({
    r: { ...r, frame },
    scope: { kind: "group", groupId: id },
    membersHref,
    action: `${membersHref}/action`,
    path: `${membersHref}/transfer`,
    scopeName: g.value.name,
    search,
    // G060: no own-membership read without an actual Group role (the members page's same guard).
    nonMember: g.value.selfRole === null,
  });
}
