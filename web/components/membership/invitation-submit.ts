// OS005 (Plan r5 §5.5, §14.1): the transport and closed-answer reading of a hydrated invite form. This is the shared
// contract's client half. It imports no React and no server module, so the unit tests run it directly. With script, the
// form posts exactly the body the native form would send (application/x-www-form-urlencoded, the same field names and
// CSRF token) to the same thin BFF route. The request is same-origin and relative, carries "Accept: application/json",
// has a finite lifetime and reads a bounded answer. The route answers one closed JSON object. The answer is "unknown"
// (the invitation may or may not exist) for anything outside the closed created and refused shapes, whatever its status,
// and for a network failure, a page exit, an abort or a timeout. Unknown is never success and is never retried. One call
// is one invite mutation, and this module has no retry path. The form layer refuses some requests before any JSON
// negotiation, for example an unreadable body, a wrong Origin or a wrong encoding. Its native HTML refusal is unknown
// here, because the client cannot prove from that page that nothing was created.
//
// The one-time token arrives only in the fragment of the answer's link. This module hands it to the caller's memory and
// nowhere else: it never writes a URL, a history entry, storage, a cookie or a log.

export const INVITE_TIMEOUT_MS = 15_000;
// A created answer holds an origin (<= 260 bytes), the entry path, a UUID, a 43-character token and an ISO time. 2 KiB is ample.
export const INVITE_ANSWER_MAX_BYTES = 2 * 1024;

export type InviteScope = "organization" | "group";
// The link entry a created answer must name. It is the scope's own entry, or "address" for a Workspace (Group)
// invitation addressed to an email address, which opens the enrollment entry like an Organization invitation.
export type InviteEntry = InviteScope | "address";
export type InviteAnswer =
  | { outcome: "created"; link: string; expiresAt: string }
  | { outcome: "refused"; status: number; message: string }
  | { outcome: "unknown" };

type Json = Readonly<Record<string, unknown>>;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const TOKEN = "[A-Za-z0-9_-]{43}";
const EXPIRES = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const ENTRY: Readonly<Record<InviteEntry, string>> = { organization: "/join/invitations/", group: "/invitations/", address: "/join/invitations/" };
const MAX_MESSAGE = 400;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactly(o: Json, keys: readonly string[]): boolean {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The response body as text when it is at most max bytes of valid UTF-8, otherwise undefined (reading stops early).
async function readBounded(res: Response, max: number): Promise<string | undefined> {
  const reader = res.body?.getReader();
  if (reader === undefined) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(all);
  } catch {
    return undefined;
  }
}

// The closed answer for one HTTP status and body text.
// - Created: status 200 and exactly {outcome, link, expires_at}. The link must be this page's own origin, the scope's
//   recipient entry, a canonical id and a fragment token.
// - Refused: the route's closed refusal. The status must be one of the route's own refusal statuses, the body exactly
//   {outcome, status, message} with that same status, and the message bounded. The route sends a refusal only for a
//   form-shape or session refusal decided before core, or for core's own closed refusal; in each case nothing changed.
// - Anything else is unknown, never a definitive refusal, because the client cannot prove nothing was created. That
//   includes any other 4xx, the form layer's HTML pages, and malformed or unparseable bodies.
export const REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 409]);

export function readInviteAnswer(status: number, text: string | undefined, origin: string, scope: InviteEntry): InviteAnswer {
  let body: unknown;
  try {
    body = text === undefined ? undefined : JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (status === 200 && isObject(body) && hasExactly(body, ["outcome", "link", "expires_at"]) && body.outcome === "created") {
    const link = new RegExp(`^${escapeRegExp(origin)}${escapeRegExp(ENTRY[scope])}${UUID}#${TOKEN}$`);
    if (typeof body.link === "string" && link.test(body.link) && typeof body.expires_at === "string" && EXPIRES.test(body.expires_at)) {
      return { outcome: "created", link: body.link, expiresAt: body.expires_at };
    }
    return { outcome: "unknown" };
  }
  if (
    REFUSAL_STATUSES.has(status) &&
    isObject(body) &&
    hasExactly(body, ["outcome", "status", "message"]) &&
    body.outcome === "refused" &&
    body.status === status &&
    typeof body.message === "string" &&
    body.message.length > 0 &&
    body.message.length <= MAX_MESSAGE
  ) {
    return { outcome: "refused", status, message: body.message };
  }
  return { outcome: "unknown" };
}

// One submission: exactly one same-origin POST of the native body to the form's own action, or unknown. `exit` is the
// caller's page-exit signal. Once it aborts (the page was hidden or restored from history), the request is abandoned and
// the answer is unknown, whatever arrives afterwards.
export async function submitInvitation(
  fetcher: Fetcher,
  action: string,
  body: URLSearchParams,
  origin: string,
  scope: InviteEntry,
  timeoutMs: number = INVITE_TIMEOUT_MS,
  exit?: AbortSignal,
): Promise<InviteAnswer> {
  if (!action.startsWith("/") || action.startsWith("//")) return { outcome: "unknown" };
  if (exit?.aborted === true) return { outcome: "unknown" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExit = () => controller.abort();
  exit?.addEventListener("abort", onExit, { once: true });
  try {
    const res = await fetcher(action, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    const text = await readBounded(res, INVITE_ANSWER_MAX_BYTES);
    if (controller.signal.aborted) return { outcome: "unknown" };
    return readInviteAnswer(res.status, text, origin, scope);
  } catch {
    return { outcome: "unknown" };
  } finally {
    clearTimeout(timer);
    exit?.removeEventListener("abort", onExit);
  }
}

// The displayed form of a one-time link: everything up to the fragment, then a fixed mask. The full link is only ever
// copied or shared by a deliberate action. It is never rendered as text or as an href.
export function maskedLink(link: string): string {
  const [head, mask] = maskedParts(link);
  return `${head}${mask}`;
}

// The same split as maskedLink, as two parts: the visible text up to the fragment (which a one-line layout may
// truncate), then the fixed mask, which always stays visible. Neither part contains the token.
export function maskedParts(link: string): readonly [string, string] {
  const hash = link.indexOf("#");
  return hash < 0 ? [link, ""] : [link.slice(0, hash), "#••••••••"];
}

// The expiry of a created answer, formatted from the one stored instant. With a known non-UTC zone it shows local
// time, then UTC, for example "30 Nov 2026, 12:11 PM EST · 17:11 UTC"; the UTC part repeats its date only when the
// UTC calendar day differs. Without a zone, with a UTC zone, or with a zone this runtime's Intl does not know, it
// shows only the UTC form ("30 Nov 2026, 17:11 UTC") and never guesses a zone. Plan r5 §4.3: callers pass null
// (UTC only). The function is pure, so the unit tests run it directly.
export function expiresDisplay(iso: string, timeZone: string | null): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const day = (zone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: zone }).format(at);
  const utcDay = day("UTC");
  const utcTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(at);
  const utcOnly = `${utcDay}, ${utcTime} UTC`;
  if (timeZone === null || timeZone === "") return utcOnly;
  try {
    const abbr = new Intl.DateTimeFormat("en-US", { timeZoneName: "short", timeZone }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
    if (abbr === "UTC") return utcOnly;
    const localDay = day(timeZone);
    // Newer ICU data puts a narrow no-break space before AM/PM; the display uses a plain space.
    const localTime = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(at).replace(/\s/gu, " ");
    return `${localDay}, ${localTime} ${abbr} · ${localDay === utcDay ? "" : `${utcDay}, `}${utcTime} UTC`;
  } catch {
    return utcOnly;
  }
}
