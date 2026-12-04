import { ChevronLeft, MessageSquare } from "lucide-react";
import type { ReactNode } from "react";

import { DetailPanelToggle } from "./detail-panel";
import type { PageLevel } from "./page-levels";

// The shared page header bar of a Workspace page whose trusted host set a level. One
// element at every width it is drawn: a 56px (--spacing-bar, app/globals.css) sticky bar with a hairline bottom rule,
// the host's Back link as a 40px round bordered control, the one-line 15px/600 title (no subtitle, never a heading: the
// page keeps its sole h1) and, when the host's panel has a Discussion tab, the page's ONE Discussions opener (the same
// panel toggle: aria-expanded, aria-controls, focus return on close). Below 1024px it replaces the legacy phone heads;
// with `desktop` it is also drawn from 1024px inside the content column, beside the rail. It keeps the dedicated head's
// element identities (workspace-header, workspace-dedicated-head, -back, -title, -discussion) and accessible names.
// Render-only: escaped strings and a same-host link the host already built; no read, form or authority.
// A Root page leads with Menu instead: the shell's own WorkspaceDrawer toggle, phone
// only (below 1024px the sidebar is hidden), never the desktop bar and no Discussions opener. The same 56px sticky bar
// with the hairline rule and the one-line 15px/600 title, no visible subtitle; the current Workspace stays named for
// assistive technology only (sr-only). It keeps the standard phone banner's element identities (workspace-page-head,
// workspace-page-head-title, workspace-header-title). The shell passes its no-JavaScript navigation as children, drawn
// under the bar inside the banner, and the entryChrome Appearance control as `trailing` when a host sets it.
const FOCUS_OUTLINE = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

type PageHeaderProps =
  | {
      level: PageLevel;
      title: ReactNode;
      back: Readonly<{ href: `/${string}`; label: string }>;
      discussion?: Readonly<{ label: string }>;
      desktop: boolean;
    }
  | {
      level: "root";
      title: ReactNode;
      // The Menu lead: the shell's `<WorkspaceDrawer data={data} title={title} />` element.
      menu: ReactNode;
      // The current Workspace's name (sr-only).
      workspaceTitle: string;
      trailing?: ReactNode;
      children?: ReactNode;
    };

export function PageHeader(props: PageHeaderProps) {
  if ("menu" in props) return <RootBar {...props} />;
  return <BackBar {...props} />;
}

function RootBar({
  title,
  menu,
  workspaceTitle,
  trailing,
  children,
}: {
  title: ReactNode;
  menu: ReactNode;
  workspaceTitle: string;
  trailing?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header data-slot="site-header" data-testid="workspace-header" data-page-header="root" className="sticky top-0 z-30 bg-background lg:hidden">
      <div className="flex h-[var(--spacing-bar)] min-w-0 items-center gap-2 border-b border-border px-2.5">
        {menu}
        <div data-testid="workspace-page-head" className="flex min-w-0 flex-1 items-center">
          <p data-testid="workspace-page-head-title" className="m-0 min-w-0 truncate font-sans text-[15px] leading-tight font-semibold">
            {title}
          </p>
          <p className="sr-only">
            <span data-testid="workspace-header-title">{workspaceTitle}</span>
          </p>
        </div>
        {trailing}
      </div>
      {children}
    </header>
  );
}

function BackBar({
  level,
  title,
  back,
  discussion,
  desktop,
}: {
  level: PageLevel;
  title: ReactNode;
  back: Readonly<{ href: `/${string}`; label: string }>;
  discussion?: Readonly<{ label: string }>;
  desktop: boolean;
}) {
  const bar = (
    <div data-testid="workspace-dedicated-head" className="flex h-[var(--spacing-bar)] min-w-0 items-center gap-2.5 border-b border-border px-3 lg:px-[var(--vx-gutter)]">
      <a
        href={back.href}
        aria-label={back.label}
        data-testid="workspace-dedicated-back"
        className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border text-foreground no-underline transition-colors hover:bg-muted ${FOCUS_OUTLINE}`}
      >
        <ChevronLeft aria-hidden="true" className="size-[18px]" />
      </a>
      <p data-testid="workspace-dedicated-title" className="m-0 min-w-0 flex-1 truncate font-sans text-[15px] leading-tight font-semibold">
        {title}
      </p>
      {discussion === undefined ? null : (
        <DetailPanelToggle
          tab="discussion"
          data-testid="workspace-dedicated-discussion"
          // As the dedicated phone head: icon and visible label as one 44px pill that never shrinks; the
          // title truncates first. The ghost look rests unfilled; the opener's own active rule draws the fill.
          variant="ghost"
          className="h-11 shrink-0 gap-1.5 rounded-full border-0 bg-transparent px-3 font-sans text-sm font-medium text-foreground shadow-none hover:bg-muted [&_svg]:size-5"
        >
          <MessageSquare aria-hidden="true" data-panel-opener-icon="" />
          <span data-panel-opener-label="">{discussion.label}</span>
        </DetailPanelToggle>
      )}
    </div>
  );
  // The wrapper is the content column's direct child, so `sticky top-0` holds it in view while the document scrolls.
  // Phone only: it is the phone banner (header), as before. With the desktop bar it is a plain div at every width, since
  // the rail is the desktop banner and one element cannot change its landmark by width.
  return desktop ? (
    <div data-slot="site-header" data-testid="workspace-header" data-page-header={level} className="sticky top-0 z-30 bg-background">
      {bar}
    </div>
  ) : (
    <header data-slot="site-header" data-testid="workspace-header" data-page-header={level} className="sticky top-0 z-30 bg-background lg:hidden">
      {bar}
    </header>
  );
}
