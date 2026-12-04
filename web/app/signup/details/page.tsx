import { Check } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { EntryCard } from "@/components/entry/entry-card";
import { PLATFORM_SIGNUP } from "@/components/entry/entry-copy";
import { EntryFrame } from "@/components/entry/entry-frame";
import { StageIndicator } from "@/components/entry/stage-indicator";
import { D31_BADGE_TONE } from "@/components/settings/draft-face";
import { AbandonForm, DetailsForm, NameForm, RetryForm } from "@/components/signup/details-form";
import { rootPage, SignupShell } from "@/components/signup/landing";
import { Text, TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { detailsSteps } from "@/lib/entry-model";
import { DETAILS_NOTICES, fieldErrorOf, noticeOf, recoveryView, signupStatus } from "@/lib/signup-client";
import { readCookie, readSignupFormCookie } from "@/lib/session";

// G062 (Plan r5 §1.4, §4.4; Codex Round 14 option A): the root signup details, served only at the platform root. Core's
// status read (with the browser's own signup credential) decides what the page shows on every request:
// - no signup cookie: to /signup; a dead credential: to GET /signup/abandon, which clears the dead cookies (a Server
//   Component cannot) and continues to /signup;
// - pending: the name, then the editable suggested short name (the slug; values only from the browser's form restoration
//   cookie). G057 (Plan r5 §3.3): the slug is metadata and no web address is previewed from it;
// - already provisioned (with or without a ?status=, for example continue_failed): the closed "Your organization is
//   ready" text with core's target_origin (the generated label origin, structurally validated by signupStatus), one
//   user-triggered "Try again" POST (identical recorded payload; only when the restoration record names the created
//   slug) and the manual fallback of signing in at the new tenant. The happy path never renders this state: the first
//   create's POST answers straight into the continuation.
// Rendering never mutates (G062 bounded security correction to Plan r5 §4.4, Codex Round 15 decision 2): the only core
// call here is the status read; no create, re-mint or abandon follows from a GET, so a cross-site top-level navigation
// carrying the SameSite=Lax root cookie changes nothing.
// Server-rendered and never cached; ?status= selects fixed text only and nothing submitted is ever in a URL.
// OS005 (Plan r5 §3.3): presentation only. The same states inside the entry card composition of /signup (EntryFrame card
// band, EntryCard, the stage indicator as a pure view of the one status read above); the ready state draws no card
// panel and leads its title with a decorative check badge. Reads, redirects, forms, copy, notices and test ids are
// unchanged.
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const NAV = [{ href: "#signup-details" as const, label: "Your organization" }];

// The step line is the card's muted 15px subtitle.
const SUBTITLE = "text-[15px] text-muted-foreground";
// The ready view sits on the page itself (no card panel, border, fill, shadow or padding) with a 30px title.
const READY_FRAME = "max-w-[35rem] rounded-none border-0 bg-transparent p-0 text-foreground shadow-none sm:p-0";
const READY_TITLE = "mt-[18px] text-[1.875rem] leading-[1.15] font-bold tracking-[-0.3px] sm:text-[1.875rem]";
// On a phone the card and its heading sit 21px higher than the shared 28px band inset; the ready view also from sm.
const INSET = "max-sm:pt-[7px]";
const READY_INSET = "max-sm:pt-[7px] sm:pt-[26px]";

export default async function SignupDetailsPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await rootPage();
  if (r === undefined) notFound();
  const raw = (await searchParams).status;
  const status = typeof raw === "string" ? raw : undefined;
  const credential = readCookie(r.cookie, "signup", r.profile);
  if (credential === undefined) redirect("/signup");
  const view = await signupStatus(r.ctx, credential, r.origin);
  if (!view.ok && view.error === "unauthenticated") redirect("/signup/abandon");
  const form = readSignupFormCookie(r.cookie, r.profile);
  // The stage indicator is a pure view of this one status read; a failed read shows none.
  const steps = detailsSteps(view);
  let title: ReactNode = "Name your organization";
  let body: ReactNode;
  let ready = false;
  if (!view.ok) {
    body = (
      <StatusMessage
        message={view.error === "rate_limited" ? DETAILS_NOTICES.rate_limited : "Your sign-up cannot be shown right now. Please try again later."}
        className="mt-8"
      />
    );
  } else if (view.value.status === "pending") {
    const csrfToken = view.value.csrfToken;
    const refusal = fieldErrorOf(status);
    const notice = refusal === undefined ? noticeOf(DETAILS_NOTICES, status) : undefined;
    const lineGap = notice === undefined ? "mt-1.5" : "mt-6";
    if (form === undefined) {
      body = (
        <>
          <StatusMessage message={notice} className="mt-8" />
          <Text className={`${lineGap} ${SUBTITLE}`}>Step 1 of 2. You will own the new organization. Next, you choose its short name.</Text>
          <NameForm csrfToken={csrfToken} error={refusal?.field === "name" ? refusal.message : undefined} />
          <AbandonForm csrfToken={csrfToken} />
        </>
      );
    } else {
      title = "Choose its short name";
      body = (
        <>
          <StatusMessage message={notice} className="mt-8" />
          <Text className={`${lineGap} ${SUBTITLE}`}>{"Step 2 of 2. We'll suggest a unique short name based on your organization name. You can change it."}</Text>
          <DetailsForm
            csrfToken={csrfToken}
            name={form.name}
            slug={form.slug}
            nameError={refusal?.field === "name" ? refusal.message : undefined}
            slugError={refusal?.field === "slug" ? refusal.message : undefined}
          />
          <AbandonForm csrfToken={csrfToken} />
        </>
      );
    }
  } else {
    const { csrfToken, organization } = view.value;
    // Bounded security correction (Codex Round 15 decision 2): a GET never re-mints. The recovery view only offers the
    // user-triggered "Try again" POST when the restoration record names the created address (core's intent digest still
    // decides whether it is the identical payload).
    const { retryable, notice } = recoveryView(status, form, organization);
    ready = true;
    // The decorative check badge beside the unchanged title text (the h1's accessible name is the text alone).
    title = (
      <span className="flex items-center gap-3">
        <span aria-hidden="true" data-testid="signup-ready-badge" className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full ${D31_BADGE_TONE.ok}`}>
          <Check className="size-5" />
        </span>
        <span className="min-w-0">Your organization is ready</span>
      </span>
    );
    body = (
      <>
        <StatusMessage message={notice} className="mt-6" />
        <Text className="mt-[18px] [overflow-wrap:anywhere]">
          {organization === null ? "Your organization was created." : `Your organization was created at ${organization.targetOrigin}.`}
        </Text>
        {retryable ? <RetryForm csrfToken={csrfToken} /> : null}
        {organization === null ? null : (
          <div className="mt-6">
            <TextLink href={`${organization.targetOrigin}/sign-in`} data-testid="signup-tenant-sign-in">
              Sign in at your organization instead
            </TextLink>
          </div>
        )}
        <AbandonForm csrfToken={csrfToken} />
      </>
    );
  }
  const { productName, platformBaseDomain } = runtimeConfig();
  return (
    <SignupShell productName={productName} platformBaseDomain={platformBaseDomain} nav={NAV}>
      <EntryFrame id="signup-details" labelledBy="signup-details-title" layout="card" insetClassName={ready ? READY_INSET : INSET}>
        {/* The /signup card: the hairline card without a shadow and the 24px title 18px under the steps (h1 semantics and
            id unchanged); the ready view clears the card's panel classes and draws a 30px title. */}
        <EntryCard
          titleId="signup-details-title"
          title={title}
          className={ready ? READY_FRAME : "border-foreground/10 shadow-none"}
          titleClassName={ready ? READY_TITLE : steps === null ? "text-2xl sm:text-2xl" : "mt-[18px] text-2xl sm:text-2xl"}
          header={steps === null ? undefined : <StageIndicator steps={steps} label={PLATFORM_SIGNUP.progressLabel} />}
        >
          {body}
        </EntryCard>
      </EntryFrame>
    </SignupShell>
  );
}
