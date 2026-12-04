// OS005 (Plan r5 §4.2, §4.4, §4.5, §6; lane L4): the pure Settings hub model, ported from the source package's
// settings model in its order and wording and reduced to the r5 §4.2 allowlist: no Coming-soon row, no excluded
// section, Agency keys renamed organization-*. Pure: no JSX, no server import, no side
// effect, so a client profile menu can build the Settings link with it. It decides only presentation: which closed
// section keys exist, which of them this viewer's facts list, the closed /settings hrefs and the entry links each
// section offers. Nothing here reads, grants or widens anything; every linked page asks core again.
//
// Identity is kept apart from authority. `workspace=<uuid>` is an identity hint only: a syntactically valid, non-nil,
// lowercase UUID that the page resolves by asking core for that Group; `section=<key>` is an allowlisted presentation
// key only. Anything else (absent, repeated, malformed, nil, unlisted, inherited object keys) is dropped, never echoed
// and never a 404. A Workspace name, label or count is never an input here. Entries are gated only by the viewer's own
// role facts:
//   - Workspace "General" is listed whenever the viewer is a proven member: with a selected Workspace it links that
//     Workspace's one Business Profiles picker; with none, the Workspace list, Organization onboarding (a proven
//     Organization owner/admin only) and the Business Profiles catalog;
//   - "Members" when selfRole !== null || canManage;
//   - "Labels" when selfRole !== null or the viewer is a proven Organization owner/admin;
//   - the whole Organization group only for a proven Organization owner or admin ("member" and "unknown" show none of
//     it; a Workspace owner/admin role never implies it). It is the same with and without a selected Workspace;
//   - "Organization membership" (the members page, which shows every member their own membership card) for every
//     proven member, last in Your account.
// Visible "Organization" and "Workspace" are authored copy; canonical Organization/Group payloads and routes are
// unchanged.

export type SettingsGroupKey = "account" | "workspace" | "organization";

// The closed, ordered allowlist: hierarchy rows grouped as Your account / Workspace / Organization.
export const SETTINGS_SECTIONS = [
  { key: "account", group: "account", label: "Profile" },
  { key: "appearance", group: "account", label: "Appearance" },
  { key: "ai", group: "account", label: "AI" },
  // The row reads "Accessibility"; its pane opens the keyboard help.
  { key: "keyboard", group: "account", label: "Accessibility" },
  { key: "membership", group: "account", label: "Organization membership" },
  { key: "workspace", group: "workspace", label: "General" },
  { key: "workspace-members", group: "workspace", label: "Members" },
  { key: "workspace-labels", group: "workspace", label: "Labels" },
  { key: "organization-general", group: "organization", label: "General" },
  { key: "organization-members", group: "organization", label: "Members" },
  { key: "organization-workspaces", group: "organization", label: "Workspaces" },
  { key: "organization-labels", group: "organization", label: "Labels" },
] as const;

export type SettingsSectionKey = (typeof SETTINGS_SECTIONS)[number]["key"];

export const SETTINGS_GROUPS: readonly Readonly<{ key: SettingsGroupKey; label: string }>[] = [
  { key: "account", label: "Your account" },
  { key: "workspace", label: "Workspace" },
  { key: "organization", label: "Organization" },
];

const SECTION_KEYS: ReadonlySet<string> = new Set(SETTINGS_SECTIONS.map((s) => s.key));

// The lowercase UUID syntax of a Group id, minus the nil UUID.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NIL = "00000000-0000-0000-0000-000000000000";

export type SettingsGroupRole = "group_owner" | "group_admin" | "group_member";
export type OrganizationRole = "owner" | "admin" | "member" | "unknown";

export type SettingsWorkspace =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      kind: "selected";
      identity: Readonly<{ id: string; businessProfileId: string | null }>;
      authority: Readonly<{ selfRole: SettingsGroupRole | null; canManage: boolean }>;
    }>;

export type SettingsFacts = Readonly<{
  // The frame's actual shell mode ("workspace": a proven member of the host Organization; "legacy": anything else).
  mode: "workspace" | "legacy";
  // From a successful Organization self-membership read only; anything else is "unknown".
  organizationRole: OrganizationRole;
  workspace: SettingsWorkspace;
}>;

export type SettingsEntry = Readonly<{ key: string; label: string; state: "link"; href: string }>;

// The Workspace General summary: which state the viewer's facts select.
export type WorkspaceSummary =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "role"; role: SettingsGroupRole }>
  | Readonly<{ kind: "manage-only" }>
  | Readonly<{ kind: "no-role" }>;

export type SettingsSection = Readonly<{
  key: SettingsSectionKey;
  group: SettingsGroupKey;
  label: string;
  href: string;
  entries: readonly SettingsEntry[];
  // Only on the Workspace General section.
  summary?: WorkspaceSummary;
  // A state-specific detail line (Workspace General and Workspace Labels); otherwise the nav's fixed line.
  detail?: string;
}>;

export type SettingsGroup = Readonly<{ key: SettingsGroupKey; label: string; sections: readonly SettingsSection[] }>;

// A validated Workspace identity hint: a single (non-array) string with the UUID syntax, not nil; anything else
// (absent, repeated, malformed, padded, uppercase, nil) is undefined. settingsHref uses this same validator.
export function workspaceHint(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !UUID.test(raw) || raw === NIL) return undefined;
  return raw;
}

// A closed section key, or undefined (an inherited object key, a repeated value or any other input).
export function settingsSectionKey(raw: unknown): SettingsSectionKey | undefined {
  return typeof raw === "string" && SECTION_KEYS.has(raw) ? (raw as SettingsSectionKey) : undefined;
}

// `/settings`, plus `workspace=<uuid>` only for a valid non-nil UUID and `section=<key>` only for an allowlisted key.
export function settingsHref(workspaceId?: unknown, section?: unknown): string {
  const id = workspaceHint(workspaceId);
  const key = settingsSectionKey(section);
  const query = [id === undefined ? undefined : `workspace=${id}`, key === undefined ? undefined : `section=${key}`].filter((p) => p !== undefined);
  return query.length === 0 ? "/settings" : `/settings?${query.join("&")}`;
}

// The closed destination carrier. `workspace` is the same identity hint as above; `pane` is the Settings section to
// return to, serialized only when it differs from the destination's default (only a multi-origin destination, the
// Business Profile page, ever admits more than its default). Never a body field, token, name or count; every
// destination reauthorizes and /settings re-resolves the hint.
// `via` is one more closed value, "picker", marking a destination opened from the Workspace's Business Profiles picker
// (/groups/<id>/onboarding). It is presentation only: it never selects a pane, never grants anything and is read only by
// a destination that admits it (readNav's `vias`); with it the profile page may keep a core-confirmed Workspace hint for
// its return link to that picker. Serialized as `via=picker`, stripped like the others.
export const PICKER_VIA = "picker";
export type NavVia = typeof PICKER_VIA;
export type Nav = Readonly<{ workspace?: string; pane: SettingsSectionKey; via?: NavVia }>;

const VIAS: ReadonlySet<string> = new Set([PICKER_VIA]);

export type NavSearch = URLSearchParams | Readonly<Record<string, string | string[] | undefined>>;

function searchValue(search: NavSearch, name: string): string | string[] | undefined {
  if (typeof (search as URLSearchParams).getAll === "function") {
    const all = (search as URLSearchParams).getAll(name);
    return all.length === 0 ? undefined : all.length === 1 ? all[0] : all;
  }
  const record = search as Readonly<Record<string, string | string[] | undefined>>;
  return Object.hasOwn(record, name) ? record[name] : undefined;
}

// The destination's nav from its own request query: workspace through workspaceHint; pane only when single,
// allowlisted and admitted by this destination, else the fallback; via only when single, closed and in `vias`
// (default none, so a destination that admits no via never reads one).
export function readNav(search: NavSearch, admitted: readonly SettingsSectionKey[], fallback: SettingsSectionKey, vias: readonly NavVia[] = []): Nav {
  const workspace = workspaceHint(searchValue(search, "workspace"));
  const key = settingsSectionKey(searchValue(search, "pane"));
  const pane = key !== undefined && admitted.includes(key) ? key : fallback;
  const rawVia = searchValue(search, "via");
  const via = typeof rawVia === "string" && VIAS.has(rawVia) && (vias as readonly string[]).includes(rawVia) ? (rawVia as NavVia) : undefined;
  return { ...(workspace === undefined ? {} : { workspace }), pane, ...(via === undefined ? {} : { via }) };
}

// A fixed local path: one leading "/", not "//" or "/\", no backslash, whitespace or control character.
const LOCAL = /^\/(?![/\\])[^\\\s]*$/;
const isLocal = (location: unknown): location is string =>
  typeof location === "string" && LOCAL.test(location) && [...location].every((c) => c.charCodeAt(0) > 0x20 && c.charCodeAt(0) !== 0x7f);
const NAV_NAMES: ReadonlySet<string> = new Set(["workspace", "pane", "via"]);

// A query segment's parameter name exactly as URL parsing decodes it (percent and "+" decoding), so %77orkspace and
// %70ane are recognised. The leading "&" keeps a segment that starts with "?" from losing it to the parser.
function decodedName(segment: string): string {
  return new URLSearchParams(`&${segment}`).keys().next().value ?? "";
}

// The location with stale navigation metadata removed and the current nav appended before any #fragment: every old
// workspace/pane/via parameter (matched by decoded name, so encoded and repeated forms too) is always stripped, even
// when nothing is added; then workspace (if valid), pane (only if valid and not the fallback) and via follow the
// remaining parameters, whose bytes and order are kept. A location with nothing stale and nothing to add is returned
// byte-identical. Idempotent. The location must be a fixed local literal built by the caller; anything else (absolute,
// protocol-relative, foreign, backslash, whitespace or control character) throws.
export function withNav(location: string, nav: Nav, fallback: SettingsSectionKey): string {
  if (!isLocal(location)) throw new TypeError("withNav: not a fixed local location");
  const workspace = workspaceHint(nav.workspace);
  const pane = settingsSectionKey(nav.pane);
  const via = typeof nav.via === "string" && VIAS.has(nav.via) ? nav.via : undefined;
  const add = [
    workspace === undefined ? undefined : `workspace=${workspace}`,
    pane === undefined || pane === fallback ? undefined : `pane=${pane}`,
    via === undefined ? undefined : `via=${via}`,
  ].filter((p) => p !== undefined);
  const hashAt = location.indexOf("#");
  const beforeHash = hashAt === -1 ? location : location.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : location.slice(hashAt);
  const queryAt = beforeHash.indexOf("?");
  const path = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const segments = queryAt === -1 ? [] : beforeHash.slice(queryAt + 1).split("&");
  const kept = segments.filter((s) => !NAV_NAMES.has(decodedName(s)));
  if (add.length === 0 && kept.length === segments.length) return location;
  const query = [...kept.filter((s) => s !== ""), ...add];
  return query.length === 0 ? `${path}${fragment}` : `${path}?${query.join("&")}${fragment}`;
}

// The AI connections page (/connections/mcp, the existing MCP connection screen) admits only its default "ai" pane. Its
// carrier is the request's own validated Workspace hint and never a connection value.
export const CONNECTIONS_PANE: SettingsSectionKey = "ai";

export function connectionsNav(search: NavSearch): Nav {
  return readNav(search, [CONNECTIONS_PANE], CONNECTIONS_PANE);
}

// A fixed /connections/mcp location with the carrier appended (byte-identical without a hint).
export function connectionsLocation(location: string, nav: Nav): string {
  return withNav(location, nav, CONNECTIONS_PANE);
}

// The Workspace's Business Profiles picker (/groups/<id>/onboarding) opened from Settings › Workspace › General admits
// only its default "workspace" pane. Its carrier is the request's validated Workspace hint, and it counts only when that
// hint is the path Group itself: any other hint (another Group, malformed, repeated, absent) is ignored and never
// carried (undefined). Identity only: the page's Group read and core decide everything the viewer sees or may do.
export const ONBOARDING_PANE: SettingsSectionKey = "workspace";

export function onboardingNav(search: NavSearch, groupId: string): Nav | undefined {
  const nav = readNav(search, [ONBOARDING_PANE], ONBOARDING_PANE);
  return nav.workspace !== undefined && nav.workspace === groupId ? nav : undefined;
}

// A fixed onboarding location with the counted carrier appended (byte-identical without one).
export function onboardingLocation(location: string, nav: Nav | undefined): string {
  return nav === undefined ? location : withNav(location, nav, ONBOARDING_PANE);
}

// The picker location opened with the counted Workspace carrier (default pane "workspace", so only workspace=<id> is
// serialized). Undefined for an id without the UUID syntax.
export function pickerLocation(groupId: string): string | undefined {
  const id = workspaceHint(groupId);
  return id === undefined ? undefined : onboardingLocation(`/groups/${id}/onboarding`, { workspace: id, pane: ONBOARDING_PANE });
}

// The Business Profile page (/business-profiles/<id>, its update route) admits the Workspace pane and its default
// "organization-workspaces", and the picker via. The default stays distinct from the picker's Settings pane so that a
// picker opened from Settings and a picker opened directly return differently (pickerBack).
export const PROFILE_PANES: readonly SettingsSectionKey[] = ["workspace", "organization-workspaces"];
export const PROFILE_PANE: SettingsSectionKey = "organization-workspaces";

export function profileNav(search: NavSearch): Nav {
  return readNav(search, PROFILE_PANES, PROFILE_PANE, [PICKER_VIA]);
}

// The carrier a picker row's Edit/Open link adds: this Workspace and via=picker. Only a picker opened from Settings (the
// caller passes its counted onboardingNav carrier) adds pane "workspace", the Settings pane that picker returns to; a
// direct entry keeps the profile page's default pane (not serialized). Undefined for an id without the UUID syntax.
// Identity only: the profile page re-resolves the Workspace for the viewer.
export function pickerNav(groupId: string, settings?: Nav): Nav | undefined {
  const id = workspaceHint(groupId);
  if (id === undefined) return undefined;
  return { workspace: id, pane: settings === undefined ? PROFILE_PANE : ONBOARDING_PANE, via: PICKER_VIA };
}

// The return to the picker for a nav that carries via=picker and a Workspace hint (the page keeps the hint only after
// its own core confirmation); otherwise undefined and the destination keeps its existing return. With pane "workspace"
// (opened from Settings) it is the Settings picker location, which the picker counts as its Settings carrier; otherwise
// the plain picker path. The picker still validates any carrier against its own path Group (onboardingNav).
export function pickerBack(nav: Nav): string | undefined {
  if (nav.via !== PICKER_VIA) return undefined;
  const id = workspaceHint(nav.workspace);
  if (id === undefined) return undefined;
  return nav.pane === ONBOARDING_PANE ? pickerLocation(id) : `/groups/${id}/onboarding`;
}

// The explicit Back link from a destination to the Settings section it was opened from.
export function settingsBack(nav: Nav): string {
  return settingsHref(nav.workspace, nav.pane);
}

const link = (key: string, label: string, href: string): SettingsEntry => ({ key, label, state: "link", href });

function workspaceSummary(w: SettingsWorkspace): WorkspaceSummary {
  if (w.kind !== "selected") return { kind: w.kind };
  if (w.authority.selfRole !== null) return { kind: "role", role: w.authority.selfRole };
  return w.authority.canManage ? { kind: "manage-only" } : { kind: "no-role" };
}

// The sections and entries this viewer's facts list, grouped and in allowlist order (empty groups are omitted).
export function settingsSections(facts: SettingsFacts): readonly SettingsGroup[] {
  const w = facts.workspace;
  const member = facts.mode === "workspace";
  const selected = member && w.kind === "selected" ? w : undefined;
  const carried = selected === undefined ? undefined : workspaceHint(selected.identity.id);
  const admin = member && (facts.organizationRole === "owner" || facts.organizationRole === "admin");
  const hasRole = selected !== undefined && selected.authority.selfRole !== null;
  const canMembers = selected !== undefined && (selected.authority.selfRole !== null || selected.authority.canManage);

  // Destination links carry the nav: workspace = the selected Workspace id; pane = the destination's default (never
  // serialized). /groups/{id}, /groups/{id}/members and /groups/{id}/labels keep their path-id hrefs.
  const go = (path: string, fallback: SettingsSectionKey, pane: SettingsSectionKey = fallback) =>
    withNav(path, carried === undefined ? { pane } : { workspace: carried, pane }, fallback);

  const build: Partial<Record<SettingsSectionKey, readonly SettingsEntry[]>> = {
    account: [
      link("profile", "Profile and avatar", go("/account#profile", "account")),
      link("session", "Session", go("/account#session", "account")),
      link("sign-out", "Sign out", go("/account#sign-out", "account")),
    ],
    appearance: [],
    // The existing MCP connection screen (retained target action), presented with the source wording.
    ai: [link("ai-connections", "AI connections", go("/connections/mcp", CONNECTIONS_PANE))],
    keyboard: [],
  };
  if (member) {
    // Every proven member keeps their own Organization membership: the members page shows each member their own card.
    build.membership = [link("organization-membership", "Organization membership", "/organization/members")];
    if (selected !== undefined && carried !== undefined) {
      // Workspace › General: one entry, this Workspace's one Business Profiles picker, for every state (attached or not,
      // manager or not). The picker re-reads the Group; core decides its state and every write.
      build.workspace = [link("business-profile", "Business Profiles", pickerLocation(carried) ?? `/groups/${carried}/onboarding`)];
    } else if (w.kind === "none") {
      // No selected Workspace (an Organization with zero Workspaces included): the Workspace list, Organization
      // onboarding for a proven Organization owner/admin only (the Organization › Workspaces destinations with their own
      // default return pane; a Workspace owner/admin is not an Organization admin), then the eligible Business Profiles
      // catalog, which core filters for the viewer.
      build.workspace = [
        link("workspaces", "Workspaces", go("/groups", "organization-workspaces")),
        ...(admin ? [link("organization-onboarding", "Organization onboarding", go("/organization/enrollment", "organization-workspaces"))] : []),
        link("business-profiles", "Business Profiles", "/business-profiles"),
      ];
    } else {
      // Unavailable (or a selected Workspace whose id lacks the syntax): the bounded summary, no Workspace entry.
      build.workspace = [];
    }
    if (selected !== undefined && carried !== undefined && canMembers) {
      build["workspace-members"] = [link("members", "Members", `/groups/${carried}/members`)];
    }
    // Labels: a Workspace role, or a proven Organization owner/admin. The labels page asks core again.
    if (selected !== undefined && carried !== undefined && (hasRole || admin)) {
      build["workspace-labels"] = [link("labels", "Labels", `/groups/${carried}/labels`)];
    }
    // The WHOLE Organization administration group is listed only for a proven Organization owner/admin, the same with
    // and without a selected Workspace. An ordinary member, a Workspace owner/admin who is a plain Organization member,
    // and an unknown role see none of it. Each destination asks core: enrollment read, request management and the
    // owner-only policy write are decided on the Onboarding page itself.
    if (admin) {
      build["organization-general"] = [
        link("branding", "Branding", go("/organization/branding", "organization-general")),
        link("domains", "Domains", go("/organization/domains", "organization-general")),
      ];
      build["organization-members"] = [link("members", "Members", go("/organization/members", "organization-members"))];
      build["organization-workspaces"] = [
        link("workspaces", "Workspaces", go("/groups", "organization-workspaces")),
        link("enrollment", "Onboarding", go("/organization/enrollment", "organization-workspaces")),
        link("group-authority", "Workspace administration", go("/organization/group-authority", "organization-workspaces")),
      ];
      build["organization-labels"] = [link("labels", "Labels", go("/organization/labels", "organization-labels"))];
    }
  }

  return SETTINGS_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    sections: SETTINGS_SECTIONS.filter((s) => s.group === g.key && build[s.key] !== undefined).map(
      (s): SettingsSection => ({
        key: s.key,
        group: s.group,
        label: s.label,
        href: settingsHref(carried, s.key),
        entries: build[s.key] ?? [],
        ...(s.key === "workspace" ? { summary: workspaceSummary(facts.workspace), detail: workspaceDetail(facts.workspace, admin) } : {}),
        ...(s.key === "workspace-labels" ? { detail: labelsDetail(facts) } : {}),
      }),
    ),
  })).filter((g) => g.sections.length > 0);
}

// The Organization role fact from one Organization self-membership read result, mapped through the caller's role
// constants (ROLES.organization). Fail closed: a failed read, a missing value or any role string outside the three
// constants is "unknown", which lists no Organization administration entry.
export function organizationRoleOf(
  read: Readonly<{ ok: boolean; value?: Readonly<{ role?: unknown }> }>,
  roles: Readonly<{ owner: string; admin: string; member: string }>,
): OrganizationRole {
  if (read.ok !== true || read.value === undefined) return "unknown";
  const role = read.value.role;
  if (role === roles.owner) return "owner";
  if (role === roles.admin) return "admin";
  if (role === roles.member) return "member";
  return "unknown";
}

// The Settings rows a shell search could offer, computed from exactly the sections and links this viewer's facts list
// (settingsSections); nothing outside the viewer's listing is produced. Each section gives one row named for it (its
// same-named link when it has one, otherwise the Settings pane itself); every other link follows with
// "group · section" as its detail. Used by the shell search (Plan r5 §3.1); presentation only.
export function settingsSearchEntries(facts: SettingsFacts): readonly Readonly<{ label: string; href: string; group: string }>[] {
  const out: { label: string; href: string; group: string }[] = [];
  for (const g of settingsSections(facts)) {
    for (const s of g.sections) {
      const direct = s.entries.find((e) => e.label === s.label);
      out.push({ label: s.label, href: direct?.href ?? s.href, group: g.label });
      for (const e of s.entries) {
        if (e !== direct) out.push({ label: e.label, href: e.href, group: `${g.label} · ${s.label}` });
      }
    }
  }
  return out;
}

// The allowlisted key the viewer's facts list, else undefined (the index on phone, the first section on desktop).
export function selectedSection(raw: unknown, facts: SettingsFacts): SettingsSectionKey | undefined {
  const key = settingsSectionKey(raw);
  if (key === undefined) return undefined;
  return settingsSections(facts).some((g) => g.sections.some((s) => s.key === key)) ? key : undefined;
}

// The desktop pane when no section is selected: the first listed section.
export function defaultSection(facts: SettingsFacts): SettingsSectionKey {
  return settingsSections(facts)[0]?.sections[0]?.key ?? "account";
}

// The section a desktop hub could open beside the index when the URL selects none: for a proven Organization
// owner/admin, Organization › Workspaces, only when this viewer's listing includes it; otherwise none. Plan r5 §4.2: the
// /settings page does not use it and opens the index alone at every width; the helper is kept as the source keeps it.
export function desktopOpenSection(facts: SettingsFacts): SettingsSectionKey | undefined {
  if (facts.organizationRole !== "owner" && facts.organizationRole !== "admin") return undefined;
  return selectedSection("organization-workspaces", facts);
}

// The Workspace General row's detail line, naming only what this viewer's state offers there or the state itself.
// Organization onboarding is named only for a proven Organization owner/admin, the only viewer offered it.
export function workspaceDetail(w: SettingsWorkspace, organizationAdmin = false): string {
  if (w.kind === "none") return organizationAdmin ? "Choose a Workspace · Organization onboarding · Business Profiles" : "Choose a Workspace · Business Profiles";
  if (w.kind === "unavailable") return "Not available right now";
  if (w.identity.businessProfileId !== null) {
    return workspaceHint(w.identity.businessProfileId) === undefined ? "Onboarding complete" : "Business Profile · onboarding complete";
  }
  return w.authority.canManage ? "Onboarding: attach a Business Profile" : "Onboarding not finished";
}

// The Workspace Labels row's detail line for a viewer whose only Workspace role is member (the page shows them the
// labels; definitions are managed by its administrators). Presentation only.
export function labelsDetail(facts: SettingsFacts): string {
  const w = facts.workspace;
  return w.kind === "selected" && w.authority.selfRole === "group_member" && !w.authority.canManage
    ? "Labels visible to members"
    : "Definitions and visibility";
}
