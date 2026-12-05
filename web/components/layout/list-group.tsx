import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// The shared list group (Plan r5). One bordered container (18px radius, hairline
// dividers between rows, the page surface) of rows with 18px side padding and a 52px minimum height. Two row forms:
// - ListGroupRow (simple): the whole row is ONE link (every part of it is inside the anchor, which fills the row), with
//   a decorative end chevron; nothing else in the row is interactive.
// - ListGroupActionRow (action): the title is its own link and the row ends with one separate row action or menu (the
//   caller's control); the two are siblings, never nested, and the title link does not stretch over the action.
// Optional parts of either: a leading avatar or icon, the 15px/500 title, a muted 12px one-line (truncated)
// description, a chips line and a trailing badge or text. Presentation only: no read, no state, no server-only import;
// callers pass already-read, escaped text.

export const LIST_GROUP = "m-0 grid min-w-0 list-none overflow-hidden rounded-[18px] border border-border bg-background p-0";
export const LIST_GROUP_ITEM = "min-w-0 border-b border-border last:border-b-0";
const ROW = "flex min-h-[52px] min-w-0 items-center gap-3 px-[18px] py-2.5";
const ROW_LINK = `${ROW} text-foreground no-underline hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring`;
export const LIST_GROUP_TITLE = "m-0 min-w-0 truncate font-sans text-[0.9375rem] leading-snug font-medium text-foreground";
export const LIST_GROUP_DESCRIPTION = "m-0 min-w-0 truncate font-sans text-xs leading-snug text-muted-foreground";
const CHIPS = "flex min-w-0 flex-wrap items-center gap-1.5 pt-0.5";
const LEADING = "flex shrink-0 items-center justify-center";
const TRAILING = "shrink-0 font-sans text-xs text-muted-foreground";
const TITLE_LINK =
  "text-foreground no-underline underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export type ListGroupParts = {
  leading?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  chips?: ReactNode;
  trailing?: ReactNode;
};

export function ListGroup({ label, labelledBy, className, testId, children }: { label?: string; labelledBy?: string; className?: string; testId?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} aria-labelledby={labelledBy} className={cn(LIST_GROUP, className)} data-testid={testId}>
      {children}
    </ul>
  );
}

function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Text({ title, description, chips }: Pick<ListGroupParts, "title" | "description" | "chips">) {
  return (
    <>
      {title}
      {description === undefined ? null : <span className={cn("block", LIST_GROUP_DESCRIPTION)}>{description}</span>}
      {chips === undefined ? null : <span className={CHIPS}>{chips}</span>}
    </>
  );
}

// Simple row: one link over the whole row; the chevron is decorative.
export function ListGroupRow({ href, leading, title, description, chips, trailing, testId }: ListGroupParts & { href: string; testId?: string }) {
  return (
    <li className={LIST_GROUP_ITEM} data-testid={testId}>
      <a href={href} className={ROW_LINK}>
        {leading === undefined ? null : <span className={LEADING}>{leading}</span>}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <Text title={<span className={cn("block", LIST_GROUP_TITLE)}>{title}</span>} description={description} chips={chips} />
        </span>
        {trailing === undefined ? null : <span className={TRAILING}>{trailing}</span>}
        <Chevron />
      </a>
    </li>
  );
}

// Action row: a separate title link and one row action or menu (the caller's control, e.g. a row action pill or a
// row menu trigger), side by side; no control is nested in another.
export function ListGroupActionRow({
  href,
  leading,
  title,
  description,
  chips,
  trailing,
  action,
  testId,
}: ListGroupParts & { href: string; action: ReactNode; testId?: string }) {
  return (
    <li className={LIST_GROUP_ITEM} data-testid={testId}>
      <div className={ROW}>
        {leading === undefined ? null : <span className={LEADING}>{leading}</span>}
        <div className="grid min-w-0 flex-1 gap-0.5">
          <Text
            title={
              <p className={LIST_GROUP_TITLE}>
                <a href={href} className={TITLE_LINK}>
                  {title}
                </a>
              </p>
            }
            description={description}
            chips={chips}
          />
        </div>
        {trailing === undefined ? null : <span className={TRAILING}>{trailing}</span>}
        <div className="flex shrink-0 items-center">{action}</div>
      </div>
    </li>
  );
}
