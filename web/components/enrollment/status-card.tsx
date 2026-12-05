import { Check, TriangleAlert } from "lucide-react";

import { StatusMessage } from "@/components/account/status-message";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_NOTE_BOX, D31_NOTE_TONE } from "@/components/settings/draft-face";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { EnrollmentMode, StatusView } from "@/lib/enrollment-client";
import { cn } from "@/lib/utils";

// G058 (Plan r3 §1.3 steps 3–4, §1.6): the applicant's own state from core's reconciliation read, and the one next step
// it allows. Nothing here shows tenant data, and nothing claims membership: "admitted" is the historical admission
// proof only, so the next step after it is always the ordinary sign-in, whose guards decide current membership; a
// current-membership hint (member) changes the wording, never the authority. Expired requests and approvals are stated
// as expired, never as pending or approved.
// OS005 (Plan r5 §3.3): the states on the entry column (app/join/status): an 18px rhythm (~15px on a phone) between the
// note or sentence and one row of 40px pill actions; the open pending request and the live approval take the tone note
// (warn / ok). Same states, copy, forms, fields and test IDs.

function Csrf({ token }: { token: string }) {
  return <input type="hidden" name="csrf_token" value={token} />;
}

// The column rhythm: 18px between the note, the sentence and the action row from sm; ~15px on a phone.
export const REQUEST_COLUMN_GAP = "gap-[1.125rem] max-sm:gap-[0.9375rem]";
const COLUMN = cn("grid", REQUEST_COLUMN_GAP);
// The entry column's 15px body line (as app/join/page.tsx).
const BODY = "m-0 text-[0.9375rem] leading-normal [overflow-wrap:anywhere]";
// The 40px pills: the primary action and the outline Stop joining.
const PRIMARY_PILL = "h-10 rounded-full px-5";
const OUTLINE_PILL = "h-10 rounded-full px-4";
const ACTIONS = "flex flex-wrap items-center gap-2.5";

export function SignInAgain({ label = "Sign in" }: { label?: string }) {
  return (
    <form method="post" action="/auth/login">
      <PendingSubmit label={label} pendingLabel="Signing in…" data-testid="join-sign-in" className={PRIMARY_PILL} />
    </form>
  );
}

function Abandon({ token }: { token: string }) {
  return (
    <form method="post" action="/join/abandon">
      <Csrf token={token} />
      <PendingSubmit label="Stop joining" pendingLabel="Stopping…" variant="outline" data-testid="join-abandon" className={OUTLINE_PILL} />
    </form>
  );
}

// The tone note (frame .note .n-warn / .n-ok): the same polite status region and test id as the shared StatusMessage, in
// the D31 note box with the tone's border and icon colour. Page-local so the shared StatusMessage stays unchanged.
const NOTE_ICON = { ok: Check, warn: TriangleAlert } as const;
// The kit Alert colours its leading svg through a child variant (*:[svg]:text-current), which outranks a class on the
// icon itself; the tone colour is set through that same child variant on the Alert (tailwind-merge replaces the kit's).
const NOTE_SVG = { ok: "*:[svg]:text-(color:--d31-note-ok)", warn: "*:[svg]:text-(color:--d31-note-warn)" } as const;

function ToneNote({ tone, message }: { tone: keyof typeof NOTE_ICON; message: string }) {
  const Icon = NOTE_ICON[tone];
  return (
    <Alert role="status" data-testid="status-message" data-tone={tone} className={cn(D31_NOTE_BOX, D31_NOTE_TONE[tone].box, "text-foreground", NOTE_SVG[tone])}>
      <Icon aria-hidden="true" className={D31_NOTE_TONE[tone].icon} />
      <AlertDescription className="text-foreground">{message}</AlertDescription>
    </Alert>
  );
}

export function StatusCard({ view, mode }: { view: StatusView; mode: EnrollmentMode | undefined }) {
  const { status, request, member, csrfToken } = view;
  const say = (text: string) => <StatusMessage message={text} />;
  if (status === "admitted") {
    return member ? (
      <div data-testid="join-state-admitted" className={COLUMN}>
        {say("Your membership is confirmed. Sign in to open the workspace.")}
        <SignInAgain />
      </div>
    ) : (
      <div data-testid="join-state-admitted-not-member" className={COLUMN}>
        {say("You joined earlier, but your account is not a current member of this workspace. Ask an administrator.")}
      </div>
    );
  }
  if (member) {
    return (
      <div data-testid="join-state-member" className={COLUMN}>
        {say("Your account is already a member of this workspace. Sign in to open it.")}
        <SignInAgain />
      </div>
    );
  }
  if (status === "none") {
    if (mode === "request_access") {
      return (
        <div data-testid="join-state-none" className={COLUMN}>
          <p className={BODY}>You have not asked to join this workspace yet. An administrator decides each request.</p>
          <div className={ACTIONS}>
            <form method="post" action="/join/request">
              <Csrf token={csrfToken} />
              <PendingSubmit label="Request access" pendingLabel="Sending…" data-testid="join-request" className={PRIMARY_PILL} />
            </form>
            <Abandon token={csrfToken} />
          </div>
        </div>
      );
    }
    if (mode === "open") {
      return (
        <div data-testid="join-state-none" className={COLUMN}>
          <p className={BODY}>This workspace accepts new members. Confirm to join it.</p>
          <div className={ACTIONS}>
            <form method="post" action="/join/admit">
              <Csrf token={csrfToken} />
              <input type="hidden" name="kind" value="open" />
              <PendingSubmit label="Join this workspace" pendingLabel="Joining…" data-testid="join-admit-open" className={PRIMARY_PILL} />
            </form>
            <Abandon token={csrfToken} />
          </div>
        </div>
      );
    }
    return (
      <div data-testid="join-state-closed" className={COLUMN}>
        {say("Membership of this workspace is by invitation. Ask an administrator for an invitation link.")}
        <div className={ACTIONS}>
          <Abandon token={csrfToken} />
        </div>
      </div>
    );
  }
  if (request === null) return say("Your joining state could not be shown. Please try again later.");
  if (status === "pending") {
    return request.expired ? (
      <div data-testid="join-state-expired" className={COLUMN}>
        {say("Your request expired before an administrator decided it.")}
        <div className={ACTIONS}>
          <Abandon token={csrfToken} />
        </div>
      </div>
    ) : (
      <div data-testid="join-state-pending" className={COLUMN}>
        <ToneNote tone="warn" message="Your request is waiting for an administrator's decision. Nothing has been granted yet." />
        <div className={ACTIONS}>
          <Abandon token={csrfToken} />
        </div>
      </div>
    );
  }
  if (status === "approved") {
    if (request.expired || request.consumed) {
      return (
        <div data-testid="join-state-expired" className={COLUMN}>
          {say(request.consumed ? "This approval was already used." : "This approval expired before you confirmed it. Ask an administrator again.")}
          <div className={ACTIONS}>
            <Abandon token={csrfToken} />
          </div>
        </div>
      );
    }
    return (
      <div data-testid="join-state-approved" className={COLUMN}>
        <ToneNote tone="ok" message="Your request was approved. Confirm to join; the approval is checked again when you do." />
        <div className={ACTIONS}>
          <form method="post" action="/join/admit">
            <Csrf token={csrfToken} />
            <input type="hidden" name="kind" value="request" />
            <input type="hidden" name="request_id" value={request.id} />
            <PendingSubmit label="Join this workspace" pendingLabel="Joining…" data-testid="join-admit-request" className={PRIMARY_PILL} />
          </form>
          <Abandon token={csrfToken} />
        </div>
      </div>
    );
  }
  if (status === "revoked") {
    return (
      <div data-testid="join-state-revoked" className={COLUMN}>
        {say("The approval of your request was withdrawn. Nothing was granted.")}
        <div className={ACTIONS}>
          <Abandon token={csrfToken} />
        </div>
      </div>
    );
  }
  return (
    <div data-testid="join-state-denied" className={COLUMN}>
      {say("Your request was not approved.")}
      <div className={ACTIONS}>
        <Abandon token={csrfToken} />
      </div>
    </div>
  );
}
