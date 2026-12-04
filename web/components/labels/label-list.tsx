import { APP_ACTION_ROW, QUIET_LINK } from "@/components/controls/app-action";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_BADGE, D31_BADGE_TONE, D31_FIELDS, D31_HINT, D31_LIST } from "@/components/settings/draft-face";
import { VISIBILITY_LABELS, type Label, type LabelScope } from "@/lib/labels-client";

import { LabelField, NameInput, VisibilityChoice } from "./label-form";

// G020 (Plan r2 §1.5, D-7): the label definitions of one owner scope. Managers (core decides label.organization.manage or
// label.group.manage) get one row per label with its rename, visibility (Group labels only) and delete forms; a Group
// member gets the read-only list of the definitions core shares with members (target_members). Names render as escaped
// text and carry no colour. Every submission is re-decided by core. Never imports server configuration or the request
// context.
// OS005 L4h (presentation only): hairline list rows (the name over the muted "Visible to" line) replace the kit Table;
// each row keeps its own rename, visibility and delete forms as the 42px field and the shared row action. The member
// view draws the names as neutral badges. Same forms, fields, labels, button names and test IDs.

type ManageProps = { scope: LabelScope; labels: Label[]; action: `/${string}`; csrfToken: string; next?: `/${string}` };

// The shared 32px row action with its 44px hit area.
const ROW_PILL = APP_ACTION_ROW;

function Hidden({ csrfToken, action, labelId }: { csrfToken: string; action: string; labelId: string }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="label_id" value={labelId} />
    </>
  );
}

function More({ next }: { next?: `/${string}` }) {
  return next === undefined ? null : (
    <div>
      <a href={next} data-testid="labels-next" className={`text-sm ${QUIET_LINK}`}>
        More labels
      </a>
    </div>
  );
}

export function LabelList({ scope, labels, action, csrfToken, next }: ManageProps) {
  if (labels.length === 0) {
    return (
      <p className="m-0 text-sm text-muted-foreground" data-testid="label-list">
        No labels yet.
      </p>
    );
  }
  return (
    <>
      <ul className={D31_LIST} data-testid="label-list" aria-label="Labels">
        {labels.map((l) => (
          <li key={l.id} data-testid="label-row" className="flex min-w-0 flex-col gap-3 px-[18px] py-3.5">
            <div className="min-w-0 text-[0.9375rem] leading-[1.35]">
              <span className="block [overflow-wrap:anywhere]" data-testid="label-name">
                {l.name}
              </span>
              <span className={`block ${D31_HINT}`} data-testid="label-visibility">
                {VISIBILITY_LABELS[scope][l.visibility]}
              </span>
            </div>
            <div className={`flex min-w-0 flex-wrap items-end gap-x-4 gap-y-3 ${D31_FIELDS}`}>
              <form method="post" action={action} className="flex min-w-0 flex-wrap items-end gap-2" data-testid="label-rename-form">
                <Hidden csrfToken={csrfToken} action="rename" labelId={l.id} />
                {scope === "group" ? <input type="hidden" name="visibility" value={l.visibility} /> : null}
                <LabelField id={`label-rename-${l.id}`} label={`New name for ${l.name}`} className="w-60 max-w-full">
                  <NameInput id={`label-rename-${l.id}`} defaultValue={l.name} />
                </LabelField>
                <PendingSubmit label="Rename" pendingLabel="Renaming…" size="sm" variant="outline" className={ROW_PILL} />
              </form>
              {scope === "group" ? (
                <form method="post" action={action} className="flex min-w-0 flex-wrap items-end gap-2" data-testid="label-visibility-form">
                  <Hidden csrfToken={csrfToken} action="visibility" labelId={l.id} />
                  <input type="hidden" name="name" value={l.name} />
                  <VisibilityChoice id={`label-visibility-${l.id}`} legend={`Who can see ${l.name}`} current={l.visibility} />
                  <PendingSubmit label="Change visibility" pendingLabel="Changing…" size="sm" variant="outline" className={ROW_PILL} />
                </form>
              ) : null}
              <form method="post" action={action} data-testid="label-delete-form">
                <Hidden csrfToken={csrfToken} action="delete" labelId={l.id} />
                <PendingSubmit
                  label="Delete"
                  pendingLabel="Deleting…"
                  size="sm"
                  variant="outline"
                  aria-label={`Delete ${l.name}`}
                  className={`${ROW_PILL} text-destructive`}
                />
              </form>
            </div>
          </li>
        ))}
      </ul>
      <More next={next} />
    </>
  );
}

// A Group member's view: the names only, no controls.
export function ReadOnlyLabelList({ labels, next }: { labels: Label[]; next?: `/${string}` }) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-testid="labels-read-only">
      {labels.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">No labels of this Group are shared with its members.</p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {labels.map((l) => (
            <li
              key={l.id}
              data-testid="label-row"
              className={`${D31_BADGE} ${D31_BADGE_TONE.draft} h-auto min-h-[22px] max-w-full font-medium whitespace-normal [overflow-wrap:anywhere]`}
            >
              {l.name}
            </li>
          ))}
        </ul>
      )}
      <More next={next} />
    </div>
  );
}
