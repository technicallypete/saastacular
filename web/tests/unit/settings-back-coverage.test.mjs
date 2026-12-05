import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// OS005 (Plan r5 §3.4, §4.2; N6-K3): ported and reduced from the frozen source's settings-back-coverage tests. Every
// Settings destination reached from the Settings hub (web/app/settings) reads one closed nav from its own query and builds
// its Back from it: "Back to Settings" through SettingsBackLink or settingsBack (web/lib/settings-model.ts), or, on a page
// below the members page, "Back to Members" carrying the same nav. Following the hub's own link to a destination, the
// Back is a closed /settings location that the hub opens on a listed section, with the row's own Workspace carrier.
// Source contracts: no route, query, read, authority or copy change is asserted here.
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

const model = await import("../../lib/settings-model.ts");
const HUB_G = "0f14a000-0000-4000-8000-0000000000a1";
const HUB_FACTS = {
  mode: "workspace",
  organizationRole: "owner",
  workspace: { kind: "selected", identity: { id: HUB_G, businessProfileId: "0f14a000-0000-4000-8000-0000000000b2" }, authority: { selfRole: "group_owner", canManage: true } },
};

// Each Settings destination and the way its page builds its Back from its one nav.
const SETTINGS_BACK = /<SettingsBackLink nav=\{nav\} \/>/;
const DESTINATIONS = [
  ["../../app/organization/members/page.tsx", /back=\{\{ href: settingsBack\(nav\) as `\/\$\{string\}`, label: "Back to Settings" \}\}/],
  ["../../app/organization/members/invite/page.tsx", /const membersHref = withNav\(MEMBERS, nav, "organization-members"\) as `\/\$\{string\}`;/],
  ["../../app/organization/members/transfer/page.tsx", /const at = \(location: `\/\$\{string\}`\): `\/\$\{string\}` => withNav\(location, nav, HINT_FALLBACK\)/],
  ["../../app/organization/enrollment/page.tsx", SETTINGS_BACK],
  ["../../app/organization/group-authority/page.tsx", SETTINGS_BACK],
  ["../../app/organization/domains/page.tsx", SETTINGS_BACK],
  ["../../app/organization/branding/page.tsx", SETTINGS_BACK],
];

describe("every Settings destination builds its Back from its one nav", () => {
  for (const [path, carrier] of DESTINATIONS) {
    it(path, () => {
      const page = read(path);
      assert.equal(page.match(/const nav = readNav\(/g)?.length, 1, "one nav, no later duplicate");
      assert.match(page, carrier);
      assert.ok(page.indexOf("const nav = readNav(") < page.search(carrier), "the nav is read before the Back uses it");
      if (page.includes("<SettingsBackLink ")) {
        assert.match(page, /import \{ SettingsBackLink \} from "@\/components\/settings\/settings-back-link";/);
      }
    });
  }

  it("the Back link is built only from settingsBack over the closed nav, named Back to Settings", () => {
    const link = read("../../components/settings/settings-back-link.tsx");
    assert.match(link, /import \{ settingsBack, type Nav \} from "@\/lib\/settings-model";/);
    assert.match(link, /export function SettingsBackLink\(\{ nav \}: \{ nav: Nav \}\)/);
    assert.match(link, /href=\{settingsBack\(nav\)\}/);
    assert.match(link, /data-testid="settings-back-link"/);
    assert.match(link, /<span className="sr-only">Back to <\/span>\s*Settings/);
    assert.equal(link.match(/href=/g)?.length, 1, "one closed href");
  });

  it("the Workspace members page returns to Settings › Workspace › Members for its path Workspace", () => {
    const page = read("../../app/groups/[id]/members/page.tsx");
    assert.match(page, /back=\{\{ href: settingsBack\(\{ workspace: id, pane: "workspace-members" \}\) as `\/\$\{string\}`, label: "Back to Settings" \}\}/);
  });

  it("the Workspace members page draws no body Back to the Group link, keeping All Groups when the Workspace is unreadable", () => {
    const page = read("../../app/groups/[id]/members/page.tsx");
    assert.doesNotMatch(page, /Back to the Group/);
    assert.match(page, /back: g\.ok \? undefined : <TextLink href="\/groups">All Groups<\/TextLink>,/);
  });
});

// The page's admitted panes and fallback from its `const nav = readNav(<search>, <admitted>, <fallback>)`: an array or
// string literal, a model export or a page-local constant.
function navArgs(page, path) {
  const m = /const nav = readNav\([^,]+,\s*(\[[^\]]*\]|[A-Z_]+)\s*,\s*("[a-z-]+"|[A-Z_]+)\s*[,)]/.exec(page);
  assert.ok(m !== null, `${path}: readNav(search, admitted, fallback) is readable`);
  const resolve = (token) => {
    if (token.startsWith("[")) return [...token.matchAll(/"([a-z-]+)"/g)].map((x) => x[1]);
    if (token.startsWith('"')) return token.slice(1, -1);
    if (Object.hasOwn(model, token)) return model[token];
    const local = new RegExp(`const ${token}(?::[^=]+)? = (\\[[^\\]]*\\]|"[a-z-]+")`).exec(page);
    assert.ok(local !== null, `${path}: ${token} resolves`);
    return resolve(local[1]);
  };
  return { admitted: resolve(m[1]), fallback: resolve(m[2]) };
}

// For each destination: follow the hub's own links to it (an Organization owner with a selected Workspace, which lists
// every row), read the nav exactly as the page does (its admitted panes and fallback, taken from its source) and check
// its Back. Pages below a linked page (invite, transfer) take the rows of the page they sit under.
describe("each destination's Back returns to the hub on a listed section with the row's own carrier", () => {
  const rows = model.settingsSections(HUB_FACTS).flatMap((g) => g.sections);
  const links = rows.flatMap((s) => s.entries.filter((e) => e.state === "link").map((e) => ({ section: s, url: new URL(e.href, "https://x.invalid") })));
  const routeOf = (path) => path.replace("../../app", "").replace(/\/page\.tsx$/, "") || "/";

  it("the hub opens the section a Back names, from the closed allowlist only", () => {
    const hub = read("../../app/settings/page.tsx");
    assert.match(hub, /const groups = settingsSections\(facts\);/);
    assert.match(hub, /const selected = selectedSection\(params\.section, facts\);/);
    assert.match(hub, /workspaceHint\(params\.workspace\)/);
  });

  for (const [path] of DESTINATIONS) {
    it(path, () => {
      const route = routeOf(path);
      const owners = links.filter((l) => route === l.url.pathname || route.startsWith(`${l.url.pathname}/`));
      assert.ok(owners.length > 0, "a Settings row opens it or the page it sits under");
      const { admitted, fallback } = navArgs(read(path), path);
      for (const { section, url } of owners) {
        const nav = model.readNav(url.searchParams, admitted, fallback);
        const back = new URL(model.settingsBack(nav), "https://x.invalid");
        assert.equal(back.pathname, "/settings", section.key);
        assert.equal(model.selectedSection(back.searchParams.get("section"), HUB_FACTS), nav.pane, `${section.key}: the hub opens the returned section`);
        assert.equal(back.searchParams.get("workspace"), url.searchParams.get("workspace"), `${section.key}: the row's own Workspace carrier`);
        // A row whose link carries the Workspace returns to that same row.
        if (url.searchParams.has("workspace")) assert.equal(nav.pane, section.key, `${section.key}: Back returns to the opening row`);
      }
    });
  }

  it("the Workspace members row opens the path Workspace's members page, whose Back names that row", () => {
    const row = links.find((l) => l.section.key === "workspace-members");
    assert.equal(row?.url.pathname, `/groups/${HUB_G}/members`);
    assert.equal(model.settingsBack({ workspace: HUB_G, pane: "workspace-members" }), `/settings?workspace=${HUB_G}&section=workspace-members`);
    assert.equal(model.selectedSection("workspace-members", HUB_FACTS), "workspace-members");
    assert.equal(model.settingsBack({ pane: "workspace-members" }), "/settings?section=workspace-members");
  });

  it("the Workspace onboarding picker returns to Workspace › General (a nested row)", () => {
    const nav = model.onboardingNav(new URLSearchParams(`workspace=${HUB_G}`), HUB_G);
    assert.equal(model.settingsBack(nav), `/settings?workspace=${HUB_G}&section=workspace`);
    // The hub's Workspace › General row opens that picker with the counted carrier.
    const picker = links.find((l) => l.section.key === "workspace" && l.url.pathname === `/groups/${HUB_G}/onboarding`);
    assert.ok(picker !== undefined, "the Business Profiles picker row");
    assert.equal(model.settingsBack(model.onboardingNav(picker.url.searchParams, HUB_G)), `/settings?workspace=${HUB_G}&section=workspace`);
  });
});

describe("pages with their own whole-page notices", () => {
  it("Branding: the signed-in unavailable notice opens with the page's Back", () => {
    const page = read("../../app/organization/branding/page.tsx");
    assert.match(page, /data-testid="branding-settings-back"/);
    const unavailable = page.slice(page.indexOf("const unavailable ="), page.indexOf("if (!viewer.ok) return unavailable(viewer);"));
    assert.match(unavailable, /<SettingsBackLink nav=\{nav\} \/>[\s\S]*<Kicker>Workspace branding<\/Kicker>/);
    const signIn = page.slice(page.indexOf("const signInFirst ="), page.indexOf("if (req.credential === undefined"));
    assert.doesNotMatch(signIn, /SettingsBackLink/);
    assert.ok(page.indexOf('const nav = readNav(params, ["organization-general"], "organization-general");') < page.indexOf("const unavailable ="));
  });
});
