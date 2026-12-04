import { D31_CARD, D31_HINT, D31_KV, D31_LINK } from "@/components/settings/draft-face";

import { IDENTITY_NO_LABEL, identityLabelNote, type IdentityCard } from "./identity-card-model";

// OS005 L4k (Plan r5 §3.4, profile row; the Draft 3.1 A-Profile / A-Profile-Phone identity card): the identity card above
// the Groups section, copied from the Beginify source without its personnel-summary slot (no Agency row, no inactive
// banner), drawn only from the model (identity-card-model.ts), i.e. from the page's existing profile and card answers.
// Rows: "In <Workspace>" with the subject's descriptive label for the selected Workspace, the fixed label note, and
// "Edit label" when core marks the card editable for this viewer: a plain in-page link to the existing label field of
// that Workspace's card below (native navigation, keyboard and no-script; the one existing form is the only write path).
export function ProfileIdentityCard({ card }: { card: IdentityCard }) {
  return (
    <section aria-label="Identity" data-testid="profile-identity-card" data-group-id={card.groupId} className={D31_CARD}>
      <dl className={`${D31_KV} min-w-0 [&>div]:contents`}>
        <div data-testid="profile-identity-workspace">
          <dt className="text-muted-foreground [overflow-wrap:anywhere]">In {card.workspaceName}</dt>
          <dd className="m-0 [overflow-wrap:anywhere]" data-testid="profile-identity-label">
            {card.label === null ? IDENTITY_NO_LABEL : `“${card.label}”`}
          </dd>
        </div>
      </dl>
      <p className={D31_HINT} data-testid="profile-identity-note">
        {identityLabelNote(card.subjectName)}
      </p>
      {card.canEdit ? (
        <p className="m-0 text-sm">
          <a href={`#group-label-${card.groupId}`} className={D31_LINK} data-testid="profile-identity-edit">
            Edit label
          </a>
        </p>
      ) : null}
    </section>
  );
}
