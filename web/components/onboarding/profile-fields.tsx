import { FIELD } from "@/components/controls/field-variants";
import { FieldGroup } from "@/components/ui/field";
import { FIELD_LABELS, PROFILE_FIELDS, type ProfileField, type ProfileView } from "@/lib/onboarding-client";

import { FormField } from "./form-field";

// The field helpers (12px muted, 6px under the control), shared by the editor below (FormField hint, aria-describedby)
// and the read views of a Business Profile. Industry and Website carry none.
export const PROFILE_HELPERS: Readonly<Partial<Record<ProfileField, string>>> = {
  display_name: "The name people in this workspace see for this business.",
  legal_name: "Name as registered",
};

const HINTS: Partial<Record<ProfileField, string>> = {
  ...PROFILE_HELPERS,
  description: "What the business does. Tabs and line breaks are kept.",
  website: "A full address such as https://example.com.",
};

// Each field's empty-state example or format cue (the hint above stays the help).
const PLACEHOLDERS: Readonly<Record<ProfileField, string>> = {
  display_name: "A short trading name",
  legal_name: "Name as registered",
  description: "Services, customers and location",
  industry: "e.g. Manufacturing",
  website: "https://example.com",
};

// The stored value of each field of core's record (null when not provided).
export const VALUE_OF: Readonly<Record<ProfileField, (p: ProfileView) => string | null>> = {
  display_name: (p) => p.displayName,
  legal_name: (p) => p.legalName,
  description: (p) => p.description,
  industry: (p) => p.industry,
  website: (p) => p.website,
};

// The drawn field order of the form and of the read views (Display name, Legal name, Industry, Website, Description).
// Presentation order only: the posted names, the record contract and its validation order (lib/onboarding-client.ts
// PROFILE_FIELDS) are unchanged.
export const PROFILE_DISPLAY_ORDER: readonly ProfileField[] = ["display_name", "legal_name", "industry", "website", "description"];
// The display order is a permutation of the contract's fields (no field gained or lost by presentation).
if (PROFILE_DISPLAY_ORDER.length !== PROFILE_FIELDS.length || PROFILE_FIELDS.some((f) => !PROFILE_DISPLAY_ORDER.includes(f))) {
  throw new Error("PROFILE_DISPLAY_ORDER must list exactly the PROFILE_FIELDS");
}

// G018 (Plan r5 §1.6): the five Business Profile fields of the shared editor and of onboarding's "Create a new Business
// Profile" form. values are core's stored record (the editor) or absent (a new profile); a refused submission is never
// echoed back. error is the field and fixed message of core's field code. Both callers draw the shared field shape
// (FIELD) with 16px between fields, in PROFILE_DISPLAY_ORDER.
export function ProfileFields({ values, error }: { values?: ProfileView; error?: { field: string; message: string } }) {
  return (
    <FieldGroup className="gap-4">
      {PROFILE_DISPLAY_ORDER.map((name) => (
        <FormField
          key={name}
          name={name}
          label={FIELD_LABELS[name]}
          required={name === "display_name"}
          hint={HINTS[name]}
          placeholder={PLACEHOLDERS[name]}
          error={error?.field === name ? error.message : undefined}
          multiline={name === "description"}
          type={name === "website" ? "url" : "text"}
          defaultValue={values === undefined ? undefined : (VALUE_OF[name](values) ?? "")}
          variant={FIELD}
        />
      ))}
    </FieldGroup>
  );
}
