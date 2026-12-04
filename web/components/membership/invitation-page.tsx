"use client";

import { Check, ChevronLeft, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { ButtonLink } from "@/components/controls/button-link";
import { Button } from "@/components/ui/button";

import { expiresDisplay, maskedParts, type InviteScope } from "./invitation-submit";
import { canShare, createdNotice, SHARE_REASON_ID, useInviteSubmission, type Created } from "./invitation-submit-form";
import { FIELD_LABEL_GRID, FIELD_PLAIN, FIELD_STACK, VIEW, VIEW_ACTIONS as ACTIONS, VIEW_BACK, VIEW_CARD as CARD, VIEW_CARD_TOP as CARD_TOP, VIEW_INSET, VIEW_PILL as PILL, VIEW_PILL_OUTLINE as PILL_OUTLINE, VIEW_SUBTITLE as SUBTITLE, VIEW_TITLE as TITLE } from "./field-styles";
import { setInvitationBarTitle } from "./invitation-bar-title";
import { returnToPending } from "./members-arrival";

// G115 E08 (Codex CORRECTION LOOP; Draft 3 Organization Invite and Created frames, desktop and phone): the dedicated
// Invite view and, after a scripted submission, the dedicated Created view, each with its own header and actions in the
// signed-in shell. Without script this is the unchanged native POST form to the members action route, answered by the
// direct no-store "Invitation created" page. With script the submission, its single request and every exit rule are
// useInviteSubmission's (invitation-submit-form.tsx, unchanged): the one-time link lives in that state only, shown masked
// on one line, copied or shared only by the person's own gesture, and dropped on Done, on leaving and on history
// restoration. The Created view never changes the URL: it replaces the Invite view at the Invite route, so no issuer
// URL, history entry or storage ever holds the link. Back, Cancel, Done and "Check pending invitations" return to the
// scoped members page (membersHref, its Settings hint included); Done and the recovery hand the pending-invitation focus
// (and Done's status sentence) to that page through members-arrival.tsx. Only real facts are shown: the recipient the
// issuer entered, the scope, the role chosen, core's expiry instant (in the workspace timezone and UTC) and the pending
// status. G120 (Plan r5 §5.2): a Group view may also carry the Workspace address section (its own form, the same
// submission); an address invitation's Created view says "the person you invited" and never shows the address.

type Props = {
  action: `/${string}`;
  scope: InviteScope;
  membersHref: `/${string}`;
  // "Members of <scope>": the desktop Back link's text (the phone Back is the shell's dedicated bar).
  backLabel: string;
  // The scope as the sentences name it: the Organization's label or, unnamed, "this organization" in the Workspace shell
  // ("this workspace" in the legacy frame) for the Organization; the Workspace's name for a Group.
  scopeName: string;
  // The workspace timezone (G110), or null when it could not be read: expiry is then shown in UTC only.
  timeZone: string | null;
  // role value -> label (the form's own role options).
  roleLabels: Record<string, string>;
  // Group scope: candidate user id -> display name (Phase 2).
  recipients?: Record<string, string>;
  // The Invite view's title and subtitle (Draft 3 M-WS-Invite: "Invite to <Workspace>"); the Organization defaults.
  title?: string;
  subtitle?: string;
  // The server-rendered fields (hidden CSRF and action fields, address, role, expiry, hint). G120: absent when the Group
  // view offers no Organization-member picker form (no picker authority, or no listed candidate: see note).
  children?: React.ReactNode;
  // G120: what the Group view shows in place of the picker form when it has candidates to offer but cannot (the
  // unavailable notice or the no-candidates callout), beside the address section.
  note?: React.ReactNode;
  // G120 (Plan r5 §5.2): the server-rendered fields of the Workspace address section (address-invitation-form.tsx), shown
  // as its own form under the picker when core's can_invite_by_address hint allows it. The same submission state machine
  // serves both forms, so either one's Created view replaces this view in place.
  address?: React.ReactNode;
  // G121 MR 2 (Spec AC6; DESIGN R27): true when the host's own request rendered the Workspace frame (r.mode, no extra
  // read). There the host's Section is the shared 720px column, so the view starts at the shell gutter without the Draft 3
  // desktop inset (VIEW_INSET); the legacy frame keeps the inset.
  workspace?: boolean;
};

// Draft 3 measurements (owner ruling 2026-11-23: Draft 3 governs every visual here; the brand kit keeps motion only): the
// Invite card column 680px and the Created column 720px on desktop; the shared view classes are field-styles.ts VIEW_*.
// The phone header bar (40px round Back and the 15px/600 title) is the shell's trusted "dedicated" variant
// (workspace-shell.tsx, below lg), passed by the host page; this view draws only the desktop Back link, from lg up,
// so exactly one Back shows at each width.
const CREATED_TITLE = "Invitation created";

// The view swap removes the focused submit button, so the arriving Created or Unknown view moves focus to its own title
// (script-only focus target; no visible outline on the heading itself).
function useArrivalFocus() {
  const ref = React.useRef<HTMLHeadingElement | null>(null);
  React.useEffect(() => ref.current?.focus(), []);
  return ref;
}

function ArrivalHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h1 id={id} ref={useArrivalFocus()} tabIndex={-1} className={`outline-none ${TITLE}`}>
      {children}
    </h1>
  );
}

export function InvitationPage({ action, scope, membersHref, backLabel, scopeName, timeZone, roleLabels, recipients, title = "Invite a member", subtitle, children, note, address, workspace = false }: Props) {
  const router = useRouter();
  const viewClass = workspace ? VIEW : `${VIEW} ${VIEW_INSET}`;
  // G121 MR 2 (Spec AC6; DESIGN R27): in the Workspace frame the page-level cards fill the shared 720px column (704px at a
  // 768px tablet); the legacy frame keeps Draft 3's 680px Invite / 720px Created card caps.
  const inviteCap = workspace ? "" : "max-w-[42.5rem]";
  const { view, setView, copy, revealed, setRevealed, manual, onSubmit, copyLink, shareLink, reset, status } = useInviteSubmission({ action, scope, recipients, roleLabels });
  const [leaving, setLeaving] = React.useState(false);
  // G120: which of the view's forms made the current submission, so its pending label and any refusal show at that form.
  const [source, setSource] = React.useState<"picker" | "address">("picker");
  function submitFrom(which: "picker" | "address") {
    return (e: React.FormEvent<HTMLFormElement>) => {
      if (view.kind === "pending") {
        e.preventDefault(); // one mutation at a time: the other form's submission is still deciding
        return;
      }
      setSource(which);
      void onSubmit(e);
    };
  }
  // A history restoration of this page shows the fresh Invite view again, never the empty leaving state.
  React.useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) setLeaving(false);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  // Draft 3: the phone bar names the view in place (a fixed title only; nothing of the result crosses).
  const created = view.kind === "created" && !leaving;
  React.useEffect(() => {
    setInvitationBarTitle(created ? CREATED_TITLE : null);
  }, [created]);
  React.useEffect(() => () => setInvitationBarTitle(null), []);

  // Leaves for the members page: the result (and its link) is dropped from state first, then the members page focuses
  // its pending invitations (with Done's sentence when given).
  function leave(notice?: string) {
    reset();
    setView({ kind: "form" });
    setLeaving(true);
    returnToPending(notice);
    router.push(membersHref);
  }

  if (leaving) return <div className={viewClass} aria-busy="true" />;

  if (view.kind === "created") return <CreatedView viewClass={viewClass} cardCap={workspace ? "" : "max-w-[45rem]"} created={view} scope={scope} scopeName={scopeName} timeZone={timeZone} copy={copy} revealed={revealed} setRevealed={setRevealed} manual={manual} status={status} copyLink={copyLink} shareLink={shareLink} done={() => leave(createdNotice(view))} />;

  if (view.kind === "unknown") {
    return (
      <section aria-labelledby="invite-unknown-title" className={viewClass} data-testid="invitation-unknown">
        <ArrivalHeading id="invite-unknown-title">
          Outcome unknown
        </ArrivalHeading>
        <div className={`${CARD_TOP} ${inviteCap} ${CARD}`}>
          <p role="alert" className="m-0 font-sans text-sm leading-normal">
            The invitation may have been created. Check the pending invitations before inviting again; if it is there and you do not have its link, revoke it and create a new one.
          </p>
        </div>
        <div className={ACTIONS}>
          <Button type="button" className={PILL} onClick={() => leave()}>
            Check pending invitations
          </Button>
        </div>
      </section>
    );
  }

  const pending = view.kind === "pending";
  // G120: each form shows its own pending label and refusal; while one submission decides, both submits are aria-disabled.
  const pendingAt = (which: "picker" | "address") => pending && source === which;
  const refusalAt = (which: "picker" | "address") =>
    view.kind === "form" && view.refusal !== undefined && source === which ? (
      <p role="alert" className="m-0 font-sans text-sm text-destructive" data-testid="invitation-refused">
        {view.refusal}
      </p>
    ) : null;
  const picker = children !== undefined;
  return (
    <div className={viewClass} data-testid="invite-view">
      <Link
        href={membersHref}
        className={VIEW_BACK}
        data-testid="invite-back"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        {backLabel}
      </Link>
      <h1 id="invite-title" className={TITLE}>
        {title}
      </h1>
      <p className={`mt-1.5 ${SUBTITLE}`} data-testid="invite-subtitle">
        {subtitle ?? `Send a one-time link that lets this person join ${scopeName}.`}
      </p>
      {picker ? (
        <form method="post" action={action} aria-labelledby="invite-title" onSubmit={submitFrom("picker")} data-testid="invitation-form">
          <div className={`${CARD_TOP} grid ${inviteCap} gap-4 ${CARD}`}>
            {children}
            {refusalAt("picker")}
          </div>
          <div className={ACTIONS}>
            <Button type="submit" className={PILL} aria-disabled={pending || undefined} data-pending={pendingAt("picker") || undefined}>
              {pendingAt("picker") ? "Creating…" : "Create invitation"}
            </Button>
            <ButtonLink href={membersHref} variant="outline" className={PILL_OUTLINE} data-testid="invite-cancel">
              Cancel
            </ButtonLink>
            <span role="status" className="sr-only">
              {pendingAt("picker") ? "Creating…" : ""}
            </span>
          </div>
        </form>
      ) : note === undefined ? null : (
        <div className={`${CARD_TOP} ${inviteCap}`}>{note}</div>
      )}
      {address === undefined ? null : (
        // G120 (Plan r5 §5.2): the Workspace address section, its own labelled form after the picker (or alone). The same
        // native POST to the members action route without script; with script the shared submission's Created view
        // replaces this whole view in place. Cancel shows here only when the picker form (which carries it) is absent.
        <section aria-labelledby="invite-address-title" className={picker || note !== undefined ? "mt-10" : CARD_TOP} data-testid="invite-address-section">
          <h2 id="invite-address-title" className="m-0 font-sans text-base font-semibold normal-case tracking-normal sm:text-lg">
            Invite by email address
          </h2>
          <p className={`mt-1.5 ${SUBTITLE}`} data-testid="invite-address-subtitle">
            No email is sent. You copy the one-time link and send it to them yourself.
          </p>
          <form method="post" action={action} aria-labelledby="invite-address-title" onSubmit={submitFrom("address")} data-testid="invitation-address-form">
            <div className={`${CARD_TOP} grid ${inviteCap} gap-4 ${CARD}`}>
              {address}
              {refusalAt("address")}
            </div>
            <div className={ACTIONS}>
              <Button type="submit" className={PILL} aria-disabled={pending || undefined} data-pending={pendingAt("address") || undefined}>
                {pendingAt("address") ? "Creating…" : "Create invitation"}
              </Button>
              {picker ? null : (
                <ButtonLink href={membersHref} variant="outline" className={PILL_OUTLINE} data-testid="invite-cancel">
                  Cancel
                </ButtonLink>
              )}
              <span role="status" className="sr-only">
                {pendingAt("address") ? "Creating…" : ""}
              </span>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}

type CreatedProps = {
  // The view's column class (InvitationPage's viewClass: VIEW, with VIEW_INSET in the legacy frame only).
  viewClass: string;
  // The Created cards' width cap: Draft 3's 720px in the legacy frame, none in the Workspace frame (the 720px column).
  cardCap: string;
  created: Created;
  scope: InviteScope;
  scopeName: string;
  timeZone: string | null;
  copy: "idle" | "copied" | "failed";
  revealed: boolean;
  setRevealed: (v: boolean) => void;
  manual: React.RefObject<HTMLInputElement | null>;
  status: string;
  copyLink: (link: string) => Promise<void>;
  shareLink: (link: string) => Promise<void>;
  done: () => void;
};

function CreatedView({ viewClass, cardCap, created, scope, scopeName, timeZone, copy, revealed, setRevealed, manual, status, copyLink, shareLink, done }: CreatedProps) {
  const shareable = canShare(created.link);
  const [head, mask] = maskedParts(created.link);
  const recipient = created.recipient === "" ? "the person you invited" : created.recipient;
  return (
    <section aria-labelledby="invite-created-title" className={viewClass} data-testid="invitation-created">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-green/15 text-green" data-testid="invitation-created-mark">
          <Check className="size-5" />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <ArrivalHeading id="invite-created-title">{CREATED_TITLE}</ArrivalHeading>
          <p className={`${SUBTITLE} [overflow-wrap:anywhere]`} data-testid="invitation-created-for">
            For {recipient} · {scopeName}
          </p>
        </div>
      </div>
      <div className={`${CARD_TOP} grid ${cardCap} gap-3.5 ${CARD}`}>
        <p className={`m-0 ${FIELD_LABEL_GRID}`} id="invitation-link-label">
          Invitation link
        </p>
        <div className="grid min-w-0 gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <p
            aria-labelledby="invitation-link-label"
            className={`m-0 flex flex-1 items-center overflow-hidden whitespace-nowrap ${FIELD_PLAIN}`}
            data-testid="invitation-link-masked"
          >
            <span className="min-w-0 truncate">{head}</span>
            <span className="shrink-0">{mask}</span>
          </p>
          <Button type="button" variant={copy === "copied" ? "outline" : "default"} className={`shrink-0 ${PILL}`} onClick={() => void copyLink(created.link)}>
            {copy === "copied" ? (
              <>
                <Check aria-hidden="true" />
                Copied
              </>
            ) : (
              "Copy link"
            )}
          </Button>
          {copy === "failed" && !revealed ? (
            <Button type="button" variant="outline" className={`shrink-0 ${PILL}`} onClick={() => setRevealed(true)}>
              Show link
            </Button>
          ) : null}
        </div>
        {revealed ? (
          <div className={FIELD_STACK}>
            <label htmlFor="invitation-link-manual" className={FIELD_LABEL_GRID}>
              Invitation link (select and copy it)
            </label>
            <input
              ref={manual}
              id="invitation-link-manual"
              readOnly
              value={created.link}
              autoComplete="off"
              spellCheck={false}
              className={FIELD_PLAIN}
              data-testid="invitation-link-manual"
            />
          </div>
        ) : null}
        {/* Empty, the live region stays in the tree (announcing later text) but takes no row, so the card's gaps match
            Draft 3; with text it shows under the link. */}
        <p role="status" className="m-0 font-sans text-sm empty:sr-only" data-testid="invitation-copy-status">
          {status}
        </p>
        </div>
        <div role="note" className="flex gap-3 rounded-xl border border-solid border-gold/60 p-3.5 font-sans text-sm leading-normal" data-testid="invitation-once-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-gold" />
          <p className="m-0">
            <strong className="font-semibold">Shown only once.</strong> Copy it now and send it to the person you invited. If you lose it before sending, revoke this invitation and create a new one.
          </p>
        </div>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 font-sans text-sm" data-testid="invitation-created-facts">
          {created.role === "" ? null : (
            <>
              <dt className="text-muted-foreground">Role</dt>
              <dd className="m-0">{created.role}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Expires</dt>
          <dd className="m-0">
            <time dateTime={created.expiresAt} data-testid="invitation-created-expires">
              {expiresDisplay(created.expiresAt, timeZone)}
            </time>
          </dd>
          <dt className="text-muted-foreground">Status</dt>
          <dd className="m-0">Pending until they accept</dd>
        </dl>
      </div>
      <section aria-labelledby="invite-next-title" className={`mt-4 grid ${cardCap} gap-2.5 sm:gap-3 ${CARD}`} data-testid="invitation-next">
        <h2 id="invite-next-title" className="m-0 font-sans text-base font-semibold normal-case tracking-normal">
          What happens next
        </h2>
        <p className="m-0 font-sans text-sm leading-normal [overflow-wrap:anywhere]">
          {scope === "group" && created.byAddress === true ? (
            // G120 (Plan r5 §5.2): an address invitation names no recipient (core's answer is the same whether or not the
            // address belongs to someone, and the address is not kept): generic wording only.
            <>They open the link, sign in (or create an account with the address you entered) and accept. They then appear under Members of {scopeName}.</>
          ) : scope === "group" ? (
            // G115 AC5 MB (Draft 3.1 M-WS-Created): names the invited person (the display name this view already shows in
            // "For ..."; the neutral "the person you invited" when unknown) in place of "They". The mock's seat/plan
            // sentence and a pronoun are not supplied by the invitation result, so they are not shown.
            <>{recipient[0]?.toUpperCase()}{recipient.slice(1)} opens the link, signs in and accepts. {recipient} then appears under Members of {scopeName}.</>
          ) : (
            // OS005 (Plan r5 §9.2): the Workspace wording of the terminology map.
            <>
              They open the link, sign in (or create an account{created.recipient === "" ? "" : ` with ${created.recipient}`}) and join {scopeName}. To work in a Workspace, a Workspace manager then invites them there.
            </>
          )}
        </p>
      </section>
      <div className={ACTIONS}>
        <Button type="button" className={PILL} onClick={done} data-testid="invitation-done">
          Done
        </Button>
        {shareable ? (
          <Button type="button" variant="outline" className={PILL} onClick={() => void shareLink(created.link)} data-testid="invitation-share">
            Share…
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" aria-disabled="true" aria-describedby={SHARE_REASON_ID} className={`cursor-not-allowed opacity-50 ${PILL}`} data-testid="invitation-share">
              Share…
            </Button>
            <span id={SHARE_REASON_ID} className="basis-full font-sans text-xs text-muted-foreground" data-testid="invitation-share-reason">
              Sharing is not available in this browser. Use Copy link.
            </span>
          </>
        )}
      </div>
    </section>
  );
}
