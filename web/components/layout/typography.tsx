import * as React from "react";

import { Emph, Kicker as KitKicker, Text as KitText, TextLink as KitTextLink, type HeadingProps, type TextProps } from "@/components/vestive/typography";
import { cn } from "@/lib/utils";

import { PageHeading } from "./page-heading";

// The app-consumer face of the kit typography (Plan r5). The kit module is used unaltered; only
// its condensed marketing faces are overridden here, at the consumer:
// - Text variant="meta": the body sans at a quiet small size instead of the condensed marketing meta face.
// - TextLink: the body sans in sentence case (no display-face uppercase or wide tracking), still the gold underlined
//   anchor with the same element, attributes, data-slot and hover behaviour; its size follows the surrounding line.
// - Heading: the workspace PageHeading (body sans, sentence case, workspace scale), the same element, id and test id.
// - Kicker: the kit's own intentional uppercase eyebrow (not a heading), visual from the sm breakpoint up; on a phone it is
//   screen-reader only, so the compact phone header reads bar then title and the noun stays announced.
// Emph is the kit's own. A caller's className is merged last and wins, exactly as with the kit components.

export const APP_META = "font-sans text-sm leading-normal";
export const APP_LINK = "border-b pb-0.5 font-sans text-[1em] font-medium normal-case tracking-normal";

export function Text({ variant, className, ...props }: TextProps) {
  return <KitText variant={variant} className={cn(variant === "meta" ? APP_META : null, className)} {...props} />;
}

export function TextLink({ className, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <KitTextLink className={cn(APP_LINK, className)} {...props} />;
}

export function Kicker({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <KitKicker className={cn("max-sm:sr-only", className)} {...props} />;
}

// The application eyebrow over a page or section title, 13px/600,
// line height 1.3, uppercase with 2px tracking in the body sans (Geist; never the condensed display face), gold for a
// page kind or muted for a section label. Visible at every width (unlike Kicker); a decorative eyebrow repeated by the
// title passes aria-hidden itself. Not a heading.
export const EYEBROW = "m-0 font-sans text-[0.8125rem] leading-[1.3] font-semibold tracking-[2px] uppercase";
const EYEBROW_TONE = { gold: "text-gold", muted: "text-muted-foreground" } as const;
export type EyebrowTone = keyof typeof EYEBROW_TONE;

export function Eyebrow({ tone = "gold", className, ...props }: React.HTMLAttributes<HTMLParagraphElement> & { tone?: EyebrowTone }) {
  return <p data-eyebrow={tone} className={cn(EYEBROW, EYEBROW_TONE[tone], className)} {...props} />;
}

export function Heading(props: HeadingProps) {
  return <PageHeading {...props} />;
}

export { Emph };
