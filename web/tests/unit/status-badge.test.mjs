// Unit tests for the StatusBadge tones (OS005 Plan r5 §10.2 N4; components/settings/draft-face.ts STATUS_BADGE_TONE, drawn
// by components/controls/status-badge.tsx), stack-free. Every tone is the shared 22px pill plus a D31 badge tone or a
// semantic token; the D31 values are unchanged; blue (primary) is never a badge. draft-face.ts has no import, so it loads
// directly; the TSX component is checked as a source contract (no render).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const face = await import("../../components/settings/draft-face.ts");
const { D31_BADGE, D31_BADGE_TONE, STATUS_BADGE_TONE, STATUS_BADGE_TONES, statusBadgeClass } = face;

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("StatusBadge tones", () => {
  it("covers exactly the six drawn tones", () => {
    assert.deepEqual([...STATUS_BADGE_TONES].sort(), ["attention", "neutral", "outline", "positive", "stopped", "unavailable"]);
    assert.deepEqual(Object.keys(STATUS_BADGE_TONE).sort(), [...STATUS_BADGE_TONES].sort());
  });

  it("maps the tones onto the unchanged D31 badge faces", () => {
    assert.equal(STATUS_BADGE_TONE.positive, D31_BADGE_TONE.ok);
    assert.equal(STATUS_BADGE_TONE.neutral, D31_BADGE_TONE.draft);
    assert.equal(STATUS_BADGE_TONE.outline, D31_BADGE_TONE.archived);
    assert.equal(STATUS_BADGE_TONE.attention, D31_BADGE_TONE.warn);
    assert.match(STATUS_BADGE_TONE.unavailable, /border-dashed/);
    assert.match(STATUS_BADGE_TONE.unavailable, /text-muted-foreground/);
    assert.equal(STATUS_BADGE_TONE.stopped, "bg-destructive/10 text-destructive");
  });

  it("keeps the 22px, 12px semibold pill for every tone", () => {
    assert.match(D31_BADGE, /h-\[22px\]/);
    assert.match(D31_BADGE, /text-xs/);
    assert.match(D31_BADGE, /font-semibold/);
    for (const tone of STATUS_BADGE_TONES) assert.ok(statusBadgeClass(tone).startsWith(D31_BADGE), tone);
  });

  it("draws each tone as the pill followed by exactly that tone's classes", () => {
    for (const tone of STATUS_BADGE_TONES) assert.equal(statusBadgeClass(tone), `${D31_BADGE} ${STATUS_BADGE_TONE[tone]}`, tone);
  });

  it("never draws a blue (primary) badge or a palette utility", () => {
    for (const tone of STATUS_BADGE_TONES) {
      const classes = statusBadgeClass(tone);
      assert.doesNotMatch(classes, /(^|\s|:)(bg|text|border)-primary/, tone);
      assert.doesNotMatch(classes, /(bg|text|border)-(blue|sky|indigo|green|red|amber|yellow|gray|slate|zinc)-\d/, tone);
    }
  });
});

describe("StatusBadge component (source contract)", () => {
  const src = read("../../components/controls/status-badge.tsx");

  it("takes its classes and tone type from draft-face", () => {
    assert.match(src, /import \{ statusBadgeClass, type StatusBadgeTone \} from "@\/components\/settings\/draft-face";/);
    assert.match(src, /className=\{cn\(statusBadgeClass\(tone\), "font-sans", className\)\}/);
  });

  it("is one span that names its slot and tone, hidden from assistive technology only on request", () => {
    assert.match(src, /<span\s+data-slot="status-badge"\s+data-tone=\{tone\}/);
    assert.match(src, /aria-hidden=\{hidden \? "true" : undefined\}/);
    assert.match(src, /hidden = false,/);
  });

  it("is presentation only: no handler, link or button", () => {
    assert.doesNotMatch(src, /\bon[A-Z][a-zA-Z]*=|href=|<button|<a\s|"use client"/);
  });
});
