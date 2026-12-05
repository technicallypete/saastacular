// Unit tests for the shell's browser-only filter rules (OS005 Plan r5 §3.1; components/layout/shell-search-model.ts),
// stack-free: the candidate set (authorized destinations, picker Workspaces, then server-filtered Settings rows;
// deduplicated by href; malformed inputs skipped), normalisation, ranking, bounds, groups and the visible copy. The
// candidate set is built only from the given data; the module makes no request. The resolve hook lets the extensionless
// relative imports inside components/layout resolve to their .ts files.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\/[a-z/-]+$/.test(specifier) && /\/components\/layout\/[a-z-]+\.ts$/.test(context.parentURL ?? "")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const m = await import("../../components/layout/shell-search-model.ts");
const { workspaceDestinations } = await import("../../components/layout/workspace-nav.ts");
const { searchCandidates, matchCandidates, matchRank, normalizeText, SEARCH_COPY, SEARCH_MAX_QUERY, SEARCH_MAX_RESULTS } = m;

const uuid = (n) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const G1 = uuid(0x10);
const G2 = uuid(0x11);

const SETTINGS = [
  { label: "Workspace details", href: `/settings?workspace=${G1}&section=workspace`, group: "Workspace" },
  { label: "Accessibility", href: "/settings?section=keyboard", group: "Your account" },
];

const data = (over = {}) => ({
  workspace: { kind: "selected", id: G1, name: "Acme", member: true, destinations: workspaceDestinations(G1) },
  picker: { kind: "ok", groups: [{ id: G1, name: "Acme" }, { id: G2, name: "Beta Works" }], more: false },
  ...over,
});

describe("searchCandidates", () => {
  it("offers the authorized destination, then picker Workspaces, one per href", () => {
    const c = searchCandidates(data());
    assert.deepEqual(
      c.map((x) => [x.section, x.label, x.href]),
      [
        ["destination", "Home", `/groups/${G1}`],
        // The selected Workspace's picker row duplicates the Home destination and is dropped; the other Workspace stays.
        ["workspace", "Beta Works", `/groups/${G2}`],
      ],
    );
    assert.equal(new Set(c.map((x) => x.href)).size, c.length);
    assert.equal(new Set(c.map((x) => x.key)).size, c.length);
  });

  it("follows the destinations it is given: none given offers only the picker Workspaces", () => {
    const c = searchCandidates(data({ workspace: { kind: "selected", id: G1, name: "Acme", member: false, destinations: [] } }));
    assert.deepEqual(
      c.map((x) => [x.section, x.label]),
      [
        ["workspace", "Acme"],
        ["workspace", "Beta Works"],
      ],
    );
  });

  it("without a selected Workspace offers only the picker, and nothing when the picker is unavailable", () => {
    assert.deepEqual(
      searchCandidates(data({ workspace: { kind: "none" } })).map((x) => x.label),
      ["Acme", "Beta Works"],
    );
    assert.deepEqual(searchCandidates(data({ workspace: { kind: "unavailable" }, picker: { kind: "unavailable" } })), []);
  });

  it("skips malformed destinations, Workspace ids and names instead of repairing them", () => {
    const bad = data({
      workspace: {
        kind: "selected",
        id: G1,
        name: "Acme",
        member: true,
        destinations: [
          { key: "home", href: "//evil.example/x", label: "Home" },
          { key: "home", href: "https://evil.example", label: "Home" },
          { key: "home", href: "/ok\\x", label: "Home" },
          { key: "home", href: "/groups/x", label: "   " },
          { key: "home", href: `/groups/${G1}`, label: " Home " },
        ],
      },
      picker: { kind: "ok", groups: [{ id: "nope", name: "Bad" }, { id: "00000000-0000-0000-0000-000000000000", name: "Nil" }, { id: G2, name: "" }], more: false },
    });
    assert.deepEqual(
      searchCandidates(bad).map((x) => [x.label, x.href]),
      [["Home", `/groups/${G1}`]],
    );
  });
});

describe("normalizeText and matchRank", () => {
  it("folds case, accents, compatibility forms and whitespace, and cuts a query at the bound", () => {
    assert.equal(normalizeText("  Ｃafé\t Plan  "), "cafe plan");
    assert.equal(normalizeText(42), "");
    assert.equal(normalizeText("x".repeat(SEARCH_MAX_QUERY + 10), SEARCH_MAX_QUERY).length, SEARCH_MAX_QUERY);
  });

  it("ranks whole-prefix, then word-prefix, then substring; a missing word is no match", () => {
    assert.equal(matchRank("Settings", "set"), 0);
    assert.equal(matchRank("Beta Works", "works"), 1);
    assert.equal(matchRank("Beta Works", "w b"), 1);
    assert.equal(matchRank("Members", "ber"), 2);
    assert.equal(matchRank("Members", "mem x"), null);
    assert.equal(matchRank("Members", "   "), null);
    assert.equal(matchRank("", "a"), null);
  });
});

describe("matchCandidates", () => {
  const c = searchCandidates(data({ settings: SETTINGS }));

  it("matches nothing for an empty or blank query and never for a non-string", () => {
    assert.deepEqual(matchCandidates(c, ""), []);
    assert.deepEqual(matchCandidates(c, "  "), []);
    assert.deepEqual(matchCandidates(c, undefined), []);
  });

  it("orders by rank and then by candidate order", () => {
    assert.deepEqual(
      matchCandidates(c, "wo").map((x) => x.label),
      ["Workspace details", "Beta Works"],
    );
    assert.deepEqual(
      matchCandidates(c, "o").map((x) => x.label).slice(0, 2),
      ["Home", "Beta Works"],
    );
  });

  it("is bounded by the limit and refuses a non-positive or fractional limit", () => {
    assert.equal(SEARCH_MAX_RESULTS, 8);
    assert.ok(matchCandidates(c, "e").length <= SEARCH_MAX_RESULTS);
    assert.equal(matchCandidates(c, "e", 2).length, 2);
    assert.deepEqual(matchCandidates(c, "e", 0), []);
    assert.deepEqual(matchCandidates(c, "e", 1.5), []);
  });

  it("returns the given candidate objects unchanged (no added member)", () => {
    const [first] = matchCandidates(c, "home");
    assert.ok(c.includes(first));
    assert.deepEqual(Object.keys(first).sort(), ["href", "key", "label", "section"]);
  });
});

describe("copy", () => {
  it("labels the filter, states the content-search limitation and names no product", () => {
    assert.equal(SEARCH_COPY.label, "Search this Workspace");
    assert.equal(SEARCH_COPY.limitation, "Content search is not available yet.");
    assert.ok(Object.isFrozen(SEARCH_COPY) && Object.isFrozen(SEARCH_COPY.sections));
    for (const s of [SEARCH_COPY.label, SEARCH_COPY.help, SEARCH_COPY.limitation, SEARCH_COPY.empty]) {
      assert.ok(!new RegExp(["begin", "ify"].join("") + "|" + ["vest", "ive"].join(""), "i").test(s));
    }
  });
});

// The server-listed Settings rows join the candidates as their own group.
describe("Settings rows", () => {
  const settings = [
    { label: "Accessibility", href: "/settings?section=keyboard", group: "Your account" },
    { label: "General", href: "/settings?section=organization-general", group: "Organization" },
    { label: "Bad", href: "//evil.example", group: "Organization" },
  ];

  it("adds only well-formed server rows, after the other sections, with their group as detail", () => {
    const c = searchCandidates(data({ settings }));
    assert.deepEqual(
      c.filter((x) => x.section === "setting"),
      [
        { key: "setting:/settings?section=keyboard", section: "setting", label: "Accessibility", href: "/settings?section=keyboard", detail: "Your account" },
        {
          key: "setting:/settings?section=organization-general",
          section: "setting",
          label: "General",
          href: "/settings?section=organization-general",
          detail: "Organization",
        },
      ],
    );
    assert.equal(c.at(-1).section, "setting");
  });

  it("offers no Settings row without server rows", () => {
    assert.ok(!searchCandidates(data()).some((x) => x.section === "setting"));
  });

  it("groups Pages (destinations), Workspaces and Settings", () => {
    assert.deepEqual(m.SEARCH_GROUP_ORDER, ["pages", "workspaces", "settings"]);
    assert.equal(m.searchGroupOf("destination"), "pages");
    assert.equal(m.searchGroupOf("workspace"), "workspaces");
    assert.equal(m.searchGroupOf("setting"), "settings");
  });

  it("recognises exactly the Settings Keyboard help destination, with or without a Workspace hint", () => {
    assert.equal(m.isKeyboardHelpHref("/settings?section=keyboard"), true);
    assert.equal(m.isKeyboardHelpHref(`/settings?workspace=${uuid(1)}&section=keyboard`), true);
    for (const href of ["/settings", "/settings?section=appearance", "/account?section=keyboard", "/settings/keyboard", "/settings?section=keyboards"]) {
      assert.equal(m.isKeyboardHelpHref(href), false, href);
    }
    assert.equal(SEARCH_COPY.keyboard, "↑↓ to move, Enter to open");
  });
});
