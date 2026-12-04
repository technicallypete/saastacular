import { StatusMessage } from "@/components/account/status-message";
import { RECIPIENT_INSET, RECIPIENT_NOTE, RecipientInvitation, type RecipientFact } from "@/components/enrollment/invitation-recipient";
import { EntryFrame } from "@/components/entry/entry-frame";
import { AcceptForm } from "@/components/membership/accept-form";
import { Expires } from "@/components/membership/invitation-list";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest } from "@/components/onboarding/onboarding-frame";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { INVALID_INVITATION } from "@/lib/enrollment-client";
import { getInvitation, isId, ROLE_LABELS } from "@/lib/membership-client";

// G019 (Plan r1 §1.6): one invitation's acceptance page, showing what core lets this recipient read. A pending Workspace
// invitation offers the accept form; an Organization invitation directs the recipient to its original invitation link;
// any other state is stated, never accepted. Server-rendered and never cached.
// G060 owner amendment (Option B): a malformed id (never sent to core) and core's closed not_found (nonexistent,
// foreign and wrong-recipient ids are one answer) render the same fixed INVALID_INVITATION sentence in this page's frame
// instead of the fixed 404, so the page never says whether an invitation exists or whom it was for. Sign-in, the
// context checks of the shared frame, other refusals and infrastructure failures keep their existing handling.
// OS005 (Plan r5 §5.1): every state renders in the recipient column (EntryFrame card band, RecipientInvitation). A
// pending Workspace invitation: "Join a Workspace" (the recipient read has no Workspace name), the facts card from this
// request's reads only (the signed-in viewer, the role, the sender when core supplies one, the expiry), then AcceptForm.
// Other states keep the "Invitation" title and their fixed sentences. The recipient chrome, the signed-out view, the
// Organization name in the eyebrow and the viewer's display name come with the shared frame's contract (L2) and are
// not read here: until then the eyebrow is "Invitation" and "Signed in as" states only that a verified session exists.
export const dynamic = "force-dynamic";

const KICKER = "Invitation";

export default async function InvitationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Invitation", nav: [{ href: "#invitation", label: "Invitation" }] });
  if (!r.ready) return r.page;
  const inv = isId(id) ? await getInvitation(r.lookup(), r.credential, r.origin, id) : ({ ok: false, error: "not_found" } as const);
  if (!inv.ok && inv.error !== "not_found") return r.refused(asOnboardingError(inv.error));
  if (inv.ok && inv.value.scope !== "organization" && inv.value.status === "pending") {
    const v = inv.value;
    const facts: RecipientFact[] = [
      { term: "Signed in as", value: "Your signed-in account", testId: "invitation-signed-in" },
      { term: "Role", value: ROLE_LABELS[v.role] },
      ...(v.issuerDisplayName === null ? [] : [{ term: "Invited by", value: v.issuerDisplayName }]),
      { term: "Expires", value: <Expires iso={v.expiresAt} /> },
    ];
    return r.frame(
      <EntryFrame id="invitation" labelledBy="invitation-title" layout="card" insetClassName={RECIPIENT_INSET}>
        <RecipientInvitation titleId="invitation-title" kicker={KICKER} title="Join a Workspace" facts={facts}>
          <AcceptForm invitationId={v.id} csrfToken={r.csrfToken} />
        </RecipientInvitation>
      </EntryFrame>,
    );
  }
  const message = !inv.ok
    ? INVALID_INVITATION
    : inv.value.scope === "organization"
      ? "To accept this Organization invitation, open the original invitation link."
      : "This invitation can no longer be accepted (it has expired, was revoked or was already used).";
  return r.frame(
    <EntryFrame id="invitation" labelledBy="invitation-title" layout="card" insetClassName={RECIPIENT_INSET}>
      <RecipientInvitation titleId="invitation-title" kicker={KICKER} title="Invitation" facts={[]}>
        <StatusMessage message={message} />
        <p className={RECIPIENT_NOTE}>
          <TextLink href="/invitations">Your invitations</TextLink>
        </p>
      </RecipientInvitation>
    </EntryFrame>,
  );
}
