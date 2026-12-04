import { StatusMessage } from "@/components/account/status-message";
import { REQUEST_COLUMN_GAP } from "@/components/enrollment/status-card";
import { EntryFrame } from "@/components/entry/entry-frame";
import { HINT_LINK } from "@/components/membership/field-styles";
import { MyInvitations } from "@/components/membership/invitation-list";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { Heading, Kicker, TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { isId, myInvitations } from "@/lib/membership-client";
import { cn } from "@/lib/utils";

// G019 (Plan r1 §1.6): the signed-in member's own pending Workspace invitations in this Organization (role, sender when
// core supplies a name, expiry; keyset pages), each linking to its acceptance page. Server-rendered and never cached.
// OS005 (Plan r5 §5.1): "Your invitations" over one rounded list of whole-row links and "Have a code instead? Paste the
// invitation code". A code is accepted only on its invitation's own page (core's accept takes the invitation id with the
// code), so that link opens the one pending invitation's code field directly; otherwise it opens this page's review note
// saying where a code goes, never a claimed acceptance. The ?code= value selects fixed text only and is never echoed.
// OS005 L3h (Plan r5 §3.3, §5.1 Recipient rows): the /join entry column (EntryFrame card band, the 560px column, the
// Organization name as the eyebrow (the frame's brandName, already public on this host), the title, the outcome notice,
// then the list group, with an 18px rhythm) inside the same frame. The list group states its read: the invitations, an
// empty list, or an unavailable read (core's closed membership_unavailable answer, stated in place; nothing is listed and
// no code step is offered). Every other refusal keeps its fixed handling. Reads, paging and the acceptance outcomes are
// unchanged; the phone bar's title comes with the shared frame's contract (L2).
export const dynamic = "force-dynamic";

// Closed outcomes of an acceptance that core answered without a Workspace to open (shown as the request's outcome only).
const STATUS: Readonly<Record<string, string>> = {
  already_member: "You already have this role or a higher one, so nothing was changed.",
  consumed: "This invitation was already used, so nothing was changed.",
};

const NOTE = "m-0 font-sans text-[0.8125rem] leading-snug text-muted-foreground";
// The list group's rounded panel: its read states (empty, unavailable) and the paste review share it.
const PANEL = "m-0 rounded-2xl border border-solid border-border bg-panel px-[1.125rem] py-3.5 font-sans text-[0.9375rem]";
const EMPTY = "You have no pending Group invitations in this workspace.";
const UNAVAILABLE = "Your invitations cannot be shown right now. Please try again later.";

export default async function InvitationsPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Invitations", nav: [{ href: "#invitations", label: "Invitations" }] });
  if (!r.ready) return r.page;
  const search = await searchParams;
  const after = param(search.after);
  const page = await myInvitations(r.lookup(), r.credential, r.origin, { after: isId(after) ? after : undefined });
  if (!page.ok && page.error !== "membership_unavailable") return r.refused(asOnboardingError(page.error));
  const status = param(search.status);
  const listed = page.ok ? page.value.invitations : [];
  const next = page.ok ? page.value.next : null;
  const single = listed.length === 1 && next === null && after === undefined ? listed[0] : undefined;
  const pasteHref: `/${string}` = single === undefined ? "/invitations?code=paste#paste-code" : `/invitations/${single.id}#invitation-token`;
  const reviewing = param(search.code) === "paste";
  return r.frame(
    <EntryFrame id="invitations" labelledBy="invitations-title" layout="card">
      {/* The list group's own top margin is cancelled so the column's 18px rhythm holds. */}
      <div className={cn("flex w-full min-w-0 max-w-[560px] flex-col [&_[data-testid=my-invitations]]:mt-0", REQUEST_COLUMN_GAP)}>
        <header className="min-w-0">
          <Kicker className="text-[13px] [overflow-wrap:anywhere]">{r.brandName}</Kicker>
          <Heading level={1} id="invitations-title" className="mt-3 font-sans text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-[1.75rem]">
            Your invitations
          </Heading>
        </header>
        <StatusMessage message={status !== undefined && Object.hasOwn(STATUS, status) ? STATUS[status] : undefined} />
        {!page.ok ? (
          <p role="status" className={PANEL} data-testid="inbox-unavailable">
            {UNAVAILABLE}
          </p>
        ) : listed.length === 0 ? (
          <p className={PANEL} data-testid="inbox-empty">
            {EMPTY}
          </p>
        ) : (
          <MyInvitations invitations={listed} />
        )}
        {next === null ? null : (
          <div className="font-sans text-sm">
            <TextLink href={`/invitations?after=${next}`}>Next invitations</TextLink>
          </div>
        )}
        {!page.ok ? null : (
          <p className={NOTE} data-testid="inbox-paste">
            Have a code instead?{" "}
            <TextLink href={pasteHref} className={HINT_LINK}>
              Paste the invitation code
            </TextLink>
          </p>
        )}
        {page.ok && reviewing ? (
          <p id="paste-code" role="status" className={PANEL} data-testid="inbox-paste-review">
            {listed.length === 0
              ? "There is no pending Workspace invitation here to use a code with. Open the invitation link you received."
              : "A code is accepted on its own invitation's page: open the invitation above, then paste the code there."}
          </p>
        ) : null}
      </div>
    </EntryFrame>,
  );
}
