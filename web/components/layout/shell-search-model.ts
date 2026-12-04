import { isWorkspaceId, type WorkspaceDestination } from "./workspace-nav";

// OS005 (Plan r5 §3.1): the pure rules of the shell's browser-only "Search this Workspace" filter. Pure: no JSX, no
// DOM, no request and no side effect at import. The only inputs are facts the server already resolved for this render:
// the rail's authorized destinations, its picker Workspaces and the Settings rows the server filtered for this viewer.
// Nothing here builds an index, reads content, keeps a query history or remembers visited places; every result is a
// link the target page reauthorizes. A query never leaves this module.

// The subset of the rail's server-resolved data these rules read (the rail's RailData is assignable to it).
export type ShellSearchData = Readonly<{
  workspace:
    | Readonly<{ kind: "selected"; id: string; name: string; destinations: readonly WorkspaceDestination[] }>
    | Readonly<{ kind: "none" }>
    | Readonly<{ kind: "unavailable" }>;
  picker: Readonly<{ kind: "ok"; groups: readonly Readonly<{ id: string; name: string }>[]; more: boolean }> | Readonly<{ kind: "unavailable" }>;
  // The Settings destinations the server already filtered against this viewer's current authority for this render
  // (lib/settings-model.ts settingsSearchEntries). Absent: no Settings results. Nothing private is handed over to be
  // hidden here: only rows the viewer's Settings would list as openable links.
  settings?: readonly SettingsSearchEntry[];
}>;

export type SettingsSearchEntry = Readonly<{ label: string; href: string; group: string }>;

export type SearchSection = "destination" | "workspace" | "setting";

// `detail` is set only on Settings candidates (the Settings group the row sits in).
export type SearchCandidate = Readonly<{ key: string; section: SearchSection; label: string; href: `/${string}`; detail?: string }>;

// The visible copy of the filter (static product copy; no product name).
export const SEARCH_COPY = Object.freeze({
  label: "Search this Workspace",
  help: "Filters this Workspace's pages, your Workspaces and Settings.",
  limitation: "Content search is not available yet.",
  empty: "No page, Workspace or setting matches.",
  sections: Object.freeze({ destination: "Page", workspace: "Workspace", setting: "Setting" } satisfies Record<SearchSection, string>),
  // The main-area results view's helper line, group headings and keyboard hint.
  viewHelp: "Searches page names, your Workspaces and Settings. Content search is not available yet.",
  groups: Object.freeze({ pages: "Pages", workspaces: "Workspaces", settings: "Settings" } satisfies Record<SearchGroupKey, string>),
  keyboard: "↑↓ to move, Enter to open",
  current: "Current",
  clear: "Clear search",
});

// The Settings result that opens Keyboard help (`/settings` with section=keyboard, any Workspace hint) carries the
// keyboard hint as its detail line; without that result the view keeps the hint as its own line, so the instruction is
// always shown. That deep link's pane shows the keyboard help inline (no second click).
export function isKeyboardHelpHref(href: string): boolean {
  const [path, query = ""] = href.split("?", 2);
  return path === "/settings" && new URLSearchParams(query).get("section") === "keyboard";
}

// The view's three drawn groups, in order: Pages (this Workspace's destinations), Workspaces, Settings.
export type SearchGroupKey = "pages" | "workspaces" | "settings";
export const SEARCH_GROUP_ORDER: readonly SearchGroupKey[] = ["pages", "workspaces", "settings"];
export function searchGroupOf(section: SearchSection): SearchGroupKey {
  return section === "workspace" ? "workspaces" : section === "setting" ? "settings" : "pages";
}

// Bounds: a longer query is cut (never rejected), and at most this many results are shown.
export const SEARCH_MAX_QUERY = 64;
export const SEARCH_MAX_RESULTS = 8;

// A same-origin app path: one leading slash, never a protocol-relative or backslash form.
function isAppPath(value: unknown): value is `/${string}` {
  return typeof value === "string" && /^\/(?![/\\])/.test(value) && !/[\s\\]/.test(value);
}

function isLabel(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// Every target the filter may offer, in order: this Workspace's authorized destinations, the picker's Workspaces, then
// the server-filtered Settings rows. One candidate per href (the first wins, so the Home destination stands for the
// selected Workspace). A malformed destination, Workspace id or name is skipped, never repaired.
export function searchCandidates(data: ShellSearchData): SearchCandidate[] {
  const out: SearchCandidate[] = [];
  const seen = new Set<string>();
  const add = (section: SearchSection, label: unknown, href: unknown) => {
    if (!isLabel(label) || !isAppPath(href) || seen.has(href)) return;
    seen.add(href);
    out.push({ key: `${section}:${href}`, section, label: label.trim(), href });
  };
  if (data.workspace.kind === "selected") {
    for (const d of data.workspace.destinations) add("destination", d.label, d.href);
  }
  if (data.picker.kind === "ok") {
    for (const g of data.picker.groups) {
      if (isWorkspaceId(g.id)) add("workspace", g.name, `/groups/${g.id}`);
    }
  }
  for (const e of data.settings ?? []) {
    const at = out.length;
    add("setting", e.label, e.href);
    if (out.length > at && isLabel(e.group)) out[at] = { ...out[at], detail: e.group.trim() };
  }
  return out;
}

// The comparable form of a query or label: compatibility-decomposed, combining marks removed, lower case, runs of
// whitespace collapsed to one space, trimmed. A query is cut to SEARCH_MAX_QUERY characters first.
export function normalizeText(value: unknown, max: number = Number.POSITIVE_INFINITY): string {
  if (typeof value !== "string") return "";
  return Array.from(value)
    .slice(0, max)
    .join("")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

const WORD_BREAK = /[^\p{L}\p{N}]+/u;

// Rank of a label for a query, or null when some query word is not in the label: 0 the label starts with the whole
// query, 1 every query word starts a label word, 2 every query word occurs somewhere in the label.
export function matchRank(label: string, query: string): 0 | 1 | 2 | null {
  const l = normalizeText(label);
  const q = normalizeText(query, SEARCH_MAX_QUERY);
  if (q.length === 0 || l.length === 0) return null;
  const tokens = q.split(" ");
  if (!tokens.every((t) => l.includes(t))) return null;
  if (l.startsWith(q)) return 0;
  const words = l.split(WORD_BREAK).filter((w) => w.length > 0);
  const wordTokens = tokens.map((t) => t.split(WORD_BREAK).filter((p) => p.length > 0));
  if (wordTokens.every((parts) => parts.length > 0 && parts.every((p) => words.some((w) => w.startsWith(p))))) return 1;
  return 2;
}

// The candidates matching a query, best rank first and otherwise in candidate order, at most limit. An empty or
// whitespace-only query matches nothing (the filter shows no list until something is typed).
export function matchCandidates(candidates: readonly SearchCandidate[], query: unknown, limit: number = SEARCH_MAX_RESULTS): SearchCandidate[] {
  if (!Number.isInteger(limit) || limit <= 0) return [];
  const q = normalizeText(query, SEARCH_MAX_QUERY);
  if (q.length === 0) return [];
  const ranked: { c: SearchCandidate; rank: number; i: number }[] = [];
  candidates.forEach((c, i) => {
    const rank = matchRank(c.label, q);
    if (rank !== null) ranked.push({ c, rank, i });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.i - b.i);
  return ranked.slice(0, limit).map((r) => r.c);
}
