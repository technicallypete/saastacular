// Unit tests for the platform signup stage view (lib/entry-model.ts), stack-free: the stage is derived only from the
// existing signup status shapes (lib/signup-client.ts SignupStatus pending | created | completed, organization null only
// while pending); a failed read shows no stage; the Open step's address is only core's committed target origin. The
// module is pure with no imports, so it loads in node --test without a resolve hook.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { STAGE_LABELS, STAGE_ORDER, detailsSteps, openTarget, stageOf, stageSteps } = await import("../../lib/entry-model.ts");

const TARGET = "https://brave-otter-4821.example.test:543";
// The structural status shapes the model reads (SignupStatusShape): pending has no organization.
const PENDING = { status: "pending", organization: null };
const CREATED = { status: "created", organization: { slug: "acme", targetOrigin: TARGET } };
const COMPLETED = { status: "completed", organization: { slug: "acme", targetOrigin: TARGET } };

const states = (steps) => steps.map((s) => `${s.id}:${s.state}`);

describe("stageOf", () => {
  it("is Account before a status read, Organization while pending and Open once created or completed", () => {
    assert.equal(stageOf(undefined), "account");
    assert.equal(stageOf(PENDING), "organization");
    assert.equal(stageOf(CREATED), "open");
    assert.equal(stageOf(COMPLETED), "open");
  });
});

describe("stageSteps", () => {
  it("keeps the three stages in order with their visible labels", () => {
    assert.deepEqual([...STAGE_ORDER], ["account", "organization", "open"]);
    assert.deepEqual(stageSteps(undefined).map((s) => s.label), ["Account", "Organization", "Open"]);
    assert.deepEqual(STAGE_LABELS, { account: "Account", organization: "Organization", open: "Open" });
  });
  it("marks every step before the current one complete and exactly one current step for every status", () => {
    assert.deepEqual(states(stageSteps(undefined)), ["account:current", "organization:upcoming", "open:upcoming"]);
    assert.deepEqual(states(stageSteps(PENDING)), ["account:complete", "organization:current", "open:upcoming"]);
    assert.deepEqual(states(stageSteps(CREATED)), ["account:complete", "organization:complete", "open:current"]);
    for (const s of [undefined, PENDING, CREATED, COMPLETED]) assert.equal(stageSteps(s).filter((x) => x.state === "current").length, 1);
  });
  it("keeps Open current for a completed signup: the recovery view it sits beside is the same as for created", () => {
    // The details page offers the same recovery view (sign in there, Try again, stop) for a completed status as for
    // created, so the indicator never claims the whole signup is done.
    assert.deepEqual(states(stageSteps(COMPLETED)), ["account:complete", "organization:complete", "open:current"]);
    assert.deepEqual(stageSteps(COMPLETED), stageSteps(CREATED));
    assert.deepEqual(states(detailsSteps({ ok: true, value: COMPLETED })), ["account:complete", "organization:complete", "open:current"]);
  });
});

describe("detailsSteps", () => {
  it("follows a successful read only; a failed read shows no guessed stage", () => {
    assert.deepEqual(states(detailsSteps({ ok: true, value: PENDING })), ["account:complete", "organization:current", "open:upcoming"]);
    assert.deepEqual(states(detailsSteps({ ok: true, value: CREATED })), ["account:complete", "organization:complete", "open:current"]);
    for (const error of ["rate_limited", "signup_unavailable", "timeout", "unreachable", "malformed"]) {
      assert.equal(detailsSteps({ ok: false, error }), null, error);
    }
  });
});

describe("openTarget", () => {
  it("is core's committed target origin once created or completed, and nothing while pending", () => {
    assert.equal(openTarget(PENDING), null);
    assert.equal(openTarget(CREATED), TARGET);
    assert.equal(openTarget(COMPLETED), TARGET);
    // A pending shape never carries an address, even if one were present: nothing is previewed before creation.
    assert.equal(openTarget({ status: "pending", organization: { slug: "acme", targetOrigin: TARGET } }), null);
  });
});
