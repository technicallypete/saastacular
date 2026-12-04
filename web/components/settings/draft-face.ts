// G115 L1b (Draft 3.1 A-* / E-* frames; Draft 3 overrides the brand-kit visual scale on mock-backed screens, the kit
// motion, reduced motion and accessibility stay): the frames' shared faces as class strings, so every L1b page draws
// the same page column, 30px title, panel card, 15px card title, 12px muted hint, outline pill and gold text link.
// Presentation only (no behaviour, no data). The card is the opt-in panel surface (bg-panel: the default palette's
// darker card; a saved tenant palette keeps exactly its own card colour).

// The page column beside the rail: 16px phone gutter, 56px desktop inset, the frames' 760px content width.
export const D31_PAGE = "flex w-full min-w-0 max-w-[872px] flex-col gap-3.5 px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14";
// A-Packages draws a wider (860px content) column than the other Settings panes.
export const D31_PAGE_WIDE = "flex w-full min-w-0 max-w-[972px] flex-col gap-3.5 px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14";
// The page title (frame .h1: 30px / 700 / 1.15, -0.3px).
export const D31_TITLE = "m-0 font-sans text-[1.875rem] leading-[1.15] font-bold tracking-[-0.3px] text-foreground [overflow-wrap:anywhere]";
// A content card (frame .card: radius 18, hairline border, panel fill, 16/18 padding, 10px gap).
export const D31_CARD = "flex min-w-0 flex-col gap-2.5 rounded-[18px] border border-border bg-panel px-[18px] py-4 text-card-foreground";
// A card's title (frame .h3: 15px / 600) and section title (frame .h2: 18px / 600).
export const D31_CARD_TITLE = "m-0 font-sans text-[0.9375rem] leading-snug font-semibold text-foreground";
export const D31_H2 = "m-0 font-sans text-lg leading-snug font-semibold text-foreground";
// The muted 12px / 13px secondary lines (frame .xs.m / .s.m).
export const D31_HINT = "m-0 text-xs leading-normal text-muted-foreground";
export const D31_NOTE = "m-0 text-[0.8125rem] leading-normal text-muted-foreground";
// The gold kicker (frame .kick) and the muted group label (frame .sec). G115 owner fix on !258: the kicker keeps 6px
// below it, so it no longer touches the large heading it sits directly above.
export const D31_KICK = "mx-0 mt-0 mb-1.5 font-label text-[0.8125rem] leading-normal font-semibold tracking-[2.5px] text-gold uppercase";
export const D31_SEC = "m-0 mx-0.5 font-label text-[0.8125rem] leading-normal font-semibold tracking-[2px] text-muted-foreground uppercase";
// Pills: the outline (frame .btn2) and primary (frame .btn) 40px buttons, added to the kit Button's own variant.
// G121 AC3/R15: each carries the 44px-tall hit area, the same classes as controls/app-action.ts APP_HIT_44 (kept literal:
// this module has no imports); the face is unchanged.
export const D31_PILL = "relative after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-[''] h-10 rounded-full px-4 text-sm";
export const D31_PILL_PRIMARY = "relative after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-[''] h-10 rounded-full px-[18px] text-sm font-medium";
// G115 AC5 lane A1 (Draft 3.1 A-Package-Retire): the frame's solid destructive confirm (frame .btn.danger), added to the
// kit destructive variant; the dark label on the destructive token follows offboard-confirm.tsx (contrast).
// The kit destructive variant also sets dark:bg-destructive/20 and dark:hover:bg-destructive/30 (src/components/ui/
// button.tsx:14), which an unprefixed fill does not replace: in Dark the label (text-background) then sat on a 20% tint
// of the page colour. The dark: pair keeps the solid fill in both themes (offboard-confirm.tsx has no such variant).
export const D31_DANGER_FILL = "bg-destructive text-background hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90";
// The gold text link (frame .lnk).
export const D31_LINK = "text-gold underline decoration-gold/45 underline-offset-[3px] hover:decoration-gold";
// Owner decision 2026-11-23 (form fields 1:1 with Draft 3.1): fields take L1a's named shapes (controls/field-variants:
// FIELD for app screens). D31_FIELDS sets the frame's `.lbl` (13px / 500, 6px over the field) and `.xs .m` hint (12px
// muted) on every kit Field inside a container, so pinned label markup stays byte-identical.
export const D31_FIELDS =
  "[&_[data-slot=field]]:gap-1.5 [&_[data-slot=field-label]]:text-[13px] [&_[data-slot=field-label]]:leading-[1.5] [&_[data-slot=field-label]]:font-medium [&_[data-slot=field-description]]:text-xs [&_[data-slot=field-description]]:leading-[1.5] [&_[data-slot=field-description]]:text-muted-foreground";
// A key/value list (frame .kv: muted keys, 6/16 gaps, 14px).
export const D31_KV = "m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground";
// A bordered, unfilled list card with hairline rows (frame .list / .li), as the Settings index.
export const D31_LIST = "m-0 flex list-none flex-col divide-y divide-border/70 overflow-hidden rounded-[18px] border border-border p-0";
export const D31_ROW =
  "flex min-h-[50px] items-center gap-3 px-[18px] py-3.5 text-[0.9375rem] leading-[1.35] text-foreground no-underline transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";
// The frame's status badges (frame .bdg / .b-*): the dark frames' exact fills (globals.css --d31-* owned palette), with kit-token
// equivalents elsewhere (Light, saved palettes); neutral tones use the semantic tokens.
export const D31_BADGE = "inline-flex h-[22px] shrink-0 items-center rounded-[11px] px-[9px] text-xs font-semibold whitespace-nowrap";
export const D31_BADGE_TONE = {
  active: "bg-(--d31-badge-active-bg) text-(color:--d31-badge-active-fg)",
  draft: "bg-muted text-foreground/85",
  archived: "border border-border bg-transparent text-muted-foreground",
  warn: "bg-(--d31-badge-warn-bg) text-(color:--d31-badge-warn-fg)",
  ok: "bg-(--d31-badge-ok-bg) text-(color:--d31-badge-ok-fg)",
  proposed: "border border-dashed border-gold/70 bg-transparent text-gold",
} as const;
// G121 S2 (DESIGN R40/R50): the StatusBadge tones (controls/status-badge.tsx), built only from D31_BADGE and
// D31_BADGE_TONE plus semantic tokens; the D31_* values above are unchanged. Blue (primary) is never a badge.
export type StatusBadgeTone = "positive" | "neutral" | "outline" | "unavailable" | "attention" | "stopped" | "comingSoon";
export const STATUS_BADGE_TONE: Readonly<Record<StatusBadgeTone, string>> = {
  positive: D31_BADGE_TONE.ok,
  neutral: D31_BADGE_TONE.draft,
  outline: D31_BADGE_TONE.archived,
  unavailable: "border border-dashed border-border bg-transparent text-muted-foreground",
  attention: D31_BADGE_TONE.warn,
  stopped: "bg-destructive/10 text-destructive",
  comingSoon: D31_BADGE_TONE.proposed,
};
export const STATUS_BADGE_TONES: readonly StatusBadgeTone[] = ["positive", "neutral", "outline", "unavailable", "attention", "stopped", "comingSoon"];
// The fixed words of the Coming soon badge (the other tones carry the host's own status label).
export const COMING_SOON_BADGE_TEXT = "Coming soon";
export function statusBadgeClass(tone: StatusBadgeTone): string {
  return `${D31_BADGE} ${STATUS_BADGE_TONE[tone]}`;
}
// A Coming soon item in a list (R50): a dimmed row (muted text, never opacity, so the approved contrast holds), the badge
// trailing, no chevron.
export const COMING_SOON_ROW = "text-muted-foreground";
// A note box (frame .note, tones .n-*).
export const D31_NOTE_BOX = "rounded-[14px] border border-border bg-panel px-3.5 py-3 text-sm";
// A-States note tones (frame .n-bad / .n-warn / .n-info / .n-ok border and icon colours; light equivalents of the hue).
export const D31_NOTE_TONE = {
  bad: { box: "border-(color:--d31-note-bad)/45", icon: "text-(color:--d31-note-bad)" },
  warn: { box: "border-(color:--d31-note-warn)/45", icon: "text-(color:--d31-note-warn)" },
  info: { box: "border-(color:--d31-note-info)/35", icon: "text-(color:--d31-note-info)" },
  ok: { box: "border-(color:--d31-note-ok)/40", icon: "text-(color:--d31-note-ok)" },
} as const;
export type D31NoteTone = keyof typeof D31_NOTE_TONE;
// G115 sh2 (Draft 3.1 A-Package, E-Onboard, E-BizProfile): the one honest value of a frame slot whose fact core's read does
// not supply (a Plan count, a list position, a profile's Groups or domain). Visible text, never a number or a guess.
export const D31_UNAVAILABLE = "Not available";
