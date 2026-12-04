import { settingsSections, type OrganizationRole, type SettingsSection } from "@/lib/settings-model";

// OS005 (Plan r5 §3.1): the no-Workspace rail's Organization navigation for actual Organization owner/admin authority
// is the ENTIRE "Organization" group of the Settings screen, taken from the shared source of truth (settingsSections
// with this render's own facts: mode "workspace", the shell's Organization role read, no Workspace). Same section
// names, order, role visibility and targets; a section whose entries all lead to one page links straight to it, every
// other section opens its own Settings pane. Nothing is hard-coded here, so a section or entry added to settings-model
// appears automatically. Fail closed: an ordinary member or an unknown role gets no row (the caller passes no row to
// the browser).
// The General section carries a caption line in the rail; other rows stay label only (no caption field).
export type RailOrganizationRow = Readonly<{ key: string; label: string; href: string; caption?: string }>;

const RAIL_CAPTIONED: ReadonlySet<string> = new Set(["organization-general"]);

// The one page every entry of the section leads to (its link without a #fragment), else undefined.
function sectionDirectHref(s: SettingsSection): string | undefined {
  const pages = new Set(s.entries.map((e) => e.href.split("#")[0]));
  return pages.size === 1 ? [...pages][0] : undefined;
}

// The caption line: the section's own detail when settings-model gives one, else its entry names.
function sectionCaption(s: SettingsSection): string | undefined {
  if (s.detail !== undefined) return s.detail;
  return s.entries.length === 0 ? undefined : s.entries.map((e) => e.label).join(" · ");
}

export function railOrganizationRows(organizationRole: OrganizationRole): readonly RailOrganizationRow[] {
  if (organizationRole !== "owner" && organizationRole !== "admin") return [];
  const organization = settingsSections({ mode: "workspace", organizationRole, workspace: { kind: "none" } }).find(
    (g) => g.key === "organization",
  );
  if (organization === undefined) return [];
  return organization.sections.map((s) => {
    const caption = RAIL_CAPTIONED.has(s.key) ? sectionCaption(s) : undefined;
    return {
      key: s.key,
      label: s.label,
      href: sectionDirectHref(s) ?? s.href,
      ...(caption === undefined ? {} : { caption }),
    };
  });
}
