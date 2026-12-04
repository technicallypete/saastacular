import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { ShellHelpTips } from "@/components/layout/shell-help-dialog";
import { Eyebrow } from "@/components/layout/typography";
import type { SettingsSection, SettingsSectionKey } from "@/lib/settings-model";

import { AppearanceChoices } from "./appearance-choices";
import { SETTINGS_LIST, SETTINGS_ROW, settingsSectionDetail } from "./settings-nav";

// Plan r5 §3.4 and §4.2 (copied, reduced to the allowlist): the one selected Settings pane. Its entries are the model's
// links to existing destinations (each destination asks core again). Appearance renders the choices bound to the single
// theme manager; Accessibility's index row opens the existing ShellHelpDialog and its pane (deep link, no-JS) shows the
// same tips inline. summary: the Workspace General role summary the page composed from its own authorized reads (view
// data only). Props only; no server import.
// The pane is open on the page: the muted group label, the 20px section title and its muted detail line, then the
// destinations as the same bordered list card as the index (label, short purpose line, chevron).

// Adapted here: the source keeps these purpose lines in its settings model; the target model does not carry them, so the
// pane owns them. The short purpose line of a multi-destination pane's row, keyed "<section>:<entry>".
export const SETTINGS_ENTRY_DETAIL: Readonly<Record<string, string>> = {
  "organization-workspaces:group-authority": "Workspace administration by Organization administrators: owner override",
  "organization-general:branding": "Colors, logo and reset",
  "organization-general:domains": "Generated and friendly addresses",
  "organization-labels:labels": "Organization labels",
  "organization-workspaces:workspaces": "Every Workspace",
  "organization-workspaces:enrollment": "Enrollment: how people join the Organization",
  "workspace:business-profile": "Choose, switch or edit this Workspace's business context",
  "workspace:workspaces": "Every Workspace",
  "workspace:organization-onboarding": "Enrollment: how people join the Organization",
  "workspace:business-profiles": "The Business Profiles you can use",
  "account:profile": "Name and avatar",
  "account:session": "This browser's session",
  "ai:ai-connections": "Connected AI clients",
};

// An entry's purpose line in its section's pane, or undefined. Own keys only (an inherited object key is not a line).
export function settingsEntryDetail(section: SettingsSectionKey, entry: string): string | undefined {
  const key = `${section}:${entry}`;
  return Object.hasOwn(SETTINGS_ENTRY_DETAIL, key) ? SETTINGS_ENTRY_DETAIL[key] : undefined;
}

export function SettingsPane({
  section,
  groupLabel,
  summary,
  viewingAs,
}: {
  section: SettingsSection;
  groupLabel?: string;
  summary?: ReactNode;
  viewingAs?: ReactNode;
}) {
  const titleId = `settings-pane-${section.key}-title`;
  const detail = section.key === "appearance" || section.key === "keyboard" ? undefined : settingsSectionDetail(section);
  return (
    <section aria-labelledby={titleId} data-testid="settings-pane" data-section={section.key} className="flex min-w-0 flex-col gap-3.5">
      <div className="flex min-w-0 flex-col">
        {groupLabel === undefined ? null : (
          // 6px between the group label and the section heading.
          <Eyebrow tone="muted" className="mb-1.5">
            {groupLabel}
          </Eyebrow>
        )}
        <h2 id={titleId} className="m-0 font-sans text-xl leading-tight font-semibold text-foreground">
          {section.label}
        </h2>
        {detail === undefined ? null : <p className="m-0 mt-1.5 text-[0.8125rem] text-muted-foreground">{detail}</p>}
        {viewingAs === undefined || section.key === "keyboard" ? null : <div className="mt-1.5 min-w-0">{viewingAs}</div>}
      </div>
      {summary}
      {section.key === "appearance" ? <AppearanceChoices labelledBy={titleId} /> : null}
      {section.key === "keyboard" ? (
        // The index row opens the dialog itself; this deep-link / no-JS pane shows the same help inline (no second
        // trigger), so the search result and the plain link reach the content in one step.
        <div data-testid="settings-keyboard" className="flex flex-col items-start gap-3 text-sm">
          <ShellHelpTips />
        </div>
      ) : null}
      {section.entries.length > 0 ? (
        <ul data-testid="settings-entries" className={SETTINGS_LIST}>
          {section.entries.map((e) => {
            const line = settingsEntryDetail(section.key, e.key);
            return (
              <li key={e.key} data-entry={e.key} data-entry-state={e.state}>
                <a href={e.href} className={SETTINGS_ROW}>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{e.label}</span>
                    {line === undefined ? null : <span className="truncate text-xs text-muted-foreground">{line}</span>}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
