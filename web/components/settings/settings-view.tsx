import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { PAGE_PLAIN_COLUMN, TITLE_BLOCK_END_FULL } from "@/components/layout/surfaces";
import { selectedSection, type SettingsFacts, type SettingsGroup, type SettingsSectionKey } from "@/lib/settings-model";
import { cn } from "@/lib/utils";

import { SettingsNav } from "./settings-nav";
import { SettingsPane } from "./settings-pane";

// Plan r5 §3.4 and §4.2 (copied): the Settings hub, one server render with a responsive layout only (no client router,
// no nested route). The hub sits in the standard Workspace shell beside the rail, a 30px title over the content. The page
// H1 is visible at every width; with no selection the index is shown at every width (no desktop default section). A
// selected section: below 1024px its one Back is the shell's page bar (the host page's head, settings level), so the view
// draws no Back of its own; from 1024px the 360px index stays beside the open pane. An unopenable section value adds the
// one fixed informational notice above the index.
// The shared page column (layout/surfaces.ts): the index alone is the content column; a section open is the Settings-page
// column below 1024px and, from 1024px, keeps the index-beside-pane split (1000px plus the 56px gutters). Workspace frame
// only (the host passes its mode as `workspace`); the legacy frame keeps LEGACY_COLUMN and its title spacing.
// The optional slots stay view data only: exit (rendered before the title) and indexHeader / indexFooter (phone-only
// content around the index).
const SETTINGS_OPEN_COLUMN = `${PAGE_PLAIN_COLUMN.form} lg:max-w-[1112px]`;
const LEGACY_COLUMN = "w-full max-w-[1112px] px-4 pt-3 pb-6 lg:px-14 lg:pt-9 lg:pb-14";
const TITLE_ROW = "flex min-h-11 items-center gap-1 lg:gap-3";

// Adapted here: the source keeps this notice in its settings model; the target model does not carry it. A
// /settings?section=<value> this viewer cannot open (unknown, malformed, repeated, empty, or an allowlisted key their
// facts do not list) shows the index with this one fixed notice. The supplied value is never echoed and an unlisted
// section is indistinguishable from an unknown one (no enumeration).
export const SETTINGS_SECTION_UNAVAILABLE = "That Settings section isn't available.";

// True when a section value was supplied (any form, including empty or repeated) and it does not select a listed section.
export function settingsSectionUnavailable(raw: unknown, facts: SettingsFacts): boolean {
  if (raw === undefined) return false;
  return selectedSection(raw, facts) === undefined;
}

export type SettingsViewProps = Readonly<{
  groups: readonly SettingsGroup[];
  // The allowlisted section the viewer's facts list, or undefined (the index).
  selected: SettingsSectionKey | undefined;
  indexHref: string;
  workspaceSummary?: ReactNode;
  // The viewer's "Viewing as" line from proven roles only, shown on every pane (view data only).
  viewingAs?: ReactNode;
  exit?: ReactNode;
  indexFooter?: ReactNode;
  indexHeader?: ReactNode;
  // Names appended to group kickers ("Workspace · Alder Works"), from this render's resolved facts only.
  groupContext?: Partial<Record<SettingsGroup["key"], string>>;
  // The request named a section this viewer cannot open (settingsSectionUnavailable); a closed flag, never the supplied
  // value.
  sectionUnavailable?: boolean;
  // True when the host's own request rendered the Workspace frame.
  workspace?: boolean;
}>;

export function SettingsView({
  groups,
  selected,
  workspaceSummary,
  viewingAs,
  exit,
  indexHeader,
  indexFooter,
  groupContext,
  sectionUnavailable = false,
  workspace = false,
}: SettingsViewProps) {
  const group = groups.find((g) => g.sections.some((s) => s.key === selected));
  const section = group?.sections.find((s) => s.key === selected);
  const open = section !== undefined;
  const column = open ? SETTINGS_OPEN_COLUMN : PAGE_PLAIN_COLUMN.content;
  return (
    <div data-testid="settings-hub" data-selected={selected ?? ""} className={workspace ? column : LEGACY_COLUMN}>
      <div className={workspace ? `${TITLE_ROW} ${TITLE_BLOCK_END_FULL}` : TITLE_ROW}>
        {exit === undefined ? null : <div className={open ? "hidden lg:contents" : "contents"}>{exit}</div>}
        <h1 id="settings-title" className="m-0 min-w-0 flex-1 font-sans text-[1.875rem] leading-[1.15] font-bold tracking-[-0.3px] text-foreground">
          Settings
        </h1>
      </div>
      {sectionUnavailable && !open ? (
        <div data-testid="settings-section-unavailable" className="mt-2.5 lg:mt-[18px]">
          <StatusMessage message={SETTINGS_SECTION_UNAVAILABLE} />
        </div>
      ) : null}
      <div className="mt-2.5 flex flex-col gap-5 lg:mt-[18px] lg:flex-row lg:items-start lg:gap-7">
        <div data-testid="settings-index" className={cn("lg:block lg:shrink-0", open ? "hidden lg:w-[360px]" : "block lg:w-[640px]")}>
          {indexHeader === undefined ? null : <div className="mb-5 lg:hidden">{indexHeader}</div>}
          <SettingsNav groups={groups} current={open ? selected : undefined} groupContext={groupContext} />
          {indexFooter === undefined ? null : <div className="mt-5 lg:hidden">{indexFooter}</div>}
        </div>
        {section === undefined ? null : (
          <div data-testid="settings-section-view" className="block min-w-0 flex-1">
            <SettingsPane
              section={section}
              groupLabel={group?.label}
              summary={section.key === "workspace" ? workspaceSummary : undefined}
              viewingAs={viewingAs}
            />
          </div>
        )}
      </div>
    </div>
  );
}
