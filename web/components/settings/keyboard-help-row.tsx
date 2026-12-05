"use client";

import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { ShellHelpDialog } from "@/components/layout/shell-help-dialog";

// Plan r5 §3.4 (copied): the Settings "Accessibility" row opens the existing ShellHelpDialog at once (no intermediary
// pane). It stays an ordinary <a href> to the section's own /settings?section=keyboard pane, so without JavaScript (or
// before hydration) the row still navigates to that pane, which shows the same help inline. With JavaScript a plain
// primary click, Enter or Space opens the dialog in place; a modified click (new tab or window) keeps the link's native
// behaviour. Escape and the dialog's Close return focus to this row (finalFocus). Props only: the server nav passes the
// href, classes and its row content; nothing is read or requested here.
export function KeyboardHelpRow({
  href,
  className,
  current,
  children,
}: Readonly<{ href: string; className?: string; current?: boolean; children: ReactNode }>) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLAnchorElement>(null);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setOpen(true);
  };
  // Enter already fires the click above; Space (a button's key) opens it too and never scrolls the page.
  const onKeyDown = (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key !== " " || event.nativeEvent.isComposing) return;
    event.preventDefault();
    setOpen(true);
  };
  return (
    <>
      <a
        ref={opener}
        href={href}
        data-section="keyboard"
        data-section-state="open"
        data-section-target="dialog"
        aria-haspopup="dialog"
        aria-current={current === true ? "page" : undefined}
        className={className}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        {children}
      </a>
      <ShellHelpDialog open={open} onOpenChange={setOpen} finalFocus={opener} />
    </>
  );
}
