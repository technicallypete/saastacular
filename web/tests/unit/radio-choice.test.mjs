// Server-rendered markup of the shared RadioChoice (components/controls/radio-choice.tsx) inside the kit RadioGroup:
// react-dom/server renderToString of a kit RadioGroup with four choices (no explicit name; an explicit aria-label; an
// explicit aria-labelledby; a caller id and disabled), then the first markup is read: the explicit names are kept
// exactly, the Label's for/id link to the item remains, and the group's name, required and value reach the hidden inputs.
// The runner's react-server condition has no react-dom/server and node cannot load .tsx, so the render runs in a child
// node process with default conditions and the project's TypeScript transpiles the web sources; no new devDependency.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("../../", import.meta.url));
const CHOICE = new URL("../../components/controls/radio-choice.tsx", import.meta.url).href;
const GROUP = new URL("../../src/components/ui/radio-group.tsx", import.meta.url).href;

const SCRIPT = `
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import ts from "typescript";
const WEB = new URL(${JSON.stringify(`file://${WEB}`)});
const EXT = [".tsx", ".ts"];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = /^@\\/(.+)$/.exec(specifier);
    if (alias !== null) {
      for (const base of ["src/", ""]) {
        for (const ext of EXT) {
          const url = new URL(base + alias[1] + ext, WEB);
          try { readFileSync(url); return nextResolve(url.href, context); } catch {}
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (/\\.tsx?$/.test(url) && !url.includes("/node_modules/")) {
      const out = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const { createElement: h } = await import("react");
const { renderToString } = await import("react-dom/server");
const { RadioChoice } = await import(${JSON.stringify(CHOICE)});
const { RadioGroup } = await import(${JSON.stringify(GROUP)});
const render = () =>
  renderToString(
    h(RadioGroup, { name: "mode", defaultValue: "a", required: true },
      h(RadioChoice, { value: "a", "data-testid": "mode-a" }, "Alpha ", h("span", null, "first")),
      h(RadioChoice, { value: "b", "aria-label": "Explicit beta", "data-testid": "mode-b" }, "Beta"),
      h(RadioChoice, { value: "c", "aria-labelledby": "outside-name", "data-testid": "mode-c" }, "Gamma"),
      h(RadioChoice, { value: "d", id: "fixed-d", disabled: true, "data-testid": "mode-d" }, "Delta")),
  );
process.stdout.write(JSON.stringify({ html: render(), again: render() }));
`;

function renderAll() {
  const env = { ...process.env, NODE_OPTIONS: "" };
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", SCRIPT], { cwd: WEB, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, `child render failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/\s([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const radio = (html, testid) => attrs(html.match(new RegExp(`<[^>]*data-testid="${testid}"[^>]*>`))[0]);
// Base UI puts the item's `id` on its hidden form input (the Label's `for` target); the visible radio is a span.
const inputOf = (html, value) => attrs(html.match(new RegExp(`<input\\b[^>]*value="${value}"[^>]*>`))[0]);
const labelOf = (html, forId) => {
  const m = [...html.matchAll(/<label\b([^>]*)>(.*?)<\/label>/g)].find((x) => attrs(x[1]).for === forId);
  return m === undefined ? undefined : { ...attrs(m[1]), text: m[2].replace(/<[^>]*>|<!-- -->/g, "").trim() };
};

describe("RadioChoice in the server-rendered markup", () => {
  const { html, again } = renderAll();

  it("a choice without an explicit name has a visible Label for its item, whose text is the whole children", () => {
    const a = radio(html, "mode-a");
    assert.equal(a.role, "radio");
    assert.equal(a["aria-label"], undefined);
    const label = labelOf(html, inputOf(html, "a").id);
    assert.ok(label, "the Label for the radio's input exists");
    assert.equal(label.text, "Alpha first");
  });

  it("an explicit aria-label or aria-labelledby is preserved exactly and no fallback is added", () => {
    const b = radio(html, "mode-b");
    assert.equal(b["aria-label"], "Explicit beta");
    assert.equal(b["aria-labelledby"], undefined);
    const c = radio(html, "mode-c");
    assert.equal(c["aria-labelledby"], "outside-name");
    assert.equal(c["aria-label"], undefined);
  });

  it("the Label for/id link, a caller id, disabled, test ids and the group's name/required/value remain", () => {
    for (const value of ["a", "b", "c", "d"]) {
      const input = inputOf(html, value);
      assert.ok(input.id && labelOf(html, input.id) !== undefined, `${value}: Label htmlFor targets the item id`);
    }
    assert.equal(inputOf(html, "d").id, "fixed-d");
    const d = radio(html, "mode-d");
    assert.equal(d["aria-disabled"], "true", "disabled reaches the radio");
    assert.equal(labelOf(html, "fixed-d").text, "Delta");
    // The group owns the submitted name and required; each radio's hidden input carries them.
    const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map((m) => attrs(m[0]));
    assert.equal(inputs.length, 4);
    for (const input of inputs) assert.ok(input.name === "mode" && input.required === "", "group name and required reach each hidden input");
    assert.deepEqual(inputs.filter((i) => "checked" in i).map((i) => i.value), ["a"]);
  });

  it("ids are unique and a second render yields the same shape", () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(again, html);
  });
});
