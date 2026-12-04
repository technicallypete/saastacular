import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { SegmentedFilter } from "@/components/controls/segmented-filter";
import { PageHeading } from "@/components/layout/page-heading";
import { SETTINGS_PAGE_COLUMN, TITLE_BLOCK_END_14 } from "@/components/layout/surfaces";
import { param, type OnboardingRequest } from "@/components/onboarding/onboarding-frame";
import { D31_NOTE } from "@/components/settings/draft-face";
import { Text, TextLink } from "@/components/vestive/typography";
import {
  ACTION_STATUS,
  isId,
  listInvitations,
  listMembers,
  ROLES,
  selfMembership,
  type MemberScope,
  type MembershipError,
  type MembershipResult,
  type SelfMember,
} from "@/lib/membership-client";
import { groupRoster } from "@/lib/group-roster-client";
import type { GroupView, OnboardingError } from "@/lib/onboarding-client";

import { ButtonLink } from "@/components/controls/button-link";

import { InvitationList } from "./invitation-list";
import { MemberTable } from "./member-table";
import { InviteAnchorRedirect, PendingArrival } from "./members-arrival";
import { SelfCard } from "./ownership-forms";
import { RosterView } from "./roster-view";

// G019 (Plan r1 §1.6; r2 addendum §7): the shared body of the Organization and Group members pages. It reads the
// caller's own membership first and renders the self card for every member; only when core's can_manage hint is true
// does it read the administrative lists (members, pending invitations, owner candidates, Group candidates), so a plain
// member never issues a denied request and never sees the directory. Every read and action is decided by core.
// G060 (Plan r0 §1.6, D-10; r1 C7): on a Group the page first takes core's hints from the Group read (`authority`). The
// own-membership read and its self card, Leave and last-owner notice exist only for an actual Group role (self_role);
// an Organization owner or admin without one reads the Group's metadata but is not a member: with the owner-set
// override they administer its members through it (an explicit notice, no self card, no Leave, no ownership control,
// which core's per-row hints already deny), and without it the page says the members are not administered by them
// (no table, no form). An actual member who also administers through the override is told so in one line. Absent,
// foreign and unreadable Groups keep the fixed 404 (the page's Group read).
// G075 (Plan r2 §3.7, C10; Q7): on a Group the member table's name links carry that Group's id as the profile page's
// selected-Group context; on the Organization they carry none (Organization-only).
// OS009 (Plan r3 §4.2, S4, S5, S10, S17; binding r1 E1): on a Group the invite sections follow core's two invite hints
// from the Group read: the candidate directory is read and the picker shown only with can_invite_organization_members;
// the address section is shown only with can_invite_by_address; neither hint shows no invite form and no wording about
// it. A current Group member who does not administer its members sees core's read-only roster (roster-view.tsx) in place
// of the old "Only the administrators" sentence; the Organization page keeps that sentence and reads no roster.
// OS005 L4i (Plan r5 §5.1 Members list, Pending invitations, Roster; §5.2; §5.3): presentation only. The page sits on the
// shared Settings column under the page's settings-level bar (drawn by the page): the application-scale title, the
// one-line subtitle, then for administrators a segmented "Members · n | Pending invitations · n" jump (in-page anchors to
// the two collections; both stay listed, so no read, cursor or route changes) over one directory frame holding the member
// rows (row "…" menus) and the invitation rows (inline Revoke). The Invite entry stays below the directory. Every read,
// hint, guard, form action, field and test id above is unchanged.
// OS005 L4m1 (Plan r5 §5.1 Transfer, §5.2): an actual owner administering the scope no longer gets the inline Transfer
// form here. The self card carries the owner's Transfer ownership entry (transfer-entry, transfer-open) to the dedicated
// Transfer view (Group: `${path}/transfer`; Organization: the page's transferHref, carrying the Settings hint), which
// makes the owner-candidate read itself; this page no longer reads the owner candidates. Non-owners see no entry.

type Ready = Extract<OnboardingRequest, { ready: true }>;
type Search = Record<string, string | string[] | undefined>;
// The G060 display hints of the Group read (onboarding-client GroupView).
export type GroupAuthorityHints = Pick<GroupView, "selfRole" | "canManage" | "managementSource" | "canInviteOrganizationMembers" | "canInviteByAddress">;

export const OVERRIDE_ADMIN_NOTICE =
  "You administer this Group's members through the Organization setting Group administration by Organization staff. You are not a member of this Group.";
export const OVERRIDE_MEMBER_NOTICE = "You also administer this Group's members through the Organization setting.";
export const NOT_ADMINISTERED_NOTICE =
  "You can see this Group as an owner or admin of this workspace, but you are not a member of it. Only this Group's own owners and admins can see and manage its members.";
// OS005 L4i (Plan r5 §5.3): the one-sentence description under the Members title, passed by both members pages.
export const MEMBERS_SUBTITLE = "People who can see and work in this Workspace.";

// The directory's single frame around both collections (each row draws its own bottom hairline). It does not clip, so an
// open row "…" menu floating below its trigger stays fully visible even on the last row. While "Pending invitations" has
// moved focus to the visually hidden invitations heading, the frame carries the visible focus cue.
const DIRECTORY =
  "min-w-0 rounded-[18px] border border-solid border-border bg-background has-[#invitation-list-title:focus]:outline-2 has-[#invitation-list-title:focus]:outline-offset-4 has-[#invitation-list-title:focus]:outline-solid has-[#invitation-list-title:focus]:outline-ring";
// Each collection's last row drops its border; when invitation rows follow, the last member row restores its bottom
// hairline so it divides the two collections.
const LAST_ROW_RULE =
  "[&_[data-testid=invitation-row]:last-child]:border-b-0 [&:not(:has([data-testid=invitation-row]))_[data-testid=member-row]:last-child]:border-b-0 [&:has([data-testid=invitation-row])_[data-testid=member-row]:last-child]:border-b";
const INSIDE = "px-[1.125rem] py-3.5";
const PAGING = "flex flex-wrap gap-x-6 gap-y-2";

// The frame's fixed refusal pages take the onboarding codes; membership's own unavailable code is the same case.
export function asOnboardingError(e: MembershipError): OnboardingError {
  return e === "membership_unavailable" ? "onboarding_unavailable" : e;
}

function cursor(search: Search, name: string): string | undefined {
  const v = param(search[name]);
  return isId(v) ? v : undefined;
}

type Props = {
  r: Ready;
  scope: MemberScope;
  title: string;
  where: string;
  path: `/${string}`;
  search: Search;
  back?: ReactNode;
  // A Group's hints from the page's Group read (G060); absent on the Organization page.
  authority?: GroupAuthorityHints;
  // Links shown below the page to an Organization owner or admin only (G060: the Group-administration setting).
  staffLinks?: ReactNode;
  // OS005 L4i: the one-sentence description under the title, composed by the page.
  subtitle?: string;
  // OS005 L4m1: the owner's Transfer ownership page; defaults to `${path}/transfer` (the Organization page passes its own,
  // carrying the Settings hint). Drawn only for an actual owner administering the scope.
  transferHref?: `/${string}`;
};

export async function membersView({ r, scope, title, where, path, search, back, authority, staffLinks, subtitle, transferHref }: Props): Promise<ReactNode> {
  const status = param(search.status);
  // G060: no own-membership read without an actual Group role (an override is never a self membership).
  const nonMember = scope.kind === "group" && authority !== undefined && authority.selfRole === null;
  const self: MembershipResult<SelfMember> | undefined = nonMember ? undefined : await selfMembership(r.lookup(), r.credential, r.origin, scope);
  const heading = (
    <div className={`grid min-w-0 gap-1.5 ${TITLE_BLOCK_END_14}`}>
      <PageHeading level={1} scale="app" id="members-title" className="m-0 [overflow-wrap:anywhere]">
        {title}
      </PageHeading>
      {subtitle === undefined ? null : (
        <p className={D31_NOTE} data-testid="members-subtitle">
          {subtitle}
        </p>
      )}
    </div>
  );
  if (self !== undefined && !self.ok) {
    // After a successful leave the caller is no longer a member: the closed "left" status is shown instead of a refusal.
    if (status === "left" && (self.error === "not_found" || self.error === "not_available" || self.error === "forbidden")) {
      return r.frame(
        <section id="members" aria-labelledby="members-title" className={SETTINGS_PAGE_COLUMN}>
          {heading}
          <StatusMessage message={`You have left ${where}.`} />
        </section>,
      );
    }
    return r.refused(asOnboardingError(self.error));
  }
  const member = self?.ok ? self.value : undefined;
  const administers = member !== undefined ? member.canManage : authority?.canManage === true;
  if (member === undefined && !administers) {
    // G060 (D-10): a readable Group (metadata) whose members this caller does not administer: a truthful notice, no
    // table, no form and no self card; after a Leave the closed "left" status is shown instead.
    return r.frame(
      <section id="members" aria-labelledby="members-title" className={SETTINGS_PAGE_COLUMN}>
        {heading}
        {status === "left" ? (
          <StatusMessage message={`You have left ${where}.`} />
        ) : (
          <Text className="m-0" data-testid="members-not-administered">
            {NOT_ADMINISTERED_NOTICE}
          </Text>
        )}
        {back === undefined ? null : <div>{back}</div>}
      </section>,
    );
  }
  const viaOverride = scope.kind === "group" && authority?.managementSource === "organization_override";
  const action: `/${string}` = `${path}/action`;
  const message = status !== undefined && Object.hasOwn(ACTION_STATUS, status) ? ACTION_STATUS[status] : undefined;
  // OS009: the Group invite hints (display only; core re-decides every issue). The Organization page has no hints and
  // keeps its single invite form.
  const picker = scope.kind === "organization" || authority?.canInviteOrganizationMembers === true;
  const byAddress = scope.kind === "group" && authority?.canInviteByAddress === true;
  let admin: ReactNode = null;
  let roster: ReactNode = null;
  if (!administers && member !== undefined && scope.kind === "group") {
    const page = await groupRoster(r.lookup(), r.credential, r.origin, scope.groupId, { after: cursor(search, "after") });
    roster = <RosterView result={page} path={path} />;
  }
  // Ownership actions are own-only in core: only an actual owner administering the scope gets the Transfer entry (the
  // Transfer view reads the owner candidates; core re-decides the read and the POST).
  const owner = administers && member !== undefined && member.role === ROLES[scope.kind].owner;
  if (administers) {
    const membersAfter = cursor(search, "after");
    const invitationsAfter = cursor(search, "invitations_after");
    // OS005 L4j2: the Group invitation candidates are read by the dedicated Invite view (members/invite), not here.
    const [members, invitations] = await Promise.all([
      listMembers(r.lookup(), r.credential, r.origin, scope, { after: membersAfter }),
      listInvitations(r.lookup(), r.credential, r.origin, scope, { after: invitationsAfter }),
    ]);
    const unavailable = (what: string, className?: string) => <StatusMessage message={`The ${what} cannot be shown right now.`} className={className} />;
    // A count is shown only for a complete first page (no cursor requested, no next page); otherwise the bare label. The
    // pending count counts only pending invitations; the list below keeps every state with its state pill.
    const membersCount = members.ok && membersAfter === undefined && members.value.next === null ? members.value.members.length : null;
    const pendingCount =
      invitations.ok && invitationsAfter === undefined && invitations.value.next === null ? invitations.value.invitations.filter((i) => i.status === "pending").length : null;
    admin = (
      <>
        {/* OS005 L4j2: Done and "Check pending invitations" on the Invite view hand the pending focus (and Done's sentence)
            to this page once, in memory only (members-arrival.tsx). */}
        <PendingArrival />
        <SegmentedFilter
          label="Membership view"
          testId="members-filter"
          size="uniform"
          selected="members"
          items={[
            { key: "members", label: "Members", href: "#member-list-title", count: membersCount, testId: "members-filter-members" },
            { key: "pending", label: "Pending invitations", href: "#invitation-list-title", count: pendingCount, testId: "members-filter-pending" },
          ]}
        />
        <div className={DIRECTORY} data-testid="members-directory">
          <div className={`min-w-0 ${LAST_ROW_RULE}`}>
            <h2 id="member-list-title" tabIndex={-1} className="sr-only scroll-mt-24 focus:outline-none">
              Members
            </h2>
            {members.ok ? (
              <MemberTable
                kind={scope.kind}
                members={members.value.members}
                action={action}
                csrfToken={r.csrfToken}
                contextGroup={scope.kind === "group" ? scope.groupId : undefined}
              />
            ) : (
              unavailable("member list", INSIDE)
            )}
            <h2 id="invitation-list-title" tabIndex={-1} className="sr-only scroll-mt-24 focus:outline-none">
              Invitations
            </h2>
            {invitations.ok ? (
              <InvitationList invitations={invitations.value.invitations} action={action} csrfToken={r.csrfToken} />
            ) : (
              unavailable("invitation list", INSIDE)
            )}
          </div>
        </div>
        {(members.ok && members.value.next !== null) || (invitations.ok && invitations.value.next !== null) ? (
          <div className={PAGING}>
            {members.ok && members.value.next !== null ? <TextLink href={`${path}?after=${members.value.next}`}>Next members</TextLink> : null}
            {invitations.ok && invitations.value.next !== null ? (
              <TextLink href={`${path}?invitations_after=${invitations.value.next}`}>Next invitations</TextLink>
            ) : null}
          </div>
        ) : null}
        {/* OS005 L4j2 (Plan r5 §5.1 Invite rows, §5.2): under the same OS009 hint conditions as the former inline forms,
            one Invite entry to the dedicated Invite view (members/invite), which draws the picker and address sections and
            posts to the same action route. Its wrapper keeps the old in-page anchor id, so a bookmarked #invite-title lands
            here without script and is replaced by the Invite view with it. */}
        {picker || byAddress ? (
          <div id="invite-title" className="scroll-mt-24" data-testid="members-invite-entry">
            <ButtonLink href={`${path}/invite`} data-testid="members-invite">
              Invite
            </ButtonLink>
            <InviteAnchorRedirect href={`${path}/invite`} />
          </div>
        ) : null}
      </>
    );
  }
  const staff = member !== undefined && scope.kind === "organization" && (member.role === ROLES.organization.owner || member.role === ROLES.organization.admin);
  return r.frame(
    <section id="members" aria-labelledby="members-title" className={SETTINGS_PAGE_COLUMN}>
      {heading}
      <StatusMessage message={message} />
      {member === undefined ? (
        <Text className="m-0" data-testid="override-admin-notice">
          {OVERRIDE_ADMIN_NOTICE}
        </Text>
      ) : (
        <SelfCard
          kind={scope.kind}
          action={action}
          csrfToken={r.csrfToken}
          self={member}
          where={where}
          transferHref={owner ? (transferHref ?? `${path}/transfer`) : undefined}
        />
      )}
      {member !== undefined && administers && viaOverride ? (
        <Text className="m-0" data-testid="override-admin-member-notice">
          {OVERRIDE_MEMBER_NOTICE}
        </Text>
      ) : null}
      {admin}
      {administers ? null : roster !== null ? roster : <Text className="m-0">Only the administrators of {where} can see and manage its members.</Text>}
      {staff && staffLinks !== undefined ? <div>{staffLinks}</div> : null}
      {back === undefined ? null : <div>{back}</div>}
    </section>,
  );
}
