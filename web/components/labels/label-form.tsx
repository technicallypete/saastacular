import type { ReactNode } from "react";

import { FIELD } from "@/components/controls/field-variants";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { RadioChoice } from "@/components/controls/radio-choice";
import { D31_CARD, D31_CARD_TITLE, D31_FIELDS, D31_HINT, D31_PILL_PRIMARY } from "@/components/settings/draft-face";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/radio-group";
import { MAX_LABEL_NAME, VISIBILITIES, VISIBILITY_LABELS, type LabelScope, type LabelVisibility } from "@/lib/labels-client";

// G020 (Plan r2 §1.5, D-7): the label definition forms, patterned on the Group-administration form (a native radio
// fieldset, PendingSubmit, the hidden CSRF token). An Organization label's visibility is fixed (Organization
// administrators) and stated, never submitted; a Group label's visibility is a radio choice between Group administrators
// (owner_scope) and Group members (target_members). Core validates the name and decides every write. Never imports server
// configuration or the request context.

// G069: one labelled control, the kit Field with its FieldLabel.
// OS005 L4h: an optional layout class (width) for the Field; callers without one are unchanged.
export function LabelField({ id, label, children, className }: { id: string; label: string; children: ReactNode; className?: string }) {
  return (
    <Field className={className === undefined ? "min-w-0" : `min-w-0 ${className}`}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
    </Field>
  );
}

export function NameInput({ id, defaultValue }: { id: string; defaultValue?: string }) {
  // No maxLength: it counts UTF-16 units, not code points; core enforces the 1–80 code point rule and the refusal says so.
  // OS005 L4h: the shared 42px app field (FIELD).
  return (
    <Input id={id} name="name" required autoComplete="off" spellCheck={false} placeholder="A short, clear name" defaultValue={defaultValue} className={FIELD.input} />
  );
}

// The Group visibility choice; the legend names the decision and each option says who reads the label. G069 S12: the
// options are a kit RadioGroup inside the kit FieldSet, which keeps the group's name.
export function VisibilityChoice({ id, legend, current }: { id: string; legend: string; current: LabelVisibility }) {
  return (
    <FieldSet>
      <FieldLegend id={`${id}-legend`}>{legend}</FieldLegend>
      <RadioGroup name="visibility" defaultValue={current} aria-labelledby={`${id}-legend`}>
        {VISIBILITIES.map((v) => (
          <RadioChoice key={v} value={v} data-testid={`${id}-${v}`}>
            {VISIBILITY_LABELS.group[v]}
          </RadioChoice>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

// OS005 L4h: the create form as its own panel card (15px title, the 42px name field, the muted fixed visibility line or
// the radio choice, and the one primary "Create label" command). Same form, fields, names and test IDs.
export function LabelCreateForm({ scope, action, csrfToken }: { scope: LabelScope; action: `/${string}`; csrfToken: string }) {
  return (
    <section className={D31_CARD} aria-labelledby="label-create-title">
      <h2 id="label-create-title" className={D31_CARD_TITLE}>
        New label
      </h2>
      <form method="post" action={action} aria-labelledby="label-create-title" className={`flex max-w-xl min-w-0 flex-col items-start gap-3 ${D31_FIELDS}`} data-testid="label-create-form">
        <input type="hidden" name="csrf_token" value={csrfToken} />
        <input type="hidden" name="action" value="create" />
        <LabelField id="label-create-name" label={`Label name (1 to ${MAX_LABEL_NAME} characters)`} className="w-full">
          <NameInput id="label-create-name" />
        </LabelField>
        {scope === "organization" ? (
          <p className={D31_HINT} data-testid="label-visibility-fixed">
            {`Visible to: ${VISIBILITY_LABELS.organization.owner_scope}. Organization labels are never shown to Group members.`}
          </p>
        ) : (
          <VisibilityChoice id="label-create-visibility" legend="Who can see this label" current="owner_scope" />
        )}
        <PendingSubmit label="Create label" pendingLabel="Creating…" className={D31_PILL_PRIMARY} />
      </form>
    </section>
  );
}
