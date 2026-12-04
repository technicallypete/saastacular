import { FIELD, FIELD_MONO } from "@/components/controls/field-variants";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_FIELDS, D31_HINT, D31_PILL_PRIMARY } from "@/components/settings/draft-face";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { BRANDING_TOKENS, MAX_LABEL, type BrandingView } from "@/lib/branding";

// G017 (Plan r2 §5.4): the label and colour form and the reset form of the branding management page. Native POST forms
// carrying this session's CSRF token and the view's version (a stale edit is refused by core as version_conflict). Each
// colour is optional: blank inherits the platform default for that appearance. Values are core's validated #rrggbb.

// Plain-language names of the 15 overridable semantic tokens.
export const TOKEN_LABELS: Readonly<Record<(typeof BRANDING_TOKENS)[number], string>> = {
  background: "Page background",
  foreground: "Body text",
  primary: "Primary action",
  "primary-foreground": "Primary action text",
  accent: "Accent text and links",
  "muted-foreground": "Secondary text",
  border: "Borders and dividers",
  popover: "Dialog surface",
  "popover-foreground": "Dialog text",
  muted: "Muted surface",
  secondary: "Secondary action",
  "secondary-foreground": "Secondary action text",
  destructive: "Destructive action",
  input: "Input borders",
  ring: "Focus ring",
};

function Hidden({ csrfToken, version }: { csrfToken: string; version: number }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="expected_version" value={String(version)} />
    </>
  );
}

// Each appearance is a hairline-bordered group inside the Branding card, its legend in the 13px label face; every colour
// is a 28px swatch with an 8px radius beside a mono text field in the shared field shape.
function Colours({ mode, values }: { mode: "light" | "dark"; values: BrandingView["light"] }) {
  const title = mode === "light" ? "Light appearance" : "Dark appearance";
  return (
    <div className="min-w-0 rounded-[14px] border border-border px-3.5 py-3">
      <FieldSet className="min-w-0" data-testid={`branding-${mode}`}>
        <FieldLegend className="mb-1 font-sans text-[13px] leading-[1.5] font-semibold">{title}</FieldLegend>
        <FieldGroup className="gap-3.5">
          {BRANDING_TOKENS.map((name) => {
            const id = `${mode}-${name}`;
            const value = values[name];
            return (
              <Field key={name}>
                <FieldLabel htmlFor={id}>{TOKEN_LABELS[name]}</FieldLabel>
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-7 shrink-0 rounded-[8px] border border-foreground/20"
                    style={value === undefined ? undefined : { backgroundColor: value }}
                  />
                  <Input
                    className={`${FIELD.input} ${FIELD_MONO}`}
                    id={id}
                    name={`${mode}.${name}`}
                    type="text"
                    defaultValue={value ?? ""}
                    pattern="#[0-9a-fA-F]{6}"
                    placeholder="# and six hex digits"
                    maxLength={7}
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby={value === undefined ? `${id}-default colour-help` : "colour-help"}
                  />
                </div>
                {/* G069 S22: a colour saved blank is named in visible text (Platform default); the placeholder is only a
                    #rrggbb format cue. */}
                {value === undefined ? <FieldDescription id={`${id}-default`}>Platform default</FieldDescription> : null}
              </Field>
            );
          })}
        </FieldGroup>
      </FieldSet>
    </div>
  );
}

export function BrandingForm({ view, csrfToken }: { view: BrandingView; csrfToken: string }) {
  return (
    <form method="post" action="/organization/branding/update" className={`flex min-w-0 flex-col gap-3.5 ${D31_FIELDS}`} data-testid="branding-update">
      <Hidden csrfToken={csrfToken} version={view.version} />
      <Field>
        <FieldLabel htmlFor="display_label">Display label</FieldLabel>
        <Input
          className={FIELD.input}
          id="display_label"
          name="display_label"
          type="text"
          defaultValue={view.label ?? ""}
          maxLength={MAX_LABEL}
          autoComplete="off"
          aria-describedby="label-help"
        />
        <FieldDescription id="label-help">
          Shown in this Organization&apos;s header and sign-in page. Leave blank to use the product name.
        </FieldDescription>
      </Field>
      <p id="colour-help" className={D31_HINT}>
        Colours use the #rrggbb form. Leave a colour blank to keep the platform default for that appearance. Every
        combination must keep text and controls readable; a change that does not is refused with the pair that failed.
      </p>
      {/* Dark renders above (DOM, hence tab order) Light; ids, names and payload unchanged. */}
      <div className="grid min-w-0 gap-3.5 lg:grid-cols-2">
        <Colours mode="dark" values={view.dark} />
        <Colours mode="light" values={view.light} />
      </div>
      <div>
        <PendingSubmit label="Save branding" pendingLabel="Saving…" className={D31_PILL_PRIMARY} />
      </div>
    </form>
  );
}

export function ResetForm({ view, csrfToken }: { view: BrandingView; csrfToken: string }) {
  return (
    <form method="post" action="/organization/branding/reset" className="flex flex-col items-start gap-2.5" data-testid="branding-reset">
      <Hidden csrfToken={csrfToken} version={view.version} />
      <p className={D31_HINT}>
        Return the display label, every colour and the logo to the platform defaults. Uploaded images are kept and stay
        listed until you delete them.
      </p>
      {/* The 40px outline pill with destructive text keeps a 44px-tall hit area (3px above and below); a wrapped,
          taller label only adds to it, inside the content column (E-BRD-5). */}
      <PendingSubmit
        label="Reset to platform defaults"
        pendingLabel="Resetting…"
        variant="outline"
        className="relative h-auto min-h-10 max-w-full rounded-full px-4 text-center text-sm leading-[1.2] whitespace-normal text-destructive after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']"
      />
    </form>
  );
}

export { Hidden as MutationFields };
