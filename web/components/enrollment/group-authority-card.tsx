import { StatusMessage } from "@/components/account/status-message";
import { SwitchField } from "@/components/controls/switch-field";
import { D31_CARD, D31_CARD_TITLE, D31_HINT, D31_NOTE } from "@/components/settings/draft-face";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { GROUP_AUTHORITY_PATH, type GroupAuthority } from "@/lib/membership-client";
import { type Nav, withNav } from "@/lib/settings-model";

// The Organization's Workspace-administration setting through the existing core read and the same owner-only form route,
// POST /organization/group-authority/action (the "enabled" field, on or off, with the CSRF token; core decides
// organization.manage_policy and the route answers with the setting page and its status). The route is unchanged. The
// owner gets the shared on/off Switch; an admin, or an owner core does not hint as able to change it, sees the current
// setting read-only. Without a readable setting the card says so and offers no control.
// The card is the standalone Workspace administration screen's own setting (app/organization/group-authority, Settings ›
// Organization › Workspaces › Workspace administration). On its own page it carries the screen's existing ids and test
// ids (group-authority-form, -readonly, -state, -scope) so the page's helpers keep working, and the remaining scope
// sentences follow the control.

// Visible Workspace and Organization wording (Plan §9.2); the canonical payloads, route and meaning are unchanged. The
// card owns all of its copy: the retired inline form (membership/group-authority-form) is not imported.
const TITLE = "Workspace administration by Organization owners and admins";
// The current choice's sentence, shown read-only and as the switch's description.
const LABELS: Readonly<Record<"off" | "on", string>> = {
  off: "Off: each Workspace is administered only by its own owners and admins",
  on: "On: Organization owners and admins may also administer every Workspace",
};
// The shipped scope stays complete (invitations and Business Profile included) and the no-access guarantee is unchanged
// in strength.
const SCOPE =
  "When on, Organization owners and admins can manage any Workspace's members, invitations, details, onboarding and Business Profile without joining it. It never gives access to a Workspace's content or files.";
// The setting's own trust sentence: shown beside the control and part of the fieldset's accessible description.
const TRUST_WARNING =
  "People who administer a Workspace this way can grant access to other people. Turn it on only if you trust every owner and admin with that.";
// The rest of the scope text that the short SCOPE line does not restate (who it applies to, what it never allows,
// turning it off).
const MORE_SCOPE: readonly string[] = [
  "This setting applies to every owner and admin of this Organization alike.",
  "It never gives access to a Workspace's content or files, never makes anyone a Workspace owner and never lets them add themselves to a Workspace or raise their own role.",
  "Turning it off takes effect immediately. Workspace roles that people actually hold are kept.",
];
// The switch's visible name (what On means); its description is the current choice's label.
const SWITCH_LABEL = "Organization owners and admins manage every Workspace";

// The screen's id and test-id stem (the standalone screen's ids).
const ID = "group-authority";

// The settings pane this card belongs to; its form route carries only the validated Workspace hint, at that pane (the
// route's own default).
const PANE = "organization-workspaces";

function MoreScope() {
  return (
    <div id={`${ID}-scope`} className="flex flex-col gap-1.5" data-testid={`${ID}-scope`}>
      {MORE_SCOPE.map((s) => (
        <p key={s} className={D31_NOTE}>
          {s}
        </p>
      ))}
    </div>
  );
}

export function GroupAuthorityCard({ authority, owner, csrfToken, nav }: { authority: GroupAuthority | undefined; owner: boolean; csrfToken: string; nav: Nav }) {
  const ga: Nav = nav.workspace === undefined ? { pane: PANE } : { workspace: nav.workspace, pane: PANE };
  if (authority === undefined) {
    return (
      <section className={D31_CARD} aria-labelledby={`${ID}-card-title`} data-testid={`${ID}-unavailable`}>
        <h2 id={`${ID}-card-title`} className={D31_CARD_TITLE}>
          {TITLE}
        </h2>
        <StatusMessage message="The Workspace administration setting cannot be shown right now." />
      </section>
    );
  }
  const current = authority.overrideEnabled ? "on" : "off";
  if (!(owner && authority.canChange)) {
    return (
      <section className={D31_CARD} aria-labelledby={`${ID}-card-title`} data-testid={`${ID}-readonly`}>
        <h2 id={`${ID}-card-title`} className={D31_CARD_TITLE}>
          {TITLE}
        </h2>
        <p className={D31_NOTE}>{SCOPE}</p>
        <p className="m-0 text-[0.9375rem] leading-normal" data-testid={`${ID}-state`}>
          {`Current setting: ${LABELS[current]}.`}
        </p>
        <p className={D31_NOTE} data-testid={`${ID}-trust`}>
          {TRUST_WARNING}
        </p>
        <p className={D31_HINT}>Only an owner of this Organization can change it.</p>
        <MoreScope />
      </section>
    );
  }
  // The owner's control is the shared on/off Switch, its own native POST form to the same owner-only route with the
  // same CSRF field. The switch posts exactly one `enabled` field asking for the other state (switch-field-model.ts), so
  // On and Off both persist with script off; the route's 303 redraws the page with core's state and the closed status
  // banner. This switch changes who may administer every Workspace, so it does not settle in place: with script the same
  // native submission runs (pending and duplicate-press blocking only) and the route's own document response settles it.
  // The screen never shows a state core has not returned.
  return (
    <section className={D31_CARD} data-testid={`${ID}-card`}>
      <FieldSet aria-describedby={`${ID}-short-scope ${ID}-trust ${ID}-scope`} className="gap-2.5">
        <FieldLegend id={`${ID}-legend`} className={D31_CARD_TITLE}>
          {TITLE}
        </FieldLegend>
        <p id={`${ID}-short-scope`} className={D31_NOTE}>
          {SCOPE}
        </p>
        <SwitchField
          checked={current === "on"}
          label={SWITCH_LABEL}
          description={LABELS[current]}
          action={withNav(`${GROUP_AUTHORITY_PATH}/action`, ga, PANE) as `/${string}`}
          hidden={{ csrf_token: csrfToken }}
          testId={`${ID}-form`}
        />
        <p id={`${ID}-trust`} className="m-0 text-[0.8125rem] leading-normal font-medium text-foreground" data-testid={`${ID}-trust`}>
          {TRUST_WARNING}
        </p>
      </FieldSet>
      <p className={D31_HINT}>Owner only.</p>
      <MoreScope />
    </section>
  );
}
