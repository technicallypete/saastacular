import type { ReactNode } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

import { readStatePresentation, type ReadKind } from "./layout-state";

export type { ReadKind } from "./layout-state";

// The shared presentation of a read's outcome. The host maps its own result and
// supplies all copy: ok → "current" (or "empty"/"partial" when its complete/incomplete fact says so), an unknown outcome
// → "unavailable", a restriction the host may name → "restricted"; a refusal the page hides renders no ReadState at all.
// "partial" shows its notice above the content it did read; "empty", "unavailable", "restricted" and "loading" show
// only the notice. The frame never invents a count, a zero or a completeness claim.

type ReadStateProps = {
  kind: ReadKind;
  // The notice's title and detail (required for every kind but "current").
  title?: string;
  detail?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  testId?: string;
  className?: string;
  // The opt-in first-use empty face for kind "empty": a bordered block with the title ("No
  // {Plural} yet"), one sentence on what the thing is for, and the primary create action only when the host passes one
  // (only for a viewer who may create). Filtered-empty, first-use Home, unavailable and restricted keep the notice face,
  // so the states stay distinct. Default "notice" (unchanged for current callers).
  face?: "notice" | "block";
};

export const READ_STATE_EMPTY_BLOCK = "grid min-w-0 justify-items-start gap-2 rounded-[18px] border border-border px-[18px] py-6";
export const READ_STATE_EMPTY_TITLE = "m-0 font-sans text-[0.9375rem] leading-snug font-semibold text-foreground";
export const READ_STATE_EMPTY_DETAIL = "m-0 max-w-prose font-sans text-sm leading-normal text-muted-foreground";

export function ReadState({ kind, title, detail, action, children, testId, className, face = "notice" }: ReadStateProps) {
  const p = readStatePresentation(kind);
  if (kind === "empty" && face === "block" && title !== undefined) {
    return (
      <div data-read-state={kind} data-read-face="block" data-testid={testId} className={cn("grid gap-4", className)}>
        <div role="status" data-slot="read-state-notice" className={READ_STATE_EMPTY_BLOCK}>
          <p className={READ_STATE_EMPTY_TITLE}>{title}</p>
          {detail === undefined ? null : <p className={READ_STATE_EMPTY_DETAIL}>{detail}</p>}
          {action === undefined ? null : <div className="mt-2 flex flex-wrap items-center gap-2.5">{action}</div>}
        </div>
      </div>
    );
  }
  return (
    <div data-read-state={kind} data-testid={testId} aria-busy={p.busy ? true : undefined} className={cn("grid gap-4", className)}>
      {p.notice && title !== undefined ? (
        // A changing outcome is announced politely; the kit Alert's assertive role is reserved for errors elsewhere.
        // The frame's card treatment (rounded border, frame padding), a quiet sentence-case title in the
        // body sans and, when the host gives an action, a footer row with the action at the right under the detail.
        // Classes only; the Alert, its role, slots and the two paragraphs are unchanged.
        <Alert role="status" data-slot="read-state-notice" className="rounded-3xl px-5 py-4 sm:px-6">
          <AlertTitle className="font-sans text-[length:var(--app-card-title-size,1.0625rem)] leading-snug font-semibold normal-case tracking-normal">
            {title}
          </AlertTitle>
          {detail === undefined && action === undefined ? null : (
            <AlertDescription>
              {detail === undefined ? null : <p>{detail}</p>}
              {action === undefined ? null : <p className="mt-3 flex w-full flex-wrap items-center justify-end gap-3">{action}</p>}
            </AlertDescription>
          )}
        </Alert>
      ) : null}
      {p.content ? children : null}
    </div>
  );
}
