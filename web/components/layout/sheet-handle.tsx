"use client";

import * as React from "react";

import { useSheetSwipe } from "@/components/controls/sheet-swipe";
import { cn } from "@/lib/utils";

// The one shared bottom-sheet handle. Below 1024px it is
// the visible top drag handle of a modal bottom sheet and replaces the sheet's separate header Close; from 1024px it is
// not rendered (lg:hidden) and the host's visible Close button stays.
//
// It is a native <button type="button"> named by the host ("Close Delete item"), with a 44px-tall hit area, so tap,
// Enter/Space and assistive-technology activation all close the sheet. Dragging it down moves the sheet through the
// shared swipe logic (controls/sheet-swipe.tsx useSheetSwipe: drag starts on the handle only, so the sheet's content
// keeps its own vertical scrolling; reduced motion settles immediately). Releasing past the dismissal threshold (a
// quarter of the sheet, capped at 160px, or a downward flick) asks the host to close; a short, reversed or cancelled
// drag settles back to rest. A drag is never also a tap: once the pointer has moved past an 8px slop, the click the
// browser sends after release is ignored, so a completed swipe cannot fire a second dismissal and a cancelled drag
// does not close the sheet.
//
// Every activation (tap, keyboard, assistive technology, completed drag) calls the host's onDismiss: its existing
// guarded cancel path (unsaved-change and pending guards, history entry, focus return to the opener). If the host
// refuses (open stays true), the sheet returns to rest and stays usable. The handle never submits a form, and grants
// nothing.

export type SheetHandleProps = {
  // The contextual accessible name, "Close" plus the sheet's subject ("Close Delete item").
  label: string;
  // The host's open state (a dismissal that leaves it true was refused; the sheet settles back).
  open: boolean;
  // The host's existing guarded cancel path (the same one its Close, Escape and Back use).
  onDismiss: () => void;
  // The element that travels with the drag. Default: the handle's enclosing kit dialog or alert-dialog popup; any other
  // host (DetailPanel's sheet) passes its own. It must not be centred with a translate below 1024px: the drag writes the
  // element's inline `translate`.
  sheetRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  testId?: string;
};

// Movement beyond which a press is a drag, not a tap.
const TAP_SLOP = 8;

// The kit popups a handle may sit in when the host passes no sheetRef.
const KIT_SHEET = '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]';

export function SheetHandle({ label, open, onDismiss, sheetRef, className, testId }: SheetHandleProps) {
  // Without a host sheetRef, the enclosing kit popup (dialog or alert dialog) is found at each press.
  const enclosing = React.useRef<HTMLElement | null>(null);
  const { handleProps } = useSheetSwipe({ open, onDismiss, sheetRef: sheetRef ?? enclosing });
  const press = React.useRef<{ pointerId: number; y: number; x: number } | null>(null);
  const dragged = React.useRef(false);
  // Set at the end of a drag: the browser's following click is not an activation.
  const swallowClick = React.useRef(false);

  return (
    <button
      type="button"
      aria-label={label}
      data-sheet-handle=""
      data-testid={testId}
      // The hook's ref and lost-capture handler arrive by spread; the handlers below wrap the rest.
      {...handleProps}
      className={cn(
        "group/handle relative mx-auto flex h-11 w-24 shrink-0 cursor-grab touch-none items-center justify-center rounded-full select-none active:cursor-grabbing lg:hidden",
        "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring focus-visible:outline-solid",
        className,
      )}
      onPointerDown={(event) => {
        press.current = { pointerId: event.pointerId, y: event.clientY, x: event.clientX };
        dragged.current = false;
        swallowClick.current = false;
        if (sheetRef === undefined) enclosing.current = event.currentTarget.closest<HTMLElement>(KIT_SHEET);
        handleProps.onPointerDown(event);
      }}
      onPointerMove={(event) => {
        const start = press.current;
        if (start !== null && start.pointerId === event.pointerId && (Math.abs(event.clientY - start.y) > TAP_SLOP || Math.abs(event.clientX - start.x) > TAP_SLOP)) dragged.current = true;
        handleProps.onPointerMove(event);
      }}
      onPointerUp={(event) => {
        if (dragged.current) swallowClick.current = true;
        press.current = null;
        handleProps.onPointerUp(event);
      }}
      onPointerCancel={(event) => {
        // A cancelled press never activates.
        swallowClick.current = true;
        press.current = null;
        handleProps.onPointerCancel(event);
      }}
      onClick={(event) => {
        // Keyboard and assistive-technology activation (detail 0) always closes; a pointer click after a drag does not.
        if (event.detail !== 0 && swallowClick.current) {
          swallowClick.current = false;
          return;
        }
        swallowClick.current = false;
        onDismiss();
      }}
    >
      {/* The visible 36x4 bar (the staffing picker reference). */}
      <span aria-hidden="true" className="block h-1 w-9 rounded-full bg-foreground/25 transition-colors motion-reduce:transition-none group-hover/handle:bg-foreground/40" />
    </button>
  );
}
