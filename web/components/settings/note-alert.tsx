import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type * as React from "react";

import { D31_NOTE_BOX, D31_NOTE_TONE, type D31NoteTone } from "@/components/settings/draft-face";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

// Plan r5 §3.4 (copied): page state notices in the frame's note face, adapted at the call site (the kit Alert stays
// unaltered): the 14px-radius note with the tone's border and a leading icon (the kit grid puts the title and description
// beside it). Without an explicit tone the kit variant decides it: destructive (a refusal or an invalid answer) is "bad"
// (circle), any other notice of these forms (a conflict, an unknown outcome) is "warn" (triangle). Copy, roles, test ids
// and data attributes pass through unchanged. The kit recolours a direct svg child with text-current (a variant rule
// ordered after plain utilities), so the icon's tone colour is the important form of D31_NOTE_TONE[tone].icon (literal
// for the scanner).
const ICON = { bad: CircleAlert, warn: TriangleAlert, info: Info, ok: CircleCheck } as const;
const ICON_TONE: Readonly<Record<D31NoteTone, string>> = {
  bad: "text-(color:--d31-note-bad)!",
  warn: "text-(color:--d31-note-warn)!",
  info: "text-(color:--d31-note-info)!",
  ok: "text-(color:--d31-note-ok)!",
};

export function NoteAlert({ tone, className, children, ...props }: React.ComponentProps<typeof Alert> & { tone?: D31NoteTone }) {
  const t: D31NoteTone = tone ?? (props.variant === "destructive" ? "bad" : "warn");
  const Icon = ICON[t];
  return (
    <Alert {...props} data-tone={t} className={cn(D31_NOTE_BOX, D31_NOTE_TONE[t].box, className)}>
      <Icon aria-hidden="true" className={ICON_TONE[t]} />
      {children}
    </Alert>
  );
}
