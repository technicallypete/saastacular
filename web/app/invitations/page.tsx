import { StatusMessage } from "@/components/account/status-message";
import { HINT_LINK, VIEW_INSET, VIEW_TITLE } from "@/components/membership/field-styles";
import { MyInvitations } from "@/components/membership/invitation-list";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { Section } from "@/components/vestive/layout";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { isId, myInvitations } from "@/lib/membership-client";

// G019 (Plan r1 §1.6): the signed-in member's own pending Workspace invitations in this Organization (role, sender when
// core supplies a name, expiry; keyset pages), each linking to its acceptance page. Server-rendered and never cached.
// OS005 (Plan r5 §5.1): "Your invitations" over one rounded list of whole-row links and "Have a code instead? Paste the
// invitation code". A code is accepted only on its invitation's own page (core's accept takes the invitation id with the
// code), so that link opens the one pending invitation's code field directly; otherwise it opens this page's review note
// saying where a code goes, never a claimed acceptance. The ?code= value selects fixed text only and is never echoed.
// Reads, paging and the acceptance outcomes are unchanged. The phone bar's title comes with the shared frame's
// contract (L2).
export const dynamic = "force-dynamic";

// Closed outcomes of an acceptance that core answered without a Workspace to open (shown as the request's outcome only).
const STATUS: Readonly<Record<string, string>> = {
  already_member: "You already have this role or a higher one, so nothing was changed.",
  consumed: "This invitation was already used, so nothing was changed.",
};

const NOTE = "m-0 font-sans text-[0.8125rem] leading-snug text-muted-foreground";
const REVIEW = "m-0 rounded-2xl border border-solid border-border bg-panel px-[1.125rem] py-3.5 font-sans text-[0.9375rem]";

export default async function InvitationsPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Invitations", nav: [{ href: "#invitations", label: "Invitations" }] });
  if (!r.ready) return r.page;
  const search = await searchParams;
  const after = param(search.after);
  const page = await myInvitations(r.lookup(), r.credential, r.origin, { after: isId(after) ? after : undefined });
  if (!page.ok) return r.refused(asOnboardingError(page.error));
  const status = param(search.status);
  const listed = page.value.invitations;
  const single = listed.length === 1 && page.value.next === null && after === undefined ? listed[0] : undefined;
  const pasteHref: `/${string}` = single === undefined ? "/invitations?code=paste#paste-code" : `/invitations/${single.id}#invitation-token`;
  const reviewing = param(search.code) === "paste";
  return r.frame(
    <Section id="invitations" aria-labelledby="invitations-title" className="border-b-0" containerClassName="pt-[1.1875rem] lg:pt-9">
      <div className={`grid min-w-0 max-w-[42.5rem] lg:max-w-[44.5rem] gap-[0.8125rem] sm:gap-4 ${VIEW_INSET}`}>
        <h1 id="invitations-title" className={VIEW_TITLE}>
          Your invitations
        </h1>
        <StatusMessage message={status !== undefined && Object.hasOwn(STATUS, status) ? STATUS[status] : undefined} />
        <MyInvitations invitations={listed} />
        {page.value.next === null ? null : (
          <div className="font-sans text-sm">
            <TextLink href={`/invitations?after=${page.value.next}`}>Next invitations</TextLink>
          </div>
        )}
        <p className={NOTE} data-testid="inbox-paste">
          Have a code instead?{" "}
          <TextLink href={pasteHref} className={HINT_LINK}>
            Paste the invitation code
          </TextLink>
        </p>
        {reviewing ? (
          <p id="paste-code" role="status" className={REVIEW} data-testid="inbox-paste-review">
            {listed.length === 0
              ? "There is no pending Workspace invitation here to use a code with. Open the invitation link you received."
              : "A code is accepted on its own invitation's page: open the invitation above, then paste the code there."}
          </p>
        ) : null}
      </div>
    </Section>,
  );
}
