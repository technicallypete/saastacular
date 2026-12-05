// Unit tests for the page level seam (OS005 Plan r5 §10.2 N4; components/layout/page-levels.ts), stack-free. The level is a
// render-only literal a trusted server page passes in its WorkspacePageHead: exactly the closed set root, detail, task and
// settings, and isPageLevel accepts only those strings. The module has no import, so it loads directly; its source is also
// pinned as one const array literal. The shell's rendering of a level is proved by the browser cases, not here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const { PAGE_LEVELS, isPageLevel } = await import("../../components/layout/page-levels.ts");

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("page levels: the closed set", () => {
  const levels = read("../../components/layout/page-levels.ts");

  it("the level names are exactly the closed set root, detail, task and settings", () => {
    const literal = levels.match(/export const PAGE_LEVELS = (\[[^\]]*\]) as const;/)?.[1];
    assert.ok(literal, "PAGE_LEVELS is one const array literal");
    assert.deepEqual(JSON.parse(literal), ["root", "detail", "task", "settings"]);
    assert.match(levels, /export type PageLevel = \(typeof PAGE_LEVELS\)\[number\];/);
    assert.match(levels, /return typeof value === "string" && \(PAGE_LEVELS as readonly string\[\]\)\.includes\(value\);/);
    assert.deepEqual([...PAGE_LEVELS], ["root", "detail", "task", "settings"]);
  });

  it("isPageLevel accepts each closed name and nothing else", () => {
    for (const level of PAGE_LEVELS) assert.equal(isPageLevel(level), true, level);
    for (const other of ["Root", "ROOT", " root", "page", "", undefined, null, 1, true, ["root"], { level: "root" }]) {
      assert.equal(isPageLevel(other), false, String(other));
    }
  });

  it("is a pure module with no import", () => {
    assert.doesNotMatch(levels, /^import /m);
  });
});
