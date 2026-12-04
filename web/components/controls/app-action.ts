// OS005 (Plan r5): the one size for a Workspace page's header actions (primary and outline ButtonLink or Button), merged
// after the kit button classes so the kit source stays unaltered.
// Draft 3.1 (`.btn`/`.btn2`): every action is a 40 px pill at every width with 14 px text; the primary is 18 px side
// padding at weight 500 (Create invitation ~146x40), the secondary/outline is 16 px side padding at weight 400 with the
// mock's 18% foreground hairline (Cancel ~80x40). APP_ACTION keeps its name for every existing caller; outline callers
// add APP_ACTION_SECONDARY after it.
// R15: every independently operable command target is at least 44x44px. The
// visual face is unchanged; APP_HIT_44 grows only the hit area, through a positioned ::after 3px above and below the
// padding box (44px for the bordered 40px pill, whose padding box is 38px; 46px without a border), never beside it, so a neighbour in the same row is
// never intercepted and a wrapped row 4px or more away is never reached. APP_ACTION includes it; a caller must not add
// absolute/fixed/sticky to the same element (that would replace `relative`).
export const APP_HIT_44 = "relative after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']";
export const APP_ACTION = `${APP_HIT_44} h-10 rounded-full px-[18px] text-sm font-medium`;
export const APP_ACTION_SECONDARY = "px-4 font-normal border-foreground/[0.18]";
// DESIGN R12-R18: one size set at every width (no max-sm:/max-lg: heights).
// APP_ACTION_ROW: a row action, the 32px outline pill (add it after the kit outline variant). Its hit area is 44px tall:
// a pseudo-element 7px above and below the 30px padding box (6px past the bordered pill), never beside it, so a
// neighbour in the same row (10px apart or more) is never intercepted; a pill narrower than 44px is widened to 44px.
export const APP_ACTION_ROW =
  "relative h-8 min-w-11 rounded-full px-3.5 text-[0.8125rem] font-normal border-foreground/[0.18] after:absolute after:inset-x-0 after:-inset-y-[7px] after:content-['']";
// APP_ACTION_DESTRUCTIVE (R18): a destructive opener is the outline pill with destructive-coloured text, last in its
// group; add it after APP_ACTION + APP_ACTION_SECONDARY (or APP_ACTION_ROW). The confirming button is the solid
// settings/draft-face.ts D31_DANGER_FILL pill, labelled verb + noun.
export const APP_ACTION_DESTRUCTIVE = "text-destructive hover:text-destructive";
// The overlay footer order (R12-R18): Cancel then the primary, at the end of the row. A page form keeps the primary then
// Cancel at the start.
export const APP_ACTION_OVERLAY_FOOTER = "flex flex-wrap items-center justify-end gap-2.5";

// The retained trailing cross-navigation of a Workspace list page ("Back to
// the Group", "All Groups", ...) as one quiet muted line. Same links, text, hrefs and roles; the accepted quiet treatment
// (neutral weight, no permanent underline or gold border, hover underline and a visible focus ring), muted at rest and
// foreground on hover or focus. Merged after the kit TextLink classes.
// Draft 3 link hierarchy: three tiers. Commands are buttons (kit Button/ButtonLink + APP_ACTION); filters
// are the segmented control (controls/segmented-filter.tsx); in-sentence navigation is a quiet gold link: body sans,
// sentence case, normal weight, inherited size, a thin gold underline at rest that strengthens on hover, and the shared
// visible focus ring. QUIET_LINK styles a native <a>/next Link; QUIET_LINK_WITHIN restyles kit TextLink descendants of a
// container (merged after the kit classes, so the kit source stays unaltered).
export const QUIET_LINK =
  "font-sans font-normal normal-case tracking-normal text-gold underline decoration-gold/50 decoration-1 underline-offset-4 transition-colors hover:decoration-gold focus-visible:decoration-gold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid focus-visible:outline-ring";
export const QUIET_LINK_WITHIN =
  "[&_[data-slot=text-link]]:border-b-0 [&_[data-slot=text-link]]:pb-0 [&_[data-slot=text-link]]:font-sans [&_[data-slot=text-link]]:text-[length:inherit] [&_[data-slot=text-link]]:font-normal [&_[data-slot=text-link]]:normal-case [&_[data-slot=text-link]]:tracking-normal [&_[data-slot=text-link]]:text-gold [&_[data-slot=text-link]]:underline [&_[data-slot=text-link]]:decoration-gold/50 [&_[data-slot=text-link]]:underline-offset-4 [&_[data-slot=text-link]:hover]:decoration-gold [&_[data-slot=text-link]:focus-visible]:outline-2 [&_[data-slot=text-link]:focus-visible]:outline-offset-4 [&_[data-slot=text-link]:focus-visible]:outline-solid [&_[data-slot=text-link]:focus-visible]:outline-ring";

export const QUIET_TRAIL_LINE ="mt-10 flex flex-wrap gap-x-8 gap-y-2";
export const QUIET_TRAIL_LINK =
  "border-b-0 pb-0 font-sans text-sm font-normal normal-case tracking-normal text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid focus-visible:outline-ring";

// TAP_TEXT gives a text link a 44 px hit layer.
export const TAP_TEXT = "relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:min-w-11 after:-translate-y-1/2 after:content-['']";
