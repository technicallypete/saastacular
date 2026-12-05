import type * as React from "react";

import { TITLE_BLOCK_END_FULL } from "@/components/layout/surfaces";
import { Card, CardContent } from "@/components/ui/card";
import { Emph, Heading, Kicker, Text } from "@/components/vestive/typography";
import { cn } from "@/lib/utils";

import { HomeExamples } from "./home-examples";

// Plan r5 §9.1: the Workspace Home body, presentation only. The target has no work objects, so the only reachable
// composition is first use; a viewer without an actual Workspace role gets the metadata-only view (the Workspace name as
// the title). This module reads nothing and takes no data beyond the Workspace name.
// One DOM order at every width (reading and focus order match the layout): the eyebrow and title, the outcome messages
// near the title, the static prompt card, the static examples, then the lower-priority Workspace details the page passes
// as children.
// The first-use region (data-testid="home-first-use") holds no form, field, button, link or submit control: the prompt
// card and the examples are static text, so nothing in it is focusable or sends a request.
export const HOME_VIEW_COPY = Object.freeze({
  firstUseKicker: (name: string) => `New Workspace · ${name}`,
  // Fixed text: the singular noun in the accent, after its fixed article.
  firstUseHeading: { before: "Start with a ", emph: "Challenge", after: "" },
  metadataKicker: "Workspace",
  promptLabel: "New Challenge",
  prompt: "What's one thing you'd like to improve in your business?",
});

export type HomeViewProps = {
  workspaceName: string;
  // "metadata": the viewer has no actual Workspace role; no prompt or examples are drawn.
  variant: "first_use" | "metadata";
  // Outcome messages (onboarding/invitation status), shown near the title.
  messages?: React.ReactNode;
  children?: React.ReactNode;
};

function SectionHeading({ id, className, children }: { id: string; className?: string; children: React.ReactNode }) {
  return (
    // The section-label face: 13px, tracking 2px, muted.
    <Heading level={2} id={id} className={cn("font-label text-[13px] font-semibold tracking-[2px] text-muted-foreground", className)}>
      {children}
    </Heading>
  );
}

// The compact, lower-priority Workspace details. The page draws the onboarding entry or the not-administered notice for an
// incomplete Workspace inside it.
export function WorkspaceDetails({ children }: { children: React.ReactNode }) {
  return (
    <section className="mt-16 grid gap-2 border-t border-border pt-10" aria-labelledby="home-details-title" data-testid="home-details">
      <SectionHeading id="home-details-title">Workspace details</SectionHeading>
      {children}
    </section>
  );
}

// The Home's own title scale: one line at desktop widths, two at most on a phone (38px desktop, 36px phone, leading
// 1.05). The kit's level-1 default is a display size; the kit stays unaltered and this consumer overrides size, leading
// and tracking through className. font-sans is the app Sans already in force and also the local exclusion from the
// global `main h1:not(.font-sans)` scale rule.
const HOME_H1 = "font-sans text-[2.25rem] leading-[1.05] tracking-[-0.5px] sm:text-[2.375rem]";

function Header({ workspaceName, metadata }: { workspaceName: string; metadata: boolean }) {
  const heading = HOME_VIEW_COPY.firstUseHeading;
  return (
    // DESIGN R28: the title block ends --spacing-title (32px) above the first content. Below sm the grid gap is dropped
    // and the eyebrow pulls the title up 4px.
    <header className={cn("grid gap-1 max-sm:gap-0", TITLE_BLOCK_END_FULL)}>
      {/* The gold eyebrow, visible at every width, from the Workspace name only (no greeting or personal name); 13px on a
          phone, 14px on desktop, tracking 2.5px. */}
      <Kicker className="text-[13px] tracking-[2.5px] [overflow-wrap:anywhere] max-sm:-mb-1 sm:text-sm">
        {metadata ? HOME_VIEW_COPY.metadataKicker : HOME_VIEW_COPY.firstUseKicker(workspaceName)}
      </Kicker>
      {metadata ? (
        <Heading level={1} id="group-title" className={cn(HOME_H1, "[overflow-wrap:anywhere]")}>
          {workspaceName}
        </Heading>
      ) : (
        <Heading level={1} id="group-title" className={HOME_H1}>
          {heading.before}
          <Emph>{heading.emph}</Emph>
          {heading.after}
        </Heading>
      )}
    </header>
  );
}

// The prompt card: the card, its label and the prompt wording as static text in the field's position. No form, input,
// helper line or submit: the Home creates nothing.
function PromptCard() {
  return (
    <Card className="gap-0 rounded-[18px] py-0 shadow-none" data-testid="home-prompt">
      <CardContent className="grid gap-3 px-[18px] py-4 sm:px-5 sm:py-[18px]">
        <p className="m-0 font-sans text-[13px] font-semibold uppercase leading-normal tracking-[2px] text-muted-foreground" data-testid="home-prompt-label">
          {HOME_VIEW_COPY.promptLabel}
        </p>
        <Text className="m-0 rounded-xl border border-border px-4 py-3 text-base leading-snug text-muted-foreground [overflow-wrap:anywhere]" data-testid="home-prompt-text">
          {HOME_VIEW_COPY.prompt}
        </Text>
      </CardContent>
    </Card>
  );
}

export function HomeView({ workspaceName, variant, messages, children }: HomeViewProps) {
  const metadata = variant === "metadata";
  return (
    <div className="w-full max-w-[56.25rem]" data-testid="home-view" data-home-variant={variant}>
      {metadata ? (
        <>
          <Header workspaceName={workspaceName} metadata />
          {messages}
        </>
      ) : (
        // First use: the block starts at the top left of the content column, the prompt card at the 760px column width.
        <div className="grid content-start gap-0" data-testid="home-first-use">
          <Header workspaceName={workspaceName} metadata={false} />
          {messages}
          <div className="w-full sm:max-w-[47.5rem]">
            <PromptCard />
          </div>
          <HomeExamples />
        </div>
      )}
      {children}
    </div>
  );
}
