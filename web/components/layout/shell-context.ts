import type { SessionView } from "../../lib/identity-client";

// OS005 (Plan r5 §3.1): the page-supplied shell context and the pure shell-mode rule. Pure: no JSX, no server import
// (the one import is type-only and erased), no side effect.

// Built by a page only from route params and DTOs it already read under core authority (groupId from GroupView.id).
// Identity only: the shell never trusts a label from it and re-reads the Group itself.
export type ShellContext = Readonly<{ groupId?: string }>;

export type ShellMode = "workspace" | "legacy";

// The session answer shellMode accepts: CoreResult<SessionView> is assignable to it.
export type ShellViewer = { ok: true; value: Pick<SessionView, "membership"> } | { ok: false } | undefined;

// "workspace" only for a successful session read whose membership fact is exactly "member"; every other input (no
// session read, any refusal or failure, membership "none", a missing or malformed value) is "legacy". The fact grants
// nothing: core still decides every read.
export function shellMode(viewer: ShellViewer): ShellMode {
  if (!viewer || viewer.ok !== true) return "legacy";
  const value: unknown = viewer.value;
  if (typeof value !== "object" || value === null) return "legacy";
  return (value as { membership?: unknown }).membership === "member" ? "workspace" : "legacy";
}
