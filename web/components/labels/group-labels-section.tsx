import { StatusMessage } from "@/components/account/status-message";
import { APP_ACTION_ROW, QUIET_LINK } from "@/components/controls/app-action";
import { FormSelect } from "@/components/controls/form-select";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_BADGE, D31_BADGE_TONE, D31_CARD, D31_CARD_TITLE, D31_FIELDS, D31_NOTE, D31_PILL_PRIMARY } from "@/components/settings/draft-face";
import { ORGANIZATION_LABELS_PATH, type GroupLabel, type Label } from "@/lib/labels-client";

import { LabelField } from "./label-form";

// G020 (Plan r2 §1.5, D-7): the Labels section of a Group page, for Organization owners and admins only. The page
// renders it only when core answers the Group's assignments (listGroupLabels ok); for anyone else there is no section,
// no heading and no hidden markup. Chips are text-only neutral badges (no colour); the assign form offers the
// Organization's definitions not yet assigned (the kit Select through FormSelect, G069 r3, the first offered by
// default); each chip has its own remove form. Core decides every read and write. Never imports server configuration
// or the request context.
// OS005 L4h (presentation only): a panel card with its 15px title and muted note, neutral name badges with the shared
// row action (destructive text) for Remove, and the one primary "Assign label" command. Same forms, fields, copy and
// test IDs.

type Props = {
  groupId: string;
  labels: GroupLabel[];
  // The Organization's definitions not yet assigned to this Group; undefined when they cannot be listed right now.
  unassigned: Label[] | undefined;
  csrfToken: string;
  // A fixed message chosen by the page from GROUP_LABEL_STATUS, or undefined.
  notice: string | undefined;
};

function Hidden({ csrfToken, action, labelId }: { csrfToken: string; action: string; labelId?: string }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value={action} />
      {labelId === undefined ? null : <input type="hidden" name="label_id" value={labelId} />}
    </>
  );
}

export function GroupLabelsSection({ groupId, labels, unassigned, csrfToken, notice }: Props) {
  const action: `/${string}` = `/groups/${groupId}/labels/action`;
  return (
    <section className={`mt-12 ${D31_CARD}`} aria-labelledby="group-labels-title" data-testid="group-labels">
      <h2 id="group-labels-title" className={D31_CARD_TITLE}>
        Labels
      </h2>
      <p className={D31_NOTE}>Organization labels are visible to Organization owners and admins only, never to this Group&apos;s members.</p>
      {notice === undefined ? null : (
        <div data-testid="labels-status">
          <StatusMessage message={notice} />
        </div>
      )}
      {labels.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground" data-testid="group-labels-empty">
          No labels are assigned to this Group.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
          {labels.map((l) => (
            <li key={l.labelId} className="flex max-w-full flex-wrap items-center gap-2">
              <span
                data-testid="group-label"
                className={`${D31_BADGE} ${D31_BADGE_TONE.draft} h-auto min-h-[22px] max-w-full font-medium whitespace-normal [overflow-wrap:anywhere]`}
              >
                {l.name}
              </span>
              <form method="post" action={action}>
                <Hidden csrfToken={csrfToken} action="unassign" labelId={l.labelId} />
                <PendingSubmit
                  label="Remove"
                  pendingLabel="Removing…"
                  size="sm"
                  variant="outline"
                  className={`${APP_ACTION_ROW} text-destructive`}
                  aria-label={`Remove the label ${l.name}`}
                />
              </form>
            </li>
          ))}
        </ul>
      )}
      {unassigned === undefined ? (
        <StatusMessage message="The labels of this workspace cannot be listed right now." tone="bad" />
      ) : unassigned.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">
          Every label of this workspace is already assigned to this Group, or there are none yet.{" "}
          <a href={ORGANIZATION_LABELS_PATH} className={QUIET_LINK}>
            Workspace labels
          </a>
        </p>
      ) : (
        <form method="post" action={action} className={`flex max-w-xl min-w-0 flex-col items-start gap-3 ${D31_FIELDS}`} data-testid="group-label-assign-form">
          <Hidden csrfToken={csrfToken} action="assign" />
          <LabelField id="group-label-assign" label="Label to assign" className="w-full">
            <FormSelect id="group-label-assign" name="label_id" required options={unassigned.map((l) => ({ value: l.id, label: l.name }))} />
          </LabelField>
          <PendingSubmit label="Assign label" pendingLabel="Assigning…" className={D31_PILL_PRIMARY} />
        </form>
      )}
    </section>
  );
}
