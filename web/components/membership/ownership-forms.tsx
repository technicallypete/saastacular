import Link from "next/link";

import { FormSelect } from "@/components/controls/form-select";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_CARD, D31_CARD_TITLE, D31_HINT, D31_NOTE, D31_PILL } from "@/components/settings/draft-face";
import { TextLink } from "@/components/vestive/typography";
import { ROLE_LABELS, ROLES, type Member, type ScopeKind, type SelfMember } from "@/lib/membership-client";

import { FIELD_LABEL_GRID, FIELD_SELECT, FIELD_STACK } from "./field-styles";
import { memberName, roleOptions } from "./member-table";

// G069 r3 (owner finding): both dropdowns are the kit Select through FormSelect, at full field width with the app's
// solid field boundary. The recipient defaults to the first eligible admin, as the native options did.

// G019 (Plan r1 §1.6; r2 addendum §7): the caller's own card (role, Leave, the truthful last-owner notice) shown to every
// member, and the owner's Transfer form fed by core's owner-candidate page. Hints only; core re-decides each action.
// OS005 L4 (Plan r5 §5.1 Transfer, §5.2): presentation only. Both cards take the Draft 3.1 card face (draft-face.ts) and
// the membership lane's field faces (field-styles.ts); every field, guard, form action, sentence and test id is unchanged.
// SelfCard may also carry the owner's link to the dedicated Transfer ownership page (transfer-view.tsx), drawn only when
// the page passes transferHref (an actual owner administering the scope).

type Base = { kind: ScopeKind; action: `/${string}`; csrfToken: string };

const CARD = `${D31_CARD} mt-5`;
const BODY = "m-0 text-sm text-foreground";
// The app's quiet gold link (body sans, normal weight, underlined), as the source's membership footer draws it.
const ENTRY_LINK =
  "font-sans text-sm font-normal text-gold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid focus-visible:outline-ring";

export function SelfCard({
  kind,
  action,
  csrfToken,
  self,
  where,
  transferHref,
}: Base & {
  self: SelfMember;
  where: string;
  // The owner's Transfer ownership page (absent unless the caller is an actual owner administering the scope).
  transferHref?: `/${string}`;
}) {
  return (
    <div className={CARD} data-testid="self-card">
      <h2 id="self-title" className={D31_CARD_TITLE}>
        Your membership
      </h2>
      <p className={BODY} data-testid="self-role">{`Your role in ${where}: ${ROLE_LABELS[self.role]}`}</p>
      {self.lastOwner ? (
        <p className={`${D31_HINT} text-foreground`} data-testid="last-owner-notice">
          {`You are the last owner of ${where}, so you cannot leave yet. Make another member an owner or transfer ownership first.`}
        </p>
      ) : self.canLeave ? (
        <form method="post" action={action} className="contents">
          <input type="hidden" name="csrf_token" value={csrfToken} />
          <input type="hidden" name="action" value="leave" />
          <p id="self-leave-note" className={D31_HINT}>{`Leaving removes your access to ${where}. You need a new invitation to return.`}</p>
          <PendingSubmit
            label="Leave"
            pendingLabel="Leaving…"
            variant="outline"
            className={`${D31_PILL} self-start`}
            aria-describedby="self-leave-note"
            data-testid="self-leave"
          />
        </form>
      ) : (
        <p className={D31_HINT}>{`Leaving ${where} is not available for your membership here.`}</p>
      )}
      {transferHref === undefined ? null : (
        <p className={`${BODY} text-muted-foreground`} data-testid="transfer-entry">
          Ownership:{" "}
          <Link href={transferHref} prefetch={false} className={ENTRY_LINK} data-testid="transfer-open">
            Transfer ownership
          </Link>
        </p>
      )}
      {kind === "organization" ? null : <p className={D31_HINT}>Your role in the workspace itself is unchanged by Group changes.</p>}
    </div>
  );
}

// candidates is one bounded page of core's eligible admins; candidatesNext links to the following page (core's cursor)
// and laterPage back to the first, so every eligible admin is reachable without loading the whole list.
type TransferProps = Base & { candidates: Member[]; candidatesNext?: `/${string}`; laterPage?: `/${string}` };

export function TransferForm({ kind, action, csrfToken, candidates, candidatesNext, laterPage }: TransferProps) {
  const eligible = candidates.filter((c) => c.canTransfer && !c.self);
  const paged = candidatesNext !== undefined || laterPage !== undefined;
  return (
    <div className={CARD} data-testid="transfer-form">
      <h2 id="transfer-title" className={D31_CARD_TITLE}>
        Transfer ownership
      </h2>
      {eligible.length === 0 ? (
        <p className={D31_NOTE}>
          {paged ? "No admin on this page can receive ownership." : "No member can receive ownership right now. Only an admin can become an owner."}
        </p>
      ) : (
        <form method="post" action={action} aria-labelledby="transfer-title" className="grid max-w-xl gap-3.5">
          <input type="hidden" name="csrf_token" value={csrfToken} />
          <input type="hidden" name="action" value="transfer" />
          <div className={FIELD_STACK}>
            <label htmlFor="transfer-recipient" className={FIELD_LABEL_GRID}>
              New owner
            </label>
            <FormSelect
              id="transfer-recipient"
              name="user_id"
              required
              options={eligible.map((c) => ({ value: c.userId, label: memberName(c) }))}
              className={FIELD_SELECT}
            />
          </div>
          <div className={FIELD_STACK}>
            <label htmlFor="transfer-former" className={FIELD_LABEL_GRID}>
              Your role afterwards
            </label>
            <FormSelect
              id="transfer-former"
              name="former_role"
              defaultValue={ROLES[kind].admin}
              required
              options={[...roleOptions(kind), { value: "none", label: "Leave after the transfer" }]}
              className={FIELD_SELECT}
            />
          </div>
          <div>
            <PendingSubmit label="Transfer ownership" pendingLabel="Transferring…" variant="outline" className={D31_PILL} />
          </div>
        </form>
      )}
      {paged ? (
        <div className="flex flex-wrap gap-x-8 gap-y-2 font-sans text-sm" data-testid="transfer-pages">
          {laterPage === undefined ? null : <TextLink href={laterPage}>First eligible admins</TextLink>}
          {candidatesNext === undefined ? null : <TextLink href={candidatesNext}>More eligible admins</TextLink>}
        </div>
      ) : null}
    </div>
  );
}
