import { Heading, type HeadingProps } from "@/components/vestive/typography";
import { cn } from "@/lib/utils";

// Contract (Plan r5): PageHeading takes exactly the kit Heading's props (level
// 1 | 2 | 3, optional `as`, id, data-testid, className, children) and renders the same element, id and test id; it only
// overrides the kit's classes: the body sans, sentence case (never the Oswald all-caps display face) and a workspace
// scale (h1 2xl/3xl, h2 xl, h3 base), the approved reading composition. The kit's Heading is
// used unaltered; an intentional uppercase label (Kicker) is not a heading and is not touched. A caller's className is
// merged last and wins.
const SCALE = {
  1: "text-2xl leading-tight sm:text-3xl",
  2: "text-xl leading-snug",
  3: "text-base leading-snug",
} as const;

// The application heading scale, one
// size at every width, opted into by a host with scale="app": the page title (h1) 30px/700, line height 1.15, -0.3px
// tracking; a section heading (h2) 20px/600, 1.25; a subheading (h3) 15px/600, 1.35. Body sans, sentence case. The
// default ("workspace") scale above is unchanged for the hosts that have not adopted it.
const APP_SCALE = {
  1: "text-[1.875rem] leading-[1.15] font-bold tracking-[-0.3px]",
  2: "text-xl leading-[1.25] font-semibold tracking-normal",
  3: "text-[0.9375rem] leading-[1.35] font-semibold tracking-normal",
} as const;

export type PageHeadingScale = "workspace" | "app";

export function PageHeading({ level = 2, scale = "workspace", className, ...props }: HeadingProps & { scale?: PageHeadingScale }) {
  const size = scale === "app" ? APP_SCALE[level ?? 2] : SCALE[level ?? 2];
  return <Heading level={level} className={cn("font-sans font-semibold normal-case tracking-normal", size, className)} {...props} />;
}
