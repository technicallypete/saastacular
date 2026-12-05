"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { focusPending } from "./invitation-submit-form";

// G115 E08 (dedicated Invite and Created views): the Organization Invite view is its own route, so Done and "Check pending
// invitations" return to the members page by in-app navigation instead of refreshing the embedded form in place. This
// module carries that return across the one navigation: an in-memory hand-off (module state of this browser tab only;
// never a URL, history entry, storage or log) that the members page consumes once when it mounts, to focus the pending
// invitations and leave Done's status sentence. It never holds a link or token: only the sentence naming the recipient
// (the address the issuer typed), exactly what the embedded form showed.

let handOff: { notice?: string } | null = null;

// Called by the Invite view immediately before it navigates back to the members page.
export function returnToPending(notice?: string) {
  handOff = { notice };
}

// Rendered by the members page before its pending invitations: consumes a waiting hand-off once on mount. The first
// render reads the hand-off through the lazy state initialiser (read only, so a repeated initialiser call sees the same
// value; the hand-off is only ever set right before an in-app navigation, so no server-rendered markup can disagree);
// the mount effect then clears it and focuses the pending invitations, with no state update inside the effect.
//
// G115 B3m (Draft 3.1 Organization and Workspace Members-After frames): the notice sits at the top of the directory. On
// the Organization page the pending invitations are their own filter view (?view=pending): when the hand-off arrives on
// the Members view (pendingView given), this replaces the location with that GET view (no new history entry, no POST
// repeated) and leaves the hand-off waiting; the members view keys this component by its view, so the pending view's
// fresh instance consumes it there (notice + focus).
// Supervisor ruling e0b77a9f (5), owner direction: the notice no longer carries a "Show pending invitations" link (the
// pending list is already the view the notice sits on, and Done focuses it), so there is no pendingHref.
export function PendingArrival({ pendingView }: { pendingView?: `/${string}` }) {
  const router = useRouter();
  const [arrived] = React.useState<{ notice?: string } | null>(() => handOff);
  React.useEffect(() => {
    if (arrived === null) return;
    if (pendingView !== undefined) {
      router.replace(pendingView, { scroll: false });
      return;
    }
    handOff = null;
    focusPending();
  }, [arrived, pendingView, router]);
  const notice = arrived?.notice;
  if (notice === undefined || pendingView !== undefined) return null;
  // G115 AC5 MB (Draft 3.1 Organization and Workspace Members-After frames): the drawn confirmation leads with a check
  // mark (decorative; the sentence carries the meaning) in the body size, on the success note's faint green border and
  // tint (the app-owned --d31-note-ok family, as settings/draft-face.ts D31_NOTE_TONE.ok). The sentence takes the row's
  // width beside the mark. G115 AC5 MB follow-up (M-*-After-Phone): below sm the note is compacted to the drawn height
  // (14px over it (M-WS-Members-After-Phone), 12px padding, snug leading); the sentence is the unchanged copy. From lg the
  // note starts 17px under the subtitle (M-WS-Members-After y120 -> y153).
  return (
    <p
      role="status"
      className="m-0 mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl border border-solid border-(color:--d31-note-ok)/40 bg-(color:--d31-note-ok)/[0.06] px-4 py-3 font-sans text-sm leading-snug [overflow-wrap:anywhere] sm:mt-6 sm:gap-y-1 sm:py-3.5 sm:text-[0.9375rem] sm:leading-normal lg:mt-[17px]"
      data-testid="invitation-created-notice"
    >
      <Check aria-hidden="true" className="size-4 shrink-0 text-(color:--d31-note-ok)" />
      <span className="min-w-0 flex-1">{notice}</span>
    </p>
  );
}

// The members page's former in-page Invite anchor (<members path>#invite-title; the owned hints now link the Invite view
// directly) still opens the dedicated Invite view for an old bookmark or outside link: with script the anchor is
// replaced by that view (no new history entry). Without script the anchor lands on the title row's Invite member link
// (its wrapper carries the same id).
//
// The anchor is consumed once per document. Next's client router learns the hard-loaded route with its full initial URL,
// fragment included, and re-applies that fragment to every later soft navigation back to the same members page (Done,
// "Check pending invitations", Back and Cancel from the Invite view). Re-reading it there would bounce the person straight
// back to the Invite view. So the fragment is first dropped from its own history entry (query and existing history state
// kept), then the one redirect runs; a re-applied fragment is only dropped again.
const LEGACY_ANCHOR = "#invite-title";
let anchorConsumed = false;

function dropLegacyAnchor() {
  // Next's own entry markers are left out of the copied state so that its patched replaceState treats this as an
  // external change and moves its router URL to the hashless one too (re-attaching its internal router tree itself);
  // every other history state value is kept as it is.
  const state: Record<string, unknown> = { ...((window.history.state ?? {}) as Record<string, unknown>) };
  delete state.__NA;
  delete state._N;
  window.history.replaceState(state, "", `${window.location.pathname}${window.location.search}`);
}

export function InviteAnchorRedirect({ href }: { href: `/${string}` }) {
  const router = useRouter();
  React.useEffect(() => {
    if (window.location.hash !== LEGACY_ANCHOR) return;
    dropLegacyAnchor();
    if (anchorConsumed) return;
    anchorConsumed = true;
    router.replace(href);
  }, [router, href]);
  return null;
}
