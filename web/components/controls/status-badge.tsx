import type * as React from "react";

import { statusBadgeClass, type StatusBadgeTone } from "@/components/settings/draft-face";
import { cn } from "@/lib/utils";

export type { StatusBadgeTone } from "@/components/settings/draft-face";

// The one status badge (Plan r5), a 22px pill with 12px semibold text from settings/draft-face.ts
// D31_BADGE and D31_BADGE_TONE. Tones: positive (ok), neutral (draft), outline (archived), unavailable (dashed border,
// muted text), attention (warn) and stopped (destructive tint).
// Presentation only: the host supplies its already-authorized status label; the badge never implies an action. Blue is
// never a badge.
export function StatusBadge({
  tone,
  children,
  className,
  testId,
  hidden = false,
}: {
  tone: StatusBadgeTone;
  // The host's visible status label.
  children?: React.ReactNode;
  className?: string;
  testId?: string;
  // aria-hidden where the row's own text already says the status.
  hidden?: boolean;
}) {
  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      data-testid={testId}
      aria-hidden={hidden ? "true" : undefined}
      className={cn(statusBadgeClass(tone), "font-sans", className)}
    >
      {children}
    </span>
  );
}
