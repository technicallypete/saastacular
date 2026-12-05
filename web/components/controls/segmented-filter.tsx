import Link from "next/link";

import { cn } from "@/lib/utils";

import { LinkPendingMark } from "./link-pending-mark";

// Filters are a segmented control (Plan r5; for example "Members · 6 | Pending invitations · 2", "All records |
// Requested · 0" or "Active | Inactive | Any status"), never buttons or
// gold links. One rounded pill group with a hairline border; each segment is a rounded-full item, muted at rest, the
// selected one filled with the muted surface in foreground medium weight. Existing semantic tokens only (no new colour).
//
// Segments are plain links (deep-linkable GET filters that work without JavaScript); the selected one carries
// aria-current="true". A client consumer that switches local state with buttons applies SEGMENTED_GROUP/SEGMENTED_ITEM to
// its own native buttons and sets aria-pressed or aria-current itself; the selected styling follows either attribute.
// Several groups sit side by side in a SEGMENTED_ROW. Focus keeps the shared visible ring.
export const SEGMENTED_ROW = "flex flex-wrap items-center gap-3";
// Wrapped rows sit 12px apart (gap-y-3), so the uniform segments' 44px areas (6px above and below a 32px
// face) never overlap a segment on the next row; segments in one row keep their 2px gap (the area never extends sideways).
export const SEGMENTED_GROUP = "inline-flex max-w-full flex-wrap items-center gap-x-0.5 gap-y-3 rounded-full border border-border bg-background p-1";
export const SEGMENTED_ITEM =
  "inline-flex min-h-8 items-center gap-1 rounded-full px-3 text-sm whitespace-nowrap text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=true]:bg-muted aria-[current=true]:font-medium aria-[current=true]:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid max-sm:min-h-9";

// The one size at every width, opt-in through size="uniform" (SEGMENTED_ITEM keeps
// its value for its current callers): a 32px segment with a 44px-tall hit area above and below only, so the
// neighbouring segments are never intercepted. A SegmentedFilter is a closed set of at most five status states.
export const SEGMENTED_ITEM_UNIFORM =
  "relative inline-flex min-h-8 items-center gap-1 rounded-full px-3 text-sm whitespace-nowrap text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=true]:bg-muted aria-[current=true]:font-medium aria-[current=true]:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']";
export const SEGMENTED_MAX_ITEMS = 5;

export type SegmentedFilterItem = Readonly<{
  key: string;
  label: string;
  href: string;
  // Optional count shown after a middle dot ("Members · 6"); a null count (unknown) shows the label alone.
  count?: number | null;
  testId?: string;
}>;

export function segmentLabel(label: string, count?: number | null): string {
  return count === undefined || count === null ? label : `${label} · ${count}`;
}

export function SegmentedFilter({
  label,
  items,
  selected,
  className,
  testId,
  size = "default",
}: {
  // Accessible name of the group ("Membership view", "Status").
  label: string;
  items: readonly SegmentedFilterItem[];
  selected: string | null;
  className?: string;
  testId?: string;
  // "uniform" draws SEGMENTED_ITEM_UNIFORM (one size at every width); "default" keeps SEGMENTED_ITEM.
  size?: "default" | "uniform";
}) {
  // Each segment stays a plain GET link (direct load, reload, script off); with script the framework
  // navigates in place (no document reload) and records history (Back/Forward restore the selection); the server read
  // re-renders the results. Only the opted-in size="uniform" consumers keep the scroll position and mark the pending
  // segment; default callers keep the framework's default scroll behaviour (the prop is left unset for them).
  const uniform = size === "uniform";
  return (
    <nav aria-label={label} data-testid={testId} data-slot="segmented-filter" className={cn(SEGMENTED_GROUP, className)}>
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          prefetch={false}
          {...(uniform ? { scroll: false } : {})}
          data-testid={item.testId}
          data-segment={item.key}
          aria-current={item.key === selected ? "true" : undefined}
          className={uniform ? SEGMENTED_ITEM_UNIFORM : SEGMENTED_ITEM}
        >
          {segmentLabel(item.label, item.count)}
          {uniform ? <LinkPendingMark /> : null}
        </Link>
      ))}
    </nav>
  );
}
