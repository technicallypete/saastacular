"use client";

import { Check, Copy, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

// OS008 (Plan r3 §5.3; ports G123's picker address): the Account page's Workspace address, shown to every signed-in member
// of the Organization on a tenant host. The origin arrives from the server (workspaceAddress in friendly-address-client.ts:
// core's friendly origin while the friendly address is on and the short name redirects, otherwise the request's own
// origin), so the selectable host[:port] renders in the server HTML without script. Copy needs script, so (Codex ruling,
// handoff e827f373) the Copy control renders only once the page is interactive (appearance-control.tsx's hydration
// pattern); without script the page shows the selectable address alone and no inert control. Copy writes the full origin
// with its scheme. A missing or refusing navigator.clipboard is a failure, announced, and the address stays selectable
// text. No host is ever hardcoded.

const subscribeNever = () => () => {};

// False for the server render and the hydration pass, true afterwards (no effect and no state update).
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

type CopyState = "idle" | "copied" | "failed";
type Clipboard = { writeText: (text: string) => Promise<void> } | undefined;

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
// the hidden " workspace address"); the full sentence goes to the screen-reader status region.
const WORD: Readonly<Record<CopyState, string>> = { idle: "Copy", copied: "Copied", failed: "Not copied" };

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

export function WorkspaceAddress({ origin }: { origin: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const hydrated = useHydrated();
  const host = new URL(origin).host;
  return (
    <span data-testid="account-workspace-address" className="flex items-center gap-2">
      <span data-testid="account-workspace-address-value" className="min-w-0 flex-1 select-text [overflow-wrap:anywhere]">
        {host}
      </span>
      {hydrated ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="account-workspace-address-copy"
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
          <span className="sr-only"> workspace address</span>
        </Button>
      ) : null}
      <span data-testid="account-workspace-address-status" role="status" aria-live="polite" className="sr-only">
        {STATUS[state]}
      </span>
    </span>
  );
}
