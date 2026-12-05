import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { settingsBack, type Nav } from "@/lib/settings-model";

// Plan r5 §3.4 (copied): a destination's explicit Back link to the Settings section it was opened from. The href is
// assembled from closed parts only (settingsBack: fixed /settings, a validated Workspace hint, an allowlisted section
// key); no free-form return URL, no browser history. Props only; no server import. The frames draw a left-aligned 14px
// "‹ Settings" text link at the start of the column; "Back to " stays for assistive technology, so the accessible name
// is "Back to Settings".
export function SettingsBackLink({ nav }: { nav: Nav }) {
  return (
    <Link
      href={settingsBack(nav)}
      data-testid="settings-back-link"
      className="inline-flex items-center gap-1.5 self-start rounded-sm text-sm text-foreground/85 no-underline hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
    >
      <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only">Back to </span>
      Settings
    </Link>
  );
}
