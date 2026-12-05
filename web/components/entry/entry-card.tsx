import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// The entry card (the signup page's raised panel; the tenant landing's join card). Props only.
// The title is the page's h1 unless titleLevel says otherwise; it is sentence case in the app's body face, not the kit's
// uppercase display Heading. Children are the existing working forms, notices and links.
export type EntryCardProps = {
  titleId: string;
  title: ReactNode;
  titleLevel?: 1 | 2;
  // Above the title (for example the StageIndicator).
  header?: ReactNode;
  // The title size of a frame that draws a smaller card title; omitted, unchanged.
  titleClassName?: string;
  className?: string;
  "data-testid"?: string;
  children: ReactNode;
};

export function EntryCard({ titleId, title, titleLevel = 1, header, titleClassName, className, children, ...rest }: EntryCardProps) {
  const Title = titleLevel === 1 ? "h1" : "h2";
  return (
    <div
      data-testid={rest["data-testid"]}
      // About 520px wide with 28px padding at 1440, the full width less a 16px gutter with 20px padding at 390; a 24px
      // radius at both.
      className={cn("w-full max-w-[32.5rem] rounded-3xl border bg-card p-5 text-card-foreground shadow-sm sm:p-7", className)}
    >
      {header}
      <Title id={titleId} className={cn("font-sans text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-[1.75rem]", header === undefined ? undefined : "mt-6", titleClassName)}>
        {title}
      </Title>
      {children}
    </div>
  );
}
