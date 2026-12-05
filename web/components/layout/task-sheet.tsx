"use client";

import * as React from "react";
import { XIcon } from "lucide-react";

import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { APP_ACTION_OVERLAY_FOOTER } from "@/components/controls/app-action";
import { cn } from "@/lib/utils";

import { SheetHandle } from "./sheet-handle";

// TaskSheet, the one surface for a confirm, a pick or a short form (at most three
// fields, no long text body, no nested picker), generalised from the package picker's BrowserFrame and DeleteConfirm.
//
// - Below 1024px: a modal bottom sheet, centred, at most 640px wide, top corners var(--radius-sheet), sliding in from and
//   out to the bottom; its top SheetHandle (a named Close button with drag-to-dismiss) replaces the header Close.
// - From 1024px: a centred modal dialog at most 480px wide with its visible header Close button.
// - One anatomy: card surface, a header row with the 15px semibold title, optional description, a scrollable body and
//   the footer (Cancel then the primary, at the end). The kit dialog draws the scrim, traps focus, closes on Escape and
//   returns focus to the opener (finalFocus); reduced motion settles at once (no travel, no fade).
// - role "alertdialog" (a confirmation): the kit AlertDialog, so an outside press never dismisses it; the host points
//   initialFocus at its Cancel so the key that opened the sheet cannot confirm it.
// - Every dismissal (handle tap/keyboard/drag, Close, Escape, outside press of a non-confirm, the Cancel inside) calls
//   the host's onOpenChange(false): the host keeps its own guards (pending submission, unsaved input) and may refuse.
//
// The sheet is the scripted form of an addressable route: the host's opener is a link to that route (the Task page
// rendering the same form), so without script the link navigates and the route's form posts natively.

export type TaskSheetProps = {
  open: boolean;
  // The host's guarded open-state change; every dismissal arrives here as false.
  onOpenChange: (open: boolean) => void;
  role?: "dialog" | "alertdialog";
  title: string;
  description?: React.ReactNode;
  // The contextual name of the handle and the desktop Close ("Close <title>" by default).
  closeLabel?: string;
  // Focus targets: initial (for a confirm, the Cancel button) and on close (the opener).
  initialFocus?: React.RefObject<HTMLElement | null>;
  finalFocus?: React.RefObject<HTMLElement | null>;
  children?: React.ReactNode;
  // The footer actions in order: Cancel, then the primary.
  footer?: React.ReactNode;
  testId?: string;
  className?: string;
};

// The surface: bottom sheet below lg (no translate centring there, so a drag's inline `translate` cannot move it off
// centre), centred dialog from lg. Data-size overrides cover the kit AlertDialog's width defaults.
export const TASK_SHEET_SURFACE = [
  "flex min-w-0 flex-col gap-0 overflow-hidden bg-popover p-0 text-sm",
  "max-h-[calc(100dvh-2.75rem)] duration-200 motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none",
  "max-lg:top-auto max-lg:bottom-0 max-lg:left-0 max-lg:right-0 max-lg:mx-auto max-lg:w-full max-lg:max-w-[640px] max-lg:translate-x-0 max-lg:translate-y-0 max-lg:rounded-none max-lg:rounded-t-(--radius-sheet)",
  "max-lg:data-open:zoom-in-100 max-lg:data-closed:zoom-out-100 max-lg:data-open:slide-in-from-bottom max-lg:data-closed:slide-out-to-bottom",
  "max-lg:data-[size=default]:max-w-[640px] max-lg:data-[size=default]:sm:max-w-[640px]",
  "lg:max-w-[480px] lg:rounded-(--radius-sheet) lg:data-[size=default]:max-w-[480px] lg:data-[size=default]:sm:max-w-[480px] sm:max-w-[640px]",
].join(" ");
export const TASK_SHEET_TITLE = "m-0 font-sans text-[0.9375rem] leading-snug font-semibold normal-case tracking-normal text-foreground";
export const TASK_SHEET_DESCRIPTION = "m-0 font-sans text-sm leading-normal text-muted-foreground text-left";

const CLOSE_CLASS = "-mr-2 size-10 shrink-0 rounded-full max-lg:hidden";

export function TaskSheet({ open, onOpenChange, role = "dialog", title, description, closeLabel, initialFocus, finalFocus, children, footer, testId, className }: TaskSheetProps) {
  const label = closeLabel ?? `Close ${title}`;
  const confirm = role === "alertdialog";
  const titleNode = confirm ? <AlertDialogTitle className={TASK_SHEET_TITLE}>{title}</AlertDialogTitle> : <DialogTitle className={TASK_SHEET_TITLE}>{title}</DialogTitle>;
  const descriptionNode =
    description === undefined ? null : confirm ? (
      <AlertDialogDescription className={TASK_SHEET_DESCRIPTION}>{description}</AlertDialogDescription>
    ) : (
      <DialogDescription className={TASK_SHEET_DESCRIPTION}>{description}</DialogDescription>
    );
  const close = confirm ? (
    <AlertDialogCancel variant="ghost" size="icon-lg" className={CLOSE_CLASS} aria-label={label} data-testid={testId === undefined ? undefined : `${testId}-close`}>
      <XIcon aria-hidden="true" className="size-5" />
    </AlertDialogCancel>
  ) : (
    <DialogClose render={<Button type="button" variant="ghost" size="icon-lg" className={CLOSE_CLASS} />} aria-label={label} data-testid={testId === undefined ? undefined : `${testId}-close`}>
      <XIcon aria-hidden="true" className="size-5" />
    </DialogClose>
  );
  const body = (
    <>
      <SheetHandle label={label} open={open} onDismiss={() => onOpenChange(false)} className="mt-1" testId={testId === undefined ? undefined : `${testId}-handle`} />
      <div className="flex shrink-0 items-center justify-between gap-3 px-[18px] pt-1 lg:pt-5">
        {titleNode}
        {close}
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain px-[18px] pt-2 pb-4">
        {descriptionNode}
        {children}
      </div>
      {footer === undefined ? null : (
        <div data-slot="task-sheet-footer" className={cn(APP_ACTION_OVERLAY_FOOTER, "shrink-0 px-[18px] pt-2 pb-[max(18px,env(safe-area-inset-bottom))] lg:pb-[18px]")}>
          {footer}
        </div>
      )}
    </>
  );
  if (confirm) {
    return (
      <AlertDialog open={open} onOpenChange={(next: boolean) => onOpenChange(next)}>
        <AlertDialogContent initialFocus={initialFocus} finalFocus={finalFocus} data-task-sheet="confirm" className={cn(TASK_SHEET_SURFACE, className)} data-testid={testId}>
          {body}
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  return (
    <Dialog open={open} onOpenChange={(next: boolean) => onOpenChange(next)}>
      <DialogContent showCloseButton={false} initialFocus={initialFocus} finalFocus={finalFocus} data-task-sheet="dialog" className={cn(TASK_SHEET_SURFACE, className)} data-testid={testId}>
        {body}
      </DialogContent>
    </Dialog>
  );
}
