import { ChevronLeft, MessageSquare } from "lucide-react";
import type { ReactNode } from "react";

import type { TenantRequest } from "@/components/branding/tenant-frame";
import { Text } from "@/components/layout/typography";
import { NO_GROUP_COPY, NO_GROUP_LINKS } from "@/lib/no-group-model";
import { settingsHref, settingsSearchEntries } from "@/lib/settings-model";
import { friendlyOrigin, organizationRole, resolveWorkspace, workspacePicker } from "@/lib/shell-data";

import type { ShellBrand, ShellNavItem, WorkspaceArea } from "./app-shell";
import { AppearanceControl } from "./appearance-control";
import { DetailPanel, DetailPanelToggle } from "./detail-panel";
import { offersWorkspaceListLink, panelScopeKey } from "./layout-state";
import { PageHeader } from "./page-header";
import { isPageLevel, type PageLevel } from "./page-levels";
import { PanelProvider } from "./panel-context";
import { PAGE_TOP_OFFSET } from "./surfaces";
import type { ShellContext } from "./shell-context";
import { WorkspaceDrawer } from "./workspace-drawer";
import { initials, workspaceDestinations } from "./workspace-nav";
import { railOrganizationRows } from "./rail-organization";
import { WorkspaceRail, type RailData } from "./workspace-rail";

// OS005 (Plan r5 §3.1): the Workspace shell of a signed-in member of the host's Organization (shellMode "workspace"): an
// expanded rail beside main on desktop, a header with a Sheet drawer on phone. Every refusal, notice, anonymous and
// nonmember frame keeps the legacy AppShell. Retained: skip link to #main, the page's section links (Primary), Settings
// with its Appearance shortcut (launcher), the Organization areas and the platform attribution. Visible nouns are fixed
// copy (Organization, Workspace). The shell re-reads the Group itself (lib/shell-data.ts) and never trusts a label from
// context.
// No desktop top utility bar and no Keyboard help trigger in this shell (the legacy AppShell keeps its own). The banner
// is the rail on desktop and the phone header (drawer toggle and current Workspace) on phone; exactly one is rendered at
// each width. The page's section links sit at the top of the content column, above main, with no utility controls beside
// them.
// The shell stays a server component and mounts the client islands only. One PanelProvider wraps every Workspace page
// (so the tree shape never changes between pages with and without a panel), keyed by the server-computed scopeKey
// account | resolved Workspace | exact subject. The one DetailPanel is mounted only when the host page supplies a panel
// slot, at one fixed position after the content column: closed (hidden, inert) until the host's DetailPanelToggle opens
// it, then a nonmodal complementary pane beside the content on desktop and the same element as a modal sheet on phone.
// The shell supplies no panel content of its own (the slot's title, subject line and content are the host's).

const FOCUS_OUTLINE = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

export type WorkspaceViewer = Readonly<{ userId: string; displayName: string | null; csrfToken: string }>;

// A host page's detail panel slot: its exact subject (for example `<kind>:<id>`), the panel's visible title and subject
// line, and its content per tab (server-rendered by the host; the host also renders the triggers, DetailPanelTriggers or
// DetailPanelToggle). One panel, tabs Details / Links / Activity / Discussion in that order; a tab whose content is
// undefined is not rendered. All supplied tabs stay mounted.
export type WorkspacePanelTabs = Readonly<{ details?: ReactNode; links?: ReactNode; activity?: ReactNode; discussion?: ReactNode }>;
export type WorkspacePanelSlot = Readonly<
  { subjectKey: string; title: string; subtitle?: ReactNode } & WorkspacePanelTabs & {
      // Single-content hosts: rendered as the Details tab when `details` is not supplied. New hosts must use the tab
      // fields instead.
      content?: ReactNode;
    }
>;

function panelTabs(panel: WorkspacePanelSlot): WorkspacePanelTabs {
  return {
    details: panel.details ?? panel.content,
    links: panel.links,
    activity: panel.activity,
    discussion: panel.discussion,
  };
}

// The presentation variant of one render, chosen only by trusted server page code (a literal in the host page, never a
// query value, header, cookie or shell-mode input).
// "settings" is the rail-less Settings presentation: no desktop rail, no phone drawer header and no section-link row;
// the page draws its own Back header. Everything else is unchanged: the same frame decision (member/legacy/refusal),
// the same reads, the skip link, main#main, the attribution footer and the PanelProvider scope. It grants and removes no
// authority.
// "dedicated" is a single-task view (for example Invite, Invitation created). Desktop keeps the rail unchanged; on phone
// the drawer/"No Workspace" banner is replaced by the view's own header bar: the host's Back link (pageHead.back, a
// same-host path) as a 40px round bordered control and the pageHead title (one line, 600). Without a valid
// pageHead.back the standard phone banner renders. Trusted literal only; it grants and removes no authority and changes
// no read.
export type WorkspaceShellVariant = "settings" | "dedicated";

// The trusted host page's phone page header. Render-only: escaped strings built from facts the host already read, and
// an optional same-host link to an action the host already authorized (route, label, test id). Shown only inside the
// existing phone banner (below lg); never a heading (the page keeps its sole h1), never a form or submit, no permission
// field, no return URL, no read and no pathname/DOM inference. Absent: the phone banner renders exactly as before.
export type WorkspacePageHead = Readonly<{
  // A string, or a host-owned client node (e.g. the dedicated Invite/Created bar's live title). The shell renders it as
  // text content only; it is never a heading and never sets the browser tab title.
  title: ReactNode;
  // Plain-text form of `title` for any consumer that needs a string (e.g. the browser tab title); defaults to `title` when
  // that is a string.
  titleText?: string;
  subtitle?: string;
  action?: Readonly<{ href: `/${string}`; label: string; testId: string }>;
  // "dedicated" variant only: the view's Back destination (a same-host route the host already built, with its explicit
  // scoped return) and the control's accessible name (e.g. "Back to Members").
  back?: Readonly<{ href: `/${string}`; label: string }>;
  // The standard phone banner draws the title as ONE line (15px/600, ellipsis) beside the drawer toggle, without the
  // visible Workspace second line. The current Workspace stays named: in the same banner text for assistive technology
  // (sr-only, same test id) and visibly in the drawer's launcher. Render-only.
  oneLine?: boolean;
  // The host's phone banner omits the entryChrome Appearance shortcut at its right edge; Appearance stays reachable in
  // the drawer's launcher profile menu (same control and accessible name). Set only by the trusted Group onboarding
  // manager view; entryChrome's other hosts and every desktop surface are unchanged.
  appearanceInDrawer?: boolean;
  // "dedicated" variant only: the bar ends with an opener of the page's ONE panel on its Discussion tab, named by this
  // label. Drawn only when the host's panel slot has a Discussion tab; it is the same panel toggle (aria-expanded, focus
  // return), with no count. The opener draws the icon with this label visible beside it.
  discussion?: Readonly<{ label: string }>;
  // The page's level, a trusted literal. With level "root" (Menu lead, no Back), or another level and a valid same-host
  // `back`, the shared PageHeader bar (page-header.tsx) replaces both legacy phone heads below 1024px and the content
  // column carries data-page-level. Unset: the shell output is unchanged.
  level?: PageLevel;
  // With `level`, the same bar is also drawn from 1024px inside the content column, beside the rail. Set only by a
  // trusted detail host.
  desktopBar?: boolean;
}>;

// The dedicated phone header: padding 12/12/10, gap 10, hairline bottom rule; a 40px round Back control with a 1px
// border and an 18px chevron; the title 15px/600 single-line ellipsis. Not a heading (the page keeps its sole h1).
function DedicatedPhoneHead({
  title,
  back,
  discussion,
}: {
  title: ReactNode;
  back: Readonly<{ href: `/${string}`; label: string }>;
  discussion?: Readonly<{ label: string }>;
}) {
  return (
    <div data-testid="workspace-dedicated-head" className="flex min-w-0 items-center gap-2.5 border-b border-border px-3 pt-3 pb-2.5">
      <a
        href={back.href}
        aria-label={back.label}
        data-testid="workspace-dedicated-back"
        className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border text-foreground no-underline transition-colors hover:bg-muted ${FOCUS_OUTLINE}`}
      >
        <ChevronLeft aria-hidden="true" className="size-[18px]" />
      </a>
      <p data-testid="workspace-dedicated-title" className="m-0 min-w-0 flex-1 truncate font-sans text-[15px] font-semibold">
        {title}
      </p>
      {discussion === undefined ? null : (
        <DetailPanelToggle
          tab="discussion"
          data-testid="workspace-dedicated-discussion"
          // The icon with the visible label at its right, as one 44px-tall pill that never shrinks; the title beside it
          // truncates first, so the bar fits from 320px without clipping the label. The ghost look rests unfilled; the
          // opener's own active rule draws the fill (never the kit's expanded fill).
          variant="ghost"
          className="h-11 shrink-0 gap-1.5 rounded-full border-0 bg-transparent px-3 font-sans text-sm font-medium text-foreground shadow-none hover:bg-muted [&_svg]:size-5"
        >
          <MessageSquare aria-hidden="true" data-panel-opener-icon="" />
          <span data-panel-opener-label="">{discussion.label}</span>
        </DetailPanelToggle>
      )}
    </div>
  );
}

// A same-host path only: one leading slash, never a protocol-relative "//" or "/\" form (the type alone admits those).
function sameHostPath(href: string): boolean {
  return /^\/(?![/\\])/.test(href);
}

// The phone banner's page header (the list pages' phone header bar): the host title 18px/600 with the current Workspace
// kept as the muted second line (plus the host subtitle when given), and the host's link action at the right edge as a
// 44px pill. Non-heading elements only; React escapes every string. The Workspace title keeps its workspace-header-title
// test id so the current Workspace context is still the same element identity.
function PhonePageHead({ pageHead, workspaceTitle }: { pageHead: WorkspacePageHead; workspaceTitle: string }) {
  const action = pageHead.action !== undefined && sameHostPath(pageHead.action.href) ? pageHead.action : undefined;
  return (
    <>
      {pageHead.oneLine === true ? (
        <div data-testid="workspace-page-head" data-one-line="" className="flex min-w-0 flex-1 items-center">
          <p data-testid="workspace-page-head-title" className="m-0 min-w-0 truncate font-sans text-[15px] leading-tight font-semibold">
            {pageHead.title}
          </p>
          <p className="sr-only">
            <span data-testid="workspace-header-title">{workspaceTitle}</span>
            {pageHead.subtitle === undefined || pageHead.subtitle === "" ? null : <span data-testid="workspace-page-head-subtitle">{` · ${pageHead.subtitle}`}</span>}
          </p>
        </div>
      ) : (
        <div data-testid="workspace-page-head" className="flex min-w-0 flex-1 flex-col">
          <p data-testid="workspace-page-head-title" className="m-0 min-w-0 truncate font-sans text-lg leading-tight font-semibold">
            {pageHead.title}
          </p>
          <p className="m-0 min-w-0 truncate font-sans text-[13px] leading-snug text-muted-foreground">
            <span data-testid="workspace-header-title">{workspaceTitle}</span>
            {pageHead.subtitle === undefined || pageHead.subtitle === "" ? null : (
              <span data-testid="workspace-page-head-subtitle">{` · ${pageHead.subtitle}`}</span>
            )}
          </p>
        </div>
      )}
      {action === undefined ? null : (
        <a
          href={action.href}
          data-testid={action.testId}
          className={`inline-flex min-h-11 shrink-0 items-center rounded-full bg-primary px-4 font-sans text-sm font-medium text-primary-foreground no-underline transition-colors hover:bg-primary/90 ${FOCUS_OUTLINE}`}
        >
          {action.label}
        </a>
      )}
    </>
  );
}

// The standard phone header's no-JavaScript navigation. The drawer Sheet is a JS-only control, so without scripting the
// phone header would otherwise offer no Workspace navigation. A native <details> disclosure inside <noscript> (shown only
// when scripting is off, and only in this phone header, so below lg) lists links this render already authorized and
// nothing else: the selected Workspace's own destinations and its Settings link (settingsHref of the resolved Workspace
// id), or, with no Workspace, the rail's existing no-Workspace routes (Create Workspace; for actual owner/admin authority
// only, All Workspaces when the picker lists Workspaces and the Settings Organization rows) and Settings.
// Plain links only: no read, no form, no new authority; every target page asks core again.
const NOSCRIPT_LINK = `flex min-h-11 items-center rounded-xl px-3 font-sans text-[15px] text-foreground no-underline hover:bg-muted ${FOCUS_OUTLINE}`;

function PhoneNoscriptNav({ data }: { data: RailData }) {
  const workspace = data.workspace;
  const links: { href: string; label: string; testId: string }[] = [];
  if (workspace.kind === "selected") {
    for (const d of workspace.destinations) links.push({ href: d.href, label: d.label, testId: `workspace-noscript-${d.key}` });
    links.push({ href: settingsHref(workspace.id), label: "Settings", testId: "workspace-noscript-settings" });
  } else {
    if (workspace.kind === "none") {
      links.push({ href: NO_GROUP_LINKS.create, label: NO_GROUP_COPY.create.title, testId: "workspace-noscript-create" });
      // An ordinary member's only navigation is Create Workspace (plus the Settings link below, which keeps account
      // access without the JS-only profile picker). Owner/admin keep All Workspaces and get the Settings Organization
      // rows.
      if (data.organizationAdmin) {
        if (offersWorkspaceListLink(data.picker)) links.push({ href: "/groups", label: "All Workspaces", testId: "workspace-noscript-all-workspaces" });
        for (const row of data.organization ?? []) {
          links.push({ href: row.href, label: row.label, testId: `workspace-noscript-${row.key}` });
        }
      }
    }
    links.push({ href: settingsHref(), label: "Settings", testId: "workspace-noscript-settings" });
  }
  return (
    <noscript>
      <details data-testid="workspace-noscript-nav" className="border-t border-border px-2.5 pb-2">
        <summary className={`flex min-h-11 cursor-pointer items-center rounded-xl px-3 font-sans text-[15px] font-medium text-foreground ${FOCUS_OUTLINE}`}>
          Workspace navigation
        </summary>
        <nav aria-label="Workspace navigation">
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {links.map((l) => (
              <li key={l.testId}>
                <a href={l.href} data-testid={l.testId} className={NOSCRIPT_LINK}>
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </details>
    </noscript>
  );
}

// The subject of the page-wide provider when the page has no panel (never a host subject: those are kind-prefixed).
const NO_PANEL_SUBJECT = "-";

type WorkspaceShellProps = {
  req: TenantRequest;
  credential: string;
  origin: string;
  productName: string;
  platformBaseDomain: string;
  brand: ShellBrand;
  viewer: WorkspaceViewer;
  nav: ShellNavItem[];
  // The Organization areas (Groups, Business Profiles, Members) are reached under Settings -> Organization; this shell
  // lists none of them in the rail or drawer. The prop stays only because the shared onboarding frame passes one value to
  // both shells.
  area?: WorkspaceArea;
  context?: ShellContext;
  // The host page's one detail panel, when it has one (closed until the host's toggle opens it).
  panel?: WorkspacePanelSlot;
  // The trusted host page's presentation variant (undefined: the standard rail/drawer shell).
  variant?: WorkspaceShellVariant;
  // The trusted host page's phone page header (undefined: the phone banner is unchanged). Ignored by "settings".
  pageHead?: WorkspacePageHead;
  // Set only by the trusted entry/setup hosts through onboardingRequest (Group onboarding, New Group setup, invitation).
  // The phone header then ends with the existing appearance control at the right of its top row. Never inferred from the
  // pathname or DOM; unset = unchanged.
  entryChrome?: boolean;
  children: ReactNode;
};

export async function WorkspaceShell(props: WorkspaceShellProps) {
  const {
    req,
    credential,
    origin,
    productName,
    platformBaseDomain,
    brand,
    viewer,
    nav,
    context,
    panel,
    variant,
    pageHead,
    entryChrome,
    children,
  } = props;
  const railless = variant === "settings";
  const dedicatedBack =
    variant === "dedicated" && pageHead?.back !== undefined && sameHostPath(pageHead.back.href) ? pageHead.back : undefined;
  // A leveled page draws the shared bar instead of the legacy phone heads: a Root page with its Menu (no Back), every
  // other level only with a valid same-host Back. The rail-less Settings variant keeps its own page header and ignores
  // the level.
  const validBack = pageHead?.back !== undefined && sameHostPath(pageHead.back.href) ? pageHead.back : undefined;
  const level =
    !railless && isPageLevel(pageHead?.level) && (pageHead?.level === "root" || validBack !== undefined) ? pageHead?.level : undefined;
  const levelBack = level === undefined || level === "root" ? undefined : validBack;
  // Root pages never draw the desktop bar (Menu shows only below 1024px, where the rail is hidden).
  const desktopBar = levelBack !== undefined && pageHead?.desktopBar === true;
  const brandName = brand.label ?? productName;
  // The Organization role is the one memoised self-membership read (the same read the Settings page makes), concurrent
  // with the Group and picker reads, so the search's Settings rows match the Settings page for a selected Workspace too.
  // The admin rows still show only in the no-Workspace layout. Fail closed: an unknown role lists no Organization
  // administration row. The picker's friendly origin is one more concurrent memoised read (null when off or unknown).
  const [resolution, picker, orgRole, friendly] = await Promise.all([
    resolveWorkspace(req.ctx, credential, origin, context?.groupId),
    workspacePicker(req.ctx, credential, origin),
    organizationRole(req.ctx, credential, origin),
    friendlyOrigin(req.ctx, credential, origin),
  ]);
  const admin = resolution.kind === "none" && (orgRole === "owner" || orgRole === "admin");
  const workspace: RailData["workspace"] =
    resolution.kind === "selected"
      ? {
          kind: "selected",
          id: resolution.group.id,
          name: resolution.group.name,
          member: resolution.group.selfRole !== null,
          destinations: workspaceDestinations(resolution.group.id, resolution.group.selfRole, resolution.group.canManage),
        }
      : { kind: resolution.kind };
  const data: RailData = {
    brandName,
    logoVersion: brand.logo?.version ?? null,
    workspace,
    organizationAdmin: admin,
    // The member sentence says no role is held yet, so it also needs a complete, empty Workspace list (the entry body's
    // no-group rule): a member who has Workspaces but selected none, or an unread list, never gets it.
    organizationMember:
      resolution.kind === "none" && orgRole === "member" && picker.kind === "ok" && picker.groups.length === 0 && !picker.more,
    // The Settings screen's whole Organization group, only in the no-Workspace layout and only for actual owner/admin
    // authority (rail-organization.ts; empty otherwise, so nothing is sent to be hidden).
    organization: admin ? railOrganizationRows(orgRole) : [],
    user: { id: viewer.userId, displayName: viewer.displayName, initials: initials(viewer.displayName) },
    picker,
    // The Settings rows this viewer's Settings would list (server-filtered), from this render's own resolved facts only.
    // Organization authority is the role read above for every layout; "unknown" (a failed or unrecognised read) omits
    // the admin-only rows rather than sending and hiding them.
    settings: settingsSearchEntries({
      mode: "workspace",
      organizationRole: orgRole,
      workspace:
        resolution.kind === "selected"
          ? {
              kind: "selected",
              identity: { id: resolution.group.id, businessProfileId: resolution.group.businessProfileId },
              authority: { selfRole: resolution.group.selfRole, canManage: resolution.group.canManage === true },
            }
          : { kind: resolution.kind },
    }),
    friendlyOrigin: friendly,
    csrfToken: viewer.csrfToken,
  };
  const title = workspace.kind === "selected" ? workspace.name : workspace.kind === "unavailable" ? "Workspace unavailable" : "No Workspace";
  // Retention identity: the session's account, the Workspace this render resolved (never the requested id) and the
  // host's exact subject; any change discards the panel content's client state.
  const scopeKey = panelScopeKey(viewer.userId, workspace.kind === "selected" ? workspace.id : undefined, panel?.subjectKey ?? NO_PANEL_SUBJECT);
  // The entry/setup hosts' appearance choice at the right end of the phone top row (after the drawer toggle and title in
  // DOM and Tab order; same control, state and accessible name), in the standard phone banner or a Root page's shared
  // bar.
  const phoneAppearance =
    entryChrome === true && pageHead?.appearanceInDrawer !== true ? (
      <div data-testid="workspace-header-appearance" className="ml-auto shrink-0 pr-2">
        <AppearanceControl />
      </div>
    ) : null;
  const frame = (
    <div
      data-testid="workspace-shell"
      data-workspace-state={workspace.kind}
      data-shell-variant={railless ? "settings" : undefined}
      className="flex min-h-screen flex-col lg:flex-row"
    >
      <a
        href="#main"
        className={`fixed top-0 left-0 z-50 -translate-y-full bg-background px-[var(--vx-gutter)] pt-3 text-foreground focus:translate-y-0 ${FOCUS_OUTLINE}`}
      >
        Skip to main content
      </a>
      {/* The desktop banner (display none below lg, where the phone header is the banner instead). The rail-less
          Settings variant draws neither banner; its page header carries Back to app. */}
      {railless ? null : (
        // The desktop rail is 278px wide when no Workspace resolves (workspace.kind "none", the No-Group layout) and
        // 318px otherwise. The main column keeps its own centring, so a centred body column moves with the main area's
        // centre rather than by a blind offset; the gutters and the sticky viewport-height rail with its own scroll are
        // unchanged.
        <header
          data-testid="workspace-rail"
          className={`hidden border-r border-foreground/[0.08] bg-card lg:sticky lg:top-0 lg:flex lg:h-screen ${workspace.kind === "none" ? "lg:w-[278px]" : "lg:w-[318px]"} lg:shrink-0 lg:flex-col lg:px-3 lg:pt-5 lg:pb-3`}
        >
          <WorkspaceRail data={data} />
          {/* The desktop rail's Settings entry is the JS-only launcher menu, so without scripting a selected Workspace
              keeps one plain Settings link here (inside the lg-only rail, standard variant only). Same settingsHref of
              the resolved Workspace as the phone fallback; no read, no form, no new authority. */}
          {variant === undefined && workspace.kind === "selected" ? (
            <noscript>
              <a href={settingsHref(workspace.id)} data-testid="workspace-noscript-desktop-settings" className={NOSCRIPT_LINK}>
                Settings
              </a>
            </noscript>
          ) : null}
        </header>
      )}
      {/* Below sm the main column's gutter variable is 16px for every consumer at once (kit Section/Container, Settings,
          the Primary row and the footer), so no page shifts separately. The first Section's top padding is 13px instead
          of 24 so the first kicker sits higher. Shell-local only; the kit and globals stay unchanged. */}
      {/* From lg the main column's gutter is 24px for every consumer at once (the kit clamp gives 40 there); phone (16)
          and sm-md (the kit clamp) unchanged. A leveled column (data-page-level) takes the leveled gutter instead,
          16/32/56px at the base/640/1024px breakpoints, through the unlayered [data-page-level] rule in app/globals.css;
          these utilities stay the default of every column without a level. */}
      <div data-page-level={level} className="flex min-w-0 flex-1 flex-col max-sm:[--vx-gutter:16px] lg:[--vx-gutter:24px]">
        {/* No rule under the phone header; medium-weight title. Header padding 12/8/8, gap 6, title 15px/500
            single-line ellipsis; the 44px trigger keeps the 64px row. */}
        {railless ? null : level === "root" && pageHead !== undefined ? (
          // A Root page's shared bar leads with the Menu (the drawer toggle), one-line title, no visible subtitle; the
          // no-JavaScript navigation stays under it and the entryChrome Appearance at its end.
          <PageHeader level="root" title={pageHead.title} menu={<WorkspaceDrawer data={data} title={title} />} workspaceTitle={title} trailing={phoneAppearance}>
            <PhoneNoscriptNav data={data} />
          </PageHeader>
        ) : level !== undefined && levelBack !== undefined && pageHead !== undefined ? (
          <PageHeader
            level={level}
            title={pageHead.title}
            back={levelBack}
            discussion={panel?.discussion === undefined ? undefined : pageHead.discussion}
            desktop={desktopBar}
          />
        ) : dedicatedBack !== undefined && pageHead !== undefined ? (
          <header data-slot="site-header" data-testid="workspace-header" className="bg-background lg:hidden">
            <DedicatedPhoneHead title={pageHead.title} back={dedicatedBack} discussion={panel?.discussion === undefined ? undefined : pageHead.discussion} />
          </header>
        ) : (
          // The standard phone bar draws a hairline rule under it; the 44px drawer trigger centres at x32 and the title
          // starts at x62 (15px/600, one line).
          <header data-slot="site-header" data-testid="workspace-header" className="border-b border-border bg-background lg:hidden">
            <div className="flex min-w-0 items-center gap-2 px-2.5 pt-2.5 pb-2">
              <WorkspaceDrawer data={data} title={title} />
              {pageHead === undefined ? (
                <p data-testid="workspace-header-title" className="m-0 min-w-0 truncate font-sans text-[15px] font-semibold">
                  {title}
                </p>
              ) : (
                <PhonePageHead pageHead={pageHead} workspaceTitle={title} />
              )}
              {phoneAppearance}
            </div>
            <PhoneNoscriptNav data={data} />
          </header>
        )}
        {/* The page's section links (retained) are the row the frames do not draw. They stay in place, in order and
            named, but as one quiet compact line (24px targets, small muted text) instead of a 48px row, so the page
            header starts close to the top. Below sm the row is visually hidden (kept in the tree, named and in order)
            and shows again while a link inside it has keyboard focus, so focus is never invisible. Desktop unchanged.
            A single-entry row only repeats the page title, so it is visually hidden at every width the same way (in the
            tree, named, in order) and shows again while its link has keyboard focus, with the visible focus outline;
            the skip link targets #main, not this row. */}
        {nav.length > 0 && !railless ? (
          <nav
            aria-label="Primary"
            className={`flex flex-wrap gap-x-6 gap-y-1 px-[var(--vx-gutter)] pt-2 font-sans text-xs font-medium ${
              nav.length === 1 ? "sr-only focus-within:not-sr-only" : "max-sm:sr-only max-sm:focus-within:not-sr-only"
            }`}
          >
            {nav.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className={`inline-flex min-h-6 items-center text-muted-foreground no-underline transition-colors hover:text-gold ${FOCUS_OUTLINE}`}
              >
                {l.label}
              </a>
            ))}
          </nav>
        ) : null}
        {/* A leveled page's first Section starts its content --spacing-page-top (24px) under the bar at every width, in
            place of the phone-only 13px top; without a level main is unchanged. */}
        <main
          id="main"
          tabIndex={-1}
          data-app-main=""
          className={level === undefined ? "flex-1 outline-none max-sm:[&>:first-child>[data-slot=container]]:pt-[13px]" : `flex-1 outline-none ${PAGE_TOP_OFFSET}`}
        >
          {children}
        </main>
        {/* The contentinfo landmark and its attribution text stay; no rule above it, muted small body-sans text with
            bottom padding only. */}
        <footer>
          <div className="px-[var(--vx-gutter)] pt-4 pb-8">
            <Text variant="meta" data-testid="platform-attribution" className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {`${productName} · ${platformBaseDomain}`}
            </Text>
          </div>
        </footer>
      </div>
      {panel === undefined ? null : (
        // Only a leveled page opts into the phone sheet's handle and motion.
        <DetailPanel title={panel.title} subtitle={panel.subtitle} tabs={panelTabs(panel)} sheetHandle={level !== undefined} />
      )}
    </div>
  );
  return <PanelProvider scopeKey={scopeKey}>{frame}</PanelProvider>;
}
