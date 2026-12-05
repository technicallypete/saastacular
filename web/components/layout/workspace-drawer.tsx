"use client";

import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

import { BrandMark } from "./brand-mark";
import { WorkspaceRail, type RailData } from "./workspace-rail";

// The phone header's drawer. The kit Sheet (left side, modal: Escape and outside press dismiss, focus is contained while
// open and returns to the Menu button on close) holds the same rail body as desktop, so navigation and the launcher are
// one model at both widths. A visible named Close control replaces the kit's sr-only corner close (one Close, visible).
// Its content unmounts on close, which is acceptable for shell chrome (no form or draft lives here).
export function WorkspaceDrawer({ data, title }: { data: RailData; title: string }) {
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-11 rounded-[14px] text-foreground"
            data-testid="workspace-drawer-toggle"
            aria-label="Open navigation"
          />
        }
      >
        {/* The app-owned menu glyph (two full bars and a short third bar, 22px, 2px round stroke, currentColor) inside a
            44x44 r14 target. No kit/global icon change. */}
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 24 24"
          className="size-[22px]"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 7h16M4 12h16M4 17h10" />
        </svg>
      </SheetTrigger>
      <SheetContent
        side="left"
        showCloseButton={false}
        data-testid="workspace-drawer"
        className="w-[85%] max-w-[340px] gap-3 overflow-y-auto px-3 pt-4 pb-3 data-[side=left]:w-[85%] data-[side=left]:sm:max-w-[340px]"
      >
        <SheetHeader className="flex-row items-center justify-between gap-3 p-0">
          {/* The header row carries the same wordmark as the desktop rail, Close at the right. */}
          <div className="min-w-0 pl-2">
            <BrandMark name={data.brandName} logoVersion={data.logoVersion} />
            <SheetTitle className="sr-only">{`${title} navigation`}</SheetTitle>
            <SheetDescription className="sr-only">Workspace destinations and your profile.</SheetDescription>
          </div>
          {/* The Close pill is about 38x100 (the kit sm size renders about 29x89); app-owned height, padding and icon gap
              only, same name, action and focus return. */}
          <SheetClose render={<Button variant="outline" size="sm" className="h-[38px] gap-1.5 px-4" data-testid="workspace-drawer-close" />}>
            <XIcon aria-hidden="true" />
            Close
          </SheetClose>
        </SheetHeader>
        <WorkspaceRail data={data} inDrawer />
      </SheetContent>
    </Sheet>
  );
}
