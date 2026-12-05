"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefCallback, type RefObject } from "react";

import { cn } from "@/lib/utils";

// The one shared drag handle and swipe-to-close gesture for phone bottom sheets. The drag starts
// on the handle only (`touch-action: none` there), so ordinary content scrolling never moves the sheet. While dragging,
// the sheet follows the finger through the CSS `translate` property, which composes with the kit's own enter/exit
// `transform` keyframes instead of fighting them. A completed downward swipe sets the sheet travelling offscreen and
// calls the host's existing close path (`onDismiss`), so every dismissal guard, history entry, draft rule and focus
// return stays the host's. If the host refuses (its `open` is still true after the request), the sheet returns to its
// open position and stays usable. A short, canceled or reversed drag returns. Reduced motion: no travel animation.
// The handle is decorative (`aria-hidden`); each host keeps its accessible Close control, Escape and Back.

export type SheetSwipeOptions = {
  // The host's open state: a dismissal that leaves it true was refused, and the sheet returns.
  open: boolean;
  // The host's existing close path (the same one its Close control and Back use).
  onDismiss: () => void;
  // The element that travels. Default: the handle's enclosing kit dialog popup.
  sheetRef?: RefObject<HTMLElement | null>;
};

export type SheetSwipe = {
  handleProps: {
    // Registers the handle's non-passive touchmove guard (see handleTouchGuard).
    ref: RefCallback<HTMLElement>;
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
    onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  };
};

// A completed swipe: dragged at least a quarter of the sheet (capped), or flicked downward past a small distance.
const DISTANCE_FRACTION = 0.25;
const DISTANCE_CAP = 160;
const FLICK_DISTANCE = 32;
const FLICK_VELOCITY = 0.5; // px per ms
const REVERSE_VELOCITY = -0.1; // px per ms: the last movement went back up
const VELOCITY_WINDOW = 100; // ms of samples used for the release velocity
const RETURN_MS = 200;
const TRAVEL_MS = 220;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
const DEFAULT_SHEET = '[data-slot="dialog-content"]';

type Drag = { pointerId: number; startY: number; sheet: HTMLElement; samples: { y: number; t: number }[] };

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function place(sheet: HTMLElement, offset: number, durationMs: number) {
  sheet.style.transition = durationMs > 0 ? `translate ${durationMs}ms ${EASE}` : "none";
  sheet.style.translate = offset === 0 ? "" : `0 ${offset}px`;
}

function clear(sheet: HTMLElement) {
  sheet.style.transition = "";
  sheet.style.translate = "";
  delete sheet.dataset.sheetSwipe;
}

// Returns the sheet to its open position (animated unless reduced motion) and clears the inline styles afterwards.
function settle(sheet: HTMLElement) {
  if (reducedMotion() || sheet.style.translate === "") {
    clear(sheet);
    return;
  }
  sheet.dataset.sheetSwipe = "returning";
  place(sheet, 0, RETURN_MS);
  const done = () => {
    sheet.removeEventListener("transitionend", done);
    if (sheet.dataset.sheetSwipe === "returning") clear(sheet);
  };
  sheet.addEventListener("transitionend", done);
  window.setTimeout(done, RETURN_MS + 50);
}

// The handle's touch moves never start a browser scroll gesture. With `touch-action: none` alone, Chromium still ran a
// fast handle drag as a scroll sequence (its touchend arrived non-cancelable), and a launcher tapped about 230ms after a
// completed swipe produced pointerdown and pointerup but no click (the tap suppression that follows stopping a fling).
// Cancelling the handle's touchmove (a non-passive listener; React's touch listeners are passive) keeps the drag ours
// from the first move, so no scroll or fling starts from the handle.
const blockTouchScroll = (event: TouchEvent) => {
  if (event.cancelable) event.preventDefault();
};
const handleTouchGuard: RefCallback<HTMLElement> = (handle) => {
  if (handle === null) return;
  handle.addEventListener("touchmove", blockTouchScroll, { passive: false });
  return () => handle.removeEventListener("touchmove", blockTouchScroll);
};

export function useSheetSwipe({ open, onDismiss, sheetRef }: SheetSwipeOptions): SheetSwipe {
  const drag = useRef<Drag | null>(null);
  const dismissing = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);
  // Bumped with each dismissal request so the check below runs after the host's state update has committed.
  const [request, setRequest] = useState(0);

  // The last sheet a swipe closed: a host whose sheet element persists while closed (rather than unmounting) gets it
  // back in place, before paint, when it opens again.
  const dismissed = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    openRef.current = open;
    const sheet = dismissed.current;
    if (!open || sheet === null) return;
    dismissed.current = null;
    if (sheet.dataset.sheetSwipe === "dismissing") clear(sheet);
  }, [open]);

  useEffect(() => {
    const sheet = dismissing.current;
    if (request === 0 || sheet === null) return;
    dismissing.current = null;
    // Refused (or deferred by a host guard): the sheet comes back and stays open and usable.
    if (openRef.current) settle(sheet);
  }, [request]);

  const sheetFor = useCallback((handle: HTMLElement): HTMLElement | null => sheetRef?.current ?? handle.closest<HTMLElement>(DEFAULT_SHEET), [sheetRef]);

  const offsetOf = (current: Drag, y: number) => Math.max(0, y - current.startY);

  const end = useCallback(
    (event: ReactPointerEvent<HTMLElement>, canceled: boolean) => {
      const current = drag.current;
      if (current === null || current.pointerId !== event.pointerId) return;
      drag.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      const { sheet } = current;
      const offset = offsetOf(current, event.clientY);
      current.samples.push({ y: event.clientY, t: event.timeStamp });
      const recent = current.samples.filter((s) => event.timeStamp - s.t <= VELOCITY_WINDOW);
      const first = recent[0] ?? current.samples[0];
      const elapsed = event.timeStamp - first.t;
      const velocity = elapsed > 0 ? (event.clientY - first.y) / elapsed : 0;
      const threshold = Math.min(sheet.getBoundingClientRect().height * DISTANCE_FRACTION, DISTANCE_CAP);
      const complete = !canceled && velocity > REVERSE_VELOCITY && (offset >= threshold || (offset >= FLICK_DISTANCE && velocity >= FLICK_VELOCITY));
      if (!complete) {
        settle(sheet);
        return;
      }
      // Travel offscreen (no travel under reduced motion), then ask the host to close through its own path.
      sheet.dataset.sheetSwipe = "dismissing";
      if (!reducedMotion()) place(sheet, Math.max(sheet.offsetHeight, offset), TRAVEL_MS);
      dismissing.current = sheet;
      dismissed.current = sheet;
      onDismiss();
      setRequest((n) => n + 1);
    },
    [onDismiss],
  );

  const handleProps: SheetSwipe["handleProps"] = {
    ref: handleTouchGuard,
    onPointerDown: (event) => {
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || drag.current !== null) return;
      const sheet = sheetFor(event.currentTarget);
      if (sheet === null || !openRef.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      sheet.dataset.sheetSwipe = "dragging";
      place(sheet, 0, 0);
      drag.current = { pointerId: event.pointerId, startY: event.clientY, sheet, samples: [{ y: event.clientY, t: event.timeStamp }] };
    },
    onPointerMove: (event) => {
      const current = drag.current;
      if (current === null || current.pointerId !== event.pointerId) return;
      current.samples.push({ y: event.clientY, t: event.timeStamp });
      if (current.samples.length > 32) current.samples.splice(0, current.samples.length - 32);
      const offset = offsetOf(current, event.clientY);
      current.sheet.style.translate = offset === 0 ? "" : `0 ${offset}px`;
    },
    onPointerUp: (event) => end(event, false),
    onPointerCancel: (event) => end(event, true),
    onLostPointerCapture: (event) => end(event, true),
  };

  return { handleProps };
}

export type SheetHandleProps = SheetSwipeOptions & {
  // Placement only (margins, breakpoint visibility); the bar's look is shared.
  className?: string;
};

// The shared visible handle: a 36x4 bar (the staffing picker reference) with a larger invisible touch area around it,
// hidden at the panel breakpoint where the hosts are centred or side dialogs.
export function SheetHandle({ className, ...options }: SheetHandleProps) {
  const { handleProps } = useSheetSwipe(options);
  return (
    <div
      aria-hidden="true"
      data-sheet-handle=""
      className={cn(
        "relative mx-auto h-1 w-9 shrink-0 cursor-grab touch-none rounded-full bg-foreground/25 select-none active:cursor-grabbing lg:hidden",
        // The touch area: 44px tall and wide beyond the bar, without moving the layout.
        "after:absolute after:-inset-x-12 after:-inset-y-5 after:content-['']",
        className,
      )}
      {...handleProps}
    />
  );
}
