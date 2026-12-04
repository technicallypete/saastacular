import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { shellBrand, tenantRequest, type TenantRequest } from "@/components/branding/tenant-frame";
import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { AppShell, type ShellBrand, type ShellNavItem, type WorkspaceArea } from "@/components/layout/app-shell";
import { shellMode, type ShellContext, type ShellMode } from "@/components/layout/shell-context";
import {
  WorkspaceShell,
  type WorkspacePageHead,
  type WorkspacePanelSlot,
  type WorkspaceShellVariant,
  type WorkspaceViewer,
} from "@/components/layout/workspace-shell";
import { Section } from "@/components/vestive/layout";
import { Heading, Kicker, Text, TextLink } from "@/components/vestive/typography";
import { publicEnrollment } from "@/lib/enrollment-client";
import { lookupContext } from "@/lib/host";
import { session } from "@/lib/identity-client";
import type { OnboardingError } from "@/lib/onboarding-client";

// G018 (Plan r5 §1.6): the shared request and frame of the onboarding pages, following the branding page. Onboarding
// exists on a tenant host only (anything else is the fixed 404). The page's own core call is the session read (its CSRF
// token feeds the forms; core's list answers carry none); every onboarding read that follows carries a lookup request
// ID. Core alone resolves the Organization and decides every read; a refusal renders a fixed page, never a guess.
//
// Two frames: a session whose membership fact is exactly "member" (shellMode "workspace") on a tenant host gets the
// Workspace shell for its page; every other frame (sign in first, the "Not available" notices, refusals, unavailable, a
// nonmember) is the legacy AppShell. All visible nouns are fixed copy.

// The page context a frame call may carry. groupId is the only part a shell reads (the Workspace shell re-reads that
// Group itself and never trusts a label); scope and label are the page's own display facts, never forwarded.
export type FrameContext = ShellContext & Readonly<{ scope?: "group"; label?: string }>;

// The page frame. Optional trailing arguments, all from trusted server page code: the context above, the page's one
// detail panel slot, a presentation variant and the phone page header. Only the Workspace shell reads them; the legacy
// frame ignores them, so a caller that passes only children renders exactly as before.
export type Frame = (
  children: ReactNode,
  context?: FrameContext,
  panel?: WorkspacePanelSlot,
  variant?: WorkspaceShellVariant,
  pageHead?: WorkspacePageHead,
) => ReactNode;

export type OnboardingRequest =
  | { ready: false; page: ReactNode }
  | {
      ready: true;
      frame: Frame;
      // A fresh lookup request ID for each onboarding call (core keeps one completion record per request ID).
      lookup: () => ReturnType<typeof lookupContext>;
      credential: string;
      origin: string;
      csrfToken: string;
      // The viewer's own display name from this request's session answer; null when core has none. View data only.
      displayName: string | null;
      // The shell mode this request's own session read selected (the one `frame` uses): "workspace" only when that read
      // proved a member and the tenant brand is available, otherwise "legacy".
      mode: ShellMode;
      // The fixed page of a refused or failed onboarding read (not_found is the fixed 404).
      refused: (error: OnboardingError) => ReactNode;
      // The tenant's name as its frame shows it: the branding label, then the product name. Already public on this host.
      brandName: string;
    };

// config: the page's runtime configuration (components never read server configuration themselves).
type Copy = {
  area: WorkspaceArea;
  kicker: string;
  nav: ShellNavItem[];
  config: { productName: string; platformBaseDomain: string };
  // Set only by the entry-family setup and invitation callers: their legacy AppShell states (sign in first, refusals) use
  // the entry chrome (no Keyboard help). The Workspace shell frame receives the same flag; product pages leave it unset.
  entryChrome?: boolean;
  // Set only by the invitation recipient page. Every frame of the request (signed out, notices, refusals and the page) is
  // the AppShell recipient chrome (recipientEntry with entryChrome), never the Workspace shell. signedOut, when given,
  // replaces the generic "Sign in first" notice inside that chrome (it receives the tenant's public name only).
  recipientEntry?: boolean;
  signedOut?: (brandName: string) => ReactNode;
  // Set only by the New Workspace page. Its signed-out "Sign in first" notice keeps the member sign-in and, when the
  // tenant's public enrollment mode is open or request_access, also offers the existing /join entry (joinableMode).
  // invite_only or an unreadable mode keeps the notice unchanged. Ignored with recipientEntry.
  joinEntry?: boolean;
  // Set only by a Settings destination page: the same-host Settings Back href its own normal state draws. Every
  // signed-in notice this request builds then draws that Back link above its kicker. Never on "Sign in first" and never
  // on the fixed 404. Presentation only: no read, no authority. Without it every notice is unchanged.
  settingsReturn?: string;
};

// The tenant's public enrollment mode for a signed-out join offer, read exactly as /join reads it (core's public route for
// this origin, no credential). Only open and request_access are returned; a non-tenant host, a missing origin,
// invite_only and every failed or malformed read are undefined (offer nothing).
export type JoinableMode = "open" | "request_access";

export async function joinableMode(req: TenantRequest): Promise<JoinableMode | undefined> {
  if (req.tenant === undefined || req.origin === undefined) return undefined;
  const pub = await publicEnrollment(lookupContext(req.ctx), req.origin);
  if (!pub.ok) return undefined;
  return pub.value.mode === "open" || pub.value.mode === "request_access" ? pub.value.mode : undefined;
}

// The signed-out join offer: a fixed internal link to the mode-aware /join entry and the next step after it. Workspace
// creation is named only for open enrollment; a request is decided by an administrator first.
function JoinFirst({ name, mode }: { name: string; mode: JoinableMode }) {
  return (
    <div className="mt-10" data-testid="onboarding-join-entry" data-mode={mode}>
      <Text>
        {mode === "open"
          ? `New to ${name}? Join first. Then sign in again with the same account and choose Create Workspace to set up your own Workspace.`
          : `New to ${name}? Ask to join first. An administrator decides each request; once you are admitted, sign in again to continue.`}
      </Text>
      <ButtonLink href="/join" variant="outline" className="mt-6" data-testid="onboarding-join-link">
        {mode === "open" ? `Join ${name}` : "Request access"}
      </ButtonLink>
    </div>
  );
}

function Notice({ kicker, title, back, children }: { kicker: string; title: string; back?: string; children: ReactNode }) {
  return (
    <Section id="onboarding" aria-labelledby="onboarding-title">
      {back === undefined ? null : (
        <div className="mb-6 flex" data-testid="onboarding-notice-settings-back">
          <TextLink href={back}>Back to Settings</TextLink>
        </div>
      )}
      <Kicker>{kicker}</Kicker>
      <Heading level={1} id="onboarding-title" className="mt-6">
        {title}
      </Heading>
      {children}
    </Section>
  );
}

type Viewer = NonNullable<Parameters<typeof shellBrand>[1]>;

// Only the identity part of a page context reaches the Workspace shell.
function shellContextOf(context: FrameContext | undefined): ShellContext | undefined {
  return context === undefined ? undefined : { groupId: context.groupId };
}

// The Workspace shell frame of a proven member's render; both entry points build it here.
function workspaceFrameOf(w: {
  req: TenantRequest;
  credential: string;
  origin: string;
  productName: string;
  platformBaseDomain: string;
  brand: ShellBrand;
  viewer: WorkspaceViewer;
  nav: ShellNavItem[];
  area: WorkspaceArea;
  // The caller's trusted entry/setup flag (onboardingRequest's entryChrome), forwarded unchanged.
  entryChrome?: boolean;
}): Frame {
  return function workspaceFrame(
    children: ReactNode,
    context?: FrameContext,
    panel?: WorkspacePanelSlot,
    variant?: WorkspaceShellVariant,
    pageHead?: WorkspacePageHead,
  ) {
    return (
      <WorkspaceShell
        req={w.req}
        credential={w.credential}
        origin={w.origin}
        productName={w.productName}
        platformBaseDomain={w.platformBaseDomain}
        brand={w.brand}
        viewer={w.viewer}
        nav={w.nav}
        area={w.area}
        context={shellContextOf(context)}
        panel={panel}
        variant={variant}
        pageHead={pageHead}
        entryChrome={w.entryChrome}
      >
        {children}
      </WorkspaceShell>
    );
  };
}

export async function onboardingRequest({
  area,
  kicker,
  nav,
  config,
  entryChrome,
  recipientEntry,
  signedOut,
  joinEntry,
  settingsReturn,
}: Copy): Promise<OnboardingRequest> {
  const { productName, platformBaseDomain } = config;
  const req = await tenantRequest();
  if (req.tenant === undefined) notFound();
  const recipient = recipientEntry === true;
  const brandName = req.tenant.label ?? productName;
  const frameFor = (frameBrand: ShellBrand | undefined): Frame =>
    function frame(children: ReactNode) {
      return (
        <AppShell
          productName={productName}
          platformBaseDomain={platformBaseDomain}
          nav={nav}
          brand={frameBrand}
          area={area}
          entryChrome={entryChrome === true || recipient ? true : undefined}
          recipientEntry={recipient ? true : undefined}
        >
          {children}
        </AppShell>
      );
    };
  // The signed-out "Sign in first" frame (never the recipient chrome) is the tenant entry's chrome: the entry brand (no
  // anonymous "Sign in" indicator: the body form is the one Sign in), no Keyboard help, the Primary links quiet (in the
  // DOM and Tab order, shown on focus) so the appearance control ends the brand row at every width.
  const signedOutFrame: Frame = (children: ReactNode) => {
    const brand = shellBrand(req, undefined, productName);
    return (
      <AppShell
        productName={productName}
        platformBaseDomain={platformBaseDomain}
        nav={nav}
        brand={brand && { ...brand, entry: true }}
        area={area}
        quietPrimary
        entryChrome
      >
        {children}
      </AppShell>
    );
  };
  const signInFirstWith = (join?: JoinableMode) =>
    (recipient ? frameFor(shellBrand(req, undefined, productName)) : signedOutFrame)(
      recipient && signedOut !== undefined ? (
        signedOut(brandName)
      ) : (
        <Notice kicker={kicker} title="Sign in first">
          <Text className="mt-10" data-testid="onboarding-sign-in-first">
            Sign in to this workspace to see its Groups and Business Profiles.
          </Text>
          {/* G018 M1 (D4): the existing guarded login form, as on the sign-in page and the tenant entry. */}
          <form method="post" action="/auth/login" className="mt-10">
            <PendingSubmit label="Sign in" pendingLabel="Signing in…" />
          </form>
          {join === undefined ? null : <JoinFirst name={brandName} mode={join} />}
        </Notice>
      ),
    );
  const signInFirst = signInFirstWith();
  // Only a joinEntry page reads the public mode, and only for its signed-out answers.
  const signedOutPage = async () => (joinEntry === true && !recipient ? signInFirstWith(await joinableMode(req)) : signInFirst);
  if (req.credential === undefined || req.origin === undefined) return { ready: false, page: await signedOutPage() };
  const viewer = await session(req.ctx, req.credential, req.origin);
  if (!viewer.ok && viewer.error === "unauthenticated") return { ready: false, page: await signedOutPage() };
  if (!viewer.ok && viewer.error === "unknown_host") notFound();
  // Every signed-in notice (never "Sign in first" above) draws the caller's Settings Back when it passed one.
  const messageIn = (frame: Frame, title: string, text: string) =>
    frame(
      <Notice kicker={kicker} title={title} back={settingsReturn}>
        <StatusMessage message={text} className="mt-10" />
      </Notice>,
    );
  const notAvailable = "This is not available for your account in this workspace.";
  const unavailableText = "This is unavailable right now. Please try again later.";
  if (!viewer.ok) return { ready: false, page: messageIn(frameFor(shellBrand(req, viewer, productName)), "Not available", unavailableText) };
  const brand = shellBrand(req, viewer, productName);
  // The recipient chrome never selects the Workspace shell.
  const workspace = !recipient && shellMode(viewer) === "workspace" && brand !== undefined;
  // The legacy frame: every notice of this request (and the page frame unless shellMode selects the Workspace shell).
  const legacy = frameFor(brand);
  const credential = req.credential;
  const origin = req.origin;
  const { userId, displayName, csrfToken } = viewer.value;
  const frame: Frame =
    workspace && brand !== undefined
      ? workspaceFrameOf({
          req,
          credential,
          origin,
          productName,
          platformBaseDomain,
          brand,
          viewer: { userId, displayName, csrfToken },
          nav,
          area,
          entryChrome,
        })
      : legacy;
  const message = (title: string, text: string) => messageIn(legacy, title, text);
  const unavailable = () => message("Not available", unavailableText);
  const refused = (error: OnboardingError): ReactNode => {
    if (error === "unauthenticated") return signInFirst;
    if (error === "not_found" || error === "origin_rejected") notFound();
    if (error === "not_available" || error === "forbidden") return message("Not available", notAvailable);
    return unavailable();
  };
  return {
    ready: true,
    frame,
    lookup: () => lookupContext(req.ctx),
    credential,
    origin,
    csrfToken,
    displayName,
    mode: workspace ? "workspace" : "legacy",
    refused,
    brandName,
  };
}

// The authenticated frame for a page that has already made its own session read (Account). It reuses that page's tenant
// request and session answer, together with the credential and origin that answer was read for, and makes no second
// session read. It returns the Workspace shell frame only when that answer proves a member (shellMode "workspace") on a
// tenant host with an available brand; otherwise undefined, and the caller keeps its own legacy frame unchanged.
export type ReadSession = { req: TenantRequest; viewer: Viewer; credential: string; origin: string };

export async function sessionFrame(
  { area, nav, config }: Pick<Copy, "area" | "nav" | "config">,
  { req, viewer, credential, origin }: ReadSession,
): Promise<Frame | undefined> {
  if (req.tenant === undefined || !viewer.ok || shellMode(viewer) !== "workspace") return undefined;
  const brand = shellBrand(req, viewer, config.productName);
  if (brand === undefined) return undefined;
  const { userId, displayName, csrfToken } = viewer.value;
  return workspaceFrameOf({
    req,
    credential,
    origin,
    productName: config.productName,
    platformBaseDomain: config.platformBaseDomain,
    brand,
    viewer: { userId, displayName, csrfToken },
    nav,
    area,
  });
}

// One query parameter as a string, or undefined when absent or repeated.
export function param(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
