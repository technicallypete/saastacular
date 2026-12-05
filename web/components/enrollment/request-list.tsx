import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_LINK, D31_LIST, D31_NOTE, D31_PILL, D31_PILL_PRIMARY } from "@/components/settings/draft-face";
import { requestRowView, type ManagedRequest } from "@/lib/enrollment-client";
import { cn } from "@/lib/utils";

// G058 (Plan r3 §1.5–§1.6): the administrators' request list (one keyset page). Valid pending requests offer Approve and
// Deny; an expired pending request keeps Deny ("Expired, deny to resolve"); an unconsumed, unexpired approval offers
// Revoke (requestRowView). The applicant is shown by display name when core supplies one, otherwise as "Applicant" (no
// address or profile read is widened). The buttons are hints: core re-decides authority and state on every action.
// OS005 (Plan r5 §3.3): the hairline list card (D31_LIST) replaces the kit Table: the applicant's name, a 12px muted
// detail line (RowDetail), then the row's actions as pills or the link face. Same rows, order, forms and test IDs.

const LABEL = { approve: "Approve", deny: "Deny", revoke: "Revoke approval" } as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

// A core instant as its UTC day, month and year (the year kept so an older row is never ambiguous); the exact instant
// stays the <time> element's machine value.
function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// The row's detail line from the facts the list already carries: an unconsumed, unexpired approval reads "Approved
// <decided> · not yet used"; an expired pending request reads its state ("Expired, deny to resolve"); every other row
// "Requested <created> · <state>". No address, verification or profile fact is shown (core's list does not supply one).
function RowDetail({ request, state }: { request: ManagedRequest; state: string }) {
  if (request.status === "pending" && request.expired) return <>{state}</>;
  if (request.status === "approved" && !request.expired && !request.consumed && request.decidedAt !== null) {
    return (
      <>
        Approved <time dateTime={request.decidedAt}>{shortDate(request.decidedAt)}</time> · not yet used
      </>
    );
  }
  return (
    <>
      Requested <time dateTime={request.createdAt}>{shortDate(request.createdAt)}</time> · {state}
    </>
  );
}

// Approve is the primary pill, Deny the outline pill, Revoke approval the gold link face (still the form's own submit).
const ACTION_FACE = {
  approve: { variant: "default", className: `${D31_PILL_PRIMARY} max-sm:h-11` },
  deny: { variant: "outline", className: `${D31_PILL} max-sm:h-11` },
  revoke: { variant: "link", className: `h-auto p-0 text-[0.9375rem] font-normal max-sm:min-h-11 ${D31_LINK}` },
} as const;

function Action({ id, action, label, csrfToken }: { id: string; action: "approve" | "deny" | "revoke"; label: string; csrfToken: string }) {
  const face = ACTION_FACE[action];
  return (
    <form method="post" action="/organization/enrollment/action">
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="request_id" value={id} />
      <PendingSubmit label={label} pendingLabel="Saving…" variant={face.variant} className={face.className} data-testid={`enrollment-${action}`} />
    </form>
  );
}

export function RequestList({ requests, csrfToken }: { requests: ManagedRequest[]; csrfToken: string }) {
  if (requests.length === 0) {
    return (
      <p className={cn(D31_NOTE, "mt-10")} data-testid="enrollment-requests-empty">
        There are no access requests.
      </p>
    );
  }
  return (
    <ul data-testid="enrollment-requests" aria-label="Access requests" className={cn(D31_LIST, "mt-10 max-w-[760px]")}>
      {requests.map((r) => {
        const view = requestRowView(r);
        return (
          <li key={r.id} data-testid="enrollment-request-row" className="flex min-w-0 flex-wrap items-center gap-3 px-[18px] py-3.5">
            <div className="flex min-w-[180px] flex-1 flex-col gap-0.5 leading-snug">
              <span className="text-[0.9375rem] [overflow-wrap:anywhere]">{r.displayName ?? "Applicant"}</span>
              <span className="text-xs text-muted-foreground" data-testid="enrollment-request-detail">
                <RowDetail request={r} state={view.state} />
              </span>
            </div>
            {view.actions.length === 0 ? null : (
              <div className="flex flex-wrap items-center gap-2">
                {view.actions.map((action) => (
                  <Action key={action} id={r.id} action={action} label={LABEL[action]} csrfToken={csrfToken} />
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
