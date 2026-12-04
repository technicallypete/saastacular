// The platform signup's stage view. It is a pure view of the existing signup status read (lib/signup-client.ts
// SignupStatus: pending | created | completed, organization null only while pending); it adds no state machine, field,
// request or redirect. The three stages are Account (the platform signup login), Organization (naming the new
// Organization) and Open (the created Organization at its generated address). The canonical Organization payloads,
// routes and status codes are unchanged. The module is pure and has no imports, so it loads in node --test without a
// resolve hook.

export type EntryStage = "account" | "organization" | "open";
export type StageState = "complete" | "current" | "upcoming";
export type StageStep = { id: EntryStage; label: string; state: StageState };

// The structural part of SignupStatus this view reads (kept local so the model imports no server module).
export type SignupStatusShape = {
  status: "pending" | "created" | "completed";
  organization: { slug: string; targetOrigin: string } | null;
};

// The status read result as the details page holds it. An unauthenticated read never reaches the view (the page
// redirects to /signup/abandon first); any other failure shows no stage because none is proven.
export type SignupStatusRead = { ok: true; value: SignupStatusShape } | { ok: false; error: string };

export const STAGE_ORDER: readonly EntryStage[] = ["account", "organization", "open"];
export const STAGE_LABELS: Readonly<Record<EntryStage, string>> = { account: "Account", organization: "Organization", open: "Open" };

// The current stage of a status. undefined is the /signup start (no status read yet: the Account step is current).
// pending is the Organization step; created and completed are Open (the Organization exists; organization is non-null).
export function stageOf(status: SignupStatusShape | undefined): EntryStage {
  if (status === undefined) return "account";
  return status.status === "pending" ? "organization" : "open";
}

// The ordered steps for a status: every step before the current one is complete and exactly one step is current. Open
// stays current for completed as well as created: the details page only renders while the creator has not yet arrived
// at the new Organization, and it offers the same recovery view (sign in there, Try again, stop) for both statuses, so
// the indicator never claims the whole signup is done beside those controls.
export function stageSteps(status: SignupStatusShape | undefined): StageStep[] {
  const current = STAGE_ORDER.indexOf(stageOf(status));
  return STAGE_ORDER.map((id, index) => ({
    id,
    label: STAGE_LABELS[id],
    state: index < current ? "complete" : index === current ? "current" : "upcoming",
  }));
}

// The steps the details page shows for its status read: only a successful read proves the Account step, so a failed
// read (rate limited, unavailable, malformed) shows no indicator rather than a guessed stage.
export function detailsSteps(read: SignupStatusRead): StageStep[] | null {
  return read.ok ? stageSteps(read.value) : null;
}

// The generated address shown in the Open stage: only committed server truth (organization.targetOrigin once created
// or completed), never a preview built from a typed name or short name.
export function openTarget(status: SignupStatusShape): string | null {
  return status.status === "pending" || status.organization === null ? null : status.organization.targetOrigin;
}
