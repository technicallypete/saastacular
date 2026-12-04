import { Info } from "lucide-react";
import type { ReactNode } from "react";

import { FormSelect } from "@/components/controls/form-select";
import { Input } from "@/components/ui/input";
import { TextLink } from "@/components/vestive/typography";
import { DEFAULT_LIFETIME_HOURS, LIFETIME_HOURS, ROLES, type Candidate } from "@/lib/membership-client";

import { FIELD_BLOCK, FIELD_HINT, FIELD_HINT_UNDER, FIELD_INPUT, FIELD_LABEL, FIELD_SELECT, HINT_LINK } from "./field-styles";
import { memberName, roleOptions } from "./member-table";

// G019 (Plan r1 §1.6): the Invite fields. An Organization invitation is addressed to an email address; a Group invitation
// to one of the current Organization members core lists as candidates (ids and display names only, D-13). Roles are the
// scope's admin and member roles; the expiry is one of three closed periods. Core validates and decides everything.
// OS005 L4j2 (Plan r5 §5.1 Invite rows, §5.2): the fields only. The form element, its submit and Cancel are the dedicated
// Invite view's (invitation-page.tsx), drawn by app/organization/members/invite and app/groups/[id]/members/invite; the
// members page offers an Invite entry instead of the old inline form. Every hidden field, field name, default and id is
// unchanged, so the native POST to the members action route is unchanged.

const LIFETIME_LABELS: Readonly<Record<(typeof LIFETIME_HOURS)[number], string>> = { 24: "1 day", 168: "7 days", 720: "30 days" };

// G069 r3 (owner finding): every dropdown is the kit Select through FormSelect, at full field width with the app's
// solid field boundary. The Group recipient defaults to the first candidate, as the native options did. OS009: the two
// are shared with the Group address section (address-invitation-form.tsx).
export const LIFETIME_OPTIONS = LIFETIME_HOURS.map((h) => ({ value: String(h), label: LIFETIME_LABELS[h] }));

export function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className={FIELD_BLOCK}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      {children}
    </div>
  );
}

// The role value -> label map of a scope's Invite form (the scripted Created view names the chosen role from it).
export function roleLabelsOf(kind: "organization" | "group"): Record<string, string> {
  return Object.fromEntries(roleOptions(kind).map((o) => [o.value, o.label]));
}

// The Organization Invite view's form card: the address with its exact-address hint, Role and Expires after side by side
// (stacked below 360px), and the one-time hint.
export function OrganizationInviteFields({ csrfToken }: { csrfToken: string }) {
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
        <Field id="invite-role" label="Role">
          <FormSelect id="invite-role" name="role" defaultValue={ROLES.organization.member} required options={roleOptions("organization")} className={FIELD_SELECT} />
        </Field>
        <Field id="invite-expiry" label="Expires after">
          <FormSelect id="invite-expiry" name="expires_in_hours" defaultValue={String(DEFAULT_LIFETIME_HOURS)} required options={LIFETIME_OPTIONS} className={FIELD_SELECT} />
        </Field>
      </div>
      <p className={FIELD_HINT} data-testid="invite-once-hint">
        The next page shows the invitation link once. Copy it before leaving that page.
      </p>
    </>
  );
}

// OS009 (Plan r3 §4.2): the Group Invite view's picker card, shown only with core's can_invite_organization_members hint:
// the Organization member picker over core's candidates (Plan r5 §9.2 wording) with its hint, Role (the Group's roles) and
// Expires after side by side (stacked below 360px), the one-time hint and, when core has more candidates, the next
// candidate page.
export function GroupInviteFields({ csrfToken, candidates, candidatesNext, where }: { csrfToken: string; candidates: Candidate[]; candidatesNext?: `/${string}`; where: string }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value="invite" />
      <Field id="invite-recipient" label="Organization member">
        <FormSelect id="invite-recipient" name="intended_user_id" required options={candidates.map((c) => ({ value: c.userId, label: memberName(c) }))} className={FIELD_SELECT} />
        <p id="invite-recipient-hint" className={FIELD_HINT_UNDER}>
          Only current Organization members who aren&rsquo;t in {where} yet. Someone new to the Organization?{" "}
          <TextLink href="/organization/members/invite" className={HINT_LINK}>Invite them to the Organization first</TextLink> (Organization admins).
        </p>
      </Field>
      {candidatesNext === undefined ? null : (
        <p className={FIELD_HINT}>
          <TextLink href={candidatesNext}>More Organization members</TextLink>
        </p>
      )}
      <div className="grid gap-5 min-[22.5rem]:grid-cols-2 min-[22.5rem]:gap-3">
        <Field id="invite-role" label="Role">
          <FormSelect id="invite-role" name="role" defaultValue={ROLES.group.member} required options={roleOptions("group")} className={FIELD_SELECT} />
        </Field>
        <Field id="invite-expiry" label="Expires after">
          <FormSelect id="invite-expiry" name="expires_in_hours" defaultValue={String(DEFAULT_LIFETIME_HOURS)} required options={LIFETIME_OPTIONS} className={FIELD_SELECT} />
        </Field>
      </div>
      <p className={FIELD_HINT} data-testid="invite-once-hint">
        The next page shows the invitation link once. Copy it before leaving that page.
      </p>
    </>
  );
}

// No listed candidate: an info callout routing to the Organization invite (that page decides who may invite there; this
// link grants nothing).
export function NoCandidatesNote({ where }: { where: string }) {
  return (
    <div role="note" className="flex gap-3 rounded-xl border border-solid border-border p-3.5 font-sans text-sm leading-normal" data-testid="invitation-no-candidates">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
      <p className="m-0">
        Every current Organization member is already in {where}, or none can be listed right now.{" "}
        <TextLink href="/organization/members/invite">Invite an Organization member</TextLink> (Organization admins).
      </p>
    </div>
  );
}
