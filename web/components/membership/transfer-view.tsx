import { ChevronLeft, Info } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { ButtonLink } from "@/components/controls/button-link";
import type { OnboardingRequest } from "@/components/onboarding/onboarding-frame";
import { Section } from "@/components/vestive/layout";
import { TextLink } from "@/components/vestive/typography";
import { isId, listMembers, OWNER_CANDIDATE_CURSOR, OWNER_CANDIDATE_PAGE, ROLE_LABELS, ROLES, selfMembership, type Member, type MemberScope } from "@/lib/membership-client";

import { FIELD_LABEL, VIEW, VIEW_ACTIONS, VIEW_BACK, VIEW_CARD_TOP, VIEW_INSET, VIEW_PILL, VIEW_SUBTITLE, VIEW_TITLE } from "./field-styles";
import { memberName } from "./member-table";
import { asOnboardingError } from "./members-view";
import { ConfirmSubmit } from "./row-menu";

// G115 (Draft 3 M-Transfer, desktop and phone): the dedicated Transfer ownership view of one scope. It reads only what the
// members page already reads for an owner (the caller's own membership, then one bounded page of core's owner candidates
// with its owners_after cursor); core decides the POST. The form is the unchanged native "transfer" action of the
// scope's members action route (recipient user_id and former_role; no script needed): every candidate on the page is a
// radio choice, core's ineligible members shown disabled with the reason. Draft 3.1: the drawn "Leave after the
// transfer" checkbox (leave_after=1, read as former_role none) and, only while staying, a compact "Stay as" choice of the
// scope's two ordinary roles (Admin, the preexisting default, checked), with a summary of the outcome above the actions.
// Core receives the same former_role as before. The last-owner rule is the frame's info note.
// Back and Cancel return to the scoped members page; the action answers there as before.
// OS005 L4 (Plan r5 §5.1 Transfer, §5.2): the lane frame takes only its children, so the page composes { ...r, frame }
// with the shared task-level page bar (PageHeader: "Transfer ownership", Back to Members) above this view, as the lane
// members pages do. The view keeps the source's frame-without-Workspace-mode presentation (Draft 3 top padding and inset).

type Ready = Extract<OnboardingRequest, { ready: true }>;

type TransferViewProps = {
  r: Ready;
  scope: MemberScope;
  // The scoped members page (Settings hint carried) and its action route.
  membersHref: `/${string}`;
  action: `/${string}`;
  // This view's own path, for candidate paging.
  path: `/${string}`;
  scopeName: string;
  // G115 AC5 MB (Codex ruling): the Back label names the members list as that list titles itself; defaults to
  // "Members of <scopeName>".
  backLabel?: string;
  search: Record<string, string | string[] | undefined>;
  // G060 (as on the members page): true when the page's Group read says the caller holds no Group role (an override is
  // never a self membership), so no own-membership read is issued and no ownership control is drawn.
  nonMember?: boolean;
};

// Draft 3's top padding (the frame has no page level of its own; the page bar sits above).
const TOP = "pt-[1.1875rem] lg:pt-9";
const LIST = "m-0 grid overflow-hidden rounded-2xl border border-solid border-border bg-panel p-0";
const ROW = "flex min-w-0 items-center gap-3 border-0 border-b border-solid border-border px-[1.125rem] py-3.5 last:border-b-0";
// Raised above CHOICE's hit area (a later positioned ::after), so the radio itself stays the element a press lands on.
const RADIO = "relative z-[1] size-[1.125rem] shrink-0 accent-primary";
// G121 AC3/R15: the 36px bordered choice keeps a 44px-tall hit area, 5px above and below its padding box only (the
// radio inside it carries no area); a wrapped choice sits 10px below the previous one (STAY_ROW), so the areas never meet.
const CHOICE = "relative after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-[''] inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-solid border-border px-3 font-sans text-[0.875rem] has-[:checked]:border-primary";
const CHECK = "size-[1.125rem] shrink-0 accent-primary";
// The drawn "Leave after the transfer" checkbox drives what shows without script: the staying role choice and its summary
// hide while it is checked, the leave summary shows. Tailwind needs literal class strings (and no underscores in an
// arbitrary selector), so the two staying choices use the fixed ids transfer-stay-admin and transfer-stay-member.
const WHEN_LEAVING_HIDDEN = "group-has-[#transfer-leave:checked]/transfer:hidden";
const WHEN_LEAVING_SHOWN = "hidden group-has-[#transfer-leave:checked]/transfer:inline";
const STAY_CHOSEN = {
  admin: "hidden group-has-[#transfer-stay-admin:checked]/transfer:inline",
  member: "hidden group-has-[#transfer-stay-member:checked]/transfer:inline",
} as const;

function page(search: TransferViewProps["search"]): string | undefined {
  const v = search[OWNER_CANDIDATE_CURSOR];
  return typeof v === "string" && isId(v) ? v : undefined;
}

export async function transferView({ r, scope, membersHref, action, path, scopeName, backLabel, search, nonMember = false }: TransferViewProps): Promise<ReactNode> {
  const title = `Transfer ownership of ${scopeName}`;
  const membersLabel = backLabel ?? `Members of ${scopeName}`;
  const frame = (body: ReactNode) =>
    r.frame(
      <Section id="transfer" aria-labelledby="transfer-title" className="border-b-0" containerClassName={TOP}>
        <div className={`${VIEW} ${VIEW_INSET}`} data-testid="transfer-view">
          <Link href={membersHref} className={VIEW_BACK} data-testid="transfer-back">
            <ChevronLeft aria-hidden="true" className="size-4" />
            {membersLabel}
          </Link>
          <h1 id="transfer-title" className={VIEW_TITLE}>
            {title}
          </h1>
          {body}
        </div>
      </Section>,
    );
  const self = nonMember ? undefined : await selfMembership(r.lookup(), r.credential, r.origin, scope);
  if (self !== undefined && !self.ok) return r.refused(asOnboardingError(self.error));
  // Ownership actions are own-only in core: only an actual owner reads the candidates or sees the form.
  if (self === undefined || self.value.role !== ROLES[scope.kind].owner) {
    return frame(
      <p className={`mt-4 ${VIEW_SUBTITLE} text-[0.9375rem]`} data-testid="transfer-not-owner">
        Only an owner of {scopeName} can transfer its ownership. <TextLink href={membersHref}>{membersLabel}</TextLink>
      </p>,
    );
  }
  const after = page(search);
  const owners = await listMembers(r.lookup(), r.credential, r.origin, scope, { ownerCandidates: true, limit: OWNER_CANDIDATE_PAGE, after });
  if (!owners.ok) {
    return frame(
      <p role="status" className={`mt-4 ${VIEW_SUBTITLE} text-[0.9375rem]`} data-testid="transfer-unavailable">
        The owner candidates cannot be shown right now.
      </p>,
    );
  }
  const listed: Member[] = owners.value.members.filter((m) => !m.self);
  const eligible = listed.filter((m) => m.canTransfer);
  const next = isId(owners.value.next) ? (`${path}${path.includes("?") ? "&" : "?"}${OWNER_CANDIDATE_CURSOR}=${owners.value.next}` as `/${string}`) : undefined;
  const pages =
    next === undefined && after === undefined ? null : (
      <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 font-sans text-sm" data-testid="transfer-pages">
        {after === undefined ? null : <TextLink href={path}>First eligible admins</TextLink>}
        {next === undefined ? null : <TextLink href={next}>More eligible admins</TextLink>}
      </div>
    );
  const kind = scope.kind;
  // The scope's two ordinary roles; the preexisting default (Admin) stays checked.
  const stayRoles = [
    { key: "admin", role: ROLES[kind].admin },
    { key: "member", role: ROLES[kind].member },
  ] as const;
  const stayDefault = ROLES[kind].admin;
  return frame(
    <>
      <p className={`mt-[1.125rem] ${VIEW_SUBTITLE}`} data-testid="transfer-subtitle">
        Only an admin can become an owner.
        {kind === "organization" ? null : " Workspace ownership can be transferred only to a Workspace admin who is also an owner or admin of the Agency."}
      </p>
      <form method="post" action={action} aria-labelledby="transfer-title" className="group/transfer max-w-[40rem]" data-testid="transfer-form">
        <input type="hidden" name="csrf_token" value={r.csrfToken} />
        <input type="hidden" name="action" value="transfer" />
        <fieldset className={`${VIEW_CARD_TOP} m-0 min-w-0 border-0 p-0`}>
          <legend className="sr-only">New owner</legend>
          {listed.length === 0 ? (
            <p className="m-0 rounded-2xl border border-solid border-border bg-panel p-[1.125rem] font-sans text-[0.9375rem]" data-testid="transfer-none">
              {after === undefined && next === undefined ? "No member can receive ownership right now. Only an admin can become an owner." : "No admin on this page can receive ownership."}
            </p>
          ) : (
            <ul className={LIST} data-testid="transfer-candidates">
              {listed.map((m, i) => {
                const id = `transfer-recipient-${i}`;
                return (
                  <li key={m.userId} className={ROW}>
                    <input
                      type="radio"
                      id={id}
                      name="user_id"
                      value={m.userId}
                      required
                      disabled={!m.canTransfer}
                      defaultChecked={m.userId === eligible[0]?.userId}
                      aria-describedby={`${id}-role`}
                      className={RADIO}
                    />
                    <label htmlFor={id} className={`grid min-w-0 gap-0.5 ${m.canTransfer ? "cursor-pointer" : "opacity-70"}`}>
                      <span className="truncate font-sans text-[0.9375rem]">{memberName(m)}</span>
                      <span id={`${id}-role`} className="font-sans text-[0.8125rem] text-muted-foreground">
                        {ROLE_LABELS[m.role]}
                        {m.canTransfer ? "" : " · not eligible"}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
        {pages}
        <label className="mt-4 inline-flex cursor-pointer items-center gap-2.5 font-sans text-[0.9375rem]" data-testid="transfer-leave">
          <input type="checkbox" id="transfer-leave" name="leave_after" value="1" className={CHECK} />
          Leave after the transfer
        </label>
        <fieldset className={`mt-3 m-0 min-w-0 border-0 p-0 ${WHEN_LEAVING_HIDDEN}`} data-testid="transfer-former">
          <legend className={FIELD_LABEL}>Stay as</legend>
          <div className="flex flex-wrap gap-x-2 gap-y-2.5">
            {stayRoles.map(({ key, role }) => (
              <label key={key} className={CHOICE}>
                <input type="radio" id={`transfer-stay-${key}`} name="former_role" value={role} defaultChecked={role === stayDefault} className={RADIO} />
                {ROLE_LABELS[role]}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="mt-4 mb-0 font-sans text-[0.9375rem] leading-normal" aria-live="polite" data-testid="transfer-summary">
          {eligible.length === 0 ? null : <>The selected admin becomes an owner of {scopeName}. </>}
          <span className={WHEN_LEAVING_SHOWN} data-testid="transfer-summary-leave">
            You leave {scopeName} after the transfer.
          </span>
          <span className={WHEN_LEAVING_HIDDEN} data-testid="transfer-summary-stay">
            You stay as{" "}
            {stayRoles.map(({ key, role }) => (
              <span key={key} className={STAY_CHOSEN[key]}>
                {ROLE_LABELS[role]}
              </span>
            ))}
            .
          </span>
        </p>
        <div role="note" className="mt-4 flex gap-2.5 rounded-2xl border border-solid border-primary/50 bg-panel px-[1.125rem] py-3.5 font-sans text-[0.9375rem] leading-normal" data-testid="transfer-last-owner">
          <Info aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
          <p className="m-0">If you&rsquo;re the last owner, you can&rsquo;t remove or demote yourself until someone else is an owner.</p>
        </div>
        <div className={VIEW_ACTIONS}>
          {eligible.length === 0 ? (
            <span className="font-sans text-sm text-muted-foreground" data-testid="transfer-disabled-reason">
              No admin here can receive ownership.
            </span>
          ) : (
            // G121 R34 (AC7): with script the action asks first in a TaskSheet confirm and then submits this same form; this
            // page stays the native confirmation without script. G121 R56: one label at every width (no phone shortLabel).
            <ConfirmSubmit
              face="primary"
              label="Transfer ownership"
              pendingLabel="Transferring…"
              title={`Transfer ownership of ${scopeName}?`}
              description={`The selected admin becomes an owner of ${scopeName}. Check the Leave and Stay as choices before you continue.`}
              confirmLabel="Transfer ownership"
              testId="transfer-confirm"
              className={VIEW_PILL}
            />
          )}
          <ButtonLink href={membersHref} variant="outline" className={VIEW_PILL} data-testid="transfer-cancel">
            Cancel
          </ButtonLink>
        </div>
      </form>
    </>,
  );
}
