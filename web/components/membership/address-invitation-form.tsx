import { FormSelect } from "@/components/controls/form-select";
import { Input } from "@/components/ui/input";
import { DEFAULT_LIFETIME_HOURS, ROLES } from "@/lib/membership-client";

import { FIELD_HINT, FIELD_HINT_UNDER, FIELD_INPUT, FIELD_SELECT } from "./field-styles";
import { Field, LIFETIME_OPTIONS } from "./invitation-form";
import { roleOptions } from "./member-table";

// OS009 (Plan r3 §4.2, S4; port of Beginify G120's address section, re-derived on this repository's single Group members
// page, D7): shown only when core's can_invite_by_address hint is true. A current Group owner or admin types an email
// address and chooses one of the Group's offered roles (its admin and member roles, as the picker) and an expiry; the
// issue is the existing Group-scope POST to the members action route with intended_address in place of intended_user_id.
// No email is sent: the result is the one-time link to copy (the direct no-store "Invitation created" page without
// script, the in-place Created view with it). The address is posted once and kept nowhere here: not in a URL, client
// state, storage or a log. The field ids are this section's own, so the picker's fields can share the page. Core
// validates the address (an invalid one is its invalid recipient refusal) and decides everything else.
// OS005 L4j2 (Plan r5 §5.2): the fields only, handed to the dedicated Group Invite view (invitation-page.tsx, address
// prop), which draws them as their own labelled form under the picker.
export function AddressInviteFields({ csrfToken }: { csrfToken: string }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value="invite" />
      <Field id="invite-address" label="Email address">
        <Input
          id="invite-address"
          name="intended_address"
          type="email"
          required
          placeholder="name@example.com"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="invite-address-hint"
          className={FIELD_INPUT}
        />
        <p id="invite-address-hint" className={FIELD_HINT_UNDER}>
          They sign in, or create an account, with this exact address.
        </p>
      </Field>
      <div className="grid gap-5 min-[22.5rem]:grid-cols-2 min-[22.5rem]:gap-3">
        <Field id="invite-address-role" label="Role">
          <FormSelect id="invite-address-role" name="role" defaultValue={ROLES.group.member} required options={roleOptions("group")} className={FIELD_SELECT} />
        </Field>
        <Field id="invite-address-expiry" label="Expires after">
          <FormSelect id="invite-address-expiry" name="expires_in_hours" defaultValue={String(DEFAULT_LIFETIME_HOURS)} required options={LIFETIME_OPTIONS} className={FIELD_SELECT} />
        </Field>
      </div>
      <p className={FIELD_HINT} data-testid="invite-address-once-hint">
        The next page shows the invitation link once. Copy it before leaving that page.
      </p>
    </>
  );
}
