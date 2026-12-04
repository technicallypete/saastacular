import { notFound } from "next/navigation";

import { StatusMessage } from "@/components/account/status-message";
import { shellBrand, tenantRequest, viewerSession } from "@/components/branding/tenant-frame";
import { JoinForm } from "@/components/enrollment/join-form";
import { EntryFrame } from "@/components/entry/entry-frame";
import { AppShell, type ShellNavItem } from "@/components/layout/app-shell";
import { Heading, Kicker } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { joinNotice, publicEnrollment } from "@/lib/enrollment-client";
import { lookupContext } from "@/lib/host";

// G058 (Plan r3 §1.6; Spec R5): the public entry for joining a workspace on a tenant host. It shows only the current
// mode's intentional entry: "Sign in to join" (open), "Sign in to request access" (request access) or that membership
// is by invitation (no form). It never lists or reveals anything else. Server-rendered and never cached; a ?status=
// selects fixed text from a closed map and is never reflected.
export const dynamic = "force-dynamic";

const NAV: ShellNavItem[] = [{ href: "#join", label: "Join" }];

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// The column's 15px body line.
const BODY = "m-0 text-[0.9375rem] leading-normal [overflow-wrap:anywhere]";

export default async function JoinPage({ searchParams }: { searchParams: SearchParams }) {
  const { productName, platformBaseDomain } = runtimeConfig();
  const req = await tenantRequest();
  if (req.tenant === undefined || req.origin === undefined) notFound();
  const status = (await searchParams).status;
  const notice = joinNotice(typeof status === "string" ? status : undefined);
  const viewer = await viewerSession(req);
  const pub = await publicEnrollment(lookupContext(req.ctx), req.origin);
  if (!pub.ok && pub.error === "unknown_host") notFound();
  const name = req.tenant.label ?? productName;
  let body;
  if (!pub.ok) {
    body = <StatusMessage message="Joining is unavailable right now. Please try again later." />;
  } else if (pub.value.mode === "open") {
    body = (
      <>
        <p className={BODY}>{`Anyone who signs in can join ${name}.`}</p>
        <JoinForm label="Sign in to join" testId="join-start" className="" />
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
    body = (
      <p className={BODY} data-testid="join-invite-only">
        Membership is by invitation. Open the invitation link you received to join.
      </p>
    );
  }
  // Presentation: the entry card band's 560px column without a card: the eyebrow, the title, the notice, the mode line and
  // the primary pill, with an 18px rhythm, in the entry chrome. Routes, forms, reads and notices are unchanged.
  return (
    <AppShell productName={productName} platformBaseDomain={platformBaseDomain} nav={NAV} brand={shellBrand(req, viewer, productName)} entryChrome>
      <EntryFrame id="join" labelledBy="join-title" layout="card">
        <div data-testid="join-card" className="flex w-full min-w-0 max-w-[560px] flex-col gap-[18px]">
          <header className="min-w-0">
            <Kicker className="text-[13px]">Join</Kicker>
            <Heading level={1} id="join-title" className="mt-3 font-sans text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-[1.75rem]">
              {`Join ${name}`}
            </Heading>
          </header>
          {notice === undefined ? null : <StatusMessage message={notice} />}
          {body}
        </div>
      </EntryFrame>
    </AppShell>
  );
}
