import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { EntryCard } from "@/components/entry/entry-card";
import { Text } from "@/components/vestive/typography";

import { RECIPIENT_PILL, RecipientCodeField } from "./invitation-recipient";

// G058 (Plan r3 §1.6): the enrollment sign-in start. Open and request-access workspaces post the plain form (request
// access also asks core to file the request on arrival); an invitation landing adds the invitation id and the code
// field, which the link's fragment fills in the browser (a fragment never reaches a server, so the code travels only in
// this form's POST body, then the one-use join cookie and core's JSON body).

// The 40px primary pill (full width on a phone). Presentation only: the same form, field and submit.
const JOIN_PILL = "h-10 rounded-full px-[18px] text-sm font-medium max-sm:w-full";

// className (an addition) sets the form's own spacing; omitted, the existing 40px top margin is unchanged.
export function JoinForm({ label, request = false, testId, className = "mt-10" }: { label: string; request?: boolean; testId?: string; className?: string }) {
  return (
    <form method="post" action="/join/start" className={className}>
      {request ? <input type="hidden" name="request" value="1" /> : null}
      <PendingSubmit label={label} pendingLabel="Signing in…" data-testid={testId} className={JOIN_PILL} />
    </form>
  );
}

// The invitation form. The code field is RecipientCodeField (its own card, hidden once the link's fragment filled it;
// visible for a pasted code and without JavaScript). Same form, field name, id, route and submit. label defaults to the
// existing "Sign in to accept"; a caller may pass "Accept" only for a viewer core reports signed in. Either way the POST
// starts the provider sign-in and core decides the invitation after the verified return.
export function InvitationJoinForm({ invitationId, label = "Sign in to accept" }: { invitationId: string; label?: string }) {
  return (
    <form method="post" action="/join/start" className="mt-10 grid max-w-xl gap-[1.125rem]" data-testid="join-invitation-form">
      <input type="hidden" name="invitation_id" value={invitationId} />
      <RecipientCodeField name="invitation_token" />
      <div>
        <PendingSubmit label={label} pendingLabel="Signing in…" data-testid="join-invitation-submit" className={RECIPIENT_PILL} />
      </div>
    </form>
  );
}

// The public enrollment modes the tenant landing's card draws (core's public enrollment read for this origin).
export type LandingMode = "open" | "request_access" | "invite_only";

// The tenant landing's authored copy, written once. Truthful generic copy with the configured tenant name only: no
// tenant marketing field, questionnaire, automatic approval, billing, own-domain or email promise. "Sign-in happens on a
// secure page" is true (the hosted provider's page).
export const TENANT_LANDING = {
  kicker: "Workspace",
  headingStart: "Work together in ",
  headingEmphasis: "one place",
  headingEnd: ".",
  lead: (name: string) => `Sign in to continue to ${name}.`,
  bullets: [
    "One shared place for the people you work with.",
    "Separate Workspaces, each with its own members.",
    "Sign in with the identity you already have.",
  ],
  cardTitle: "Work with",
  // The real public enrollment mode decides the card's one join action; invite-only offers none.
  join: { open: "Join", request_access: "Request access" },
  modeText: {
    open: "Anyone who signs in can join.",
    request_access: "Ask to join. An administrator decides each request.",
    invite_only: "Members sign in here. Membership is by invitation.",
  },
  haveAccess: "Already have access?",
  // Plain text: the invitation link itself arrives outside the app; there is no route to point at.
  invited: "Invited? Open the invitation link you received.",
  // The sign-in return lands on this same root (the login route's default return).
  secure: "Sign-in happens on a secure page. You'll come straight back here.",
} as const;

// The join action's angled silhouette (the kit's global vx-angle shape class) on the default Button classes, so its fill
// and label stay the semantic primary/primary-foreground pair a tenant palette overrides. 52px tall (56px on a phone, full
// width) with 34px sides; the focus outline is inset in primary-foreground so the angled clip never hides it.
const JOIN_CTA =
  "vx-angle h-14 rounded-none px-[34px] font-heading text-[15px] font-medium uppercase tracking-[1.5px] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-primary-foreground focus-visible:outline-solid max-sm:w-full max-sm:justify-center sm:h-[52px]";

// The native Sign in submit beside a join action, drawn as inline gold text (body size, no pill). Still the guarded
// /auth/login POST form's own submit button.
const SIGN_IN_INLINE =
  "h-auto bg-transparent p-0 font-sans text-sm font-normal leading-normal text-gold shadow-none underline-offset-2 hover:bg-transparent hover:underline";

// "Already have access? Sign in": the sign-in page's own guarded login form, its own form beside a join action, so it
// signs an existing member in without any enrollment intent (no enrollment field travels with it).
export function HaveAccessSignIn({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-baseline gap-x-1.5 gap-y-2 ${className}`}>
      <Text className="text-sm leading-normal text-muted-foreground">{TENANT_LANDING.haveAccess}</Text>
      <form method="post" action="/auth/login">
        <PendingSubmit label="Sign in" pendingLabel="Signing in…" className={SIGN_IN_INLINE} data-testid="entry-sign-in" />
      </form>
    </div>
  );
}

// OS005-J (Beginify 18696f8 parity): /join's invite-only and enrollment-unavailable bodies, whose header draws no Sign
// in. The same "Already have access?" line with a plain link to the ordinary /sign-in page (no form, no enrollment
// intent): an existing member keeps the sign-in reach, and no way of joining is added.
export function InviteOnlySignIn() {
  return (
    <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-2">
      <Text className="text-sm leading-normal text-muted-foreground">{TENANT_LANDING.haveAccess}</Text>
      <ButtonLink href="/sign-in" variant="link" className={SIGN_IN_INLINE} data-testid="join-invite-sign-in">
        Sign in
      </ButtonLink>
    </div>
  );
}

// The tenant landing's join card ("Work with <name>"). mode is the public enrollment mode read for this request, or
// undefined when the read failed (then no join action and no mode text: nothing is claimed). The join action is the
// existing link to /join (entry-join) for open and request-access modes; the sign-in stays the existing guarded
// /auth/login POST form (entry-sign-in); the tenant name keeps its tenant-name test ID.
export function TenantJoinCard({ name, mode, className }: { name: string; mode: LandingMode | undefined; className?: string }) {
  const copy = TENANT_LANDING;
  const joinable = mode === "open" || mode === "request_access";
  return (
    <EntryCard
      titleId="entry-card-title"
      titleLevel={2}
      data-testid="tenant-entry-card"
      // A 440px card: 10% hairline border, no shadow, the 22px title with the 15px muted line under it.
      className={`max-w-[440px] border-foreground/10 shadow-none ${className ?? ""}`}
      titleClassName="text-[22px] sm:text-[22px]"
      title={
        <>
          {copy.cardTitle} <span data-testid="tenant-name">{name}</span>
        </>
      }
    >
      {mode === undefined ? null : (
        <Text className="mt-1.5 text-[0.9375rem] leading-normal text-muted-foreground [overflow-wrap:anywhere]" data-testid="entry-mode" data-mode={mode}>
          {copy.modeText[mode]}
        </Text>
      )}
      {joinable ? (
        <>
          <ButtonLink href="/join" data-testid="entry-join" className={`mt-[18px] ${JOIN_CTA}`}>
            {copy.join[mode]}
          </ButtonLink>
          <HaveAccessSignIn className="mt-[18px] max-sm:justify-center" />
        </>
      ) : (
        <>
          {/* With no join action the guarded sign-in is the card's angled primary action. Same form, label and test ID. */}
          <form method="post" action="/auth/login" className="mt-[18px]">
            <PendingSubmit label="Sign in" pendingLabel="Signing in…" className={JOIN_CTA} data-testid="entry-sign-in" />
          </form>
          {mode === "invite_only" ? (
            <Text className="mt-[18px] text-sm leading-normal text-muted-foreground max-sm:text-center [overflow-wrap:anywhere]" data-testid="entry-invited">
              {copy.invited}
            </Text>
          ) : null}
        </>
      )}
      {/* A decorative hairline divides the join/sign-in group from the secure note, from lg only. */}
      <div aria-hidden="true" className="mt-[18px] hidden border-t border-foreground/10 lg:block" />
      <Text className="mt-[18px] font-sans text-xs leading-normal max-sm:text-center">{copy.secure}</Text>
    </EntryCard>
  );
}
