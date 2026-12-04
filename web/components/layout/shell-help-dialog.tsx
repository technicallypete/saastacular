"use client";

import type { RefObject } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { BulletItem, BulletList } from "@/components/vestive/content";

const TIPS = [
  "Tab and Shift+Tab move between links and controls.",
  "The first Tab on a page reveals Skip to main content.",
  "Arrow keys choose between Light, Dark and System appearance.",
  "Escape or the Close button closes this dialog.",
];
// The tip that describes the dialog itself; the inline Settings copy (ShellHelpTips) leaves it out.
const DIALOG_TIP = TIPS[TIPS.length - 1];

const DESCRIPTION = "Everything here works with a keyboard alone.";

// Generic keyboard help: a modal dialog that keeps focus inside while open and returns it to the
// trigger when closed. aria-modal is passed through to the dialog element. G069 (Plan r1 S7, S12): the kit dialog,
// whose overlay and content portal into document.body and take the document root's tenant values from their first
// frame; the corner Close is the kit DialogContent's own (showCloseButton, its default), named "Close" by its sr-only
// text.
// OS005 (Plan r5 §3.1, restyled by diff): an optional controlled form for a Settings menu item that is its own opener (no
// second trigger is drawn): open/onOpenChange drive the same dialog and finalFocus returns focus to that opener on close.
// The uncontrolled form (the legacy shell's own trigger button) is unchanged.
export function ShellHelpDialog({
  open,
  onOpenChange,
  finalFocus,
}: Readonly<{ open?: boolean; onOpenChange?: (open: boolean) => void; finalFocus?: RefObject<HTMLElement | null> }> = {}) {
  const controlled = open !== undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {controlled ? null : <DialogTrigger render={<Button size="sm" />}>Keyboard help</DialogTrigger>}
      <DialogContent aria-modal="true" finalFocus={finalFocus} data-app-dialog="keyboard-help">
        <DialogHeader>
          <DialogTitle>Keyboard help</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <BulletList>
          {TIPS.map((tip) => (
            <BulletItem key={tip}>{tip}</BulletItem>
          ))}
        </BulletList>
      </DialogContent>
    </Dialog>
  );
}

// The same help as plain page content (no dialog), for the /settings?section=keyboard deep link and no-JS fallback.
export function ShellHelpTips() {
  return (
    <BulletList>
      {TIPS.filter((tip) => tip !== DIALOG_TIP).map((tip) => (
        <BulletItem key={tip}>{tip}</BulletItem>
      ))}
    </BulletList>
  );
}
