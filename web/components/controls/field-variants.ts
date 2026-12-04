// OS005 (Plan r5; form fields are 1:1 with the Draft 3.1 mocks regardless of the brand-kit scale): the app-owned field
// shapes, measured from the Draft 3.1 mock source, one named variant per drawn
// shape (never averaged). App-owned class constants only, passed through the kit's own className merge (tailwind-merge
// replaces the kit's h-8 / rounded-2xl / bg-input/50 / border-transparent / px-2.5 / text-base md:text-sm); the pinned
// kit source (web/src) is unaltered. The kit's focus ring (focus-visible:border-ring + ring-3), invalid state
// (aria-invalid border/ring) and transitions stay; disabled uses the mock's 55% dim. Colours are semantic tokens only:
// the border is a foreground tint and the fill the page background (or card), so saved tenant palettes keep working.
//
// Mock sources (the Draft 3.1 design package):
// - FIELD (default; every app screen's `.inp`): 42px tall,
//   12px radius, 12px side padding, 15px text, 1px border white 18%, page fill, warm-grey placeholder; textarea-like
//   `.inp` min 84px with 10px top padding; read-only link field Geist Mono 13px; `.lbl` 13px/500 block, 6px under.
// - ENTRY_FIELD (E-Signup, E-Signup-Phone): 46px, 14px radius, 14px side padding, 15px, white 15%, page fill.
// - LANDING_FIELD (the landing screen): 44px, 14px radius, 12px side padding, 15px, white 15%, page fill; textarea
//   10px/12px padding, 14px radius.
// - LANDING_PHONE_FIELD (the landing screen on phone): 48px, 14px radius, 14px side padding, 16px, white 15%, card fill.

export type FieldVariant = Readonly<{
  // The kit Input.
  input: string;
  // The kit SelectTrigger (directly or through FormSelect's className); its height lives under data-size.
  select: string;
  // The kit Textarea.
  textarea: string;
  // A plain (non-kit) read-only <input>, e.g. a one-time link's manual-copy field; add FIELD_MONO for code text.
  plain: string;
}>;

// The placeholder colour is the one app-owned rule in app/globals.css (B-WEB-COMPONENTS rejects a per-field
// placeholder colour utility), so the variants carry none.
// The mock's `.dim` disabled field.
const DISABLED = "disabled:opacity-55";

function variant(shape: { height: string; selectHeight: string; radius: string; padX: string; text: string; border: string; fill: string; textareaPad: string }): FieldVariant {
  const surface = `${shape.radius} ${shape.border} ${shape.fill} ${shape.padX} ${shape.text} text-foreground ${DISABLED}`;
  return {
    input: `${shape.height} ${surface} py-0`,
    select: `${shape.selectHeight} ${surface}`,
    textarea: `min-h-[84px] ${surface} ${shape.textareaPad}`,
    plain: `${shape.height} w-full min-w-0 border border-solid ${surface}`,
  };
}

// The kit sets text-base and md:text-sm; both are replaced so the drawn size holds at every width.
export const FIELD: FieldVariant = variant({
  height: "h-[42px]",
  selectHeight: "data-[size=default]:h-[42px]",
  radius: "rounded-[12px]",
  padX: "px-3",
  text: "text-[15px] md:text-[15px]",
  border: "border-foreground/[0.18]",
  fill: "bg-background",
  textareaPad: "py-2.5",
});

export const ENTRY_FIELD: FieldVariant = variant({
  height: "h-[46px]",
  selectHeight: "data-[size=default]:h-[46px]",
  radius: "rounded-[14px]",
  padX: "px-3.5",
  text: "text-[15px] md:text-[15px]",
  border: "border-foreground/15",
  fill: "bg-background",
  textareaPad: "py-2.5",
});

export const LANDING_FIELD: FieldVariant = variant({
  height: "h-[44px]",
  selectHeight: "data-[size=default]:h-[44px]",
  radius: "rounded-[14px]",
  padX: "px-3",
  text: "text-[15px] md:text-[15px]",
  border: "border-foreground/15",
  fill: "bg-background",
  textareaPad: "py-2.5",
});

export const LANDING_PHONE_FIELD: FieldVariant = variant({
  height: "h-[48px]",
  selectHeight: "data-[size=default]:h-[48px]",
  radius: "rounded-[14px]",
  padX: "px-3.5",
  text: "text-base md:text-base",
  border: "border-foreground/15",
  fill: "bg-card",
  textareaPad: "py-2.5",
});

// The read-only link/code text inside a field (Geist Mono 13px).
export const FIELD_MONO = "font-mono text-[13px] md:text-[13px]";

// `.lbl`: 13px/500 on its own line, 6px above the field (on the kit Label, which keeps its own association/disabled
// behaviour).
export const FIELD_LABEL = "mb-1.5 block font-sans text-[13px] leading-[1.5] font-medium text-foreground";

// `.xs .m` helper/hint text 6px under its field, weight 400; inside a block wrapper
// (not a flex gap, which would add to the 6px).
export const FIELD_HINT = "m-0 mt-1.5 font-sans text-xs leading-[1.5] font-normal text-muted-foreground";

// OS005 (Plan r5): the field's error line (12px, destructive token) 6px under the field, linked by aria-describedby and
// the field's aria-invalid, and the bordered native <select> of a GET filter (controls/label-filter.tsx: one FIELD-shaped
// select that still works with script off; its width follows its options, capped by the row). The select adds
// FIELD_NATIVE_SELECT after FIELD.plain through cn (tailwind-merge replaces FIELD.plain's w-full).
export const FIELD_ERROR = "m-0 mt-1.5 font-sans text-xs leading-[1.5] font-normal text-destructive";
export const FIELD_NATIVE_SELECT = "w-auto max-w-full cursor-pointer pr-8";

// Draft 3.1 selects draw a paired up/down chevron (lucide ChevronsUpDown, 14px, field text colour). The kit
// SelectTrigger always appends its own single down chevron as its last child (kit source unaltered), so an app trigger
// hides that last svg and renders <ChevronsUpDown className={FIELD_SELECT_CHEVRON} /> as a child after the value.
export const FIELD_SELECT_HIDE_KIT_CHEVRON = "[&>svg:last-child]:hidden";
export const FIELD_SELECT_CHEVRON = "pointer-events-none size-3.5 shrink-0 text-foreground";
