"use client";

import { House, SquarePlus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";

import { NO_GROUP_COPY, NO_GROUP_LINKS } from "@/lib/no-group-model";
import { SETTINGS_GROUPS } from "@/lib/settings-model";
import { cn } from "@/lib/utils";

import { BrandMark } from "./brand-mark";
import type { RailOrganizationRow } from "./rail-organization";
import { offersWorkspaceListLink, RAIL_PICKER_COPY, railPickerState, railShowsSearch } from "./layout-state";
import { ShellSearch } from "./shell-search";
import { WorkspaceLauncher } from "./workspace-launcher";
import { selectedDestination, type WorkspaceDestination, type WorkspaceDestinationKey } from "./workspace-nav";

// OS005 (Plan r5 §3.1): the expanded rail, rendered once beside main on desktop and once inside the phone drawer (never
// both at a time). All data is server-resolved (lib/shell-data.ts, workspace-nav.ts) and serializable: no read happens
// here. The rail starts expanded; it has no collapsed or hover-expand state. Links are navigation only; each page asks
// core.
// The browser-only "Search this Workspace" filter (shell-search.tsx) sits under the brand, above the destinations, with
// a selected Workspace only (the no-Workspace and unavailable rails omit it). It offers only what this render already
// authorized: the Workspace's destinations and the picker Workspaces.

export type RailData = Readonly<{
  brandName: string;
  logoVersion: string | null;
  workspace:
    | Readonly<{ kind: "selected"; id: string; name: string; member: boolean; destinations: readonly WorkspaceDestination[] }>
    | Readonly<{ kind: "none" }>
    | Readonly<{ kind: "unavailable" }>;
  // Actual Organization owner/admin authority (only resolved for the no-Workspace layout; false otherwise).
  organizationAdmin: boolean;
  // A proven ordinary member who has no Workspace (false for admin, unknown, a failed read, or any Workspace).
  organizationMember?: boolean;
  // The Settings screen's Organization group rows (rail-organization.ts), non-empty only with organizationAdmin.
  organization?: readonly RailOrganizationRow[];
  user: Readonly<{ id: string; displayName: string | null; initials: string }>;
  picker: Readonly<{ kind: "ok"; groups: readonly Readonly<{ id: string; name: string }>[]; more: boolean }> | Readonly<{ kind: "unavailable" }>;
  // The server-filtered Settings rows of this render (settings-model.ts settingsSearchEntries).
  settings?: readonly Readonly<{ label: string; href: string; group: string }>[];
  // Core's friendly origin while the Organization's friendly address is on and redirects; null (or absent) otherwise,
  // when the picker's Organization address stays the browser's own origin.
  friendlyOrigin?: string | null;
  csrfToken: string;
}>;

// Destinations are 36px rows at 15px with 18px icons and a 2px rhythm; the active destination is the frame's filled
// rounded pill (existing semantic muted surface, no new colour). Section titles are the frame's small wide-tracked muted
// labels.
// Link rows are 38px, 12px side padding, 12px radius, 12px icon gap, 15px at weight 400 with the 18px icon in the text
// colour (easily scanned icon+text); the rail body has a 2px rhythm. The phone drawer keeps its own rows (DRAWER_ITEM).
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";
const ITEM = `flex min-h-[38px] items-center gap-3 rounded-xl px-3 text-[15px] leading-[1.5] font-normal text-foreground no-underline transition-colors hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium ${FOCUS}`;
const ICON = "size-[18px] shrink-0";
// The mock `.kick` Workspace heading: Barlow Condensed 600, 13px, 2.5px tracking, uppercase gold, 4px/12px/2px padding.
const KICKER = "m-0 px-3 pt-1 pb-0.5 font-label text-[13px] leading-[1.5] font-semibold tracking-[2.5px] text-gold uppercase [overflow-wrap:anywhere]";
// Inside the phone drawer only, the Workspace heading is the wide-tracked app sans, not the condensed label face. The
// desktop rail keeps KICKER unchanged.
const DRAWER_KICKER = "m-0 px-3 pt-1 pb-0.5 font-sans text-[13px] leading-[1.5] font-semibold tracking-[0.15em] text-gold uppercase [overflow-wrap:anywhere]";
// The mock `.sec` section title (the Organization label of the no-Workspace layout).
const RAIL_SECTION = "m-0 px-3 pb-1 font-label text-[13px] leading-[1.5] font-semibold tracking-[2px] text-muted-foreground uppercase";
// The mock's one quiet muted line (`.xs .m`).
const QUIET_LINE = "m-0 px-3 pt-1.5 pb-2 text-xs leading-[1.5] text-muted-foreground";
// The no-Workspace Create Workspace action: a neutral outlined secondary 40px row (hairline border, no fill) inside the
// rail padding, the same in every no-Workspace variant.
const OUTLINE_ROW = `mt-1 mb-2 flex min-h-10 items-center gap-2.5 rounded-xl border border-foreground/20 px-3 text-sm font-medium text-foreground no-underline transition-colors hover:bg-muted ${FOCUS}`;
// Inside the phone drawer only, destinations are the desktop rail's rounded-rectangle rows (12px side padding, 12px
// radius) at 44px, on the rail's 2px rhythm. The desktop rail keeps ITEM unchanged. No counts, no read.
const DRAWER_ITEM = "min-h-11";

const ICONS: Readonly<Record<WorkspaceDestinationKey, LucideIcon>> = {
  home: House,
};

function Destinations({ data, active, inDrawer }: { data: RailData; active: WorkspaceDestinationKey | null; inDrawer: boolean }) {
  if (data.workspace.kind !== "selected") return null;
  return (
    <ul data-testid="workspace-destinations" className="m-0 flex list-none flex-col gap-0.5 p-0">
      {data.workspace.destinations.map((d) => {
        const Icon = ICONS[d.key];
        return (
          <li key={d.key}>
            <Link href={d.href} prefetch={false} data-destination={d.key} aria-current={d.key === active ? "page" : undefined} className={inDrawer ? cn(ITEM, DRAWER_ITEM) : ITEM}>
              <Icon aria-hidden="true" className={ICON} />
              <span className="min-w-0 truncate">{d.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// The admin footnote below carries data-rail-admin. The root layout's <body> hides it (presentation only, no identity or
// authority field in ShellContext) while the main No-Group body (#no-group) is on the page; the body, not the shell
// root, because the phone drawer's Sheet portals into document.body, outside the shell root.
// The no-Workspace layout: ONE short explanation line (the admin footnote for actual owner/admin authority, else the
// picker line), then Create Workspace (the existing /groups/new) as one neutral outlined secondary row in every variant
// (selection lives in the launcher, with a compact quiet /groups link for no-JS when the picker lists Workspaces). No
// search here. Copy from lib/no-group-model.ts and lib/settings-model.ts.
// Owner/admin authority gets the Settings screen's whole Organization group (data.organization, server-built by
// rail-organization.ts from settingsSections) under the Settings group's own "Organization" label, with the same
// direct-link or pane targets. The section does NOT carry data-rail-admin: it stays visible in the rail even while the
// #no-group body is on the page (only the footnote keeps the seam). An ordinary member gets Create Workspace as the only
// navigation row: no All Workspaces or Organization links; the picker/unavailable line and the profile picker stay.
const ORGANIZATION_LABEL = SETTINGS_GROUPS.find((g) => g.key === "organization")?.label ?? "Organization";

function NoWorkspace({ data, inDrawer }: { data: RailData; inDrawer: boolean }) {
  const adminTitleId = useId();
  const admin = data.organizationAdmin;
  const organization = admin ? (data.organization ?? []) : [];
  const pickerState = railPickerState(data.picker);
  // The unavailable picker has its own line (shown for admins too, beneath the role footnote); empty and populated
  // pickers keep the picker-hint line for non-admins only.
  const unavailableLine =
    pickerState === "unavailable" ? (
      <p data-testid="rail-workspaces-unavailable" className={QUIET_LINE}>
        {RAIL_PICKER_COPY.unavailable}
      </p>
    ) : null;
  const create = (
    <Link href={NO_GROUP_LINKS.create} prefetch={false} data-testid="rail-create-workspace" className={OUTLINE_ROW}>
      <SquarePlus aria-hidden="true" className={ICON} />
      <span className="min-w-0 truncate">{NO_GROUP_COPY.create.title}</span>
    </Link>
  );
  return (
    <div data-testid="workspace-none" className="flex flex-col gap-0.5">
      {admin ? (
        <>
          <p data-testid="admin-footnote" data-rail-admin className={QUIET_LINE}>
            {NO_GROUP_COPY.footnote}
          </p>
          {unavailableLine}
        </>
      ) : data.organizationMember === true ? (
        // The fixed role guidance for a proven ordinary member with no Workspace.
        <p data-testid="member-footnote" className={QUIET_LINE}>
          {NO_GROUP_COPY.memberFootnote}
        </p>
      ) : (
        unavailableLine ?? <p className={QUIET_LINE}>{RAIL_PICKER_COPY[pickerState]}</p>
      )}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        <li>{create}</li>
        {/* The launcher's Workspace list is a JS-only popover, so a populated picker keeps one compact, quiet route to the
            existing /groups list (no standalone prominent Choose a Workspace row). */}
        {admin && offersWorkspaceListLink(data.picker) ? (
          <li>
            <Link
              href="/groups"
              prefetch={false}
              data-testid="rail-all-workspaces"
              className={`mx-3 inline-block rounded-sm text-xs leading-[1.5] text-muted-foreground underline underline-offset-2 hover:text-foreground ${FOCUS}`}
            >
              All Workspaces
            </Link>
          </li>
        ) : null}
      </ul>
      {organization.length > 0 ? (
        <section data-testid="rail-organization" aria-labelledby={adminTitleId} className="mt-2.5 flex flex-col gap-0.5">
          <p id={adminTitleId} data-testid="rail-organization-title" className={RAIL_SECTION}>
            {ORGANIZATION_LABEL}
          </p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {organization.map((row) => (
              <li key={row.key}>
                <Link href={row.href} prefetch={false} data-testid={`rail-organization-${row.key}`} className={cn(ITEM, inDrawer && DRAWER_ITEM)}>
                  {/* A captioned row (General) draws its Settings caption under the name. */}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate" data-testid={`rail-organization-${row.key}-label`}>
                      {row.label}
                    </span>
                    {row.caption === undefined ? null : (
                      <span className="truncate text-xs text-muted-foreground" data-testid={`rail-organization-${row.key}-caption`}>
                        {row.caption}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

// The rail body shared by the desktop rail and the phone drawer.
export function WorkspaceRail({ data, inDrawer = false }: { data: RailData; inDrawer?: boolean }) {
  const pathname = usePathname() ?? "";
  // One selected item per rail: the shown Workspace destination of this page, else none (Organization pages live under
  // Settings).
  const active = data.workspace.kind === "selected" ? selectedDestination(pathname, data.workspace.id, data.workspace.destinations.map((d) => d.key)) : null;
  return (
    <div data-testid={inDrawer ? "workspace-drawer-body" : "workspace-rail-body"} className="flex h-full min-h-0 flex-col gap-0.5">
      {inDrawer ? null : (
        // The wordmark sits in 12px side padding with 14px below it.
        <div className="px-3 pb-3.5">
          <BrandMark name={data.brandName} logoVersion={data.logoVersion} />
        </div>
      )}
      {/* "Search this Workspace" is scoped to a selected Workspace; the no-Workspace and unavailable rails omit it. */}
      {railShowsSearch(data.workspace.kind) ? <ShellSearch data={data} className="shrink-0" inDrawer={inDrawer} /> : null}
      <nav aria-label="Workspace areas" data-testid="workspace-areas" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {data.workspace.kind === "selected" ? (
          <>
            <p data-testid="workspace-name" className={inDrawer ? DRAWER_KICKER : KICKER}>
              {data.workspace.name}
            </p>
            <Destinations data={data} active={active} inDrawer={inDrawer} />
          </>
        ) : data.workspace.kind === "unavailable" ? (
          <p data-testid="workspace-unavailable" className={QUIET_LINE}>
            Workspace unavailable right now.
          </p>
        ) : (
          <NoWorkspace data={data} inDrawer={inDrawer} />
        )}
      </nav>
      {/* The profile card is anchored at the rail foot after the flexible spacer, with no rule above it. */}
      <div className="shrink-0 pt-2">
        <WorkspaceLauncher data={data} />
      </div>
    </div>
  );
}
