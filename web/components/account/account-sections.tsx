import { ChevronRight, TriangleAlert } from "lucide-react";

import { ConnectionManager } from "@/components/account/connection-manager";
import { ProfileSection } from "@/components/account/profile-section";
import { StatusMessage } from "@/components/account/status-message";
import { WorkspaceAddress } from "@/components/account/workspace-address";
import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { PageHeading } from "@/components/layout/page-heading";
import { PAGE_COLUMN } from "@/components/layout/surfaces";
import { SettingsBackLink } from "@/components/settings/settings-back-link";
import {
  D31_CARD,
  D31_CARD_TITLE,
  D31_HINT,
  D31_KV,
  D31_LIST,
  D31_NOTE_BOX,
  D31_NOTE_TONE,
  D31_PILL,
  D31_ROW,
  type D31NoteTone,
} from "@/components/settings/draft-face";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Section } from "@/components/vestive/layout";
import type { SessionView } from "@/lib/identity-client";
import type { OwnProfile, ProfileResult } from "@/lib/profile-client";
import type { RequestContext } from "@/lib/request-context";
import type { Nav } from "@/lib/settings-model";
import { cn } from "@/lib/utils";

// G063 (Plan r1 §5.2): the signed-in body of My Account, shared by /account and the test-only rendered fixture
// (/account-fixtures, D-5): the Session section (name, multi-factor status, session times, the retirement notice and the
// management links), the shared MCP connection manager and the Sign-out section with its three forms. It reads no
// cookies or headers: /account resolves the session, its notices and every flag, and passes them in. The connection
// manager makes the one extra core call (the list) and reduces its failures inside its own section, so Session and
// Sign-out always render. G074 (Plan r3.1 §3.10): the Profile section (the user's own name and avatar forms) follows
// Session, before the connection manager; the page passes its own-profile read and raw profile_status parameter in.
// OS005 L4f (Plan r5 §3.4; presentation only): the Settings-page card layout. The page title, then the Profile card, the
// Session card (its notice, the session facts with the OS008 Workspace address row, the retirement notice and the three
// sign-out forms as outline pills, #sign-out inside it), the "AI connections" row (a same-page link to the embedded
// manager) and the retained management links as a card; the shared connection manager follows. Every form, action,
// field, CSRF token, anchor and test ID is unchanged. Provider is the fixed sign-in provider these forms name (WorkOS); no
// email address or provider account detail is shown.

const WHEN = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function when(iso: string) {
  return <time dateTime={iso}>{`${WHEN.format(new Date(iso))} UTC`}</time>;
}

type Param = string | string[] | undefined;

export type AccountSectionsProps = {
  value: SessionView;
  // A fixed account notice chosen by the page from its closed table, or undefined.
  notice: string | undefined;
  // OS005 L4f: the notice's note tone, chosen by the page from the same closed status (a refused sign-in is the bad
  // note); absent, the plain notice.
  noticeTone?: D31NoteTone;
  soleOwned: { count: number; truncated: boolean } | undefined;
  manages: boolean;
  // The connection manager's inputs: the request context for its list call, this request's session credential and
  // origin, and the raw mcp_cursor and mcp_status parameters (validated by the manager, never reflected).
  mcp: { ctx: RequestContext; credential: string; origin: string; cursor: Param; status: Param };
  // G074: the own-profile read (or the fixture's scripted answer) and the raw profile_status parameter (validated by the
  // section, never reflected).
  profile: { result: ProfileResult<OwnProfile>; status: Param };
  // OS008 (Plan r3 §5.3): the workspace's shareable origin on a tenant host (core's friendly origin while it redirects,
  // otherwise this request's own origin), or undefined where there is no tenant (no row).
  workspaceAddress?: string;
  // OS005 polish (Beginify G121 W3 parity): the Settings navigation carrier of the Workspace-shell frame. When set, the
  // header opens with Back to Settings (hidden below lg when phoneBar, where the shell's page bar draws the Back).
  nav?: Nav;
  phoneBar?: boolean;
};

// OS005 L4f (DESIGN R27): the Settings-page column (form width, 720px between the gutters), with the frames' 14px rhythm
// between its parts, on the kit Section so the shell's page-top offset applies.
const SETTINGS_PAGE_COLUMN = `flex min-w-0 flex-col gap-3.5 ${PAGE_COLUMN.form}`;

// The retirement notice's warn note face (the frame's .note .n-warn): the tone border and a leading icon coloured through
// the kit Alert's own child svg variant.
const WARN_NOTE = cn(D31_NOTE_BOX, D31_NOTE_TONE.warn.box, "text-foreground *:[svg]:text-(color:--d31-note-warn)");

export function AccountSections({ value, notice, noticeTone, soleOwned, manages, mcp, profile, workspaceAddress, nav, phoneBar = false }: AccountSectionsProps) {
  return (
    <Section data-testid="account-page" containerClassName={SETTINGS_PAGE_COLUMN}>
      <header className="flex min-w-0 flex-col items-start gap-2">
        {nav === undefined ? null : (
          <div className={phoneBar ? "flex max-lg:hidden" : "flex"}>
            <SettingsBackLink nav={nav} />
          </div>
        )}
        <PageHeading level={1} scale="app" id="account-title" className="m-0 text-foreground [overflow-wrap:anywhere]">
          Your account
        </PageHeading>
      </header>
      <ProfileSection result={profile.result} csrfToken={value.csrfToken} status={profile.status} />
      <section id="session" aria-labelledby="session-title" className={D31_CARD}>
        <h2 id="session-title" className={D31_CARD_TITLE}>
          Session
        </h2>
        <StatusMessage message={notice} tone={noticeTone} />
        <dl className={D31_KV}>
          <dt>Name</dt>
          <dd data-testid="display-name">{value.displayName ?? "Not provided"}</dd>
          <dt>Signed in</dt>
          <dd>{when(value.authTime)}</dd>
          <dt>Session expires</dt>
          <dd data-testid="session-expires">{when(value.expiresAt)}</dd>
          <dt>Provider</dt>
          <dd>WorkOS</dd>
          <dt>Multi-factor status</dt>
          <dd data-testid="mfa-status">Not verified by this application</dd>
          {workspaceAddress === undefined ? null : (
            <>
              <dt>Workspace address</dt>
              <dd>
                <WorkspaceAddress origin={workspaceAddress} />
              </dd>
            </>
          )}
        </dl>
        {soleOwned === undefined ? null : (
          <Alert className={WARN_NOTE} data-testid="retirement-notice">
            <TriangleAlert aria-hidden="true" className={D31_NOTE_TONE.warn.icon} />
            <AlertDescription className="text-foreground">
              {`You are the only owner of ${soleOwned.truncated ? "at least " : ""}${soleOwned.count} ${soleOwned.count === 1 ? "workspace or Group" : "workspaces or Groups"}. Before this account can be retired, transfer ownership in each workspace first.`}
            </AlertDescription>
          </Alert>
        )}
        <div id="sign-out" role="group" aria-labelledby="sign-out-title" className="flex min-w-0 flex-col gap-2.5 pt-1">
          <h3 id="sign-out-title" className="sr-only">
            Sign out
          </h3>
          <div className="flex min-w-0 flex-wrap gap-2.5">
            <form method="post" action="/auth/logout" className="contents">
              <input type="hidden" name="csrf_token" value={value.csrfToken} />
              <PendingSubmit label="Sign out" pendingLabel="Signing out…" variant="outline" className={D31_PILL} title="End this session in this browser." />
            </form>
            <form method="post" action="/auth/logout-all" className="contents">
              <input type="hidden" name="csrf_token" value={value.csrfToken} />
              <PendingSubmit
                label="Sign out everywhere"
                pendingLabel="Signing out everywhere…"
                variant="outline"
                className={D31_PILL}
                title="End every session of this account in this application, on every device."
              />
            </form>
            <form method="post" action="/auth/provider-logout" className="contents">
              <input type="hidden" name="csrf_token" value={value.csrfToken} />
              <PendingSubmit
                label="Sign out and revoke WorkOS session"
                pendingLabel="Signing out…"
                variant="outline"
                className={`${D31_PILL} max-w-full whitespace-normal`}
                title="End this session and revoke the WorkOS session for this sign-in."
              />
            </form>
          </div>
          <p className={D31_HINT}>Signing out never changes ownership of a workspace or Group.</p>
        </div>
      </section>
      <ul className={D31_LIST} aria-label="More account settings">
        <li>
          <a href="#mcp-connections" className={D31_ROW} data-testid="account-ai-row">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span>AI connections</span>
              <span className="text-xs text-muted-foreground">External AI clients</span>
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </a>
        </li>
      </ul>
      {manages ? (
        <section aria-labelledby="account-admin-title" className={D31_CARD}>
          <h2 id="account-admin-title" className={D31_CARD_TITLE}>
            Workspace administration
          </h2>
          <div className="flex min-w-0 flex-wrap gap-2.5">
            <ButtonLink href="/organization/branding" data-testid="account-branding-link" variant="outline" className={D31_PILL}>
              Manage workspace branding
            </ButtonLink>
            {/* OS008 (Plan r3 §5.2): the workspace's generated and friendly addresses, directly after branding; the
                Domains page itself serves only an Organization owner or admin (anyone else gets the fixed 404). */}
            <ButtonLink href="/organization/domains" data-testid="account-domains-link" variant="outline" className={D31_PILL}>
              Domains
            </ButtonLink>
            {/* G060 (Plan r0 §1.6): the Group-administration setting has the same audience as the branding view
                (an Organization owner or admin); its own page decides what each sees. */}
            <ButtonLink href="/organization/group-authority" data-testid="account-group-authority-link" variant="outline" className={D31_PILL}>
              Group administration
            </ButtonLink>
            {/* G020 (Plan r2 §1.5; Q-S0-1 option (a)): the Organization's labels, for the same audience; its own page
                decides what each sees. */}
            <ButtonLink href="/organization/labels" data-testid="account-labels-link" variant="outline" className={D31_PILL}>
              Workspace labels
            </ButtonLink>
          </div>
        </section>
      ) : null}
      <ConnectionManager page="account" ctx={mcp.ctx} credential={mcp.credential} origin={mcp.origin} cursor={mcp.cursor} status={mcp.status} />
    </Section>
  );
}
