import type { ReactNode } from "react";

import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL, type FieldVariant } from "@/components/controls/field-variants";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fieldErrorId } from "@/lib/onboarding-client";

type FormFieldProps = {
  name: string;
  label: string;
  required?: boolean;
  hint?: string;
  // The fixed message of core's field code for this field (never a submitted value); the field is marked invalid,
  // described by the message and focused.
  error?: string;
  multiline?: boolean;
  defaultValue?: string;
  type?: "text" | "url";
  autoComplete?: string;
  spellCheck?: boolean;
  // A short example or format cue shown while the field is empty; never the label or help.
  placeholder?: string;
  // G018 M1: the id of a further description of the field (the slug field's advisory hint line), listed last.
  describedBy?: string;
  // G018 M1: closed content rendered after the error message (the create form's inline conflict holder line).
  children?: ReactNode;
  // A shared field shape with the compact label. Omitted, the field keeps the kit face (existing callers are unchanged).
  variant?: FieldVariant;
  // A required field may show a muted "Required" cue after its label. Omitted, the label is unchanged.
  requiredMark?: boolean;
};

// G018 (Plan r5 §1.6): one labelled field of an onboarding form: a native label, an optional hint and the error
// message associated by aria-describedby. No maxLength: core validates code points, and a UTF-16 maxLength would
// refuse valid astral values. G069: composed from the kit Field (FieldLabel, FieldDescription, FieldError), with
// data-invalid marking an invalid field as the kit expects.
export function FormField({
  name,
  label,
  required = false,
  hint,
  error,
  multiline = false,
  defaultValue,
  type = "text",
  autoComplete,
  spellCheck,
  placeholder,
  describedBy: extra,
  children,
  variant,
  requiredMark = false,
}: FormFieldProps) {
  const id = `field-${name}`;
  const hintId = hint === undefined ? undefined : `${name}-hint`;
  const errorId = error === undefined ? undefined : fieldErrorId(name);
  const describedBy = [errorId, hintId, extra].filter((v) => v !== undefined).join(" ") || undefined;
  const common = {
    id,
    name,
    required,
    defaultValue,
    autoComplete: autoComplete ?? "off",
    spellCheck,
    placeholder,
    "aria-describedby": describedBy,
    "aria-invalid": error === undefined ? undefined : true,
    autoFocus: error !== undefined,
  };
  return (
    <Field data-invalid={error === undefined ? undefined : true} className={variant === undefined ? "min-w-0" : "min-w-0 gap-0"}>
      <FieldLabel htmlFor={id} className={variant === undefined ? undefined : FIELD_LABEL}>
        {label}
        {required ? null : <span className="text-muted-foreground"> (optional)</span>}
        {required && requiredMark ? <span className="text-xs font-normal text-muted-foreground"> Required</span> : null}
      </FieldLabel>
      {hint === undefined || variant !== undefined ? null : <FieldDescription id={hintId}>{hint}</FieldDescription>}
      {/* The textarea sizes to its content (field-sizing), which ignores rows: min-h-44 keeps the eight-line starting
          height (rows still applies where content sizing is unsupported) and longer text grows the field. */}
      {multiline ? (
        <Textarea rows={8} className={variant === undefined ? "min-h-44" : `${variant.textarea} min-h-44`} {...common} />
      ) : (
        <Input type={type} className={variant?.input} {...common} />
      )}
      {/* With a variant the hint sits 6px under the field; same id and description order, only its place. */}
      {hint === undefined || variant === undefined ? null : (
        <FieldDescription id={hintId} className={`mt-1.5 ${FIELD_HINT}`}>
          {hint}
        </FieldDescription>
      )}
      {error === undefined ? null : (
        <FieldError id={errorId} data-testid="field-error" className={variant === undefined ? undefined : FIELD_ERROR}>
          {error}
        </FieldError>
      )}
      {children}
    </Field>
  );
}
