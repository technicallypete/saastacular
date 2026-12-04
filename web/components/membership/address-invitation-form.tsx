import { FormSelect } from "@/components/controls/form-select";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { Input } from "@/components/ui/input";
import { Heading, Text } from "@/components/vestive/typography";
import { DEFAULT_LIFETIME_HOURS, ROLES } from "@/lib/membership-client";

import { Field, LIFETIME_OPTIONS } from "./invitation-form";
import { roleOptions } from "./member-table";

// OS009 (Plan r3 §4.2, S4; port of Beginify G120's address section, re-derived on this repository's single Group members
// page, D7): shown only when core's can_invite_by_address hint is true. A current Group owner or admin types an email
// address and chooses one of the Group's offered roles (its admin and member roles, as the picker) and an expiry; the
// issue is the existing Group-scope POST to the members action route with intended_address in place of intended_user_id.
// No email is sent: the result is the existing direct no-store "Invitation created" page with the one-time link to copy.
// The address is posted once and kept nowhere here: not in a URL, client state, storage or a log. The field ids are this
// section's own, so the picker's fields can share the page. Core validates the address (an invalid one is its invalid
// recipient refusal) and decides everything else.
export function AddressInvitationForm({ action, csrfToken }: { action: `/${string}`; csrfToken: string }) {
  return (
    <div className="mt-12 grid gap-6" data-testid="invitation-address-form">
      <Heading level={2} id="invite-address-title">
        Invite by email address
      </Heading>
      <form method="post" action={action} aria-labelledby="invite-address-title" className="grid max-w-xl gap-6">
        <input type="hidden" name="csrf_token" value={csrfToken} />
        <input type="hidden" name="action" value="invite" />
        <Field id="invite-address" label="Email address">
          <Input
            id="invite-address"
            name="intended_address"
            type="email"
            required
            autoComplete="off"
            spellCheck={false}
            aria-describedby="invite-address-hint"
          />
          <Text variant="meta" id="invite-address-hint">
            They sign in, or create an account, with this exact address.
          </Text>
        </Field>
        <Field id="invite-address-role" label="Role">
          <FormSelect id="invite-address-role" name="role" defaultValue={ROLES.group.member} required options={roleOptions("group")} />
        </Field>
        <Field id="invite-address-expiry" label="Expires after">
          <FormSelect id="invite-address-expiry" name="expires_in_hours" defaultValue={String(DEFAULT_LIFETIME_HOURS)} required options={LIFETIME_OPTIONS} />
        </Field>
        <Text variant="meta" data-testid="invite-address-once-hint">
          The next page shows the invitation link once. Copy it before leaving that page.
        </Text>
        <div>
          <PendingSubmit label="Create invitation" pendingLabel="Creating…" />
        </div>
      </form>
    </div>
  );
}
