"use client";

import { Menu, X } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

const subscribeNever = () => () => {};

// False for the server render and the hydration pass, true afterwards (the appearance-control precedent).
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

// The phone bar's menu of AppShell's opt-in entry variant (Plan r5), as a progressive enhancement. The header's
// utilities (appearance and the sign-in/account indicator, ordinary server-rendered links) are rendered exactly once,
// inside the panel below, so no test id, name or behaviour is duplicated:
// - server HTML and without JavaScript: no menu button; the panel is an ordinary in-flow row (wrapping under the bar on a
//   phone), so every link is present and reachable natively;
// - after hydration, below sm: the button shows and the panel is hidden until it opens, then drops under the bar. Escape
//   on the button or in the panel closes it and returns focus to the button (Escape inside the portalled appearance
//   popup is that popup's own and is not intercepted); focus leaving the menu (React-tree focus, so the portalled popup
//   counts as inside) and a pointerdown outside it close it;
// - from sm up: the button is display:none (not in the Tab order) and the panel shows inline at the right.
// DOM order is the visual order: the menu button, the wordmark (lead), the quiet Primary navigation (nav), then the panel.
// phoneOnly (recipient entry only) keeps the panel inside the phone menu and draws nothing at the right from sm up (the
// desktop recipient frames are brand-only). Unset = unchanged.
export function EntryPhoneMenu({ lead, nav, children, phoneOnly }: { lead: ReactNode; nav: ReactNode; children: ReactNode; phoneOnly?: boolean }) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Set by a pointerdown anywhere in the menu's React tree (portalled popup included) before the document listener runs.
  const pointerInside = useRef(false);

  useEffect(() => {
    if (!open) return;
    pointerInside.current = false;
    const onPointerDown = () => {
      if (!pointerInside.current) setOpen(false);
      pointerInside.current = false;
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const phonePanel = !hydrated
    ? "max-sm:w-full"
    : `${open ? "max-sm:flex" : "max-sm:hidden"} max-sm:absolute max-sm:inset-x-0 max-sm:top-full max-sm:z-40 max-sm:border-b max-sm:border-border max-sm:bg-background max-sm:px-[var(--vx-gutter)] max-sm:py-3`;

  return (
    <div
      ref={wrapperRef}
      data-testid="entry-menu"
      className="contents"
      onKeyDown={(e) => {
        // Escape from anywhere in the menu's own DOM (the button, the wordmark and quiet Primary link, the panel): the
        // wrapper's DOM boundary excludes the portalled appearance popup, whose Escape closes only that list. React
        // events bubble through portals, so the test is the native DOM containment of the event target.
        if (e.key !== "Escape" || !open) return;
        if (!wrapperRef.current?.contains(e.target as Node)) return;
        setOpen(false);
        buttonRef.current?.focus();
      }}
      onFocus={() => clearTimeout(blurTimer.current)}
      onBlur={() => {
        clearTimeout(blurTimer.current);
        // Focus that lands anywhere in this React tree (the next onFocus) cancels the close.
        blurTimer.current = setTimeout(() => setOpen(false), 0);
      }}
      onPointerDown={() => {
        pointerInside.current = true;
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid="entry-phone-menu"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Menu"
        onClick={() => setOpen((o) => !o)}
        className={`-ml-2 size-10 items-center justify-center rounded-full text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid ${hydrated ? "inline-flex sm:hidden" : "hidden"}`}
      >
        {open ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
      </button>
      {lead}
      {nav}
      <div id={panelId} data-testid="entry-utilities" className={`flex flex-wrap items-center gap-4 ${phoneOnly === true ? "sm:hidden" : "sm:ml-auto sm:flex"} ${phonePanel}`}>
        {children}
      </div>
    </div>
  );
}
