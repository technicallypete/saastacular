import type { ReactNode } from "react";

import { Section } from "@/components/vestive/layout";
import { cn } from "@/lib/utils";

// The entry composition's page band. Props only: no server import, no product name. "hero" is the left-aligned landing
// column (platform and tenant landings); "card" centres one EntryCard (the signup page and the recipient pages). The
// band keeps the kit Section (its rule and vertical rhythm) and adapts it by className only.
export type EntryFrameProps = {
  id: string;
  labelledBy: string;
  layout?: "hero" | "card";
  // A hero whose children lay out as two columns from lg (ENTRY_SPLIT); lifts the 56rem column cap from lg only.
  split?: boolean;
  className?: string;
  // An opt-in inset for one consumer's band, merged after the layout's own container classes (the default bands are
  // unchanged).
  insetClassName?: string;
  children: ReactNode;
};

// The entry hero's type is the body sans, not the kit's condensed display/label faces. Applied by the consumers as
// className on the kit Kicker/Heading/Text (merged over the kit's font-label/font-heading classes; the kit, font loader
// and theme stay unchanged). Kicker: 13px semibold, 3px tracking. Heading: bold sans, size and line pitch unchanged.
// Lead: ~16.5px on a phone; unchanged from sm.
export const ENTRY_KICKER = "font-sans text-[.8125rem] font-semibold tracking-[3px]";
export const ENTRY_HEADING = "font-sans font-bold tracking-[-1px]";
export const ENTRY_LEAD = "max-sm:text-[1.03rem]";

// The tenant landing's two desktop columns: the hero and the 360px join card with a 40px gap, constrained and centred
// to a 1200px container and centred vertically in the available desktop height; min-height only, so longer real content
// grows the band. Below lg the stacked column is unchanged.
export const ENTRY_SPLIT =
  "lg:mx-auto lg:grid lg:min-h-[calc(100svh-22rem)] lg:max-w-[75rem] lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:content-center lg:items-center lg:gap-x-10";

export function EntryFrame({ id, labelledBy, layout = "hero", split = false, className, insetClassName, children }: EntryFrameProps) {
  return (
    <Section
      id={id}
      aria-labelledby={labelledBy}
      data-entry-layout={layout}
      className={cn("border-b-0", className)}
      // The card band sits closer to the header than a marketing band (~56px at 1440, ~28px at 390) and keeps a 16px
      // phone gutter; the page scrolls normally (no fixed height or sticky element), so the card's last action stays
      // reachable at any viewport height. On a phone the hero band starts 16px under the control header and ends 40px
      // above the footer; from sm the kit section rhythm. The hero band is a 1280px column; the tenant split (75rem,
      // centred) is unchanged inside it.
      containerClassName={cn(layout === "card" ? "flex justify-center px-4 py-7 sm:px-[var(--vx-gutter)] sm:py-14" : "max-w-[80rem] max-sm:pt-4 max-sm:pb-10", insetClassName)}
    >
      {layout === "card" ? children : <div className={cn("max-w-[56rem]", split && ENTRY_SPLIT)}>{children}</div>}
    </Section>
  );
}
