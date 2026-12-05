import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { RECIPIENT_NOTE, RECIPIENT_PILL, RecipientCodeField } from "@/components/enrollment/invitation-recipient";

// G019 (Plan r1 §1.6): the Workspace invitation acceptance form. A code field (prefilled from the link's fragment in the
// browser, otherwise pasted) and the hidden CSRF token; the POST body carries the code to the accept route, which forwards
// it in core's JSON body.
// OS005 (Plan r5 §5.1, §5.2; restyled by diff from this file): the page states the invitation's facts in the recipient
// column (RecipientInvitation); this form is the code card (RecipientCodeField: hidden once the fragment filled it, so the
// code is never rendered; visible for a code received elsewhere and without JavaScript), the Accept pill with a quiet
// "Not now" back to the recipient's invitations, then "Not you? Use a different account": the existing guarded sign-out
// POST, a separate form after this one. Same route (/invitations/<id>/accept), field names (csrf_token, token), field id
// (invitation-token) and hidden token as before.

const SWITCH = "h-auto p-0 font-sans text-[0.8125rem] font-normal leading-snug text-gold underline underline-offset-2";

export function AcceptForm({ invitationId, csrfToken }: { invitationId: string; csrfToken: string }) {
  return (
    <div className="grid gap-[1.125rem]" data-testid="accept-form">
      <form method="post" action={`/invitations/${invitationId}/accept`} className="grid gap-[1.125rem]">
        <input type="hidden" name="csrf_token" value={csrfToken} />
        <RecipientCodeField name="token" />
        <div className="flex flex-wrap items-center gap-2.5">
          <PendingSubmit label="Accept invitation" pendingLabel="Accepting…" className={RECIPIENT_PILL} />
          <ButtonLink href="/invitations" variant="outline" className={RECIPIENT_PILL}>
            Not now
          </ButtonLink>
        </div>
      </form>
      <form method="post" action="/auth/logout" className={`flex flex-wrap items-baseline gap-x-1 ${RECIPIENT_NOTE}`} data-testid="accept-switch">
        <input type="hidden" name="csrf_token" value={csrfToken} />
        <span>Not you?</span>
        <PendingSubmit label="Use a different account" pendingLabel="Signing out…" variant="link" className={SWITCH} />
      </form>
    </div>
  );
}
