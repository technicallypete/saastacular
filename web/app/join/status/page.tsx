import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { StatusMessage } from "@/components/account/status-message";
import { shellBrand, tenantRequest, viewerSession } from "@/components/branding/tenant-frame";
import { REQUEST_COLUMN_GAP, SignInAgain, StatusCard } from "@/components/enrollment/status-card";
import { EntryFrame } from "@/components/entry/entry-frame";
import { AppShell, type ShellNavItem } from "@/components/layout/app-shell";
import { Heading, Kicker, TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { enrollmentStatus, joinNotice, publicEnrollment } from "@/lib/enrollment-client";
import { lookupContext } from "@/lib/host";
import { cookieProfile, readCookie } from "@/lib/session";
import { cn } from "@/lib/utils";

// G058 (Plan r3 §1.3 steps 3–6, §1.6): the applicant's own joining state, read from core with the enrollment credential
// (the reconciliation read) on every request. It shows no tenant data and never claims membership: a confirmed
// admission (the ?status=admitted notice or core's historical "admitted") leads to the ordinary sign-in, whose guards
// decide. Without a live enrollment credential the page says so (a dead credential's cookie is cleared by the next
// /join form, which starts again). Server-rendered and never cached; ?status= selects fixed text only.
// OS005 (Plan r5 §3.3): the same states on the /join entry column (app/join/page.tsx): the entry chrome, the card band's
// 560px column without a card, the workspace name as the eyebrow (the tenant label /join already shows), the title, the
// notice and the state, with an 18px rhythm. Forms, reads, notices, statuses and the OS009 invitation outcomes are
// unchanged. The verified "linked" view and the open-admission header come with the shared frame's contract (L2) and are
// not drawn here.
export const dynamic = "force-dynamic";

const NAV: ShellNavItem[] = [{ href: "#join-status", label: "Joining" }];

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function JoinStatusPage({ searchParams }: { searchParams: SearchParams }) {
  const { productName, platformBaseDomain } = runtimeConfig();
  const req = await tenantRequest();
  if (req.tenant === undefined || req.origin === undefined) notFound();
  const raw = (await searchParams).status;
  const status = typeof raw === "string" ? raw : undefined;
  const notice = joinNotice(status);
  let credential: string | undefined;
  try {
    credential = readCookie((await headers()).get("cookie"), "enrollment", cookieProfile());
  } catch {
    credential = undefined;
  }
  const viewer = await viewerSession(req);
  const name = req.tenant.label ?? productName;
  let body;
  if (credential === undefined) {
    // No live enrollment credential: after a confirmed admission the next step is the ordinary sign-in; otherwise start again.
    body =
      status === "admitted" || status === "already_member" ? (
        <SignInAgain />
      ) : (
        <div className="text-[0.9375rem]">
          <TextLink href="/join">Start joining</TextLink>
        </div>
      );
  } else {
    const view = await enrollmentStatus(lookupContext(req.ctx), credential, req.origin);
    const invitation = view.ok ? view.value.invitation : undefined;
    if (invitation !== undefined) {
      // OS009 (Plan §4.1, §4.2): a credential carrying a Workspace invitation's status continuation (the verified replay)
      // states core's committed outcome, whatever the applicant status (normally none with member true). With current
      // access the next step is the ordinary sign-in, whose guards decide; otherwise no Workspace step is offered. Nothing
      // names the Workspace, a role, the issuer or an address.
      body =
        invitation.access === "current" ? (
          <div data-testid="join-state-invitation-accepted" className={cn("grid", REQUEST_COLUMN_GAP)}>
            <StatusMessage message="Your invitation was accepted. Sign in to continue." />
            <SignInAgain />
          </div>
        ) : (
          <div data-testid="join-state-invitation-not-current" className={cn("grid", REQUEST_COLUMN_GAP)}>
            <StatusMessage message="Your invitation was accepted, but your access to that Workspace is no longer current. Ask an administrator." />
          </div>
        );
    } else if (view.ok) {
      const pub = view.value.status === "none" ? await publicEnrollment(lookupContext(req.ctx), req.origin) : undefined;
      body = <StatusCard view={view.value} mode={pub?.ok ? pub.value.mode : undefined} />;
    } else if (view.error === "unauthenticated") {
      body = (
        <>
          <StatusMessage message="Your joining session ended or expired." />
          <div className="text-[0.9375rem]">
            <TextLink href="/join">Start again</TextLink>
          </div>
        </>
      );
    } else if (view.error === "unknown_host") {
      notFound();
    } else {
      body = <StatusMessage message="Your joining state cannot be shown right now. Please try again later." />;
    }
  }
  // Presentation: the /join entry column (eyebrow, title, notice, state) in the entry chrome. Routes, forms, reads,
  // notices and test IDs are unchanged.
  return (
    <AppShell productName={productName} platformBaseDomain={platformBaseDomain} nav={NAV} brand={shellBrand(req, viewer, productName)} entryChrome>
      <EntryFrame id="join-status" labelledBy="join-status-title" layout="card">
        <div data-testid="join-status-card" className={cn("flex w-full min-w-0 max-w-[560px] flex-col", REQUEST_COLUMN_GAP)}>
          <header className="min-w-0">
            <Kicker className="text-[13px] [overflow-wrap:anywhere]">{name}</Kicker>
            <Heading level={1} id="join-status-title" className="mt-3 font-sans text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-[1.75rem]">
              Your request to join
            </Heading>
          </header>
          {notice === undefined ? null : <StatusMessage message={notice} />}
          {body}
        </div>
      </EntryFrame>
    </AppShell>
  );
}
