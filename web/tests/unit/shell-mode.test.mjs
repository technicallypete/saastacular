// Unit tests for the shell-mode rule (OS005 Plan r5 §3.1; components/layout/shell-context.ts), stack-free: shellMode is
// "workspace" only for a successful session read whose membership is exactly "member", and "legacy" for every other
// input. The module is pure and its one import is type-only, so it loads without a resolve hook.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { shellMode } = await import("../../components/layout/shell-context.ts");

const SESSION = {
  userId: "11111111-1111-4111-8111-111111111111",
  displayName: null,
  mfaAssurance: "unknown",
  authTime: "2026-11-20T00:00:00Z",
  expiresAt: "2026-11-21T00:00:00Z",
  csrfToken: "C".repeat(43),
};

describe("shellMode", () => {
  it("is workspace only for an ok session with membership member", () => {
    assert.equal(shellMode({ ok: true, value: { ...SESSION, membership: "member" } }), "workspace");
    assert.equal(shellMode({ ok: true, value: { membership: "member" } }), "workspace");
  });

  it("is legacy for an ok session with membership none", () => {
    assert.equal(shellMode({ ok: true, value: { ...SESSION, membership: "none" } }), "legacy");
  });

  it("is legacy for every failed session read", () => {
    for (const error of ["unauthenticated", "unknown_host", "organization_not_member", "origin_rejected", "timeout", "unreachable", "malformed"]) {
      assert.equal(shellMode({ ok: false, error }), "legacy", error);
    }
    assert.equal(shellMode({ ok: false }), "legacy");
    // A failure that still carries a member-looking value is never trusted.
    assert.equal(shellMode({ ok: false, value: { membership: "member" } }), "legacy");
  });

  it("is legacy without a session read", () => {
    assert.equal(shellMode(undefined), "legacy");
    assert.equal(shellMode(null), "legacy");
  });

  it("is legacy for a missing or malformed value", () => {
    assert.equal(shellMode({ ok: true }), "legacy");
    assert.equal(shellMode({ ok: true, value: undefined }), "legacy");
    assert.equal(shellMode({ ok: true, value: null }), "legacy");
    assert.equal(shellMode({ ok: true, value: "member" }), "legacy");
    assert.equal(shellMode({ ok: true, value: {} }), "legacy");
    for (const membership of ["Member", "members", "", true, 1, null, ["member"]]) {
      assert.equal(shellMode({ ok: true, value: { membership } }), "legacy", String(membership));
    }
  });

  it("requires ok to be exactly true", () => {
    for (const ok of [1, "true", "yes", {}]) {
      assert.equal(shellMode({ ok, value: { membership: "member" } }), "legacy", String(ok));
    }
  });
});
