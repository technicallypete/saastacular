import { notFound } from "next/navigation";

import { shellBrand, tenantRequest, viewerSession } from "@/components/branding/tenant-frame";
import { RECIPIENT_INSET, RECIPIENT_NOTE, RecipientInvitation, type RecipientFact } from "@/components/enrollment/invitation-recipient";
import { InvitationJoinForm } from "@/components/enrollment/join-form";
import { EntryFrame } from "@/components/entry/entry-frame";
import { AppShell, type ShellNavItem } from "@/components/layout/app-shell";
import { runtimeConfig } from "@/lib/config";
import { isId } from "@/lib/enrollment-client";

// G058 (Plan r3 §1.6, D-3r1): the workspace-invitation landing for first-time and known recipients. Before sign-in it
// shows nothing about the invitation beyond the workspace name; the code comes from the link's fragment in the browser
// and is posted to /join/start, which keeps it in the one-use join cookie for the callback. Core decides the invitation
// after sign-in. Tenant hosts only; server-rendered and never cached.
// OS005 (Plan r5 §5.1): the recipient column (EntryFrame card band, RecipientInvitation): the eyebrow
// "Invitation · <name>", the title "Join <name>", a truthful lead before sign-in, the facts card and the secure-page
// note. "Signed in as" appears only from core's verified session read of a signed-in viewer (its display name; no
// address is in that read); before sign-in no identity is shown or implied and no invitation fact is read or stated.
// The form (its route, field names, code prefill and checks) is unchanged.
// OS005 L3h (Plan r5 §3.3, §5.1 Recipient rows): the recipient chrome of the shared frame (AppShell entryChrome with
// recipientEntry: the compact brand-only bar, no Keyboard help, no footer), as /join's entry column draws it. The brand is
// the same shellBrand read as before; no further read is made.
export const dynamic = "force-dynamic";

const NAV: ShellNavItem[] = [{ href: "#join-invitation", label: "Invitation" }];

export default async function JoinInvitationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  const { productName, platformBaseDomain } = runtimeConfig();
  const req = await tenantRequest();
  if (req.tenant === undefined) notFound();
  const viewer = await viewerSession(req);
  const name = req.tenant.label ?? productName;
  const signedIn = viewer !== undefined && viewer.ok;
  const facts: RecipientFact[] = signedIn
    ? [{ term: "Signed in as", value: viewer.value.displayName ?? "Your signed-in account", verified: true, testId: "join-invitation-signed-in" }]
    : [];
  return (
    <AppShell productName={productName} platformBaseDomain={platformBaseDomain} nav={NAV} brand={shellBrand(req, viewer, productName)} entryChrome recipientEntry>
      <EntryFrame id="join-invitation" labelledBy="join-invitation-title" layout="card" insetClassName={RECIPIENT_INSET}>
        <RecipientInvitation
          titleId="join-invitation-title"
          kicker={`Invitation · ${name}`}
          title={`Join ${name}`}
          lead={signedIn ? undefined : "The invitation is checked after you sign in, and your account is created on first sign-in when the invitation allows it."}
          facts={facts}
        >
          <InvitationJoinForm invitationId={id} label={signedIn ? "Accept" : "Sign in to accept"} />
          {signedIn ? null : (
            <p className={RECIPIENT_NOTE} data-testid="join-invitation-note">
              Sign-in happens on a secure page, then you come straight back here. Use the invited address.
            </p>
          )}
        </RecipientInvitation>
      </EntryFrame>
    </AppShell>
  );
}
