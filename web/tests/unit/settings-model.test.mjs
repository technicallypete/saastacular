// OS005 (Plan r5 §4.2, §4.4, §4.5, §6; lane L4, case L4-S1): the pure Settings hub model of lib/settings-model.ts,
// reconciled to the r5 §4.2 allowlist. The closed settingsHref / selectedSection behaviour for every malformed, repeated,
// nil and unlisted input; the identity-versus-authority entry gating for each actor state (the Organization group only
// for a proven owner/admin, the same with and without a selected Workspace); the three destinations carried forward from
// the removed "Workspace areas" strip; and
// the closed navigation carrier (readNav, withNav, the Business Profiles picker carrier) that lane L5 consumes. The
// rendered states are browser cases; this file covers the branches fixtures cannot cheaply reach. Run by
// `npm run test:unit` in the web check image with networking disabled.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const {
  SETTINGS_SECTIONS,
  SETTINGS_GROUPS,
  settingsHref,
  workspaceHint,
  settingsSectionKey,
  selectedSection,
  settingsSections,
  defaultSection,
  desktopOpenSection,
  labelsDetail,
  workspaceDetail,
  readNav,
  withNav,
  settingsBack,
  CONNECTIONS_PANE,
  connectionsNav,
  connectionsLocation,
  ONBOARDING_PANE,
  onboardingNav,
  onboardingLocation,
  PICKER_VIA,
  PROFILE_PANES,
  PROFILE_PANE,
  profileNav,
  pickerNav,
  pickerLocation,
  pickerBack,
  organizationRoleOf,
  settingsSearchEntries,
} = await import("../../lib/settings-model.ts");

const G = "0f14a000-0000-4000-8000-0000000000a1";
const BP = "0f14a000-0000-4000-8000-0000000000b2";
const OTHER = "0f14a000-0000-4000-8000-0000000000c3";
const NIL = "00000000-0000-0000-0000-000000000000";

const selected = (selfRole, canManage, businessProfileId = null, id = G) => ({
  kind: "selected",
  identity: { id, businessProfileId },
  authority: { selfRole, canManage },
});
const facts = (organizationRole, workspace = { kind: "none" }, mode = "workspace") => ({ mode, organizationRole, workspace });

const ROLES = ["owner", "admin", "member", "unknown"];
const WORKSPACE_STATES = [
  ["none", { kind: "none" }],
  ["unavailable", { kind: "unavailable" }],
  ["member", selected("group_member", false)],
  ["owner-complete", selected("group_owner", true, BP)],
  ["manage-only", selected(null, true)],
  ["no-role", selected(null, false, BP)],
];

const keysOf = (f) => settingsSections(f).flatMap((g) => g.sections.map((s) => s.key));
const sectionOf = (f, key) => settingsSections(f).flatMap((g) => g.sections).find((s) => s.key === key);
const entryKeys = (f, key) => (sectionOf(f, key)?.entries ?? []).map((e) => e.key);
const entryHrefs = (f) => settingsSections(f).flatMap((g) => g.sections).flatMap((s) => s.entries.map((e) => e.href));
const allHrefs = (f) => settingsSections(f).flatMap((g) => g.sections).flatMap((s) => [s.href, ...s.entries.map((e) => e.href)]);
const path = (href) => new URL(href, "https://x.invalid").pathname;

const MALFORMED_IDS = [
  undefined,
  null,
  "",
  " ",
  NIL,
  G.toUpperCase(),
  `${G} `,
  ` ${G}`,
  `${G}x`,
  G.slice(1),
  "not-a-uuid",
  `${G}&section=organization-members`,
  `${G}#x`,
  "../../organization/members",
  "javascript:alert(1)",
  [G],
  [G, G],
  42,
  {},
];

describe("workspaceHint: identity syntax only", () => {
  it("accepts one lowercase non-nil UUID", () => {
    assert.equal(workspaceHint(G), G);
  });
  it("drops absent, malformed, nil, uppercase, padded, repeated and non-string values", () => {
    for (const raw of MALFORMED_IDS) assert.equal(workspaceHint(raw), undefined, JSON.stringify(raw));
  });
  it("is the validator settingsHref uses: identical acceptance for every input", () => {
    for (const raw of [G, ...MALFORMED_IDS]) {
      const hint = workspaceHint(raw);
      assert.equal(settingsHref(raw), hint === undefined ? "/settings" : `/settings?workspace=${hint}`, JSON.stringify(raw));
    }
  });
});

describe("settingsSectionKey: the closed target allowlist", () => {
  it("accepts every allowlisted key", () => {
    for (const s of SETTINGS_SECTIONS) assert.equal(settingsSectionKey(s.key), s.key);
  });
  it("drops source-only, unlisted, inherited, case-changed, repeated and non-string values", () => {
    const sourceOnly = ["connections", "notifications", "discussions", "agency-general", "agency-members", "agency-staff", "agency-workspaces", "agency-packages", "agency-terminology", "agency-active-versions", "agency-integrations", "agency-billing", "agency-security"];
    for (const raw of [...sourceOnly, undefined, null, "", "Account", "APPEARANCE", "organization", "members", "__proto__", "constructor", "toString", "hasOwnProperty", "appearance ", ["appearance"], ["appearance", "account"], 1, {}]) {
      assert.equal(settingsSectionKey(raw), undefined, JSON.stringify(raw));
    }
  });
  it("the allowlist is exactly the reduced target set, in order", () => {
    assert.deepEqual(
      SETTINGS_SECTIONS.map((s) => [s.group, s.key, s.label]),
      [
        ["account", "account", "Profile"],
        ["account", "appearance", "Appearance"],
        ["account", "ai", "AI"],
        ["account", "keyboard", "Accessibility"],
        ["account", "membership", "Organization membership"],
        ["workspace", "workspace", "General"],
        ["workspace", "workspace-members", "Members"],
        ["workspace", "workspace-labels", "Labels"],
        ["organization", "organization-general", "General"],
        ["organization", "organization-members", "Members"],
        ["organization", "organization-workspaces", "Workspaces"],
        ["organization", "organization-labels", "Labels"],
      ],
    );
    assert.deepEqual(SETTINGS_GROUPS.map((g) => [g.key, g.label]), [["account", "Your account"], ["workspace", "Workspace"], ["organization", "Organization"]]);
  });
});

describe("settingsHref: closed parts only, never echoed", () => {
  it("bare /settings without valid parts", () => {
    assert.equal(settingsHref(), "/settings");
    for (const raw of MALFORMED_IDS) assert.equal(settingsHref(raw, "not-a-section"), "/settings", JSON.stringify(raw));
  });
  it("workspace only for a valid id, section only for an allowlisted key, in fixed order", () => {
    assert.equal(settingsHref(G), `/settings?workspace=${G}`);
    assert.equal(settingsHref(undefined, "appearance"), "/settings?section=appearance");
    assert.equal(settingsHref(G, "workspace"), `/settings?workspace=${G}&section=workspace`);
    assert.equal(settingsHref(NIL, "appearance"), "/settings?section=appearance");
    assert.equal(settingsHref(G, "__proto__"), `/settings?workspace=${G}`);
  });
  it("no input text other than a valid id or key reaches the href", () => {
    for (const raw of ["<script>", "%3Cscript%3E", "https://evil.example", "//evil.example"]) assert.equal(settingsHref(raw, raw), "/settings");
  });
});

describe("settingsSections: legacy mode (not a proven member)", () => {
  it("lists the fixed account sections only, whatever the role or Workspace facts claim", () => {
    for (const f of [facts("owner", selected("group_owner", true, BP), "legacy"), facts("unknown", { kind: "none" }, "legacy"), facts("admin", { kind: "unavailable" }, "legacy")]) {
      assert.deepEqual(settingsSections(f).map((g) => g.key), ["account"]);
      assert.deepEqual(keysOf(f), ["account", "appearance", "ai", "keyboard"]);
      for (const href of allHrefs(f)) {
        assert.ok(!href.includes("workspace="), href);
        assert.ok(!href.startsWith("/organization/"), href);
      }
    }
  });
});

describe("settingsSections: the Organization group only for a proven owner or admin", () => {
  const ORG = ["organization-general", "organization-members", "organization-workspaces", "organization-labels"];
  it("owner and admin see the same Organization sections and entries in every Workspace state", () => {
    for (const role of ["owner", "admin"]) {
      for (const [name, w] of WORKSPACE_STATES) {
        const f = facts(role, w);
        assert.deepEqual(keysOf(f).filter((k) => k.startsWith("organization-")), ORG, `${role} ${name}`);
        const entries = ORG.map((k) => sectionOf(f, k).entries.map((e) => [e.key, e.label, path(e.href)]));
        assert.deepEqual(
          entries,
          [
            [
              ["branding", "Branding", "/organization/branding"],
              ["domains", "Domains", "/organization/domains"],
            ],
            [["members", "Members", "/organization/members"]],
            [
              ["workspaces", "Workspaces", "/groups"],
              ["enrollment", "Onboarding", "/organization/enrollment"],
              ["group-authority", "Workspace administration", "/organization/group-authority"],
            ],
            [["labels", "Labels", "/organization/labels"]],
          ],
          `${role} ${name}`,
        );
      }
    }
  });
  it("member and unknown see no Organization section or entry in any Workspace state", () => {
    for (const role of ["member", "unknown"]) {
      for (const [name, w] of WORKSPACE_STATES) {
        const f = facts(role, w);
        assert.ok(!settingsSections(f).some((g) => g.key === "organization"), `${role} ${name}`);
        for (const k of ORG) assert.equal(selectedSection(k, f), undefined, `${role} ${name} ${k}`);
        // The only /organization/ link is the viewer's own membership card page.
        for (const href of entryHrefs(f).filter((h) => h.startsWith("/organization/"))) assert.equal(href, "/organization/members", `${role} ${name}`);
      }
    }
  });
  it("a Workspace role never implies Organization administration; Organization admin never implies a Workspace role", () => {
    const f = facts("member", selected("group_owner", true, BP));
    assert.ok(!keysOf(f).some((k) => k.startsWith("organization-")));
    const g = facts("owner", selected(null, false));
    assert.deepEqual(sectionOf(g, "workspace").summary, { kind: "no-role" });
    assert.ok(!keysOf(g).includes("workspace-members"));
    assert.deepEqual(entryKeys(g, "workspace-labels"), ["labels"]);
    assert.ok(!keysOf(facts("member", selected(null, false))).includes("workspace-labels"));
    assert.ok(!keysOf(facts("unknown", selected(null, true))).includes("workspace-labels"));
  });
  it("organizationRoleOf fails closed to unknown", () => {
    const roles = { owner: "org_owner", admin: "org_admin", member: "org_member" };
    assert.equal(organizationRoleOf({ ok: true, value: { role: "org_owner" } }, roles), "owner");
    assert.equal(organizationRoleOf({ ok: true, value: { role: "org_admin" } }, roles), "admin");
    assert.equal(organizationRoleOf({ ok: true, value: { role: "org_member" } }, roles), "member");
    for (const read of [{ ok: false }, { ok: true }, { ok: true, value: {} }, { ok: true, value: { role: "group_owner" } }, { ok: true, value: { role: "Owner" } }, { ok: "true", value: { role: "org_owner" } }]) {
      assert.equal(organizationRoleOf(read, roles), "unknown", JSON.stringify(read));
    }
  });
});

describe("settingsSections: Workspace identity versus authority", () => {
  const PICKER = { key: "business-profile", label: "Business Profiles", state: "link", href: `/groups/${G}/onboarding?workspace=${G}` };
  // r5 §4.2: Workspace › General carries the source's one entry, the Business Profiles picker.
  const GENERAL = [PICKER];
  it("a Workspace member: General, Members and Labels; the carried Workspace id in every section href", () => {
    const f = facts("member", selected("group_member", false));
    assert.deepEqual(sectionOf(f, "workspace").summary, { kind: "role", role: "group_member" });
    assert.deepEqual(sectionOf(f, "workspace").entries, GENERAL);
    assert.deepEqual(sectionOf(f, "workspace-members").entries, [{ key: "members", label: "Members", state: "link", href: `/groups/${G}/members` }]);
    assert.deepEqual(sectionOf(f, "workspace-labels").entries, [{ key: "labels", label: "Labels", state: "link", href: `/groups/${G}/labels` }]);
    for (const g of settingsSections(f)) for (const s of g.sections) assert.equal(s.href, `/settings?workspace=${G}&section=${s.key}`);
  });
  it("every selected state links the one picker: attached or not, manager or not", () => {
    for (const [role, canManage, bp] of [[null, true, null], ["group_admin", true, null], ["group_owner", true, BP], ["group_member", false, BP], [null, false, BP], [null, false, "not-a-uuid"]]) {
      const f = facts("admin", selected(role, canManage, bp));
      assert.deepEqual(sectionOf(f, "workspace").entries, GENERAL, `${role} ${canManage} ${bp}`);
      for (const href of entryHrefs(f)) assert.ok(!href.startsWith("/business-profiles"), href);
    }
  });
  it("canManage without a Workspace role: manage-only summary and Members; Labels only for an Organization admin", () => {
    const f = facts("admin", selected(null, true, BP));
    assert.deepEqual(sectionOf(f, "workspace").summary, { kind: "manage-only" });
    assert.deepEqual(entryKeys(f, "workspace-members"), ["members"]);
    assert.deepEqual(entryKeys(f, "workspace-labels"), ["labels"]);
    assert.ok(!keysOf(facts("member", selected(null, true, BP))).includes("workspace-labels"));
  });
  it("no selected Workspace: Workspaces, Organization onboarding for a proven owner/admin only, then the Business Profiles catalog; no carried id", () => {
    for (const role of ROLES) {
      const f = facts(role, { kind: "none" });
      const s = sectionOf(f, "workspace");
      const admin = role === "owner" || role === "admin";
      assert.deepEqual(s.summary, { kind: "none" });
      assert.deepEqual(s.entries, [
        { key: "workspaces", label: "Workspaces", state: "link", href: "/groups" },
        ...(admin ? [{ key: "organization-onboarding", label: "Organization onboarding", state: "link", href: "/organization/enrollment" }] : []),
        { key: "business-profiles", label: "Business Profiles", state: "link", href: "/business-profiles" },
      ]);
      assert.equal(s.detail, admin ? "Choose a Workspace · Organization onboarding · Business Profiles" : "Choose a Workspace · Business Profiles", role);
      assert.ok(!keysOf(f).includes("workspace-members"));
      assert.ok(!keysOf(f).includes("workspace-labels"));
      for (const href of allHrefs(f)) assert.ok(!href.includes("workspace="), href);
    }
  });
  it("unavailable Workspace: the bounded summary, no Workspace entry, no carried id", () => {
    const f = facts("owner", { kind: "unavailable" });
    assert.deepEqual(sectionOf(f, "workspace").summary, { kind: "unavailable" });
    assert.deepEqual(entryKeys(f, "workspace"), []);
    assert.equal(sectionOf(f, "workspace").detail, "Not available right now");
    for (const href of allHrefs(f)) assert.ok(!href.includes("workspace="), href);
  });
  it("a selected Workspace whose id lacks the syntax carries nothing and links nothing by it", () => {
    const f = facts("owner", selected("group_owner", true, BP, "not-a-uuid"));
    assert.deepEqual(entryKeys(f, "workspace"), []);
    assert.ok(!keysOf(f).includes("workspace-members"));
    for (const href of allHrefs(f)) assert.ok(!href.includes("not-a-uuid") && !href.includes("workspace="), href);
  });
  it("a Workspace owner/admin without Organization administration is not offered Organization onboarding", () => {
    for (const role of ["member", "unknown"]) {
      for (const [, w] of WORKSPACE_STATES) assert.ok(!entryHrefs(facts(role, w)).some((h) => path(h) === "/organization/enrollment"), role);
    }
  });
  it("workspaceDetail and labelsDetail are state-specific presentation only", () => {
    assert.equal(workspaceDetail({ kind: "none" }), "Choose a Workspace · Business Profiles");
    assert.equal(workspaceDetail({ kind: "none" }, true), "Choose a Workspace · Organization onboarding · Business Profiles");
    assert.equal(workspaceDetail({ kind: "unavailable" }, true), "Not available right now");
    assert.equal(workspaceDetail(selected("group_owner", true, null)), "Onboarding: attach a Business Profile");
    assert.equal(workspaceDetail(selected("group_member", false, null)), "Onboarding not finished");
    assert.equal(workspaceDetail(selected("group_member", false, BP)), "Business Profile · onboarding complete");
    assert.equal(workspaceDetail(selected("group_member", false, "x")), "Onboarding complete");
    assert.equal(sectionOf(facts("member", selected("group_member", false)), "workspace-labels").detail, "Labels visible to members");
    for (const [role, manage] of [["group_owner", true], ["group_admin", true], ["group_member", true]]) {
      assert.equal(sectionOf(facts("member", selected(role, manage)), "workspace-labels").detail, "Definitions and visibility", role);
    }
    assert.equal(labelsDetail(facts("owner")), "Definitions and visibility");
  });
});

describe("settingsSections: Your account", () => {
  it("Profile links the existing /account anchors; AI the AI connections page; Organization membership every proven member, last", () => {
    for (const role of ROLES) {
      const f = facts(role);
      assert.deepEqual(sectionOf(f, "account").entries.map((e) => e.href), ["/account#profile", "/account#session", "/account#sign-out"]);
      assert.deepEqual(sectionOf(f, "ai").entries, [{ key: "ai-connections", label: "AI connections", state: "link", href: "/connections/mcp" }]);
      assert.deepEqual(settingsSections(f)[0].sections.map((x) => x.key), ["account", "appearance", "ai", "keyboard", "membership"]);
      assert.deepEqual(sectionOf(f, "membership").entries, [{ key: "organization-membership", label: "Organization membership", state: "link", href: "/organization/members" }]);
      assert.deepEqual(entryKeys(f, "appearance"), []);
      assert.deepEqual(entryKeys(f, "keyboard"), []);
    }
  });
  it("no source-only entry state survives: every entry is a link with a local href", () => {
    for (const role of ROLES) {
      for (const [, w] of WORKSPACE_STATES) {
        for (const s of settingsSections(facts(role, w)).flatMap((g) => g.sections)) {
          for (const e of s.entries) {
            assert.equal(e.state, "link");
            assert.ok(e.href.startsWith("/") && !e.href.startsWith("//"), e.href);
          }
        }
      }
    }
  });
  it("groups keep the closed order and omit empty groups", () => {
    assert.deepEqual(settingsSections(facts("owner", selected("group_owner", true))).map((g) => g.key), ["account", "workspace", "organization"]);
    assert.deepEqual(settingsSections(facts("member")).map((g) => g.key), ["account", "workspace"]);
  });
});

// Plan r5 §4.4 (r4 §4.4 stands): the removed member "Workspace areas" strip linked /groups, /business-profiles and
// /organization/members for every signed-in member. Settings keeps /organization/members for every proven member and
// Business Profiles in every listed Workspace state (with a selected Workspace, through that Workspace's picker).
// /groups is a Settings entry with no selected Workspace for every role, and for a proven Organization owner/admin in
// every state (Organization › Workspaces). r5 §4.2 reduces Workspace › General to the source's one picker entry, so with
// a selected Workspace a member or unknown role reaches /groups through the shell launcher's "All Workspaces", which is
// lane L2's and is proven there.
describe("the removed strip's three destinations (Plan r5 §4.4)", () => {
  it("is linked for every proven member, every Organization role and every listed Workspace state", () => {
    for (const role of ROLES) {
      for (const [name, w] of WORKSPACE_STATES) {
        if (name === "unavailable") continue;
        const f = facts(role, w);
        const paths = entryHrefs(f).map(path);
        const admin = role === "owner" || role === "admin";
        assert.equal(paths.includes("/groups"), admin || w.kind === "none", `${role} ${name}: /groups`);
        assert.ok(paths.includes("/organization/members"), `${role} ${name}: /organization/members`);
        const profiles = w.kind === "selected" ? `/groups/${G}/onboarding` : "/business-profiles";
        assert.ok(paths.includes(profiles), `${role} ${name}: ${profiles}`);
      }
    }
  });
  it("with the Workspace read unavailable, Organization membership stays and an owner/admin keeps Workspaces", () => {
    for (const role of ROLES) {
      const paths = entryHrefs(facts(role, { kind: "unavailable" })).map(path);
      assert.ok(paths.includes("/organization/members"), role);
      assert.equal(paths.includes("/groups"), role === "owner" || role === "admin", role);
    }
  });
});

describe("selectedSection, defaultSection and desktopOpenSection", () => {
  it("returns only a key the viewer's facts list", () => {
    assert.equal(selectedSection("appearance", facts("unknown")), "appearance");
    assert.equal(selectedSection("organization-general", facts("owner")), "organization-general");
    assert.equal(selectedSection("workspace-labels", facts("member", selected("group_member", false))), "workspace-labels");
    for (const raw of [undefined, "", "nope", "agency-staff", "__proto__", ["appearance"], 7]) assert.equal(selectedSection(raw, facts("owner")), undefined, JSON.stringify(raw));
    assert.equal(selectedSection("organization-general", facts("member")), undefined);
    assert.equal(selectedSection("workspace-members", facts("admin", selected(null, false))), undefined);
    assert.equal(selectedSection("workspace", facts("owner", selected("group_owner", true), "legacy")), undefined);
    assert.equal(selectedSection("membership", facts("owner", { kind: "none" }, "legacy")), undefined);
  });
  it("defaultSection is the first listed section", () => {
    assert.equal(defaultSection(facts("owner")), "account");
    assert.equal(defaultSection(facts("unknown", { kind: "none" }, "legacy")), "account");
  });
  it("desktopOpenSection opens Organization › Workspaces only for a proven owner/admin", () => {
    assert.equal(desktopOpenSection(facts("owner")), "organization-workspaces");
    assert.equal(desktopOpenSection(facts("admin", selected("group_member", false))), "organization-workspaces");
    for (const role of ["member", "unknown"]) assert.equal(desktopOpenSection(facts(role, selected("group_owner", true))), undefined, role);
    assert.equal(desktopOpenSection(facts("owner", { kind: "none" }, "legacy")), undefined);
  });
});

describe("readNav: workspace hint and admitted pane only", () => {
  const FALLBACK = PROFILE_PANE;
  const both = (s) => {
    const p = new URLSearchParams(s);
    return [p, Object.fromEntries([...p.keys()].map((k) => [k, p.getAll(k).length > 1 ? p.getAll(k) : p.get(k)]))];
  };
  it("a valid hint and an admitted pane, from URLSearchParams and from a page searchParams record", () => {
    for (const search of both(`workspace=${G}&pane=workspace`)) assert.deepEqual(readNav(search, PROFILE_PANES, FALLBACK), { workspace: G, pane: "workspace" });
  });
  it("repeated, nil, uppercase, whitespace or malformed hints add no workspace", () => {
    for (const q of [`workspace=${G}&workspace=${G}`, `workspace=${NIL}`, `workspace=${G.toUpperCase()}`, `workspace=%20${G}`, `workspace=${G}%20`, "workspace=x", "workspace="]) {
      for (const search of both(q)) assert.deepEqual(readNav(search, PROFILE_PANES, FALLBACK), { pane: FALLBACK }, q);
    }
  });
  it("a pane that is not admitted, unlisted, repeated or an inherited key falls back", () => {
    for (const q of ["pane=organization-members", "pane=account", "pane=nope", "pane=workspace&pane=workspace", "pane=__proto__", "pane=constructor", "pane=", "section=workspace"]) {
      for (const search of both(`workspace=${G}&${q}`)) assert.deepEqual(readNav(search, PROFILE_PANES, FALLBACK), { workspace: G, pane: FALLBACK }, q);
    }
    assert.deepEqual(readNav({}, PROFILE_PANES, FALLBACK), { pane: FALLBACK });
  });
});

describe("withNav: fixed local locations, deterministic, idempotent", () => {
  const nav = { workspace: G, pane: "workspace" };
  it("no context to add: byte-identical location (fallback pane omitted)", () => {
    for (const loc of ["/organization/members", "/organization/members?status=removed", "/account#profile", "/x?a=%20b&c=d+e#f"]) {
      assert.equal(withNav(loc, { pane: "organization-members" }, "organization-members"), loc);
      assert.equal(withNav(loc, { workspace: NIL, pane: "organization-members" }, "organization-members"), loc);
    }
  });
  it("workspace then pane, after the existing query, before the fragment; existing bytes kept", () => {
    assert.equal(withNav("/business-profiles/p", nav, PROFILE_PANE), `/business-profiles/p?workspace=${G}&pane=workspace`);
    assert.equal(withNav("/business-profiles/p", { workspace: G, pane: PROFILE_PANE }, PROFILE_PANE), `/business-profiles/p?workspace=${G}`);
    assert.equal(withNav("/account#profile", { workspace: G, pane: "account" }, "account"), `/account?workspace=${G}#profile`);
    assert.equal(withNav("/x?status=a%20b&error=name#top", nav, "account"), `/x?status=a%20b&error=name&workspace=${G}&pane=workspace#top`);
  });
  it("idempotent; stale metadata is always stripped, also encoded and repeated", () => {
    const once = withNav("/x?status=ok#f", nav, "account");
    assert.equal(withNav(once, nav, "account"), once);
    assert.equal(withNav(`/x?status=ok&workspace=${G}&pane=connections#f`, { pane: "account" }, "account"), "/x?status=ok#f");
    const out = withNav(`/x?%77orkspace=${OTHER}&a=1&%70ane=connections&workspace=${OTHER}&pane=organization-members&b=2#f`, nav, "account");
    assert.equal(out, `/x?a=1&b=2&workspace=${G}&pane=workspace#f`);
    const parsed = new URL(out, "https://x.invalid").searchParams;
    assert.deepEqual(parsed.getAll("workspace"), [G]);
    assert.deepEqual(parsed.getAll("pane"), ["workspace"]);
  });
  it("unrelated parameters are kept; invalid nav values add nothing", () => {
    const loc = "/x?z=%20a&work+space=1&workspaces=2&pane_x=3&a=d+e#frag";
    assert.equal(withNav(loc, { pane: "account" }, "account"), loc);
    assert.equal(withNav("/x", { workspace: "evil", pane: "__proto__" }, "account"), "/x");
  });
  it("absolute, protocol-relative, foreign and malformed locations are rejected", () => {
    for (const loc of ["https://evil.example/x", "//evil.example/x", "/\\evil.example", "\\\\evil", "evil.example/x", "javascript:alert(1)", "", " /x", "/x y", "/x\n", "/x\u0000", "/a\\b", undefined, null]) {
      assert.throws(() => withNav(loc, nav, "account"), TypeError, JSON.stringify(loc));
    }
  });
});

describe("AI connections carrier", () => {
  it("the AI connections entry opens /connections/mcp (default pane ai) and its pane round-trips to its Back", () => {
    assert.equal(CONNECTIONS_PANE, "ai");
    const href = sectionOf(facts("member", selected("group_member", false)), "ai").entries[0].href;
    const u = new URL(href, "https://x.invalid");
    assert.equal(u.pathname, "/connections/mcp");
    const nav = connectionsNav(u.searchParams);
    assert.deepEqual(nav, { workspace: G, pane: "ai" });
    assert.equal(settingsBack(nav), `/settings?workspace=${G}&section=ai`);
    assert.equal(connectionsLocation("/connections/mcp?status=renamed", nav), `/connections/mcp?status=renamed&workspace=${G}`);
    assert.equal(connectionsLocation("/connections/mcp?status=renamed", connectionsNav(new URLSearchParams(""))), "/connections/mcp?status=renamed");
  });
});

// The carrier lane L5 consumes (Plan r5 §4.5): the picker counts only its own Workspace hint; a picker row's Edit/Open
// carries workspace=<this Group id>&via=picker (plus pane workspace only when the picker was opened from Settings).
describe("the picker carrier: pickerLocation, onboardingNav, pickerNav, profileNav, pickerBack", () => {
  it("PICKER_VIA is the one closed value; pickerNav and pickerLocation take the Group id only with the UUID syntax", () => {
    assert.equal(PICKER_VIA, "picker");
    assert.equal(ONBOARDING_PANE, "workspace");
    assert.notEqual(PROFILE_PANE, ONBOARDING_PANE);
    const settings = onboardingNav(new URLSearchParams(`workspace=${G}`), G);
    assert.deepEqual(pickerNav(G), { workspace: G, pane: PROFILE_PANE, via: "picker" });
    assert.deepEqual(pickerNav(G, settings), { workspace: G, pane: "workspace", via: "picker" });
    assert.equal(pickerLocation(G), `/groups/${G}/onboarding?workspace=${G}`);
    for (const raw of MALFORMED_IDS) {
      assert.equal(pickerNav(raw), undefined, JSON.stringify(raw));
      assert.equal(pickerLocation(raw), undefined, JSON.stringify(raw));
    }
  });
  it("onboardingNav counts a hint only for its own path Group", () => {
    assert.deepEqual(onboardingNav(new URLSearchParams(`workspace=${G}`), G), { workspace: G, pane: "workspace" });
    assert.deepEqual(onboardingNav(new URLSearchParams(`workspace=${G}&pane=organization-workspaces&via=picker`), G), { workspace: G, pane: "workspace" });
    assert.equal(onboardingNav(new URLSearchParams(`workspace=${OTHER}`), G), undefined);
    assert.equal(onboardingNav({ workspace: OTHER }, G), undefined);
    for (const q of ["", "pane=workspace", `workspace=${G}&workspace=${G}`, `workspace=${NIL}`, `workspace=${G.toUpperCase()}`, "workspace=x"]) {
      assert.equal(onboardingNav(new URLSearchParams(q), G), undefined, q);
    }
    const nav = onboardingNav(new URLSearchParams(`workspace=${G}`), G);
    assert.equal(onboardingLocation(`/groups/${G}/onboarding/complete`, nav), `/groups/${G}/onboarding/complete?workspace=${G}`);
    for (const loc of [`/groups/${G}/onboarding/complete`, `/groups/${G}/onboarding?error=industry`]) assert.equal(onboardingLocation(loc, undefined), loc);
  });
  it("withNav serializes via after workspace and pane, strips stale via and stays idempotent", () => {
    const settings = onboardingNav(new URLSearchParams(`workspace=${G}`), G);
    const edit = withNav(`/business-profiles/${BP}#edit-profile`, pickerNav(G, settings), PROFILE_PANE);
    assert.equal(edit, `/business-profiles/${BP}?workspace=${G}&pane=workspace&via=picker#edit-profile`);
    assert.equal(withNav(edit, pickerNav(G, settings), PROFILE_PANE), edit);
    const direct = withNav(`/business-profiles/${BP}`, pickerNav(G), PROFILE_PANE);
    assert.equal(direct, `/business-profiles/${BP}?workspace=${G}&via=picker`);
    assert.equal(withNav(`/x?via=picker&%76ia=other&via=x&a=1`, { pane: "account" }, "account"), "/x?a=1");
    assert.equal(withNav("/x?a=1", { pane: "account", via: "other" }, "account"), "/x?a=1");
  });
  it("profileNav admits via=picker only as one exact value", () => {
    assert.deepEqual(profileNav(new URLSearchParams(`workspace=${G}&pane=workspace&via=picker`)), { workspace: G, pane: "workspace", via: "picker" });
    assert.deepEqual(readNav(new URLSearchParams(`workspace=${G}&via=picker`), PROFILE_PANES, PROFILE_PANE), { workspace: G, pane: PROFILE_PANE });
    for (const bad of ["via=Picker", "via=picker&via=picker", "via=", "via=__proto__", "via=settings", "via=%20picker"]) {
      assert.deepEqual(profileNav(new URLSearchParams(`workspace=${G}&${bad}`)), { workspace: G, pane: PROFILE_PANE }, bad);
    }
    assert.deepEqual(profileNav({}), { pane: PROFILE_PANE });
  });
  it("pickerBack returns to the hinted picker only with via=picker and a hint", () => {
    assert.equal(pickerBack({ workspace: G, pane: "workspace", via: "picker" }), `/groups/${G}/onboarding?workspace=${G}`);
    assert.equal(pickerBack({ workspace: OTHER, pane: PROFILE_PANE, via: "picker" }), `/groups/${OTHER}/onboarding`);
    assert.equal(pickerBack({ pane: "workspace", via: "picker" }), undefined);
    assert.equal(pickerBack({ workspace: G, pane: "workspace" }), undefined);
    assert.equal(pickerBack({ workspace: NIL, pane: "workspace", via: "picker" }), undefined);
  });
  it("each entry keeps its own origin through row Edit, save and Back", () => {
    const query = (href) => new URL(href, "https://x.test").searchParams;
    for (const [label, entry, fromSettingsExpected] of [
      ["direct", `/groups/${G}/onboarding`, false],
      ["settings", pickerLocation(G), true],
    ]) {
      const fromSettings = onboardingNav(query(entry), G);
      assert.equal(fromSettings !== undefined, fromSettingsExpected, label);
      const edit = withNav(`/business-profiles/${BP}#edit-profile`, pickerNav(G, fromSettings), PROFILE_PANE);
      const hinted = profileNav(query(edit));
      const action = withNav(`/business-profiles/${BP}/update`, hinted, PROFILE_PANE);
      const saved = withNav(`/business-profiles/${BP}?status=updated`, profileNav(query(action)), PROFILE_PANE);
      assert.deepEqual(profileNav(query(saved)), hinted, label);
      const back = pickerBack(profileNav(query(saved)));
      assert.equal(back, entry, label);
      const returned = onboardingNav(query(back), G);
      assert.equal(returned !== undefined, fromSettingsExpected, label);
      if (returned !== undefined) assert.equal(settingsBack(returned), `/settings?workspace=${G}&section=workspace`);
      assert.equal(onboardingNav(query(back), OTHER), undefined, label);
    }
  });
});

describe("settingsSearchEntries: only the viewer's listed Settings rows", () => {
  it("is a subset of the hub's own sections and links", () => {
    for (const role of ROLES) {
      for (const [name, w] of WORKSPACE_STATES) {
        const f = facts(role, w);
        const allowed = new Set(allHrefs(f));
        for (const row of settingsSearchEntries(f)) assert.ok(allowed.has(row.href), `${role} ${name} ${row.href}`);
      }
    }
  });
  it("offers no Organization administration destination to a member or unknown role", () => {
    for (const role of ["member", "unknown"]) {
      for (const row of settingsSearchEntries(facts(role, selected("group_owner", true, BP)))) {
        assert.ok(!row.group.startsWith("Organization"), `${role} ${row.group}`);
        assert.ok(!/\/organization\/(branding|enrollment|group-authority|labels)/.test(row.href), row.href);
      }
    }
  });
});
