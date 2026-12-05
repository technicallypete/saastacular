"use client";

import * as React from "react";

// G115 Draft 3 (the Organization and Workspace Created phone frames, M-WS-Created-Phone): the dedicated phone bar names
// the current view, "Invite a member" then "Invitation created". The Created view replaces the Invite view in place (E-1:
// no URL change, so the server-set route title cannot follow it); this module carries only the fixed view title (never
// the link, the address or any secret) from the view to the bar's title slot. Module state, no persistence; it resets
// when the view leaves.
type Listener = () => void;
let current: string | null = null;
const listeners = new Set<Listener>();

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setInvitationBarTitle(title: string | null): void {
  if (current === title) return;
  current = title;
  for (const listener of listeners) listener();
}

// The bar's title text: the view's title once a view has set one, otherwise the route's server title (also the
// server-rendered and no-script text).
export function InvitationBarTitle({ initial }: { initial: string }) {
  const title = React.useSyncExternalStore(
    subscribe,
    () => current ?? initial,
    () => initial,
  );
  return <>{title}</>;
}
