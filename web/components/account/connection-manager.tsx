import { CircleAlert } from "lucide-react";

import { StatusMessage } from "@/components/account/status-message";
import { ButtonLink } from "@/components/controls/button-link";
import { FIELD } from "@/components/controls/field-variants";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { PageHeading } from "@/components/layout/page-heading";
import { PAGE_COLUMN } from "@/components/layout/surfaces";
import {
  D31_BADGE,
  D31_BADGE_TONE,
  D31_CARD,
  D31_CARD_TITLE,
  D31_FIELDS,
  D31_H2,
  D31_HINT,
  D31_LINK,
  D31_LIST,
  D31_NOTE,
  D31_NOTE_BOX,
  D31_NOTE_TONE,
  D31_PILL,
  D31_PILL_PRIMARY,
} from "@/components/settings/draft-face";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/vestive/layout";
import { isListCursor, listConnections, type ConnectionList, type ConnectionView, type McpResult, type ReturnTarget } from "@/lib/mcp-client";
import type { RequestContext } from "@/lib/request-context";
import { cn } from "@/lib/utils";

// G063 (Plan r1 §5.1): the one shared, server-rendered MCP connection manager, embedded in My Account (/account, through
// AccountSections) and in the compatibility page (/connections/mcp). It lists the signed-in member's own live
// connections in this host's Organization (newest first, 100 per page, opaque cursor), with each row's friendly name
// (escaped React text; "Unnamed connection" when none) kept separate from the actually bound client, a rename form and
// a revoke form per row, and a create form with an optional name. Every form carries this session's CSRF token and the
// closed return_to of its page. It makes at most one core call (the list) and reduces every failure to a closed state
// rendered inside its own section, so a failed list never breaks the rest of the embedding page. No cookie access, no client
// component of its own and nothing read from the request is reflected: status notices come from a closed table.
// OS005 L4f (Plan r5 §3.4; presentation only): the frames' A-MCP face. The list is a bordered card of hairline rows, the
// create form a panel card, notices the frames' notes; the compatibility page draws the Settings-page column itself and
// on My Account the manager sits in the account page's column. Every server call, form, action, field, hidden input,
// anchor and test ID is unchanged.

export type ManagerPage = ReturnTarget;

// Page-specific anchors, headings and links: the compatibility page keeps its existing ids and query parameters
// (cursor, status); My Account uses its own (mcp_cursor, mcp_status), disjoint from its account notices.
const PAGES: Readonly<Record<ManagerPage, { list: string; listTitle: string; create: string; createTitle: string; newest: string; older: (cursor: string) => string }>> = {
  connections: {
    list: "connections",
    listTitle: "mcp-title",
    create: "create",
    createTitle: "create-title",
    newest: "/connections/mcp",
    older: (cursor) => `/connections/mcp?cursor=${encodeURIComponent(cursor)}`,
  },
  account: {
    list: "mcp-connections",
    listTitle: "mcp-connections-title",
    create: "mcp-create",
    createTitle: "mcp-create-title",
    newest: "/account#mcp-connections",
    older: (cursor) => `/account?mcp_cursor=${encodeURIComponent(cursor)}#mcp-connections`,
  },
};

// The closed setup outcomes a form route may redirect with (its page's status parameter); an unknown or repeated value
// shows nothing.
const STATUS: Readonly<Record<string, string>> = {
  created: "A new connection was created. Paste its URL into your AI client soon to finish setup; an unused connection expires.",
  revoked: "The connection was revoked. It can never be used again.",
  renamed: "The connection's name was saved.",
  invalid_name: "That name was not saved. Use up to 80 characters without line breaks or control characters. Nothing was changed.",
};

const WHEN = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function when(iso: string) {
  return <time dateTime={iso}>{`${WHEN.format(new Date(iso))} UTC`}</time>;
}

type Param = string | string[] | undefined;

export type ConnectionManagerProps = {
  page: ManagerPage;
  ctx: RequestContext;
  credential: string;
  origin: string;
  // The page's raw cursor and status parameters (cursor/status on the compatibility page, mcp_cursor/mcp_status on My
  // Account); validated here, never reflected.
  cursor: Param;
  status: Param;
  // The compatibility page's own list answer (it decides its whole-page branches from it), so the page still makes one
  // core call; My Account omits it and the component makes the call.
  preloaded?: McpResult<ConnectionList>;
};

// OS005 L4f (DESIGN R27): the Settings-page column (form width, 720px between the gutters), with the frames' 14px rhythm
// between its parts, on the kit Section so the shell's page-top offset applies.
const SETTINGS_PAGE_COLUMN = `flex min-w-0 flex-col gap-3.5 ${PAGE_COLUMN.form}`;

// The bad note face (the frame's .note .n-bad): the tone border and a leading icon coloured through the kit Alert's own
// child svg variant.
const BAD_NOTE = cn(D31_NOTE_BOX, D31_NOTE_TONE.bad.box, "text-foreground *:[svg]:text-(color:--d31-note-bad)");

// A closed message in a polite status region inside the section (distinct test ids, so the page's own status message
// stays unique): the kit Alert with the status role, as StatusMessage. Each is an unavailable or refused answer, so the
// bad note.
function SectionNotice({ testId, message }: { testId: string; message: string }) {
  return (
    <Alert role="status" data-testid={testId} className={BAD_NOTE}>
      <CircleAlert aria-hidden="true" className={D31_NOTE_TONE.bad.icon} />
      <AlertDescription className="text-foreground">{message}</AlertDescription>
    </Alert>
  );
}

// The list's footer line: the paging links as gold text links.
function Pages({ page, paged, nextCursor }: { page: ManagerPage; paged: boolean; nextCursor: string | null }) {
  if (!paged && nextCursor === null) return null;
  const p = PAGES[page];
  return (
    <nav aria-label="Connection pages" className={`${D31_NOTE} flex flex-wrap items-center gap-x-4 gap-y-1 px-0.5`}>
      {paged ? (
        <a href={p.newest} data-testid="mcp-page-newest" className={D31_LINK}>
          Newest connections
        </a>
      ) : null}
      {nextCursor !== null ? (
        <a href={p.older(nextCursor)} data-testid="mcp-page-older" className={D31_LINK}>
          Older connections
        </a>
      ) : null}
    </nav>
  );
}

// One row's rename form (unchanged fields, hidden inputs, test ID and Save name submit).
function RenameForm({ c, csrfToken, page }: { c: ConnectionView; csrfToken: string; page: ManagerPage }) {
  const nameId = `mcp-name-input-${c.connectionId}`;
  const hintId = `mcp-name-hint-${c.connectionId}`;
  return (
    <form method="post" action="/connections/mcp/rename" className="flex min-w-0 max-w-xl flex-1 flex-wrap items-end gap-2.5" data-testid="mcp-rename-form">
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="connection_id" value={c.connectionId} />
      <input type="hidden" name="return_to" value={page} />
      <Field className="min-w-[12rem] flex-1">
        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
        <FieldDescription id={hintId}>Up to 80 characters; leave empty to remove the name.</FieldDescription>
        {/* No maxLength: core validates code points, and a UTF-16 maxLength would refuse valid names. */}
        <Input
          id={nameId}
          className={FIELD.input}
          name="display_name"
          type="text"
          defaultValue={c.displayName ?? ""}
          placeholder="e.g. Work laptop assistant"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={hintId}
        />
      </Field>
      <PendingSubmit label="Save name" pendingLabel="Saving…" variant="outline" className={D31_PILL} />
    </form>
  );
}

// One compact hairline row of the connection list (frame .li): the name and its real facts as muted 12px lines on the
// left (the connection URL exactly as before, the bound client, the address, created and activated times), and on the
// right the status chip and "Revoke" as a gold text link (44px target on phones; its accessible name stays "Revoke this
// connection"). The rename form stays inline below. Every form, field, hidden input and test ID is unchanged.
function Connection({ c, csrfToken, page }: { c: ConnectionView; csrfToken: string; page: ManagerPage }) {
  const Name = page === "connections" ? "h2" : "h3";
  const target = "inline-flex min-h-11 items-center sm:min-h-0";
  return (
    <li data-testid="mcp-connection" data-state={c.state} className="flex min-w-0 flex-col gap-2.5 px-[18px] py-3.5">
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
          {/* The friendly name is presentation metadata only, shown as text exactly as stored (casing kept). */}
          <Name data-testid="mcp-name" className="m-0 min-w-0 font-sans text-[0.9375rem] leading-snug font-medium text-foreground [overflow-wrap:anywhere]">
            {c.displayName ?? "Unnamed connection"}
          </Name>
          <p className="m-0 min-w-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            <span className="sr-only">Connection URL </span>
            <span data-testid="mcp-url" className="font-mono">
              {c.url}
            </span>
            {c.clientId !== null ? " · bound to " : " · "}
            <span data-testid="mcp-client">{c.clientId ?? "Not yet bound"}</span>
          </p>
          <p className="m-0 min-w-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {/* G016: a workspace's connections may live on several of its addresses; each row names its own. */}
            {"Address "}
            <span data-testid="mcp-host" className="font-mono">
              {c.host}
            </span>
            {" · Created "}
            {when(c.createdAt)}
            {" · Activated "}
            {c.activatedAt === null ? "not yet" : when(c.activatedAt)}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span data-testid="mcp-state" className={`${D31_BADGE} ${c.state === "active" ? D31_BADGE_TONE.active : D31_BADGE_TONE.draft}`}>
            {c.state === "active" ? "Active" : "Waiting for your AI client"}
          </span>
          <form method="post" action="/connections/mcp/revoke" className={target}>
            <input type="hidden" name="csrf_token" value={csrfToken} />
            <input type="hidden" name="connection_id" value={c.connectionId} />
            <input type="hidden" name="return_to" value={page} />
            <PendingSubmit
              label="Revoke"
              pendingLabel="Revoking…"
              aria-label="Revoke this connection"
              variant="link"
              className={`h-auto min-h-11 px-0 text-sm sm:min-h-0 ${D31_LINK}`}
            />
          </form>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-2.5">
        <RenameForm c={c} csrfToken={csrfToken} page={page} />
      </div>
    </li>
  );
}

type View =
  | { kind: "ok"; list: ConnectionList }
  | { kind: "invalid_page" }
  | { kind: "not_available" }
  | { kind: "unavailable" };

// Reduces the list answer to the component's closed states: a cursor of the wrong shape (or one core refuses) is an
// invalid page; a non-member or a refused origin is not available; every other failure (mcp_unavailable, timeout,
// unreachable, malformed — an unconfigured MCP reduces to malformed — or an ended session) is unavailable.
function reduce(result: McpResult<ConnectionList> | undefined, cursorGiven: boolean): View {
  if (result === undefined) return { kind: "invalid_page" };
  if (result.ok) return { kind: "ok", list: result.value };
  if (result.error === "invalid_request" && cursorGiven) return { kind: "invalid_page" };
  if (result.error === "not_available" || result.error === "origin_rejected") return { kind: "not_available" };
  return { kind: "unavailable" };
}

const EXPLANATION =
  "Each connection URL links one AI client to this workspace with your own current permissions. Group selection happens inside a connection. A connection's name is only a label for you; it never changes what the connection can do. Revoking a connection ends it on this side; a new connection gets a new URL.";

export async function ConnectionManager({ page, ctx, credential, origin, cursor: cursorParam, status, preloaded }: ConnectionManagerProps) {
  const p = PAGES[page];
  const cursorValid = cursorParam === undefined || (typeof cursorParam === "string" && isListCursor(cursorParam));
  const cursor = typeof cursorParam === "string" && cursorValid ? cursorParam : undefined;
  const result = !cursorValid ? undefined : (preloaded ?? (await listConnections(ctx, credential, origin, cursor)));
  const view = reduce(result, cursorParam !== undefined);
  const notice = view.kind === "ok" && typeof status === "string" && Object.hasOwn(STATUS, status) ? STATUS[status] : undefined;
  const top = page === "connections";

  const body = (
    <>
      <section id={p.list} aria-labelledby={p.listTitle} className={`flex min-w-0 flex-col gap-3.5 ${D31_FIELDS}`}>
        <div className="flex min-w-0 flex-col gap-1.5">
          {top ? (
            <PageHeading level={1} scale="app" id={p.listTitle} className="m-0 text-foreground [overflow-wrap:anywhere]">
              Your AI client connections
            </PageHeading>
          ) : (
            <h2 id={p.listTitle} className={D31_H2}>
              Your AI client connections
            </h2>
          )}
          <p className={D31_NOTE}>{EXPLANATION}</p>
        </div>
        {view.kind === "unavailable" ? (
          <SectionNotice testId="mcp-unavailable" message="Connections are unavailable right now. Your account and sign-out still work. Please try again later." />
        ) : view.kind === "not_available" ? (
          <SectionNotice testId="mcp-not-available" message="Connections are not available for your account here." />
        ) : view.kind === "invalid_page" ? (
          <>
            <SectionNotice testId="mcp-invalid-page" message="This page of connections is not valid for your account here." />
            <ButtonLink href={p.newest} data-testid="mcp-page-newest" className={`w-fit ${D31_PILL_PRIMARY}`}>
              Show your newest connections
            </ButtonLink>
          </>
        ) : (
          <>
            <StatusMessage message={notice} tone={status === "invalid_name" ? "bad" : undefined} />
            {view.list.connections.length === 0 ? (
              <p className={`${D31_CARD} text-sm text-muted-foreground`} data-testid="mcp-empty">
                {cursor !== undefined ? "No older connections." : "You have no connections here yet."}
              </p>
            ) : (
              <ul className={D31_LIST} aria-label="Your connections">
                {view.list.connections.map((c) => (
                  <Connection key={c.connectionId} c={c} csrfToken={view.list.csrfToken} page={page} />
                ))}
              </ul>
            )}
            <Pages page={page} paged={cursor !== undefined} nextCursor={view.list.nextCursor} />
          </>
        )}
      </section>
      {view.kind === "ok" ? (
        <section id={p.create} aria-labelledby={p.createTitle} className={`${D31_CARD} ${D31_FIELDS}`}>
          {top ? (
            <h2 id={p.createTitle} className={D31_CARD_TITLE}>
              New connection
            </h2>
          ) : (
            <h3 id={p.createTitle} className={D31_CARD_TITLE}>
              New connection
            </h3>
          )}
          <form method="post" action="/connections/mcp/create" className="flex min-w-0 flex-col items-start gap-2.5">
            <input type="hidden" name="csrf_token" value={view.list.csrfToken} />
            <input type="hidden" name="return_to" value={page} />
            <p className={D31_HINT}>Create a connection URL for an AI client, then finish setup in the client soon: an unused connection expires.</p>
            <Field className="min-w-0 max-w-xl">
              <FieldLabel htmlFor={`${p.create}-name`}>
                Name<span className="text-muted-foreground"> (optional)</span>
              </FieldLabel>
              <FieldDescription id={`${p.create}-name-hint`}>
                A label for you, such as the AI client or device. Up to 80 characters.
              </FieldDescription>
              <Input
                id={`${p.create}-name`}
                className={FIELD.input}
                name="display_name"
                type="text"
                placeholder="e.g. Work laptop assistant"
                autoComplete="off"
                spellCheck={false}
                aria-describedby={`${p.create}-name-hint`}
              />
            </Field>
            <PendingSubmit label="Create connection" pendingLabel="Creating…" className={D31_PILL_PRIMARY} />
          </form>
        </section>
      ) : null}
    </>
  );
  // The compatibility page draws the Settings-page column itself (one h1); on My Account the manager sits in the account
  // page's column.
  return top ? (
    <Section data-testid="mcp-page" containerClassName={SETTINGS_PAGE_COLUMN}>
      {body}
    </Section>
  ) : (
    body
  );
}
