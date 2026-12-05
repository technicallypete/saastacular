import { Check } from "lucide-react";
import type { ReactNode } from "react";

import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL_GRID, FIELD_STACK } from "@/components/membership/field-styles";
import { TokenPrefill } from "@/components/membership/token-prefill";
import { D31_BADGE_TONE } from "@/components/settings/draft-face";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

// The recipient's invitation pages: no card chrome, one 35rem column under the entry brand; a kicker, the title, an
// optional lead line, a rounded facts card ("Signed in as", then any further fact the page is authorized to state; the
// terms in one shared column sized to the longest term), then the action. The code field (RecipientCodeField) is shown
// only when the link's fragment did not supply the code. The Accepted variant is the title over one success note with
// its check.
// Truthfulness: every fact is passed in by the page from data it already read; this module invents none. A page passes
// "Signed in as" only from core's verified session read (never before sign-in), and the Accepted variant only when core's
// current read confirms the outcome, never from a query value.

const COLUMN = "grid w-full max-w-[35rem] min-w-0 gap-[1.125rem]";
const KICKER = "m-0 font-sans text-[0.8125rem] font-semibold uppercase tracking-[0.16em] text-gold";
const TITLE = "m-0 font-sans text-[1.75rem] font-bold leading-tight tracking-normal normal-case sm:text-[1.875rem]";
const LEAD = "-mt-2.5 m-0 font-sans text-[0.8125rem] leading-normal text-muted-foreground [overflow-wrap:anywhere]";
const CARD = "rounded-2xl border border-solid border-border bg-panel px-[1.125rem] py-[1.0625rem] font-sans text-[0.9375rem]";
const FACTS = `m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 ${CARD}`;
const SUCCESS = "m-0 flex gap-2.5 rounded-2xl border border-solid border-green/60 bg-panel px-[1.125rem] py-3.5 font-sans text-[0.9375rem] leading-normal";
// The joined outcome's prominent named confirmation (bold sans, title-sized on phone too; plain text, neither a heading
// nor a live region), its one decorative round confirmation badge (the shared "ok" status tone, D31_BADGE_TONE.ok) and
// its neutral message card (the shared CARD surface: kit border and panel, no green outline).
const JOINED_NAME = "m-0 min-w-0 font-sans text-[1.5rem] font-bold leading-tight tracking-normal [overflow-wrap:anywhere] sm:text-[1.625rem]";
// Badge and name share one row (the badge left of the name); the name wraps on its own (min-w-0).
const JOINED_ROW = "flex min-w-0 items-center gap-2.5";
const JOINED_BADGE = `inline-flex size-[2.375rem] shrink-0 items-center justify-center rounded-full ${D31_BADGE_TONE.ok} sm:size-11`;
const JOINED_MESSAGE = `m-0 min-w-0 leading-normal [overflow-wrap:anywhere] ${CARD}`;

// The recipient pages' quiet notes (the secure-page note, "Not you?") and their pills.
export const RECIPIENT_NOTE = "m-0 font-sans text-[0.8125rem] leading-snug text-muted-foreground";
export const RECIPIENT_PILL = "h-10 rounded-full px-[1.125rem] text-[0.9375rem]";
// The recipient band's top inset: 16px under the 62px phone bar and 52px under the 80px desktop bar. It is EntryFrame's
// insetClassName on the recipient pages only, so the band starts under the bar and never overlaps (and hides) the phone
// bar's hairline; the shared card band (py-7 sm:py-14) is unchanged for every other entry page.
export const RECIPIENT_INSET = "max-sm:pt-4 sm:pt-[3.25rem]";
// The title sits directly under the eyebrow's line box: the column's 18px row gap is cancelled. RecipientInvitation
// only; the Accepted view's title is unchanged.
const TITLE_AFTER_KICKER = "-mt-[1.125rem]";

export type RecipientFact = { term: string; value: ReactNode; verified?: boolean; testId?: string };

export function RecipientInvitation({
  titleId,
  kicker,
  title,
  lead,
  facts,
  children,
}: {
  titleId: string;
  kicker: string;
  title: string;
  lead?: ReactNode;
  facts: RecipientFact[];
  children: ReactNode;
}) {
  return (
    <div className={COLUMN} data-testid="recipient-invitation">
      <p className={KICKER}>{kicker}</p>
      <h1 id={titleId} className={`${TITLE_AFTER_KICKER} ${TITLE}`}>
        {title}
      </h1>
      {lead === undefined ? null : (
        <p className={LEAD} data-testid="recipient-lead">
          {lead}
        </p>
      )}
      {facts.length === 0 ? null : (
        <dl className={FACTS} data-testid="recipient-facts">
          {facts.map((f) => (
            <div key={f.term} className="contents" data-testid={f.testId}>
              <dt className="text-muted-foreground">{f.term}</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                {f.value}
                {f.verified === true ? (
                  <>
                    {" "}
                    <Check aria-hidden="true" className="inline size-3.5 align-[-0.125em]" />
                    <span className="sr-only">(verified)</span>
                  </>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </div>
  );
}

// The one invitation code input of a recipient form, in its own card. The server HTML always renders it visible, so
// without JavaScript it is an ordinary required field; TokenPrefill fills it from a valid link fragment and then hides
// this card (the code stays in the form, never rendered). Without a fragment (a code received elsewhere) the card stays
// visible for pasting.
export function RecipientCodeField({ name, fieldId = "invitation-token" }: { name: string; fieldId?: string }) {
  const cardId = `${fieldId}-card`;
  return (
    <>
      <div id={cardId} className={CARD} data-testid="recipient-code">
        <Field className={FIELD_STACK}>
          <FieldLabel htmlFor={fieldId} className={FIELD_LABEL_GRID}>
            Paste the invitation code
          </FieldLabel>
          <Input id={fieldId} name={name} required autoComplete="off" spellCheck={false} aria-describedby={`${fieldId}-hint`} className={FIELD_INPUT} />
          <FieldDescription id={`${fieldId}-hint`} className={FIELD_HINT}>
            Enter the invitation code exactly as you received it.
          </FieldDescription>
        </Field>
      </div>
      <TokenPrefill fieldId={fieldId} hideId={cardId} />
    </>
  );
}

// The Accepted success note (its check and one sentence), used by RecipientAccepted.
function SuccessNote({ children }: { children: ReactNode }) {
  return (
    <div role="status" className={SUCCESS}>
      <Check aria-hidden="true" className="mt-1 size-4 shrink-0 text-green" />
      <p className="m-0">{children}</p>
    </div>
  );
}

export function RecipientAccepted({ titleId, title, children }: { titleId: string; title: string; children: ReactNode }) {
  return (
    <div className={COLUMN} data-testid="recipient-accepted">
      <h1 id={titleId} className={TITLE}>
        {title}
      </h1>
      <SuccessNote>{children}</SuccessNote>
    </div>
  );
}

// The recipient's "joined" invitation outcome as it lands on the Workspace Home (the accept route's unchanged 303 to
// /groups/<id>?status=joined). It carries no title (the Home keeps its own heading). The page renders it only after
// core's selfMembership read confirms the membership; this module decides nothing and states no fact beyond the
// membership. The page renders it before the Home, led by a prominent named confirmation, "You joined <Workspace name>",
// from the Group name the page already read. It is ordinary text, never a heading (the Home's h1 stays the page's first
// heading) and never a second live region: the message card is the outcome's one status announcement. One round
// confirmation badge (decorative, the outcome's only check) sits left of the named confirmation, then the message in a
// neutral card. No "Open <Workspace>" link follows: the Workspace Home is already rendered below on this same page.
export function RecipientJoined({ workspaceName, message }: { workspaceName: string; message: string }) {
  return (
    <div className={`mb-8 ${COLUMN}`} data-testid="recipient-joined">
      <div className={JOINED_ROW} data-testid="recipient-joined-row">
        <span aria-hidden="true" className={JOINED_BADGE} data-testid="recipient-joined-badge">
          <Check className="size-5" />
        </span>
        <p className={JOINED_NAME} data-testid="recipient-joined-name">
          You joined {workspaceName}
        </p>
      </div>
      <div role="status" className={JOINED_MESSAGE} data-testid="recipient-joined-message">
        <p className="m-0">{message}</p>
      </div>
    </div>
  );
}
