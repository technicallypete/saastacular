"use client";

import { useLinkStatus } from "next/link";

import { cn } from "@/lib/utils";

// A link filter's pending mark (inside a next/link segment, SegmentedFilter, TabNav, ViewSwitch): while that link's
// navigation is pending the segment reports aria-busy-like styling through data-pending on this mark. Decorative.
export function LinkPendingMark() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      data-filter-pending={pending ? "" : undefined}
      className={cn("inline-block size-1.5 shrink-0 rounded-full bg-current opacity-0 transition-opacity motion-reduce:transition-none", pending && "animate-pulse opacity-60 motion-reduce:animate-none")}
    />
  );
}
