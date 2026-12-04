import type { WorkspacePageHead } from "@/components/layout/workspace-shell";

// OS005 (Plan r5 §3.5): the work-form frame constants the Workspace shell's form hosts use. App-owned class constants
// only; the pinned kit is unaltered (tailwind-merge in the kit's cn replaces its defaults).
// The shell's phone header for a work form is the "dedicated" bar (round Back + centred title, hairline) with the large
// H1 kept below it. A host passes WORK_FORM_SHELL_VARIANT and workFormHead(...) to its frame, and marks its in-content
// back link phoneBar. `back` is a same-host route the host already built.
export const WORK_FORM_SHELL_VARIANT = "dedicated" as const;
export function workFormHead(title: string, back: Readonly<{ href: `/${string}`; label: string }>): WorkspacePageHead {
  return { title, titleText: title, back: { href: back.href, label: `Back to ${back.label}` } };
}
// The 30px/700 form title.
export const WORK_FORM_TITLE = "m-0 font-sans text-[1.875rem] leading-[1.15] font-bold normal-case tracking-[-0.3px] [overflow-wrap:anywhere]";
// The variant whose phone bar is anchored to the bottom of the view even when the form is shorter than the view (a sticky
// bar would sit under the card mid-page). It reuses the dedicated views' pinned footer (fixed, 10px over and 22px under
// the pills, top rule on the page fill) with the safe-area inset kept clear; the bar stays last in the form's DOM, so
// keyboard order is fields, primary, Cancel. A host using it also puts WORK_FORM_ANCHOR_ROOM on the form so the last
// field can scroll clear of the bar. Desktop (sm and up) is the unchanged in-flow row.
export const WORK_FORM_ACTIONS_ANCHORED =
  "flex flex-wrap items-center gap-2.5 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-30 max-sm:gap-2 max-sm:border-t max-sm:border-border max-sm:bg-background max-sm:px-4 max-sm:pt-2.5 max-sm:pb-[max(1.375rem,calc(env(safe-area-inset-bottom)+0.75rem))]";
export const WORK_FORM_ANCHOR_ROOM = "max-sm:pb-[calc(6rem+env(safe-area-inset-bottom))]";
