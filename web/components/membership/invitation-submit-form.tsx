"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";

import { FIELD_LABEL_GRID, FIELD_PLAIN, FIELD_STACK } from "./field-styles";
import { maskedLink, submitInvitation, type InviteScope } from "./invitation-submit";

// G115 E-1 (Plan r0 §1, A1): the hydrated Invite form, for both scopes. Without script it is the unchanged native POST
// form, answered by the direct no-store "Invitation created" page. With script one deliberate submission sends exactly one
// same-origin request (invitation-submit.ts) and the one-time link is held in this component's state only: shown masked in
// the transient result, copied only by the person's own Copy (or, when the clipboard fails, revealed in a read-only field
// by their own Show link), handed to the browser's own share sheet only by their own Share (E-2), and dropped on Done, on
// page exit and on history restoration. It never enters a URL, the history, storage or a log. An unknown outcome is never
// retried: the person is sent to the pending invitations, where the invitation can be checked (and revoked) before
// inviting again.
//
// G115 E-1 correction (Codex CORRECTION LOOP on 3ddb7d026): page exit (pagehide) and restoration (pageshow persisted)
// end the current submission: its request is aborted and its generation retired, so an answer arriving afterwards can
// never set a result; a submission that was still pending reads as unknown, a shown result is cleared.
//
// G115 rows 27/29 (Draft 3 Organization and Workspace Created and Members-After frames): the result card names the
// recipient, the scope, the role and the expiry from this page's own values; Done refreshes the server-rendered lists in
// place (the page's own URL, so its scoped navigation is kept), focuses the pending invitations and leaves a status
// sentence.

type Props = {
  action: `/${string}`;
  scope: InviteScope;
  labelledBy: string;
  submitLabel: string;
  pendingLabel: string;
  className?: string;
  // The scope's display name for the result ("Alder Works", "this organization").
  where: string;
  // Group scope: candidate user id -> display name (the picker's own options).
  recipients?: Record<string, string>;
  // role value -> label (the form's own role options).
  roleLabels: Record<string, string>;
  children: React.ReactNode;
};

// G120: byAddress marks a Workspace invitation addressed to an email address; its result never names a recipient.
export type Created = { kind: "created"; link: string; expiresAt: string; recipient: string; role: string; byAddress?: boolean };
export type View = { kind: "form"; refusal?: string; notice?: string } | { kind: "pending" } | Created | { kind: "unknown" };
type Copy = "idle" | "copied" | "failed";
type Share = "idle" | "shared" | "failed";

// The members page's pending-invitations heading (members-view.tsx), focused by Done and "Check pending invitations".
export const PENDING_HEADING_ID = "invitation-list-title";
export const SHARE_REASON_ID = "invitation-share-reason";

// The browser's own share sheet, when it exists and accepts a bare URL. Read on the client only (the result view is never
// server-rendered: it exists only after a scripted submission).
export function canShare(link: string): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  try {
    return typeof navigator.canShare !== "function" || navigator.canShare({ url: link });
  } catch {
    return false;
  }
}

export function focusPending() {
  const heading = document.getElementById(PENDING_HEADING_ID);
  heading?.scrollIntoView({ block: "start" });
  heading?.focus();
}

function expiresText(iso: string): string {
  return iso.replace("T", " ").replace(/(\.\d+)?Z$/, " UTC");
}

// The sentence Done leaves beside the pending invitations. G115 AC5 MB (Codex W3c, Draft 3.1 M-*-Members-After): the one
// short drawn sentence; the Created view itself already says how the link is shared and when the person joins.
// Supervisor ruling e0b77a9f (4): a truthful pending confirmation. The expiry day is stated only when the invitation result
// supplied a parseable expiry instant (UTC day, the one instant the Created view shows); otherwise only "stays pending".
export function createdNotice(created: Created): string {
  const who = created.recipient === "" ? "" : ` for ${created.recipient}`;
  const at = new Date(created.expiresAt);
  const day = Number.isNaN(at.getTime()) ? "" : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(at);
  return `Invitation created${who}. It stays pending until accepted${day === "" ? "" : ` or ${day}`}.`;
}

type SubmissionOptions = { action: `/${string}`; scope: InviteScope; recipients?: Record<string, string>; roleLabels: Record<string, string> };

// G115 E08 (dedicated Invite and Created views): the submission state machine shared by the embedded form below (the
// Group scope until its Phase 2) and the dedicated Invite view (invitation-page.tsx). One deliberate submission, one
// request; the link lives in this state only; page exit, restoration and unmount retire the submission (unchanged).
export function useInviteSubmission({ action, scope, recipients, roleLabels }: SubmissionOptions) {
  const generation = React.useRef(0);
  const exit = React.useRef<AbortController | null>(null);
  const [view, setView] = React.useState<View>({ kind: "form" });
  const [copy, setCopy] = React.useState<Copy>("idle");
  const [share, setShare] = React.useState<Share>("idle");
  const [revealed, setRevealed] = React.useState(false);
  const manual = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    // Stable ref objects, read through local names so the cleanup retires the submission current at unmount.
    const gen = generation;
    const live = exit;
    const end = (pending: boolean) => {
      gen.current += 1;
      live.current?.abort();
      live.current = null;
      setCopy("idle");
      setShare("idle");
      setRevealed(false);
      setView((v) => (v.kind === "pending" || pending ? { kind: "unknown" } : v.kind === "created" ? { kind: "form" } : v));
    };
    const onHide = () => end(live.current !== null);
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) end(live.current !== null);
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      // Leaving the page in-app retires the submission too; nothing is set after unmount.
      gen.current += 1;
      live.current?.abort();
      live.current = null;
    };
  }, []);

  // The manual-copy field takes focus explicitly when it is revealed (not by autoFocus), with its text selected.
  React.useEffect(() => {
    if (!revealed) return;
    manual.current?.focus();
    manual.current?.select();
  }, [revealed]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (exit.current !== null) return; // one mutation per deliberate submission
    const mine = ++generation.current;
    const controller = new AbortController();
    exit.current = controller;
    setView({ kind: "pending" });
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) if (typeof value === "string") body.append(name, value);
    // G120 (Plan r5 §5.2): a Group form that posts an address (the Workspace address section) is an address invitation.
    // Its result names no recipient (core's answer is the same whether or not the address belongs to someone), so the
    // entered address is never held in this state; its link must name the enrollment entry.
    const byAddress = scope === "group" && body.has("intended_address");
    const recipient = byAddress ? "" : ((scope === "organization" ? body.get("intended_address") : recipients?.[body.get("intended_user_id") ?? ""]) ?? "");
    const role = roleLabels[body.get("role") ?? ""] ?? "";
    const answer = await submitInvitation((input, init) => fetch(input, init), action, body, window.location.origin, byAddress ? "address" : scope, undefined, controller.signal);
    if (mine !== generation.current) return; // the page was exited or restored meanwhile: this answer sets nothing
    exit.current = null;
    if (answer.outcome === "created") setView({ kind: "created", link: answer.link, expiresAt: answer.expiresAt, recipient, role, ...(byAddress ? { byAddress } : {}) });
    else if (answer.outcome === "refused") setView({ kind: "form", refusal: answer.message });
    else setView({ kind: "unknown" });
  }

  async function copyLink(link: string) {
    try {
      if (typeof navigator.clipboard?.writeText !== "function") throw new Error("unavailable");
      await navigator.clipboard.writeText(link);
      setShare("idle");
      setCopy("copied");
    } catch {
      setShare("idle");
      setCopy("failed");
    }
  }

  // E-2: only this deliberate click hands the link (the same one Copy uses, as the url and in no other field) to the
  // browser's own share sheet. No fallback service, no automatic share, nothing logged. A cancelled sheet (AbortError)
  // leaves the result exactly as it was.
  async function shareLink(link: string) {
    if (!canShare(link)) return;
    try {
      await navigator.share({ url: link });
      // The latest deliberate action owns the status line: a share after a copy must not keep reading "Link copied.".
      setCopy("idle");
      setShare("shared");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        setShare("idle");
        return;
      }
      setCopy("idle");
      setShare("failed");
    }
  }

  function reset() {
    setCopy("idle");
    setShare("idle");
    setRevealed(false);
  }

  const status =
    copy === "copied"
      ? "Link copied."
      : copy === "failed"
        ? "The link could not be copied automatically. Use Show link to copy it by hand."
        : share === "shared"
          ? "Link shared."
          : share === "failed"
            ? "The link could not be shared. Use Copy link."
            : "";

  return { view, setView, copy, revealed, setRevealed, manual, onSubmit, copyLink, shareLink, reset, status };
}

export function InvitationSubmitForm({ action, scope, labelledBy, submitLabel, pendingLabel, className, where, recipients, roleLabels, children }: Props) {
  const router = useRouter();
  const { view, setView, copy, revealed, setRevealed, manual, onSubmit, copyLink, shareLink, reset, status } = useInviteSubmission({ action, scope, recipients, roleLabels });

  function done(created: Created) {
    reset();
    setView({ kind: "form", notice: createdNotice(created) });
    router.refresh();
    focusPending();
  }

  function checkPending() {
    reset();
    setView({ kind: "form" });
    router.refresh();
    focusPending();
  }

  if (view.kind === "created") {
    const shareable = canShare(view.link);
    return (
      <section aria-labelledby="invite-created-title" className="grid gap-5" data-testid="invitation-created">
        <div className="grid gap-1">
          <h3 id="invite-created-title" className="m-0 font-sans text-lg font-semibold">
            Invitation created
          </h3>
          <p className="m-0 font-sans text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="invitation-created-for">
            For {view.recipient === "" ? "the person you invited" : view.recipient} · {where}
          </p>
        </div>
        <div className="grid gap-2">
          <p className={`m-0 ${FIELD_LABEL_GRID}`} id="invitation-link-label">
            Invitation link
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <p
              aria-labelledby="invitation-link-label"
              className="m-0 min-w-0 flex-1 rounded-[12px] border border-solid border-foreground/[0.18] bg-background px-3 py-2.5 font-mono text-[13px] [overflow-wrap:anywhere]"
              data-testid="invitation-link-masked"
            >
              {maskedLink(view.link)}
            </p>
            <Button type="button" onClick={() => void copyLink(view.link)}>
              Copy link
            </Button>
            {copy === "failed" && !revealed ? (
              <Button type="button" variant="outline" onClick={() => setRevealed(true)}>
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
                value={view.link}
                autoComplete="off"
                spellCheck={false}
                className={FIELD_PLAIN}
                data-testid="invitation-link-manual"
              />
            </div>
          ) : null}
          <p role="status" className="m-0 font-sans text-sm" data-testid="invitation-copy-status">
            {status}
          </p>
        </div>
        <div className="rounded-xl border border-solid border-border p-3.5 font-sans text-sm leading-normal">
          <p className="m-0 font-semibold">Shown only once.</p>
          <p className="m-0 text-muted-foreground">
            Copy it now and send it to the person you invited. If you lose it before sending, revoke this invitation and create a new one.
          </p>
        </div>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 font-sans text-sm" data-testid="invitation-created-facts">
          {view.role === "" ? null : (
            <>
              <dt className="text-muted-foreground">Role</dt>
              <dd className="m-0">{view.role}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Expires</dt>
          <dd className="m-0">{expiresText(view.expiresAt)}</dd>
          <dt className="text-muted-foreground">Status</dt>
          <dd className="m-0">Pending until they accept</dd>
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => done(view)}>
            Done
          </Button>
          {shareable ? (
            <Button type="button" variant="ghost" onClick={() => void shareLink(view.link)} data-testid="invitation-share">
              Share…
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                aria-disabled="true"
                aria-describedby={SHARE_REASON_ID}
                className="cursor-not-allowed opacity-50"
                data-testid="invitation-share"
              >
                Share…
              </Button>
              <span id={SHARE_REASON_ID} className="font-sans text-sm text-muted-foreground" data-testid="invitation-share-reason">
                Sharing is not available in this browser. Use Copy link.
              </span>
            </>
          )}
        </div>
      </section>
    );
  }

  if (view.kind === "unknown") {
    return (
      <section aria-labelledby="invite-unknown-title" className="grid gap-3" data-testid="invitation-unknown">
        <h3 id="invite-unknown-title" className="font-sans text-base font-semibold">
          Outcome unknown
        </h3>
        <p role="alert" className="font-sans text-sm">
          The invitation may have been created. Check the pending invitations before inviting again; if it is there and you do not have its link, revoke it and create a new one.
        </p>
        <div>
          <Button type="button" variant="outline" onClick={checkPending}>
            Check pending invitations
          </Button>
        </div>
      </section>
    );
  }

  const pending = view.kind === "pending";
  return (
    <form method="post" action={action} aria-labelledby={labelledBy} className={className} onSubmit={(e) => void onSubmit(e)} data-testid="invitation-submit-form">
      {view.kind === "form" && view.notice !== undefined ? (
        <p role="status" className="m-0 rounded-xl border border-solid border-border p-3.5 font-sans text-sm [overflow-wrap:anywhere]" data-testid="invitation-created-notice">
          {view.notice}
        </p>
      ) : null}
      {children}
      {view.kind === "form" && view.refusal !== undefined ? (
        <p role="alert" className="font-sans text-sm text-destructive" data-testid="invitation-refused">
          {view.refusal}
        </p>
      ) : null}
      <div>
        <Button type="submit" aria-disabled={pending || undefined} data-pending={pending || undefined}>
          {pending ? pendingLabel : submitLabel}
        </Button>
        <span role="status" className="sr-only">
          {pending ? pendingLabel : ""}
        </span>
      </div>
    </form>
  );
}
