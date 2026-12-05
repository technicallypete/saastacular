"use client";

import { MoreHorizontalIcon } from "lucide-react";
import * as React from "react";

import { APP_ACTION, APP_ACTION_DESTRUCTIVE, APP_ACTION_ROW, APP_ACTION_SECONDARY } from "@/components/controls/app-action";
import { TaskSheet } from "@/components/layout/task-sheet";
import { D31_DANGER_FILL } from "@/components/settings/draft-face";
import { AlertDialogAction, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// OS005 L4i (Plan r5 §5.1 Members list): the per-row "…" menu of the Members directory. The row's existing administrative
// forms (change role, remove owner role, make owner, remove) move inside it unchanged: the same native POST forms, CSRF
// field, hidden action/id fields and PendingSubmit, so core still re-decides every submission and the forms work without
// script exactly as before.
//
// A native <details> disclosure (no shared no-script menu primitive exists under controls/** or the kit ui/**, whose
// dropdown needs script): the trigger is a real <summary> with an accessible name naming the row, it opens with
// Enter/Space or a tap before hydration, and the forms are ordinary tab stops. Once hydrated: Escape closes the open menu
// and returns focus to its trigger, a pointer press outside closes it, and opening one row's menu closes any other open
// row menu. No request, storage, router or history use.

const SUMMARY =
  "inline-flex size-8 cursor-pointer list-none items-center justify-center rounded-full border border-solid border-border text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden";
// In flow (pushing the row) until hydrated; afterwards it floats under the trigger, right-aligned to the row.
const PANEL =
  "mt-2 grid min-w-[14rem] max-w-[calc(100vw-2rem)] gap-3 rounded-xl border border-solid border-border bg-popover p-3 text-popover-foreground shadow-md data-[placed=true]:absolute data-[placed=true]:right-0 data-[placed=true]:top-full data-[placed=true]:z-20";

// The kit Select's open popup (portalled into the document body).
const SELECT_POPUP = '[data-slot="select-content"][data-open]';

// The keys that close an open row menu (Escape, and the legacy "Esc" some engines still report).
export function rowMenuDismissKey(key: string): boolean {
  return key === "Escape" || key === "Esc";
}

// The trigger's accessible name; the visible glyph is decorative.
export function rowMenuLabel(name: string): string {
  return `Actions for ${name}`;
}

// One open row menu at a time: the browser queues each <details> toggle event as a task, and input events can be handled
// before it runs. Closing the other menus only from that event let a late "opened" toggle of an earlier menu close a menu
// the user had opened after it (Space opens menu 2, Enter opens menu 1, then menu 2's queued toggle closed menu 1). The
// others are therefore closed synchronously in the opening trigger's click (Enter, Space, a tap or a pointer click all
// activate the summary by a click that is dispatched before the details changes state). The toggle handler remains for an
// open that had no click (such as the browser expanding a details for find-in-page).
// The toggle handler tells a stale queued toggle from a genuine open by the menu's live state. Every open through openOnly
// closes all other menus synchronously, so a queued toggle whose menu has since been closed finds it closed and does
// nothing (it never closes a newer menu). A toggle whose menu is still open belongs either to the menu opened most recently
// (openOnly again is a no-op) or to a menu reopened after that one without a click (openOnly had closed it): that genuine
// non-click open closes the previously open menu, so one menu stays open.
function openOnly(d: HTMLDetailsElement) {
  for (const other of document.querySelectorAll<HTMLDetailsElement>("details[data-row-menu]")) {
    if (other !== d) other.open = false;
  }
}

const noSubscription = () => () => {};
const hydratedSnapshot = () => true;
const serverSnapshot = () => false;

// A confirmation sheet opened from a row menu (ConfirmSubmit below) is portalled out of the menu. While one is mounted the
// menu stays open, so a press or Escape inside the sheet, or on its scrim, never closes the menu under it and focus
// returns to the opener inside the still-open menu.
const TASK_SHEET_OPEN = "[data-task-sheet]";
function sheetOpen(): boolean {
  return document.querySelector(TASK_SHEET_OPEN) !== null;
}

// The submit button of an existing native POST form that, with script, asks first in a TaskSheet confirm (role
// alertdialog: no outside-press dismissal; initial focus on Cancel, so the key that opened it cannot confirm it; focus
// returns to the opener). Opening only shows the sheet; nothing is sent until the filled destructive button is pressed,
// which submits the same form with this button as its submitter (the same fields, route, CSRF token and core decision as
// before). After that the sheet stays in its pending state and cannot be dismissed until the route's answer replaces the
// document; a back-forward restore resets it. Without script (and before hydration) the button is the form's plain
// submit: the existing native path (the one-step POST) is unchanged.
//
// With nativeConfirm, until hydration the opener is instead a native <details> disclosure: its <summary> has the opener's
// face, accessible name and test id (data-state "inert") and only opens the disclosure, which shows the description and a
// separate solid destructive submit button (the sheet's confirm face). So without script, or on a press before hydration,
// opening sends nothing and confirming sends the form's own fields once (no button carries a name or value). Once
// hydrated the component renders the button and TaskSheet above, as before.
export type ConfirmSubmitProps = {
  label: string;
  pendingLabel: string;
  // The opener's accessible name when the visible label is shorter ("Remove" for "Remove Alice Example").
  ariaLabel?: string;
  title: string;
  description: string;
  // The filled destructive button: verb + object ("Remove member").
  confirmLabel: string;
  testId?: string;
  // Until hydration, a native disclosure with a separate confirm submit instead of the one-step plain submit (above).
  nativeConfirm?: boolean;
  // "row": the destructive-text 32px outline row pill; "primary": the kit primary button plus className; "command": the
  // destructive-text 40px outline command pill plus className; "link": the kit link button plus className (the caller's
  // text-link face, such as the invitation row's Revoke).
  face?: "row" | "primary" | "command" | "link";
  className?: string;
};

function openerFace(face: NonNullable<ConfirmSubmitProps["face"]>, className: string | undefined): string {
  switch (face) {
    case "row":
      return cn(buttonVariants({ variant: "outline" }), APP_ACTION_ROW, APP_ACTION_DESTRUCTIVE, className);
    case "command":
      return cn(buttonVariants({ variant: "outline" }), APP_ACTION, APP_ACTION_SECONDARY, APP_ACTION_DESTRUCTIVE, className);
    case "link":
      return cn(buttonVariants({ variant: "link" }), className);
    default:
      return cn(buttonVariants({}), className);
  }
}

// The native disclosure's <summary>: the opener face without the list marker. Its panel stays within a narrow row
// column, an inline form or a 390px content column.
const NATIVE_SUMMARY = "cursor-pointer list-none [&::-webkit-details-marker]:hidden";
const NATIVE_PANEL = "mt-2 grid w-max max-w-[min(20rem,calc(100vw-2rem))] justify-items-start gap-2";
const NATIVE_TEXT = "text-sm whitespace-normal text-muted-foreground [overflow-wrap:anywhere]";

export function ConfirmSubmit({ label, pendingLabel, ariaLabel, title, description, confirmLabel, testId, nativeConfirm = false, face = "row", className }: ConfirmSubmitProps) {
  const openerClass = openerFace(face, className);
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const mounted = React.useSyncExternalStore(noSubscription, hydratedSnapshot, serverSnapshot);
  const opener = React.useRef<HTMLButtonElement | null>(null);
  const cancel = React.useRef<HTMLButtonElement | null>(null);
  // Set synchronously by the confirmation, so a second press in the same frame sends nothing and no dismissal applies.
  const confirmed = React.useRef(false);

  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      confirmed.current = false;
      setPending(false);
      setOpen(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const confirm = () => {
    const button = opener.current;
    const form = button?.form;
    if (confirmed.current || !button || !form) return;
    if (!form.checkValidity()) {
      setOpen(false);
      form.reportValidity();
      return;
    }
    confirmed.current = true;
    setPending(true);
    form.requestSubmit(button);
  };

  if (nativeConfirm && !mounted) {
    // The server render and the first client render (mounted false); replaced by the button below at hydration.
    return (
      <details className="min-w-0 max-w-full" data-testid={testId === undefined ? undefined : `${testId}-native`}>
        <summary
          aria-label={ariaLabel}
          data-state="inert"
          data-testid={testId === undefined ? undefined : `${testId}-open`}
          className={cn(openerClass, NATIVE_SUMMARY)}
        >
          {label}
        </summary>
        <div className={NATIVE_PANEL}>
          <p className={NATIVE_TEXT}>{description}</p>
          <button
            type="submit"
            className={cn(buttonVariants({}), APP_ACTION, D31_DANGER_FILL)}
            data-testid={testId === undefined ? undefined : `${testId}-native-submit`}
          >
            {confirmLabel}
          </button>
        </div>
      </details>
    );
  }

  return (
    <>
      <button
        ref={opener}
        type="submit"
        aria-label={ariaLabel}
        aria-haspopup={mounted ? "dialog" : undefined}
        aria-disabled={pending ? true : undefined}
        data-state={mounted ? "ready" : "inert"}
        data-testid={testId === undefined ? undefined : `${testId}-open`}
        className={openerClass}
        onClick={(event) => {
          // With script the press only opens the confirmation; the confirmed submission is form.requestSubmit above.
          event.preventDefault();
          if (!confirmed.current) setOpen(true);
        }}
      >
        {label}
      </button>
      <TaskSheet
        role="alertdialog"
        open={open}
        onOpenChange={(next: boolean) => {
          // The guarded cancel path (Cancel, Escape, the handle, Close); none once confirmed.
          if (next || confirmed.current) return;
          setOpen(false);
        }}
        title={title}
        description={description}
        initialFocus={cancel}
        finalFocus={opener}
        testId={testId}
        footer={
          <>
            <AlertDialogCancel
              ref={cancel}
              variant="outline"
              disabled={pending}
              className={cn(APP_ACTION, APP_ACTION_SECONDARY)}
              data-testid={testId === undefined ? undefined : `${testId}-cancel`}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              disabled={pending}
              aria-disabled={pending ? true : undefined}
              onClick={confirm}
              className={cn(APP_ACTION, D31_DANGER_FILL)}
              data-testid={testId === undefined ? undefined : `${testId}-submit`}
            >
              {pending ? pendingLabel : confirmLabel}
            </AlertDialogAction>
          </>
        }
      />
      <span role="status" className="sr-only">
        {pending ? pendingLabel : ""}
      </span>
    </>
  );
}

export function RowMenu({ name, testId, children }: { name: string; testId?: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDetailsElement | null>(null);
  const placed = React.useSyncExternalStore(noSubscription, hydratedSnapshot, serverSnapshot);

  // Dismissal never waits on render state: the listeners attach once at hydration and read the live `open` at event time, so a
  // menu opened before hydration, or a key pressed right after it opens, is handled the same as any other.
  const dismiss = React.useCallback((d: HTMLDetailsElement) => {
    if (!d.open) return;
    // An Escape that is closing an open Select popup closes only the popup; the next Escape closes the menu.
    if (document.querySelector(SELECT_POPUP) !== null) return;
    // An Escape that closes a confirmation sheet closes only the sheet.
    if (sheetOpen()) return;
    d.open = false;
    d.querySelector("summary")?.focus();
  }, []);

  React.useEffect(() => {
    const d = ref.current;
    if (d === null) return;
    const onPointer = (e: PointerEvent) => {
      if (!d.open) return;
      // A confirmation sheet (and its scrim) is portalled out of the menu: a press there is not an outside press.
      if (sheetOpen()) return;
      // The kit Select's popup is portalled out of the menu: choosing an option there is not an outside press.
      if (e.target instanceof Element && e.target.closest(SELECT_POPUP) !== null) return;
      if (e.target instanceof Node && !d.contains(e.target)) d.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (rowMenuDismissKey(e.key)) dismiss(d);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [dismiss]);

  return (
    <details
      ref={ref}
      data-row-menu=""
      data-testid={testId}
      className="relative"
      onToggle={(e) => {
        // One open row menu at a time. A stale queued toggle of a menu since closed does nothing; an open menu (including
        // one opened without a trigger click) closes every other menu, so only it stays open.
        const d = e.currentTarget;
        if (!d.open) return;
        openOnly(d);
      }}
      onKeyDown={(e) => {
        if (rowMenuDismissKey(e.key)) dismiss(e.currentTarget);
      }}
    >
      <summary
        className={SUMMARY}
        aria-label={rowMenuLabel(name)}
        data-testid="row-menu-trigger"
        onClick={() => {
          // The click precedes the summary's toggle: a closed menu is about to open.
          const d = ref.current;
          if (d !== null && !d.open) openOnly(d);
        }}
      >
        <MoreHorizontalIcon aria-hidden="true" className="size-4" />
      </summary>
      <div className={PANEL} data-placed={placed ? "true" : undefined} data-testid="row-menu-panel">
        {children}
      </div>
    </details>
  );
}
