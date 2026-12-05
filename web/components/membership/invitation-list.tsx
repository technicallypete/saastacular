import { User } from "lucide-react";

import { LIST_GROUP_ITEM, ListGroup } from "@/components/layout/list-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Text, TextLink } from "@/components/vestive/typography";
import { ROLE_LABELS, type Invitation, type InvitationStatus } from "@/lib/membership-client";
import { cn } from "@/lib/utils";

import { DIRECTORY_ROW } from "./member-table";
import { ConfirmSubmit } from "./row-menu";

// G019 (Plan r1 §1.6): invitation lists. The administrator view of one scope (the address only where core supplies it to
// the issuing scope's administrators; Revoke for a pending invitation) and the signed-in member's own pending Group
// invitations (no address; each links to its acceptance page). Never imports server configuration or request context.
// OS005 L4i (Plan r5 §5.1 Pending invitations, §5.2): the administrator view is rows of the shared ListGroup inside the
// members view's directory frame (not a comparison table): the recipient leads, its role and expiry form the quiet line
// under it, then the state pill and, on a pending row, the separate Revoke form (the row's one action; nothing is
// nested). Revoke posts the same native form (CSRF, action=revoke, invitation id) to the unchanged route; with script it
// asks first in the shared TaskSheet confirm, and without script (or before hydration) a native disclosure holds the
// separate confirming submit. Only what core supplies is shown: no invented invitee name.

const STATUS_LABELS: Readonly<Record<InvitationStatus, string>> = { pending: "Pending", expired: "Expired", revoked: "Revoked", consumed: "Accepted" };

const WHEN = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function Expires({ iso }: { iso: string }) {
  return <time dateTime={iso}>{`${WHEN.format(new Date(iso))} UTC`}</time>;
}

function recipient(i: Invitation): string {
  if (i.intendedAddress !== null) return i.intendedAddress;
  // OS009 (Plan r3 §4.2): a Group address invitation; core never returns its address, and no id or name stands in.
  if (i.recipientKind === "address") return "Invited by email";
  return i.intendedUserId !== null ? "A current workspace member" : "Not shown";
}

// The shared ListGroup without its own frame (the members view's directory frames both collections and must not clip the
// member rows' open menus).
const INVITATION_LIST = "overflow-visible rounded-none border-0 bg-transparent";
// The neutral initials circle of a recipient row (the member rows' 36px avatar, 10px before the text); decorative.
const INITIALS =
  "flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary font-sans text-xs font-semibold text-secondary-foreground uppercase";
// The state pill: the role pill's 21px height and medium weight; "Pending" in the accent tone.
const STATE_PILL = "inline-flex h-[1.3125rem] items-center rounded-full px-2 font-sans text-xs font-medium whitespace-nowrap";
// OS005: the settled states use the secondary pair (muted-foreground on secondary fails WCAG AA text contrast, axe
// S-PROFILE-A11Y); the label text carries the state, as on the role pill.
const STATE_TONE: Readonly<Record<InvitationStatus, string>> = {
  pending: "bg-gold/15 text-gold",
  expired: "bg-secondary text-secondary-foreground",
  revoked: "bg-secondary text-secondary-foreground",
  consumed: "bg-secondary text-secondary-foreground",
};
// A pending row's Revoke: an inline accent text action beside the state pill.
const REVOKE =
  "inline h-auto min-h-0 cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-normal text-gold underline underline-offset-4 shadow-none hover:bg-transparent hover:text-gold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid focus-visible:outline-ring";

// Two decorative initials from the address shown (its local part). A row without an address (the generic labels above)
// draws the neutral person glyph in the same circle instead, so no initials are derived from a generic label.
export function recipientInitials(text: string): string {
  const local = text.split("@")[0] ?? "";
  const [first = "", second = ""] = local.split(/[^A-Za-z0-9]+/).filter((p) => p !== "");
  if (first === "") return "?";
  return second === "" ? first.slice(0, 2) : `${first.slice(0, 1)}${second.slice(0, 1)}`;
}

export function InvitationList({ invitations, action, csrfToken }: { invitations: Invitation[]; action: `/${string}`; csrfToken: string }) {
  if (invitations.length === 0) return <Text className="m-0 px-[1.125rem] py-3.5">No invitations.</Text>;
  return (
    <ListGroup label="Invitations" testId="invitation-table" className={INVITATION_LIST}>
      {invitations.map((i) => {
        const who = recipient(i);
        return (
          <li key={i.id} data-testid="invitation-row" data-status={i.status} className={cn(LIST_GROUP_ITEM, DIRECTORY_ROW)}>
            <div className="flex min-w-0 items-center gap-2.5">
              <span aria-hidden="true" className={INITIALS} data-testid="invitation-mark" data-mark={i.intendedAddress === null ? "glyph" : "initials"}>
                {i.intendedAddress === null ? <User className="size-4" strokeWidth={1.75} /> : recipientInitials(who)}
              </span>
              <div className="grid min-w-0 gap-0.5">
                <div className="min-w-0 font-sans text-[0.9375rem] font-medium text-foreground [overflow-wrap:anywhere]" data-testid="invitation-recipient">
                  {who}
                </div>
                <div className="flex min-w-0 flex-wrap gap-x-1 font-sans text-[0.8125rem] leading-snug text-muted-foreground">
                  <span data-testid="invitation-role">{ROLE_LABELS[i.role]}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Expires <Expires iso={i.expiresAt} />
                  </span>
                </div>
              </div>
            </div>
            {/* A row with no Revoke has its state pill span the state and actions columns, flush right; the visually
                hidden "No actions" keeps that fact for assistive technology. */}
            <div className={`${STATE_PILL} ${STATE_TONE[i.status]} ${i.status === "pending" ? "" : "col-span-2 justify-self-end"}`} data-testid="invitation-status">
              {STATUS_LABELS[i.status]}
            </div>
            <div className={i.status === "pending" ? "flex min-w-8 justify-end" : "sr-only"}>
              {i.status === "pending" ? (
                <form method="post" action={action} className="inline" data-testid="invitation-revoke">
                  <input type="hidden" name="csrf_token" value={csrfToken} />
                  <input type="hidden" name="action" value="revoke" />
                  <input type="hidden" name="invitation_id" value={i.id} />
                  <ConfirmSubmit
                    label="Revoke"
                    pendingLabel="Revoking…"
                    ariaLabel={`Revoke the invitation for ${who}`}
                    title="Revoke this invitation?"
                    description="It can no longer be accepted from its link. To invite the person again, send a new invitation."
                    confirmLabel="Revoke invitation"
                    testId="invitation-revoke-confirm"
                    nativeConfirm
                    face="link"
                    className={REVOKE}
                  />
                </form>
              ) : (
                <span className="sr-only">No actions</span>
              )}
            </div>
          </li>
        );
      })}
    </ListGroup>
  );
}

export function MyInvitations({ invitations }: { invitations: Invitation[] }) {
  if (invitations.length === 0) return <Text className="mt-10">You have no pending Group invitations in this workspace.</Text>;
  return (
    <ItemGroup className="mt-10" data-testid="my-invitations">
      {invitations.map((i) => (
        <Item key={i.id} variant="outline" role="listitem">
          {/* Layout only: the text wraps instead of the kit's line clamps, so a long sender name stays readable. */}
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-none">{`Group invitation · ${ROLE_LABELS[i.role]}`}</ItemTitle>
            <ItemDescription className="line-clamp-none [overflow-wrap:anywhere]">
              {i.issuerDisplayName === null ? "Sender not shown" : `From ${i.issuerDisplayName}`} · Expires <Expires iso={i.expiresAt} />
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <TextLink href={`/invitations/${i.id}`}>Open invitation</TextLink>
          </ItemActions>
        </Item>
      ))}
    </ItemGroup>
  );
}
