import { notFound } from "next/navigation";

import { StatusMessage } from "@/components/account/status-message";
import { shellBrand, tenantRequest, viewerSession } from "@/components/branding/tenant-frame";
import { HaveAccessSignIn, InviteOnlySignIn, JoinForm } from "@/components/enrollment/join-form";
import { EntryFrame } from "@/components/entry/entry-frame";
import { AppShell, type ShellNavItem } from "@/components/layout/app-shell";
import type { D31NoteTone } from "@/components/settings/draft-face";
import { Kicker } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { joinNotice, publicEnrollment } from "@/lib/enrollment-client";
import { lookupContext } from "@/lib/host";

// G058 (Plan r3 §1.6; Spec R5): the public entry for joining a workspace on a tenant host. It shows only the current
// mode's intentional entry: "Sign in to join" (open, with the guarded "Already have access? Sign in" beneath it), "Sign
// in to request access" (request access) or that membership is by invitation (no form; a plain Sign in link). It never
// lists or reveals anything else. Server-rendered and never cached; a ?status=
// selects fixed text from a closed map and is never reflected.
export const dynamic = "force-dynamic";

const NAV: ShellNavItem[] = [{ href: "#join", label: "Join" }];

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// OS005-J (Beginify 18696f8 parity): the closed notice's note tone, presentation only (the text stays the closed map's).
// Every code is listed: done or confirmed steps are ok, waiting or retryable ones warn, a replay that granted nothing is
// info, and refusals are bad.
const NOTICE_TONE: Readonly<Record<string, D31NoteTone>> = {
  requested: "ok",
  admitted: "ok",
  already_member: "ok",
  pending: "warn",
  abandoned: "info",
  unknown: "warn",
  closed: "warn",
  expired: "warn",
  rate_limited: "warn",
  acceptance_busy: "warn",
  invitation_replayed: "info",
  denied: "bad",
  approval_revoked: "bad",
  enrollment_restricted: "bad",
  recipient_ineligible: "bad",
  already_consumed: "bad",
  not_found: "bad",
  host_changed: "bad",
  not_pending: "bad",
  invitation_mismatch: "bad",
  unavailable: "bad",
};

// The column's 15px body line.
const BODY = "m-0 text-[0.9375rem] leading-normal [overflow-wrap:anywhere]";

export default async function JoinPage({ searchParams }: { searchParams: SearchParams }) {
  const { productName, platformBaseDomain } = runtimeConfig();
  const req = await tenantRequest();
  if (req.tenant === undefined || req.origin === undefined) notFound();
  const status = (await searchParams).status;
  const notice = joinNotice(typeof status === "string" ? status : undefined);
  const noticeTone: D31NoteTone = (typeof status === "string" && Object.hasOwn(NOTICE_TONE, status) ? NOTICE_TONE[status] : undefined) ?? "bad";
  const viewer = await viewerSession(req);
  const pub = await publicEnrollment(lookupContext(req.ctx), req.origin);
  if (!pub.ok && pub.error === "unknown_host") notFound();
  const name = req.tenant.label ?? productName;
  let body;
  if (!pub.ok) {
    body = (
      <>
        <StatusMessage message="Joining is unavailable right now. Please try again later." tone="bad" />
        <InviteOnlySignIn />
      </>
    );
  } else if (pub.value.mode === "open") {
    body = (
      <>
        <p className={BODY}>{`Anyone who signs in can join ${name}.`}</p>
        <JoinForm label="Sign in to join" testId="join-start" className="" />
        {/* A decorative hairline, then the guarded "Already have access? Sign in" form: an existing member signs in
            without starting enrollment. */}
        <div aria-hidden="true" className="border-t border-foreground/10" />
        <HaveAccessSignIn />
      </>
    );
  } else if (pub.value.mode === "request_access") {
    body = (
      <>
        <p className={BODY}>{`Sign in to ask to join ${name}. An administrator decides each request.`}</p>
        <JoinForm label="Sign in to request access" request testId="join-start" className="" />
      </>
    );
  } else {
    // The header draws no Sign in on this page, so the invite-only body keeps an existing member's sign-in reach: a plain
    // link to /sign-in, never a join form.
    body = (
      <>
        <p className={BODY} data-testid="join-invite-only">
          Membership is by invitation. Open the invitation link you received to join.
        </p>
        <InviteOnlySignIn />
      </>
    );
  }
  // Presentation: the entry card band's 560px column without a card: the gold eyebrow, the title (screen-reader only: the
  // bar already shows the Organization's name), the toned notice, the mode line and the primary pill, with an 18px
  // rhythm, in the /join entry bar (OS005-J). Routes, forms, reads and notice texts are unchanged.
  return (
    <AppShell productName={productName} platformBaseDomain={platformBaseDomain} nav={NAV} brand={shellBrand(req, viewer, productName)} entryChrome joinEntry>
      <EntryFrame id="join" labelledBy="join-title" layout="card">
        <div data-testid="join-card" className="flex w-full min-w-0 max-w-[560px] flex-col gap-[18px]">
          <header className="min-w-0">
            <Kicker className="text-[13px]">Join</Kicker>
            {/* It stays the page's one h1 and names the join region (labelledBy="join-title"). */}
            <h1 id="join-title" className="sr-only">{`Join ${name}`}</h1>
          </header>
          {notice === undefined ? null : <StatusMessage message={notice} tone={noticeTone} />}
          {body}
        </div>
      </EntryFrame>
    </AppShell>
  );
}
