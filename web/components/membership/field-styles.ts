import { APP_HIT_44 } from "@/components/controls/app-action";
import { FIELD, FIELD_HINT as SHARED_HINT, FIELD_LABEL as SHARED_LABEL, FIELD_MONO } from "@/components/controls/field-variants";
import { cn } from "@/lib/utils";

// G115 (owner decision 2026-11-23: form fields are 1:1 with the Draft 3.1 mocks regardless of the brand-kit scale): the
// membership lane's fields (the Organization and Workspace Invite and Members views, M-Inv-Accept, M-WS-Invite, the
// recipient forms) use L1a's shared app-owned FIELD variant (42px, 12px radius, 12px padding, 15px, 18% foreground
// border, page fill) through the kit's own className merge; the pinned kit is unaltered and its focus ring, invalid and
// disabled states remain.

// The kit Input.
export const FIELD_INPUT = FIELD.input;

// The kit SelectTrigger through FormSelect.
export const FIELD_SELECT = FIELD.select;

// A plain read-only input or display (the one-time link): the same field with the link's Geist Mono 13px text.
export const FIELD_PLAIN = cn(FIELD.plain, FIELD_MONO);

// The Draft 3.1 `.lbl` field label and the helper text under a field.
export const FIELD_LABEL = SHARED_LABEL;
export const FIELD_HINT = SHARED_HINT;
// The same label as a grid child whose parent gap (gap-1.5, 6px) sets the label-to-field spacing.
export const FIELD_LABEL_GRID = cn(SHARED_LABEL, "mb-0");
export const FIELD_STACK = "grid min-w-0 gap-1.5";
// Draft 3.1 block field (the mock's own flow): the block label 6px over the control, a hint 6px under it. Block flow
// so a control's zero-height companion (e.g. the select's form input) adds no extra grid gap.
export const FIELD_BLOCK = "min-w-0";
export const FIELD_HINT_UNDER = cn(SHARED_HINT, "mt-1.5");
// G115 AC5 B3 (Draft 3.1 M-WS-Invite): a link inside a field hint reads inline in the hint's own body sans and size, in
// the gold link colour with a thin permanent underline, instead of the kit text link's tracked display caps.
export const HINT_LINK =
  "inline border-b-0 pb-0 font-sans text-[length:inherit] font-normal normal-case leading-[inherit] tracking-normal text-gold underline underline-offset-2";

// G115 Draft 3.1 dedicated views (M-*-Invite, M-*-Created, M-Transfer; desktop and phone; .h1/.card/.btn of the mock
// source): 30px/1.15 titles (-0.3px) at both widths with a 13px subtitle 6px under; cards with 18px corners and a
// 16px/18px inset on the panel surface, 14px (phone) / 18px under the subtitle; 40px pills with 14px text 8px apart
// (primary 18px side padding, outline 16px), pinned in a phone footer bar (10px over, 22px under the pills) with room
// left under the content for it. On desktop the view sits 32px further in than the shell's content inset (the mock's
// 56px after the rail).
export const VIEW_TITLE = "m-0 font-sans text-[1.875rem] font-bold leading-[1.15] tracking-[-0.3px] normal-case";
export const VIEW_SUBTITLE = "m-0 font-sans text-[0.8125rem] leading-snug text-muted-foreground";
export const VIEW_CARD = "rounded-[18px] border border-solid border-border bg-panel px-[1.125rem] py-4";
export const VIEW_CARD_TOP = "mt-3.5 sm:mt-[1.125rem]";
// G121 AC3/R15: both pills carry the 44px-tall hit area (APP_HIT_44); the face is unchanged.
export const VIEW_PILL = `${APP_HIT_44} h-10 rounded-full px-[1.125rem] text-sm`;
export const VIEW_PILL_OUTLINE = `${APP_HIT_44} h-10 rounded-full px-4 text-sm`;
export const VIEW_ACTIONS =
  "mt-[1.125rem] flex flex-wrap items-center gap-2 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-30 max-sm:mt-0 sm:gap-2.5 max-sm:border-t max-sm:border-solid max-sm:border-border max-sm:bg-background max-sm:px-4 max-sm:pt-2.5 max-sm:pb-[1.375rem]";
export const VIEW = "grid min-w-0 max-sm:pb-28";
export const VIEW_INSET = "lg:pl-8";
// The desktop Back link over a dedicated view's title (the phone Back is the shell's dedicated bar).
export const VIEW_BACK =
  "mb-[1.125rem] inline-flex w-fit items-center gap-1.5 font-sans text-[0.9375rem] text-muted-foreground no-underline hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring max-lg:hidden";
