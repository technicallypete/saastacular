"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { PendingSubmit } from "@/components/controls/pending-submit";
import { FieldLegend, FieldSet } from "@/components/ui/field";

// OS008 (Plan r3 §5.1; ports G123): the owner/admin choice between the workspace's generated address and its friendly
// address. A native <form method="post"> with the hidden CSRF token and ONE radio group ("address") of two NATIVE radio
// inputs inside the kit FieldSet, each wrapped with its row name and read-only host[:port] in a <label> so the whole row
// selects. Deviation from Plan A4 (recorded): the kit radio behind components/controls/radio-choice.tsx is a Base UI
// radio that cannot change the choice without script, so this form keeps G123's settled exception — native inputs that
// take the kit radio's size and colour tokens. No kit file is edited. Selecting edits form state only; Save applies it.
//
// Without script the native POST saves and the route answers 303 back to the page with ?status=. With script the same
// body is posted to the same route asking for its JSON answer: the fixed sentence it returns is shown in this form's
// status region, the page re-reads core (router.refresh()), and the URL, host and session do not change. An answer
// outside the closed shape is "Outcome unknown", never success. This file is a client module: it imports no server-only
// module (copy that the server owns arrives as props).

export type DomainsFormProps = {
  action: string;
  csrfToken: string;
  // The saved choice (Friendly only while it redirects) and whether Friendly can be saved now.
  selected: "generated" | "friendly";
  friendlyAvailable: boolean;
  generatedHost: string | null;
  friendlyHost: string | null;
  unavailableText: string;
};

const LIST = "m-0 grid list-none divide-y divide-border overflow-hidden rounded-2xl border border-border p-0";
const ROW =
  "flex min-h-[52px] min-w-0 cursor-pointer items-center gap-3 px-4 py-2.5 text-foreground hover:bg-muted/50 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:hover:bg-transparent";
// The kit radio's circle (size-4, bg-input/90, primary when checked, the primary-foreground dot of size-2 / dark
// size-2.5, disabled at 50%) on the native input.
const RADIO =
  "peer relative size-4 shrink-0 cursor-pointer appearance-none rounded-2xl border border-transparent bg-input/90 outline-none checked:bg-primary dark:checked:bg-primary disabled:cursor-not-allowed disabled:opacity-50 before:absolute before:top-1/2 before:left-1/2 before:size-2 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:content-[''] checked:before:bg-primary-foreground dark:before:size-2.5";
const TITLE = "block font-sans text-sm font-medium";
const HOST = "block break-all font-sans text-sm text-muted-foreground";

const ANSWER_MAX_CHARS = 1024;
const SAVE_TIMEOUT_MS = 15_000;
const UNKNOWN = "Your request may or may not have completed. Check the current address before trying again.";

// The route's JSON answer: exactly {outcome: "saved", status, message} or {outcome: "refused" | "unknown", message}, the
// message a short fixed sentence. Anything else is the unknown outcome.
function readAnswer(text: string): string {
  if (text.length > ANSWER_MAX_CHARS) return UNKNOWN;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return UNKNOWN;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return UNKNOWN;
  const o = body as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(",");
  if (typeof o.message !== "string" || o.message === "" || o.message.length > 300) return UNKNOWN;
  if (o.outcome === "saved" && keys === "message,outcome,status" && (o.status === "friendly" || o.status === "generated")) return o.message;
  if ((o.outcome === "refused" || o.outcome === "unknown") && keys === "message,outcome") return o.message;
  return UNKNOWN;
}

export function DomainsForm(props: DomainsFormProps) {
  const router = useRouter();
  const [round, setRound] = React.useState(0);
  const [message, setMessage] = React.useState("");
  const busy = React.useRef(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") body.append(name, value);
    }
    let text = "";
    try {
      const res = await fetch(event.currentTarget.action, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
      });
      text = (res.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json") ? await res.text() : "";
    } catch {
      text = "";
    }
    setMessage(readAnswer(text));
    busy.current = false;
    // A fresh Save button (its pending state ends) and radios restarted from the state core reports after the refresh.
    setRound((n) => n + 1);
    router.refresh();
  };

  const unavailableId = "domains-friendly-unavailable";
  return (
    <form method="post" action={props.action} onSubmit={onSubmit} className="mt-10 grid max-w-xl gap-6" data-testid="domains-form">
      <input type="hidden" name="csrf_token" value={props.csrfToken} />
      <FieldSet key={`${props.selected}:${round}`} className="m-0 min-w-0 gap-3 border-0 p-0">
        <FieldLegend id="domains-legend">Workspace address</FieldLegend>
        <ul className={LIST}>
          <li>
            <label className={ROW} data-testid="domains-generated-row">
              <input type="radio" name="address" value="generated" defaultChecked={props.selected === "generated"} className={RADIO} data-testid="domains-generated" />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className={TITLE}>Generated address</span>
                {props.generatedHost === null ? null : (
                  <span className={HOST} data-testid="domains-generated-host">
                    {props.generatedHost}
                  </span>
                )}
              </span>
            </label>
          </li>
          <li>
            <label className={ROW} data-testid="domains-friendly-row">
              <input
                type="radio"
                name="address"
                value="friendly"
                defaultChecked={props.selected === "friendly"}
                disabled={!props.friendlyAvailable}
                aria-describedby={props.friendlyAvailable ? undefined : unavailableId}
                className={RADIO}
                data-testid="domains-friendly"
              />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className={TITLE}>Friendly address</span>
                {props.friendlyHost === null ? null : (
                  <span className={HOST} data-testid="domains-friendly-host">
                    {props.friendlyHost}
                  </span>
                )}
              </span>
            </label>
          </li>
        </ul>
        {props.friendlyAvailable ? null : (
          <p id={unavailableId} className="m-0 font-sans text-sm text-muted-foreground" data-testid="domains-friendly-unavailable">
            {props.unavailableText}
          </p>
        )}
      </FieldSet>
      <div>
        <PendingSubmit key={round} label="Save" pendingLabel="Saving…" data-testid="domains-save" />
      </div>
      <p role="status" aria-live="polite" className="m-0 font-sans text-sm empty:hidden" data-testid="domains-status">
        {message}
      </p>
    </form>
  );
}
