import { ChevronRight } from "lucide-react";

import type { SettingsGroup, SettingsSection, SettingsSectionKey } from "@/lib/settings-model";
import { cn } from "@/lib/utils";

import { CurrentAppearance } from "./appearance-choices";
import { KeyboardHelpRow } from "./keyboard-help-row";

// Plan r5 §3.4 and §4.2 (copied, reduced to the allowlist): the Settings hierarchy. Props only: every href is a closed
// settingsHref built by the pure model; links are navigation only. The Appearance row's value is the current theme the
// client already knows (no read; nothing before hydration). No fabricated trailing values, counts or version chips.
// On every width each group is one bordered list card (radius 18, hairline dividers) of 14/18-padded rows with the
// section name, a short 12px muted detail line and a 16px chevron. Group kickers are the muted label face; the Workspace
// group names the Workspace this render resolved. On a phone the kicker sits 20px above its card, on desktop 6px.
// A section whose entries all lead to one page (Profile, AI, Organization membership, Workspace Members and Labels,
// Organization Members and Labels) opens that page directly; the multi-page sections (Organization General and
// Workspaces, Workspace General), Appearance and Accessibility keep their own pane. Workspace General keeps its pane while
// it holds the Business Profiles entry (a Workspace is selected), so the index row opens General and the picker is reached
// from its one entry. Accessibility opens the keyboard help dialog from the row (its pane URL stays the no-JS target).
// The pane URLs stay valid (search, Back links, deep links).

const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";
export const SETTINGS_LIST = "m-0 flex list-none flex-col divide-y divide-border/70 overflow-hidden rounded-[18px] border border-border p-0";
export const SETTINGS_ROW = `flex min-h-[50px] items-center gap-3 px-[18px] py-3.5 text-[0.9375rem] leading-[1.35] text-foreground no-underline transition-colors hover:bg-muted ${FOCUS}`;
export const SETTINGS_KICKER = "m-0 mx-0.5 mt-2 mb-5 lg:mb-1.5 font-label text-[0.8125rem] leading-normal font-semibold tracking-[2px] text-muted-foreground uppercase";

// Adapted here: the source keeps these descriptions in its settings model; the target model (lib/settings-model.ts) does
// not carry them, so the view owns them. Static product copy only: no counts, names or fetched values.
// The muted line under a section's name: fixed copy for single-purpose sections (Workspace General and Workspace Labels
// carry the model's state-specific `detail`; AI and Organization Workspaces are derived from this viewer's own entries).
export const SETTINGS_SECTION_DETAIL: Readonly<Partial<Record<SettingsSectionKey, string>>> = {
  account: "Name, avatar, session",
  membership: "Your membership in this Organization",
  "workspace-members": "Workspace members and invitations",
  "workspace-labels": "Definitions and visibility",
  "organization-general": "Branding and domains",
  "organization-members": "Organization members and invitations",
  "organization-labels": "Organization labels",
};
const DERIVED_DETAIL: ReadonlySet<SettingsSectionKey> = new Set<SettingsSectionKey>(["ai", "organization-workspaces"]);

// A section's detail line: its own state-specific detail, else the fixed line, else (AI, Organization Workspaces) the
// line built from this viewer's own entries (never a destination they cannot open). A later entry keeps its capital only
// when it starts with a product name (AI, Business, Organization, Workspace).
export function settingsSectionDetail(s: SettingsSection): string | undefined {
  if (s.detail !== undefined) return s.detail;
  if (!DERIVED_DETAIL.has(s.key)) return SETTINGS_SECTION_DETAIL[s.key];
  const text = s.entries.map((e, i) => (i === 0 || /^(AI|Business|Organization|Workspace)\b/.test(e.label) ? e.label : e.label.toLowerCase())).join(", ");
  return text.length > 0 ? text : undefined;
}

// The one page every entry of this section leads to (fragment aside), or undefined (keep the pane). Appearance and
// Accessibility keep their pane, and so does Workspace General while it holds the Business Profiles entry.
export function settingsDirectHref(s: SettingsSection): string | undefined {
  if (s.key === "appearance" || s.key === "keyboard") return undefined;
  if (s.key === "workspace" && s.entries.some((e) => e.key === "business-profile")) return undefined;
  const first = s.entries[0];
  if (first === undefined) return undefined;
  const page = (href: string) => href.split("#")[0];
  return s.entries.every((e) => page(e.href) === page(first.href)) ? first.href : undefined;
}

// The former local names stay as aliases for any existing importer.
export const sectionDetail: (s: SettingsSection) => string | undefined = settingsSectionDetail;
export const sectionDirectHref: (s: SettingsSection) => string | undefined = settingsDirectHref;

export function SettingsNav({
  groups,
  current,
  groupContext,
}: {
  groups: readonly SettingsGroup[];
  // The marked section on desktop when a pane is shown; undefined when only the index is shown.
  current: SettingsSectionKey | undefined;
  // A name appended to a group kicker ("Workspace · Alder Works"), from this render's resolved facts only.
  groupContext?: Partial<Record<SettingsGroup["key"], string>>;
}) {
  return (
    // A small extra vertical gap between adjacent groups (20px on a phone, 12px on desktop), on top of the kickers' own
    // margins.
    <nav aria-label="Settings sections" data-testid="settings-nav" className="flex flex-col gap-5 lg:gap-3">
      {groups.map((g) => {
        const named = groupContext?.[g.key];
        return (
          <div key={g.key} data-settings-group={g.key} className="flex flex-col">
            <h2 id={`settings-group-${g.key}`} className={SETTINGS_KICKER}>
              {named === undefined || named.trim() === "" ? g.label : `${g.label} · ${named}`}
            </h2>
            <ul aria-labelledby={`settings-group-${g.key}`} className={SETTINGS_LIST}>
              {g.sections.map((s) => {
                const detail = settingsSectionDetail(s);
                const direct = settingsDirectHref(s);
                const rowClass = cn(SETTINGS_ROW, "lg:aria-[current=page]:bg-muted");
                const content = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{s.label}</span>
                      {s.key === "appearance" ? (
                        <CurrentAppearance className="text-xs text-muted-foreground [&_svg]:hidden" />
                      ) : detail === undefined ? null : (
                        <span className="truncate text-xs text-muted-foreground">{detail}</span>
                      )}
                    </span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </>
                );
                // Accessibility opens the existing ShellHelpDialog straight from this row (same row style); its href stays
                // the section pane for no-JS and modified clicks (keyboard-help-row.tsx).
                if (s.key === "keyboard") {
                  return (
                    <li key={s.key}>
                      <KeyboardHelpRow href={s.href} className={rowClass} current={s.key === current}>
                        {content}
                      </KeyboardHelpRow>
                    </li>
                  );
                }
                return (
                  <li key={s.key}>
                    <a
                      href={direct ?? s.href}
                      data-section={s.key}
                      data-section-state="open"
                      data-section-target={direct === undefined ? "pane" : "page"}
                      aria-current={direct === undefined && s.key === current ? "page" : undefined}
                      className={rowClass}
                    >
                      {content}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
