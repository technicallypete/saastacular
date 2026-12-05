import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { PageHeader } from "@/components/layout/page-header";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { PageHeading } from "@/components/layout/page-heading";
import { SETTINGS_PAGE_COLUMN } from "@/components/layout/surfaces";
import { AddressInviteFields } from "@/components/membership/address-invitation-form";
import { VIEW_BACK } from "@/components/membership/field-styles";
import { GroupInviteFields, NoCandidatesNote, roleLabelsOf } from "@/components/membership/invitation-form";
import { InvitationBarTitle } from "@/components/membership/invitation-bar-title";
import { InvitationPage } from "@/components/membership/invitation-page";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { Text, TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { invitationCandidates, isId } from "@/lib/membership-client";
import { getGroup } from "@/lib/onboarding-client";

// OS005 L4j2 (Plan r5 §5.1 Invite rows, §5.2, §5.3): the dedicated Workspace (Group) Invite view, the Organization Invite
// view's twin (port of Beginify G115 Phase 2 / G120). It reads only what the Group members page reads for its
// administrators: the Group (core's can_manage hint gates the view; core still decides the POST) and, with core's
// can_invite_organization_members hint only, core's invitation candidates (their candidates_after cursor carried for the
// next page). OS009 (Plan r3 §4.2): the picker section is shown only with can_invite_organization_members and the address
// section only with can_invite_by_address; with neither the view is the title and Back only (no candidates read, no form,
// notice or wording about it). Both sections post the unchanged fields to the unchanged Group members action route:
// without script that answers the direct no-store "Invitation created" page; with script the Created view replaces this
// view in place (no URL change). Unknown and foreign ids are the fixed 404. Never cached. This repository has no
// workspace timezone read, so the Created view shows core's expiry instant in UTC (timeZone null).
export const dynamic = "force-dynamic";

export default async function GroupInvitePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  const r = await onboardingRequest({ config: runtimeConfig(), area: "groups", kicker: "Group members", nav: [{ href: "#invite", label: "Invite" }] });
  if (!r.ready) return r.page;
  const g = await getGroup(r.lookup(), r.credential, r.origin, id);
  if (!g.ok) return r.refused(g.error);
  const membersHref: `/${string}` = `/groups/${id}/members`;
  const name = g.value.name;
  const title = `Invite to ${name}`;
  const backLabel = `Members of ${name}`;
  // Below 1024px the task-level page bar carries the one Back and the view title (the Created view swaps the fixed
  // "Invitation created" in place); from 1024px the view (or the desktop Back below) draws its own Back link.
  const bar = <PageHeader level="task" title={<InvitationBarTitle initial={title} />} back={{ href: membersHref, label: "Back to Members" }} desktop={false} />;
  // OS005 R2 F2: in the Workspace frame the shell draws this bar in place of its standard phone header (and, with
  // desktopBar, from 1024px inside the content column); the legacy frame keeps the in-content bar.
  const workspace = r.mode === "workspace";
  const head: WorkspacePageHead = { title: <InvitationBarTitle initial={title} />, back: { href: membersHref, label: "Back to Members" }, level: "task", desktopBar: false };
  const frame = (body: ReactNode) =>
    r.frame(
      <>
        {workspace ? null : bar}
        <section id="invite" className={SETTINGS_PAGE_COLUMN}>
          {body}
        </section>
      </>,
      // OS005: the core-confirmed Workspace (the shell re-reads it) selects the Workspace rail and launcher.
      g.ok ? { groupId: g.value.id } : undefined,
      undefined,
      undefined,
      workspace ? head : undefined,
    );
  // The title and the desktop Back of the states without an Invite form.
  const heading = (
    <>
      <Link href={membersHref} className={VIEW_BACK} data-testid="invite-back">
        <ChevronLeft aria-hidden="true" className="size-4" />
        {backLabel}
      </Link>
      <PageHeading level={1} scale="app" id="invite-title" className="m-0 [overflow-wrap:anywhere]">
        {title}
      </PageHeading>
    </>
  );
  if (!g.value.canManage) {
    return frame(
      <>
        {heading}
        <Text className="mt-6" data-testid="invite-not-administered">
          Only the administrators of {name} can invite members.
        </Text>
      </>,
    );
  }
  const picker = g.value.canInviteOrganizationMembers;
  const byAddress = g.value.canInviteByAddress;
  if (!picker && !byAddress) return frame(heading);
  // The candidates_after cursor and the candidates read belong to the picker section only.
  let after: string | undefined;
  if (picker) {
    const cursorParam = param((await searchParams).candidates_after);
    after = isId(cursorParam) ? cursorParam : undefined;
  }
  const candidates = picker ? await invitationCandidates(r.lookup(), r.credential, r.origin, id, { after }) : undefined;
  // One InvitationPage holds the picker form (fields) or, beside the address section, the picker's notice (note), then
  // the address section, so either form's scripted Created view replaces the whole view in place.
  const view = (fields: ReactNode | undefined, recipients: Record<string, string>, note?: ReactNode) => (
    <InvitationPage
      action={`${membersHref}/action`}
      scope="group"
      membersHref={membersHref}
      backLabel={backLabel}
      scopeName={name}
      timeZone={null}
      roleLabels={roleLabelsOf("group")}
      recipients={recipients}
      title={title}
      subtitle={picker ? "Add an Organization member to this Workspace." : undefined}
      workspace
      note={note}
      address={byAddress ? <AddressInviteFields csrfToken={r.csrfToken} /> : undefined}
    >
      {fields}
    </InvitationPage>
  );
  if (candidates === undefined) return frame(view(undefined, {}));
  const firstPage =
    after === undefined ? null : (
      <TextLink href={`/groups/${id}/members/invite` as `/${string}`} data-testid="invite-first-page">
        First page of people
      </TextLink>
    );
  if (!candidates.ok) {
    // An unanswered candidates read is not "nobody to invite": a distinct unavailable notice and no picker form; a
    // followed candidates_after cursor offers the first page (a stale cursor recovers).
    const unavailable = (
      <div className={byAddress ? "min-w-0" : "mt-4 min-w-0"} data-testid="invite-candidates-unavailable">
        <StatusMessage message="The Organization members you can invite cannot be shown right now." />
      </div>
    );
    if (byAddress) return frame(view(undefined, {}, <>{unavailable}{firstPage === null ? null : <div className="mt-3">{firstPage}</div>}</>));
    return frame(
      <>
        {heading}
        {unavailable}
        {firstPage === null ? null : <div className="mt-6">{firstPage}</div>}
      </>,
    );
  }
  const listed = candidates.value.candidates;
  const next = candidates.value.next !== null ? (`/groups/${id}/members/invite?candidates_after=${candidates.value.next}` as `/${string}`) : undefined;
  if (listed.length === 0) {
    // No eligible Organization member: the routing callout in place of the picker form (nothing to choose).
    if (byAddress) return frame(view(undefined, {}, <NoCandidatesNote where={name} />));
    return frame(
      <>
        {heading}
        <div className="mt-4 min-w-0">
          <NoCandidatesNote where={name} />
        </div>
      </>,
    );
  }
  return frame(
    view(
      <GroupInviteFields csrfToken={r.csrfToken} candidates={listed} candidatesNext={next} where={name} />,
      // The Created view names a recipient only from core's candidate display name; a candidate without one is left out,
      // so that view says "the person you invited" rather than a placeholder presented as a name.
      Object.fromEntries(listed.flatMap((c) => (c.displayName === null ? [] : [[c.userId, c.displayName] as const]))),
    ),
  );
}
