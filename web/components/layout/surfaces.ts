// OS005 (Plan r5; DESIGN R27, R28): the shared page column of a Workspace page whose trusted host set a level, as
// app-owned class strings. Sizes come from the page tokens on :where(html) in app/globals.css; no colour here.
// Pure strings: no React, safe in server and client modules. Literal strings so Tailwind's scanner sees them.
//
// The gutter is the shell's: a leveled content column (data-page-level) sets --vx-gutter to --app-gutter (16px below
// 640px, 32px from 640px, 56px from 1024px), so the kit Container's own `px-[var(--vx-gutter)]` is that gutter on both
// sides. Deferred hosts (no level) keep the shell's --vx-gutter default.

// The column on the kit Container (`containerClassName` of a Section; border-box, `mx-auto max-w-[var(--vx-container)]
// px-[var(--vx-gutter)]`): left-aligned at every width (content starts at the gutter, never centred, so titles line up
// from page to page) and at most the content width plus the two gutters. `content`: 880px (Root, Detail, Settings
// index); `form`: 720px (Task and Settings pages).
export const PAGE_COLUMN = {
  content: "mx-0 max-w-[calc(var(--container-content)_+_2*var(--vx-gutter))]",
  form: "mx-0 max-w-[calc(var(--container-form)_+_2*var(--vx-gutter))]",
} as const;

// The same column on a plain wrapper (a <div> or <section> that is not a kit Section, so it gets neither the Container's
// gutter padding nor the shell's first-Container top offset): the gutter on both sides, --spacing-page-top (24px) above
// the title block at every width, the page's bottom padding and the PAGE_COLUMN width, left-aligned. The host keeps its
// own flex/grid and gap classes beside it.
export const PAGE_PLAIN_COLUMN = {
  content:
    "w-full min-w-0 px-[var(--vx-gutter)] pt-[var(--spacing-page-top)] pb-7 lg:pb-14 mx-0 max-w-[calc(var(--container-content)_+_2*var(--vx-gutter))]",
  form: "w-full min-w-0 px-[var(--vx-gutter)] pt-[var(--spacing-page-top)] pb-7 lg:pb-14 mx-0 max-w-[calc(var(--container-form)_+_2*var(--vx-gutter))]",
} as const;

// R28: --spacing-page-top (24px) from the bar (or the top of the content column) to the title block. Applied by the shell
// to a leveled page's main region: the first Section's Container starts its content that far down (the trailing padding
// stays the Container's own).
export const PAGE_TOP_OFFSET = "[&>:first-child>[data-slot=container]]:pt-[var(--spacing-page-top)]";

// R28: --spacing-title (32px) from the title block to the first content. For a title block inside a column whose parts
// sit 18px apart: its bottom margin tops that gap up to --spacing-title.
export const TITLE_BLOCK_END = "mb-[calc(var(--spacing-title)_-_18px)]";

// A title block that is followed by its first content with no gap of the column's own (block flow): the whole
// --spacing-title below it.
export const TITLE_BLOCK_END_FULL = "mb-[var(--spacing-title)]";

// The Settings-page stack (the settings/draft-face D31_PAGE flex column, 14px between its parts) on the shared 720px
// column, and the bottom margin that tops its title block's 14px gap up to --spacing-title.
export const SETTINGS_PAGE_COLUMN =
  "flex flex-col gap-3.5 w-full min-w-0 px-[var(--vx-gutter)] pt-[var(--spacing-page-top)] pb-7 lg:pb-14 mx-0 max-w-[calc(var(--container-form)_+_2*var(--vx-gutter))]";
export const TITLE_BLOCK_END_14 = "mb-[calc(var(--spacing-title)_-_14px)]";

// The Draft 3 page stack (18px between its parts, 14px below 640px) without a width of its own, for a kit Section's
// containerClassName beside a PAGE_COLUMN width, and the bottom margin that tops its title block's gap up to
// --spacing-title at both gap sizes.
export const PAGE_STACK = "flex min-w-0 flex-col gap-[18px] max-sm:gap-3.5";
export const TITLE_BLOCK_END_STACK = "mb-[calc(var(--spacing-title)_-_18px)] max-sm:mb-[calc(var(--spacing-title)_-_14px)]";
// The same rhythm as a grid (without a width of its own), for hosts whose parts rely on grid placement (justify-self);
// TITLE_BLOCK_END_STACK tops its title block's gap up the same way.
export const PAGE_GRID_STACK = "grid min-w-0 gap-[18px] max-sm:gap-3.5";
