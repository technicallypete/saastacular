import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// OS005 (Plan r5 §3.1): framing only, no form framework. A FormFrame gives a form a labelled section, an optional
// description and a status slot near its heading; the child owns the <form>, its fields (kit Field), validation, native
// or hydrated submit (PendingSubmit), Save/Confirm/Cancel, durable intent keys, stale/unknown recovery and destination.
// Opening, closing or moving the frame (for example inside the detail panel) never submits and never resets the child.

type FormFrameProps = {
  // A page-unique name; the heading id is derived from it.
  name: string;
  title: string;
  description?: ReactNode;
  // The owning form's current outcome message (for example StatusMessage), shown under the heading.
  status?: ReactNode;
  children: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
  // The opt-in card face (18px radius, panel surface, 16/18 padding, the 15px semibold card title, the 12px muted
  // description). Default "frame" is unchanged for current callers.
  face?: "frame" | "card";
};

const CARD_SECTION = "grid min-w-0 gap-4 rounded-[18px] border border-border bg-panel px-[18px] py-4 text-card-foreground";
const CARD_TITLE = "m-0 font-sans text-[0.9375rem] leading-snug font-semibold text-foreground";
const CARD_DESCRIPTION = "m-0 font-sans text-xs leading-normal text-muted-foreground";

// The frame is a rounded bordered card with the frame's padding and a quiet header (small sentence-case label in the
// body sans at the label size, description in muted small text). Existing semantic border/card classes only, no colour
// value. The submit row stays inside the child's <form> (a footer slot outside the form could not hold its submit), so
// the child composes the helper-left / primary-right footer; FormFrame adds no actions prop. className still overrides.
export function FormFrame({ name, title, description, status, children, headingLevel = 3, className, face = "frame" }: FormFrameProps) {
  const headingId = `form-frame-${name}`;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const card = face === "card";
  return (
    <section
      aria-labelledby={headingId}
      data-slot="form-frame"
      data-face={card ? "card" : undefined}
      data-testid={`form-frame-${name}`}
      className={cn(card ? CARD_SECTION : "grid gap-4 rounded-3xl border border-border bg-card p-5 text-card-foreground sm:px-6", className)}
    >
      <div className="grid gap-1">
        <Heading id={headingId} className={card ? CARD_TITLE : "m-0 font-sans text-[length:var(--app-label-size,0.8125rem)] leading-snug font-medium"}>
          {title}
        </Heading>
        {description === undefined ? null : <p className={card ? CARD_DESCRIPTION : "m-0 text-sm text-muted-foreground"}>{description}</p>}
      </div>
      {status === undefined ? null : <div data-slot="form-frame-status">{status}</div>}
      {children}
    </section>
  );
}
