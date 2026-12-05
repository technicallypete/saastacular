import { MemberAvatar } from "@/components/account/profile-section";
import { FormSelect, type FormSelectOption } from "@/components/controls/form-select";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { LIST_GROUP_ITEM, ListGroup } from "@/components/layout/list-group";
import { Text, TextLink } from "@/components/vestive/typography";
import { ROLE_LABELS, ROLES, type Member, type ScopeKind } from "@/lib/membership-client";
import { cn } from "@/lib/utils";

import { FIELD_LABEL_GRID, FIELD_SELECT, FIELD_STACK } from "./field-styles";
import { ConfirmSubmit, RowMenu } from "./row-menu";

// G019 (Plan r1 §1.6): the members of the current scope (display names and roles of this scope only) with the per-row
// controls core's snapshot hints allow. The hints decide only which forms are shown; every submission is re-decided by
// core. Never imports server configuration or the request context (P-15).
// G069 r3 (owner finding): every role dropdown is the kit Select through FormSelect.
// G074 (Plan r3.1 §3.9, §3.10): each name leads with the member's avatar thumbnail, an image only when core reported an
// avatar version for this viewer (its RLS-gated profile join admitted the subject), initials otherwise.
// G075 (Plan r2 §3.7, C9, C10; Q7): each name links to the member's composite profile page /profiles/<id>. On a Group's
// members page (contextGroup: that Group's id, validated by the page) the link carries ?context=<Group id>, so the
// profile opens in that Group's selected context; on the Organization members page it carries no selector
// (Organization-only). The link adds no data: the target page re-decides every read. No label column (Q3).
// OS005 L4i (Plan r5 §5.1 Members list, §5.2): the members are action rows of the shared ListGroup (members are not a
// comparison, so no table): the name is the row's own profile link, then the role pill and, when core's hints allow any
// action, one separate "…" row menu (RowMenu) holding the same native POST forms (fields, hidden values, PendingSubmit,
// route). Remove asks first in the shared TaskSheet confirm with script (ConfirmSubmit); without script it is the same
// one-step POST. A row with no allowed action has no menu; a visually hidden "No actions" keeps that fact. The list frame
// belongs to the members view's directory, which also holds the invitation rows.

type Props = { kind: ScopeKind; members: Member[]; action: `/${string}`; csrfToken: string; contextGroup?: string };

// The composite profile page of a member, in the table's selected-Group context when it has one.
export function memberProfileHref(userId: string, contextGroup: string | undefined): string {
  return contextGroup === undefined ? `/profiles/${userId}` : `/profiles/${userId}?context=${encodeURIComponent(contextGroup)}`;
}

export function memberName(m: { displayName: string | null }): string {
  return m.displayName ?? "Name not provided";
}

// The scope's two ordinary roles as dropdown options, admin first (the order the native options had).
export function roleOptions(kind: ScopeKind): FormSelectOption[] {
  return [ROLES[kind].admin, ROLES[kind].member].map((role) => ({ value: role, label: ROLE_LABELS[role] }));
}

function Hidden({ csrfToken, action, userId }: { csrfToken: string; action: string; userId: string }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="user_id" value={userId} />
    </>
  );
}

function RoleChoice({ kind, label, id }: { kind: ScopeKind; label: string; id: string }) {
  return (
    <div className={FIELD_STACK}>
      <label htmlFor={id} className={FIELD_LABEL_GRID}>
        {label}
      </label>
      <FormSelect id={id} name="role" defaultValue={ROLES[kind].member} required options={roleOptions(kind)} className={FIELD_SELECT} />
    </div>
  );
}

// A directory row: identity left, then the role pill and the row's "…" menu right, at every width (18px inset, 52px
// minimum height: the shared list group's row).
export const DIRECTORY_ROW =
  "grid min-h-[52px] min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 border-0 border-b border-solid border-border px-[1.125rem] py-3 sm:py-3.5";
// The member avatar: a 36px filled initials circle, 10px before the name, on the secondary surface with no outline ring.
// Set on the kit Avatar's own slots from this wrapper (the shared MemberAvatar and the kit Avatar are unchanged; an
// avatar image still fills the circle).
export const MEMBER_AVATAR =
  "flex min-w-0 items-center gap-2.5 [&_[data-slot=avatar]]:size-9 [&_[data-slot=avatar]]:after:border-transparent [&_[data-slot=avatar-fallback]]:bg-secondary [&_[data-slot=avatar-fallback]]:font-sans [&_[data-slot=avatar-fallback]]:text-xs [&_[data-slot=avatar-fallback]]:font-semibold [&_[data-slot=avatar-fallback]]:text-secondary-foreground";
// The role pill: muted surface, small medium-weight label, 21px tall. The label text carries the meaning.
export const ROLE_PILL =
  "inline-flex h-[1.3125rem] items-center rounded-full bg-secondary px-2 font-sans text-xs font-medium whitespace-nowrap text-secondary-foreground";
const CELL = "min-w-0 p-0 whitespace-normal";
const ACTIONS_CELL = "flex min-w-8 justify-end p-0 whitespace-normal";
// The name is plain foreground text, not the kit's gold underlined link; it stays the same profile link (href, text, test
// id), underlined on hover and keyboard focus, which also draws the focus ring.
const NAME_LINK =
  "inline max-w-full border-b-0 pb-0 font-sans text-[0.9375rem] font-medium normal-case tracking-normal text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid focus-visible:outline-ring";
// The forms inside an open row menu: one per allowed action, separated by hairlines.
const MENU_FORM = "grid gap-3 border-0 border-t border-solid border-border pt-3 first:border-t-0 first:pt-0";
// The shared ListGroup without its own frame: the members view's directory is the one frame around both collections and
// must not clip an open row menu (ListGroup's frame clips).
const MEMBER_LIST = "overflow-visible rounded-none border-0 bg-transparent";

export function MemberTable({ kind, members, action, csrfToken, contextGroup }: Props) {
  if (members.length === 0) return <Text className="m-0 px-[1.125rem] py-3.5">No members to show.</Text>;
  return (
    <ListGroup label="Members" testId="member-table" className={MEMBER_LIST}>
      {members.map((m) => {
        const name = memberName(m);
        const none = !m.canChangeRole && !m.canRemove && !m.canPromote && !m.canDemote;
        return (
          <li key={m.userId} data-testid="member-row" className={cn(LIST_GROUP_ITEM, DIRECTORY_ROW)}>
            <div className={`${CELL} [overflow-wrap:anywhere]`}>
              <div className={MEMBER_AVATAR}>
                <MemberAvatar userId={m.userId} name={m.displayName} version={m.avatarVersion} />
                <div className="min-w-0">
                  <TextLink href={memberProfileHref(m.userId, contextGroup)} className={NAME_LINK} data-testid="member-profile-link">
                    {name}
                  </TextLink>
                  {m.self ? <span className="font-sans text-[0.9375rem] font-medium text-foreground"> (you)</span> : null}
                  {m.disabled ? <span className="block font-sans text-xs text-muted-foreground">Account disabled</span> : null}
                </div>
              </div>
            </div>
            {/* A row with no allowed action has no "…" menu, so its role pill spans the role and actions columns, flush
                right; the visually hidden "No actions" keeps that fact for assistive technology. */}
            <div className={none ? `${CELL} col-span-2 justify-self-end` : CELL}>
              <span data-testid="member-role" className={ROLE_PILL}>
                {ROLE_LABELS[m.role]}
              </span>
            </div>
            <div className={none ? "sr-only" : ACTIONS_CELL}>
              {none ? (
                <span className="sr-only" data-testid="member-no-actions">
                  No actions
                </span>
              ) : (
                <RowMenu name={name} testId="member-row-menu">
                  {m.canChangeRole ? (
                    <form method="post" action={action} className={MENU_FORM}>
                      <Hidden csrfToken={csrfToken} action="change_role" userId={m.userId} />
                      <RoleChoice kind={kind} id={`role-${m.userId}`} label={`New role for ${name}`} />
                      <PendingSubmit label="Change role" pendingLabel="Changing…" size="sm" variant="outline" />
                    </form>
                  ) : null}
                  {m.canDemote ? (
                    <form method="post" action={action} className={MENU_FORM}>
                      <Hidden csrfToken={csrfToken} action="demote" userId={m.userId} />
                      <RoleChoice kind={kind} id={`demote-${m.userId}`} label={`Role for ${name} after stepping down as owner`} />
                      <PendingSubmit label="Remove owner role" pendingLabel="Changing…" size="sm" variant="outline" />
                    </form>
                  ) : null}
                  {m.canPromote ? (
                    <form method="post" action={action} className={MENU_FORM}>
                      <Hidden csrfToken={csrfToken} action="promote" userId={m.userId} />
                      <PendingSubmit label="Make owner" pendingLabel="Changing…" size="sm" variant="outline" aria-label={`Make ${name} an owner`} />
                    </form>
                  ) : null}
                  {m.canRemove ? (
                    // Remove asks first in a TaskSheet confirm with script; the same native one-step POST remains the
                    // no-script path.
                    <form method="post" action={action} className={MENU_FORM}>
                      <Hidden csrfToken={csrfToken} action="remove" userId={m.userId} />
                      <ConfirmSubmit
                        label="Remove"
                        pendingLabel="Removing…"
                        ariaLabel={`Remove ${name}`}
                        title={`Remove ${name}?`}
                        description={`${name} will no longer be a member of ${kind === "organization" ? "this Organization" : "this Workspace"}.`}
                        confirmLabel="Remove member"
                        testId="member-remove"
                      />
                    </form>
                  ) : null}
                </RowMenu>
              )}
            </div>
          </li>
        );
      })}
    </ListGroup>
  );
}
