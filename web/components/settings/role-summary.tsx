import { CircleAlert, Info } from "lucide-react";

import { D31_NOTE_BOX, D31_NOTE_TONE } from "./draft-face";

// Plan r5 §3.4 (copied; Organization wording per §4.2): the Workspace General role summary. View data only: the page
// passes the Workspace name from its own successful Group read and the viewer's own role label (already mapped to display
// text), or the bounded none/unavailable states. It derives no authority; the entries the model lists are gated separately.
export type RoleSummaryProps = Readonly<
  | { kind: "selected"; name: string; roleLabel: string | null; canManage: boolean }
  | { kind: "unavailable" }
  // organizationAdmin: a proven Organization owner/admin, the only viewer offered Organization onboarding (absent: not
  // proven).
  | { kind: "none"; organizationAdmin?: boolean }
>;

// The "Viewing as" line on every Settings pane, from the viewer's proven roles only, as display text the page mapped:
// organizationRole from the existing organizationRole fact (a successful Organization self-membership read),
// workspaceRole from the selected Workspace's own selfRole. Each is null when not proven (an unknown Organization read; no
// selected Workspace or no role in it) and is then omitted; a bounded administration capability (canManage) is not a role
// and never appears here. Nothing proven renders nothing.
export function ViewingAs({ organizationRole, workspaceRole }: Readonly<{ organizationRole: string | null; workspaceRole: string | null }>) {
  if (organizationRole === null && workspaceRole === null) return null;
  return (
    <p data-testid="settings-viewing-as" className="m-0 text-sm text-muted-foreground lg:text-right lg:text-xs">
      {"Viewing as "}
      {organizationRole === null ? null : <span data-testid="settings-organization-role">{`Organization ${organizationRole}`}</span>}
      {organizationRole !== null && workspaceRole !== null ? " · " : null}
      {workspaceRole === null ? null : <span data-testid="settings-viewing-workspace-role">{`Workspace ${workspaceRole}`}</span>}
    </p>
  );
}

export function RoleSummary(props: RoleSummaryProps) {
  // Unavailable is the bad-tone note with its icon; none is the info fact line.
  if (props.kind === "unavailable") {
    return (
      <p data-testid="settings-workspace-unavailable" className={`m-0 flex items-start gap-2.5 text-foreground ${D31_NOTE_BOX} ${D31_NOTE_TONE.bad.box}`}>
        <CircleAlert aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${D31_NOTE_TONE.bad.icon}`} />
        <span className="flex-1">This Workspace is not available right now.</span>
      </p>
    );
  }
  if (props.kind === "none") {
    return (
      <p data-testid="settings-workspace-none" className="m-0 flex items-start gap-2.5 text-sm text-foreground">
        <Info aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${D31_NOTE_TONE.info.icon}`} />
        <span className="flex-1">
          {props.organizationAdmin === true
            ? "Choose a Workspace from the Workspace menu to see its settings. Organization onboarding, how people join the Organization, needs no Workspace."
            : "Choose a Workspace from the Workspace menu to see its settings."}
        </span>
      </p>
    );
  }
  return (
    <div data-testid="settings-workspace-summary" className="flex flex-col gap-1">
      <p data-testid="settings-workspace-name" className="m-0 font-sans text-base font-semibold text-foreground [overflow-wrap:anywhere]">
        {props.name}
      </p>
      <p data-testid="settings-workspace-role" className="m-0 text-sm text-muted-foreground">
        {props.roleLabel !== null
          ? `Your role: ${props.roleLabel}`
          : props.canManage
            ? "You can manage members here through Organization administration"
            : "You have no role in this Workspace"}
      </p>
    </div>
  );
}
