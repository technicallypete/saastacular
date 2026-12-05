import { Check } from "lucide-react";

import { STAGE_STATE_TEXT } from "@/components/entry/entry-copy";
import { D31_BADGE_TONE } from "@/components/settings/draft-face";
import type { StageStep } from "@/lib/entry-model";
import { cn } from "@/lib/utils";

// The stage indicator, a view of the existing signup status (lib/entry-model.ts stageSteps). It is not navigation: an
// ordered list whose current item carries aria-current="step", each state also given in text for screen readers. Props
// only. It wraps at narrow widths (no horizontal scroll at 320).
// The opt-in "pill" face draws each step as a "1 · Account" pill (completed steps the ok tone, the others the neutral
// tone) with no connector; the list, aria-current, data attributes and screen-reader state text are the same as the
// default face.
export type StageIndicatorProps = { steps: readonly StageStep[]; label: string; className?: string; variant?: "line" | "pill" };

export function StageIndicator({ steps, label, className, variant = "line" }: StageIndicatorProps) {
  if (variant === "pill") {
    return (
      <ol aria-label={label} data-testid="entry-stages" className={cn("m-0 flex list-none flex-wrap items-center gap-2 p-0 text-xs", className)}>
        {steps.map((step, index) => (
          <li key={step.id} data-stage={step.id} data-state={step.state} aria-current={step.state === "current" ? "step" : undefined} className="flex">
            <span className={cn("rounded-full px-2 py-[3px] leading-4 font-semibold", step.state === "complete" ? D31_BADGE_TONE.ok : D31_BADGE_TONE.draft)}>
              {index + 1} · {step.label}
            </span>
            <span className="sr-only">({STAGE_STATE_TEXT[step.state]})</span>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ol aria-label={label} data-testid="entry-stages" className={cn("m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-2 p-0 text-xs", className)}>
      {steps.map((step, index) => (
        <li
          key={step.id}
          data-stage={step.id}
          data-state={step.state}
          aria-current={step.state === "current" ? "step" : undefined}
          className="flex items-center gap-1.5"
        >
          {index > 0 ? <span aria-hidden="true" className="mr-0.5 block h-px w-6 bg-foreground/20" /> : null}
          {/* A completed step is a filled lime badge, the current step a filled primary one: 12px steps, 18px badges with
              an 11px bold mark, 8px apart with a 24px 20% connector. */}
          <span
            aria-hidden="true"
            className={cn(
              "flex size-[18px] shrink-0 items-center justify-center rounded-full border text-[11px] font-bold",
              step.state === "complete" && "border-lime bg-lime text-ink",
              step.state === "current" && "border-primary bg-primary text-primary-foreground",
              step.state === "upcoming" && "border-muted-foreground text-muted-foreground",
            )}
          >
            {step.state === "complete" ? <Check className="size-2.5" strokeWidth={3.5} /> : index + 1}
          </span>
          <span className={step.state === "current" ? "font-medium text-foreground" : "text-muted-foreground"}>{step.label}</span>
          <span className="sr-only">({STAGE_STATE_TEXT[step.state]})</span>
        </li>
      ))}
    </ol>
  );
}
