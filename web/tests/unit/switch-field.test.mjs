// Unit tests for the on/off Switch (OS005 Plan r5 §10.2 N4; components/controls/switch-field-model.ts and
// components/controls/switch-field.tsx), stack-free. The switch posts exactly one `enabled` field carrying the opposite of
// the current state, and reports the current state in aria-checked; only the exact values "on" and "off" request a state.
// The model has no import, so it loads directly; the TSX component is checked as a source contract (no render).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const { SWITCH_FIELD_NAME, SWITCH_ON, SWITCH_OFF, switchSubmission, requestedState } = await import("../../components/controls/switch-field-model.ts");

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("switch field model", () => {
  it("posts the opposite value under the one enabled field", () => {
    assert.equal(SWITCH_FIELD_NAME, "enabled");
    assert.deepEqual(switchSubmission(true), { name: "enabled", value: "off", ariaChecked: "true" });
    assert.deepEqual(switchSubmission(false), { name: "enabled", value: "on", ariaChecked: "false" });
  });

  it("round-trips: the posted value requests the other state", () => {
    for (const checked of [true, false]) assert.equal(requestedState(switchSubmission(checked).value), !checked);
  });

  it("accepts only the exact on and off values", () => {
    assert.equal(requestedState(SWITCH_ON), true);
    assert.equal(requestedState(SWITCH_OFF), false);
    for (const other of ["ON", "true", "1", "", " on", undefined, null, 1, true]) assert.equal(requestedState(other), undefined, String(other));
  });

  it("returns only the name, value and aria-checked fields", () => {
    assert.deepEqual(Object.keys(switchSubmission(true)).sort(), ["ariaChecked", "name", "value"]);
  });
});

describe("switch field component (source contract)", () => {
  const src = read("../../components/controls/switch-field.tsx");

  it("takes its submission from the model", () => {
    assert.match(src, /import \{ switchSubmission \} from "\.\/switch-field-model";/);
    assert.match(src, /const submission = switchSubmission\(checked\);/);
  });

  it("is one native POST form whose submit button is the switch carrying the model's name, value and aria-checked", () => {
    assert.match(src, /<form\s+method="post"\s+action=\{action\}/);
    assert.match(
      src,
      /<button\s+type="submit"\s+role="switch"\s+name=\{submission\.name\}\s+value=\{submission\.value\}\s+aria-checked=\{submission\.ariaChecked\}/,
    );
    assert.equal([...src.matchAll(/^\s+role="switch"$/gm)].length, 1, "exactly one switch control attribute");
  });

  it("never renders a hidden field under the switch's own name, so exactly one enabled field posts", () => {
    assert.match(src, /name === submission\.name \? null : <input key=\{name\} type="hidden" name=\{name\} value=\{value\} \/>/);
  });

  it("is named by its visible label and described only when a description is supplied", () => {
    assert.match(src, /aria-labelledby=\{labelId\}/);
    assert.match(src, /aria-describedby=\{description === undefined \? undefined : descriptionId\}/);
  });

  it("blocks a second press and reports pending politely", () => {
    assert.match(src, /if \(submitted\.current \|\| disabled\) \{\s*event\.preventDefault\(\);\s*return;\s*\}/);
    assert.match(src, /aria-disabled=\{pending \|\| disabled \? true : undefined\}/);
    assert.match(src, /<span role="status" className="sr-only">\s*\{pending \? pendingLabel : ""\}\s*<\/span>/);
  });
});
