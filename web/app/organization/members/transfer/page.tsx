import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { transferView } from "@/components/membership/transfer-view";
import { onboardingRequest, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { runtimeConfig } from "@/lib/config";
import { readNav, withNav } from "@/lib/settings-model";

// G115 (Draft 3 M-Transfer, desktop and phone): the dedicated Organization Transfer ownership view (transfer-view.tsx).
// Tenant hosts only; server-rendered and never cached.
// OS005 L4 (Plan r5 §5.1 Transfer, §5.2): a task-level page. It draws the shared page bar (a round Back to the members
// page and the one-line "Transfer ownership" title) above the view, composed as the members page composes its frame. It
// makes the members page's reads for the transfer entry (the caller's own membership, then core's owner candidates for an
// owner) and posts the unchanged native transfer action to the members action route the members page uses; core decides
// every read and the POST. The Settings hint is read with the members page's own keys and carried to Back, Cancel and
// candidate paging only, so the members page's Settings Back still returns to the section it was opened from.
export const dynamic = "force-dynamic";

const MEMBERS = "/organization/members";
const HINT_KEYS = ["organization-members", "membership"] as const;
const HINT_FALLBACK = "organization-members";
// The members page's own scope wording and title (organization/members/page.tsx), so Back names the list as it titles
// itself. No extra read: the members page names no tenant label either.
const WHERE = "this workspace";
const MEMBERS_TITLE = "Workspace members";

export default async function OrganizationTransferPage({ searchParams }: { searchParams: SearchParams }) {
  const search = await searchParams;
  const nav = readNav(search, HINT_KEYS, HINT_FALLBACK);
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Members", nav: [{ href: "#transfer", label: "Transfer ownership" }] });
  if (!r.ready) return r.page;
  const at = (location: `/${string}`): `/${string}` => withNav(location, nav, HINT_FALLBACK) as `/${string}`;
  const membersHref = at(MEMBERS);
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
      undefined,
      undefined,
      undefined,
      workspace ? head : undefined,
    );
  return transferView({
    r: { ...r, frame },
    scope: { kind: "organization" },
    membersHref,
    // The unchanged members action route, exactly as the members page posts it.
    action: `${MEMBERS}/action`,
    path: at(`${MEMBERS}/transfer`),
    scopeName: WHERE,
    backLabel: MEMBERS_TITLE,
    search,
  });
}
