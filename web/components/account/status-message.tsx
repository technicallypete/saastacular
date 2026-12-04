import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { D31_NOTE_BOX, D31_NOTE_TONE, type D31NoteTone } from "@/components/settings/draft-face";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

type StatusMessageProps = {
  // Fixed text chosen by the page from a closed map; never a value read from the request.
  message: string | undefined;
  className?: string;
  // Plan r5: opt-in note face, the 14px-radius note with the tone's border and leading icon. Omitted, the message keeps
  // its existing kit face (every current caller is unchanged).
  tone?: D31NoteTone;
  // Optional inline action (a plain link) after the message in the tone face; omitted, nothing changes.
  action?: ReactNode;
  // An in-place settlement's outcome (a refusal shown without a redirect) may opt into the assertive alert role so it is
  // announced at once; omitted, the polite status role stays.
  urgent?: boolean;
};

const ICON = { bad: CircleAlert, warn: TriangleAlert, info: Info, ok: CircleCheck } as const;
// The kit Alert colours its leading svg with a child variant (*:[svg]:text-current), which outranks a class on the icon
// itself, so the tone colour is set through that same child variant on the Alert (tailwind-merge replaces the kit's
// text-current), only on this opt-in tone face; the default face is unchanged.
const TONE_SVG: Readonly<Record<D31NoteTone, string>> = {
  bad: "*:[svg]:text-(color:--d31-note-bad)",
  warn: "*:[svg]:text-(color:--d31-note-warn)",
  info: "*:[svg]:text-(color:--d31-note-info)",
  ok: "*:[svg]:text-(color:--d31-note-ok)",
};

// A page-level outcome message in a polite status region: the kit Alert, whose own role is replaced by status (an
// outcome notice is polite, never assertive). Renders nothing without a message. className carries layout only.
export function StatusMessage({ message, className, tone, action, urgent = false }: StatusMessageProps) {
  if (message === undefined) return null;
  const role = urgent ? "alert" : "status";
  if (tone === undefined) {
    return (
      <Alert role={role} data-testid="status-message" className={className}>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
    );
  }
  const Icon = ICON[tone];
  return (
    <Alert role={role} data-testid="status-message" data-tone={tone} className={cn(D31_NOTE_BOX, D31_NOTE_TONE[tone].box, "text-foreground", TONE_SVG[tone], className)}>
      <Icon aria-hidden="true" className={D31_NOTE_TONE[tone].icon} />
      <AlertDescription className="text-foreground">
        {message}
        {action === undefined ? null : <> {action}</>}
      </AlertDescription>
    </Alert>
  );
}
