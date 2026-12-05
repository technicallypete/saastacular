"use client";

import { Check, Copy, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

// OS005 (Plan r5 §3.1): the tenant's public Organization address inside the Workspace/profile picker, under the
// Organization-name heading, in every picker state (Workspaces listed, unavailable, empty). Without a friendly origin
// the address is the active host the person is on: the browser's own location origin (scheme, host and any port; never
// a path, query, invitation code or fragment), which already covers a supported custom domain and a preview port. No
// host is ever hardcoded. The server snapshot is null, so the server render and the first client render agree (no
// hydration mismatch); the row appears once the client origin is known.
// Copy follows the existing clipboard pattern: a missing or refusing navigator.clipboard is a failure, announced, and
// the address stays selectable text. The button is a plain native button inside the non-modal popover, so pressing it
// neither closes the popup nor the phone drawer.

type CopyState = "idle" | "copied" | "failed";
type Clipboard = { writeText: (text: string) => Promise<void> } | undefined;

const noSubscribe = () => () => {};
const clientOrigin = () => {
  const o = window.location.origin;
  return /^https?:\/\/[^/?#]+$/.test(o) ? o : null;
};
const serverOrigin = () => null;

export async function copyAddress(clipboard: Clipboard, address: string): Promise<CopyState> {
  if (clipboard === undefined || typeof clipboard.writeText !== "function") return "failed";
  try {
    await clipboard.writeText(address);
    return "copied";
  } catch {
    return "failed";
  }
}

const STATUS: Readonly<Record<CopyState, string>> = {
  idle: "",
  copied: "Address copied.",
  failed: "Couldn't copy. Select the address to copy it.",
};

// The button's word per state, screen-reader text only (the button is icon-only; its accessible name is this word plus
// the hidden " organization address"); the full sentence goes to the screen-reader status region.
const WORD: Readonly<Record<CopyState, string>> = { idle: "Copy", copied: "Copied", failed: "Not copied" };

// The shell's solid focus outline, so the compact icon button's keyboard focus is clearly visible.
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

// Under the launcher's Organization-name heading, one row: the selectable host[:port] (no scheme, no visible label).
// The address takes the remaining width and wraps a long domain; Copy is a compact icon-only button at the row's end.
// Its icon shows the state (copy, then a check when copied, a cross when the copy failed); the word is screen-reader
// text and the status region announces the outcome. The label "Organization address" is screen-reader text only; Copy
// still writes the full origin with its scheme.
// friendlyOrigin is core's friendly origin (https://<label>.<base>[:port]), bound by the caller to lib/shell-data's
// friendlyOrigin read: non-null only while the Organization's friendly address is on and routable; it is then the
// address shown and copied, in the server render too. Otherwise (off, ineligible, unknown or no read) the row is the
// browser's own location origin.
export function OrganizationAddress({ friendlyOrigin = null }: { friendlyOrigin?: string | null } = {}) {
  const located = useSyncExternalStore(noSubscribe, clientOrigin, serverOrigin);
  const origin = friendlyOrigin ?? located;
  const [state, setState] = useState<CopyState>("idle");
  if (origin === null) return null;
  const host = new URL(origin).host;
  return (
    <div data-testid="launcher-organization-address" className="flex items-center gap-2 px-3 pb-1">
      <span className="sr-only">Organization address</span>
      <span data-testid="launcher-organization-address-value" className="min-w-0 flex-1 text-sm leading-snug text-foreground select-text [overflow-wrap:anywhere]">
        {host}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="launcher-organization-address-copy"
        data-copy-state={state}
        className={`size-8 shrink-0 px-0 ${FOCUS}`}
        onClick={async () => {
          setState(await copyAddress(typeof navigator === "undefined" ? undefined : navigator.clipboard, origin));
        }}
      >
        {state === "copied" ? (
          <Check aria-hidden="true" className="text-gold" />
        ) : state === "failed" ? (
          <X aria-hidden="true" className="text-destructive" />
        ) : (
          <Copy aria-hidden="true" />
        )}
        <span className="sr-only">{WORD[state]}</span>
        <span className="sr-only"> organization address</span>
      </Button>
      <span data-testid="launcher-organization-address-status" role="status" aria-live="polite" className="sr-only">
        {STATUS[state]}
      </span>
    </div>
  );
}
