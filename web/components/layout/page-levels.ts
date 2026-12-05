// The trusted host page's level, a render-only literal chosen by server page code (never a query
// value, header, cookie or pathname inference). A WorkspacePageHead with a level draws the shared PageHeader bar below
// 1024px in place of the two legacy phone heads, and the content column carries the level as data-page-level so the
// scoped gutter and title offset apply to that column only. No level: the shell output is unchanged.
// A detail host that sets a level may also set desktopBar (the same bar from 1024px).
export const PAGE_LEVELS = ["root", "detail", "task", "settings"] as const;

export type PageLevel = (typeof PAGE_LEVELS)[number];

export function isPageLevel(value: unknown): value is PageLevel {
  return typeof value === "string" && (PAGE_LEVELS as readonly string[]).includes(value);
}
