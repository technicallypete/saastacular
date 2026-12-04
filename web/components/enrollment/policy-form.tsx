import { PendingSubmit } from "@/components/controls/pending-submit";
import { RadioChoice } from "@/components/controls/radio-choice";
import { D31_CARD, D31_CARD_TITLE, D31_HINT, D31_PILL_PRIMARY } from "@/components/settings/draft-face";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import type { EnrollmentMode, Policy } from "@/lib/enrollment-client";
import { cn } from "@/lib/utils";

// G058 (Plan r3 §1.5–§1.6; selected-design addendum §A.5): the enrollment mode. The owner changes it (core decides:
// organization.manage_policy); everyone else sees it read-only. While the platform operator has not resolved the
// membership history, the open option is disabled with the one generic sentence (no legacy details, no user list).
// G069 S12: the options are a kit RadioGroup inside the kit FieldSet, which keeps the group's name and description.
// OS005 (Plan r5 §3.3): both faces are the panel card (D31_CARD) with the 15px card title, the 12px muted hint and the
// primary pill Save. The kit radio options (RadioChoice), the group's name, the mode sentences, the form, its fields
// and test IDs are unchanged.

export const MODE_LABELS: Readonly<Record<EnrollmentMode, string>> = {
  invite_only: "By invitation only",
  request_access: "People can request access; an administrator decides",
  open: "Open: anyone who signs in can join",
};

export const NOT_READY = "Open signup is unavailable until the platform operator has reviewed membership history";

// The card's place in the enrollment page column: the page's 40px rhythm and the frames' 760px content width.
const CARD = cn(D31_CARD, "mt-10 max-w-[760px]");

export function PolicyForm({ policy, canChange, csrfToken }: { policy: Policy; canChange: boolean; csrfToken: string }) {
  if (!canChange) {
    return (
      <div className={CARD} data-testid="enrollment-policy-readonly">
        <h2 className={D31_CARD_TITLE}>Who can join</h2>
        <p className="m-0 text-[0.9375rem] leading-normal">{`Current mode: ${MODE_LABELS[policy.mode]}.`}</p>
        <p className={D31_HINT}>Only an owner can change it.</p>
      </div>
    );
  }
  return (
    <form method="post" action="/organization/enrollment/action" className={CARD} data-testid="enrollment-policy-form">
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value="policy" />
      <FieldSet aria-describedby={policy.openReady ? undefined : "enrollment-open-hint"} className="gap-2.5">
        <FieldLegend id="enrollment-mode-legend" className={D31_CARD_TITLE}>
          Who can join
        </FieldLegend>
        <RadioGroup name="mode" defaultValue={policy.mode} aria-labelledby="enrollment-mode-legend">
          {(Object.keys(MODE_LABELS) as EnrollmentMode[]).map((mode) => {
            const disabled = mode === "open" && !policy.openReady;
            return (
              <RadioChoice key={mode} value={mode} disabled={disabled} data-testid={`enrollment-mode-${mode}`}>
                {MODE_LABELS[mode]}
              </RadioChoice>
            );
          })}
        </RadioGroup>
        {policy.openReady ? null : (
          <FieldDescription id="enrollment-open-hint" data-testid="enrollment-open-not-ready" className={D31_HINT}>
            {NOT_READY}
          </FieldDescription>
        )}
      </FieldSet>
      <div className="mt-1">
        <PendingSubmit label="Save" pendingLabel="Saving…" data-testid="enrollment-policy-save" className={`${D31_PILL_PRIMARY} max-sm:h-11`} />
      </div>
    </form>
  );
}
