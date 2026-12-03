import "server-only";

import { runtimeConfig } from "./config";
import { isHttpsOrigin } from "./host";
import { onboardingPage, type OnboardingError, type StatusLink } from "./onboarding-client";
import { deriveContext, errorCategory, outboundHeaders, type RequestContext } from "./request-context";
import { badRequest, field, jsonResponse, readCookie, readForm, seeOther } from "./session";

// OS008 (Plan r3 §4.2, S3, S8, §5.1; ports G123): the server-only client of core's friendly address pair — GET and POST
// /internal/v1/organization/friendly-address — and the pure helpers of the Domains page and its set route, patterned on
// groupAuthorityActionRoute in membership-client.ts. Exactly the request's diagnostic headers, "Authorization: Session
// <credential>" and, on the write, Content-Type: application/json with exactly origin, csrf_token and enabled. The body
// never names an Organization: core resolves it from the origin and decides every read (organization.read) and write
// (organization.manage_domains, CSRF, eligibility). Answers are read against closed shapes under byte bounds; anything
// outside the contract is "malformed". A write whose outcome core may have committed (timeout, no connection, malformed,
// domains_unavailable) is "Outcome unknown" and never claims success.

export const FRIENDLY_TIMEOUT_MS = 10_000;
// The success bound: two host[:port] values of at most 261 bytes, one https origin of at most 269 bytes, two booleans and
// about 90 bytes of keys and syntax: under 1 KiB. 2 KiB.
export const FRIENDLY_MAX_BYTES = 2 * 1024;
const MAX_REFUSAL_BYTES = 4 * 1024;

const FRIENDLY_ERRORS = [
  "invalid_request",
  "ambiguous_parameter",
  "unsupported_media_type",
  "origin_rejected",
  "unauthenticated",
  "csrf_failed",
  "not_available",
  "forbidden",
  "not_found",
  "friendly_address_unavailable",
  "domains_unavailable",
] as const;
const KNOWN_ERRORS: ReadonlySet<string> = new Set(FRIENDLY_ERRORS);

export type FriendlyError = (typeof FRIENDLY_ERRORS)[number] | "timeout" | "unreachable" | "malformed";
export type FriendlyResult<T> = { ok: true; value: T } | { ok: false; error: FriendlyError };

// The active Organization's addresses: the generated host and the friendly host (host[:port], null when absent), the
// stored flag, whether the short name is eligible now, and the friendly origin, non-null only while enabled and routable.
export type FriendlyAddress = {
  generatedHost: string | null;
  friendlyHost: string | null;
  enabled: boolean;
  routable: boolean;
  friendlyOrigin: string | null;
};
export type Mutation = { origin: string; csrfToken: string };

type Json = Readonly<Record<string, unknown>>;
type Answer = { kind: "answered"; status: number; body: unknown } | { kind: "failed"; error: "timeout" | "unreachable" | "malformed" };

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_PORT = new RegExp(`^${LABEL}(?:\\.${LABEL})*(?::[0-9]{1,5})?$`);

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactly(o: Json, keys: readonly string[]): boolean {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
}

// A lower-case host[:port] of core's answer, or null.
function isHostOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length <= 261 && HOST_PORT.test(value));
}

async function readBounded(response: Response, maxBytes: number): Promise<string | undefined> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function call(ctx: RequestContext, method: "GET" | "POST", path: string, credential: string, body?: Json): Promise<Answer> {
  const headers: Record<string, string> = { ...outboundHeaders(ctx) };
  headers.Authorization = `Session ${credential}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(new URL(path, runtimeConfig().coreInternalUrl), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(FRIENDLY_TIMEOUT_MS),
    });
  } catch (error) {
    return { kind: "failed", error: errorCategory(error) === "TimeoutError" ? "timeout" : "unreachable" };
  }
  try {
    const ok = response.status >= 200 && response.status < 300;
    const text = await readBounded(response, ok ? FRIENDLY_MAX_BYTES : MAX_REFUSAL_BYTES);
    if (text === undefined) return { kind: "failed", error: "malformed" };
    return { kind: "answered", status: response.status, body: JSON.parse(text) as unknown };
  } catch (error) {
    if (errorCategory(error) === "TimeoutError") return { kind: "failed", error: "timeout" };
    return { kind: "failed", error: "malformed" };
  }
}

// A refusal must be exactly {"error": <closed code>} on a 4xx or 5xx status.
function failure(answer: Answer): { ok: false; error: FriendlyError } {
  if (answer.kind === "failed") return { ok: false, error: answer.error };
  const body = answer.body;
  if (answer.status >= 400 && isObject(body) && hasExactly(body, ["error"]) && typeof body.error === "string" && KNOWN_ERRORS.has(body.error)) {
    return { ok: false, error: body.error as FriendlyError };
  }
  return { ok: false, error: "malformed" };
}

const ANSWER_KEYS = ["generated_host", "friendly_host", "enabled", "routable", "friendly_origin"] as const;

// The closed success answer of both routes: exactly {generated_host, friendly_host, enabled, routable, friendly_origin},
// where friendly_origin is https://<friendly_host> exactly when enabled, routable and a friendly host are present, and
// null otherwise.
export function readFriendlyAddress(status: number, body: unknown): FriendlyResult<FriendlyAddress> {
  if (status !== 200 || !isObject(body) || !hasExactly(body, ANSWER_KEYS)) return { ok: false, error: "malformed" };
  const { generated_host: g, friendly_host: f, enabled: e, routable: r, friendly_origin: o } = body;
  if (!isHostOrNull(g) || !isHostOrNull(f) || typeof e !== "boolean" || typeof r !== "boolean") return { ok: false, error: "malformed" };
  const active = e && r && f !== null;
  if (active ? !(isHttpsOrigin(o) && o === `https://${f}`) : o !== null) return { ok: false, error: "malformed" };
  return { ok: true, value: { generatedHost: g, friendlyHost: f, enabled: e, routable: r, friendlyOrigin: active ? (o as string) : null } };
}

function addressOf(answer: Answer): FriendlyResult<FriendlyAddress> {
  if (answer.kind !== "answered" || answer.status !== 200) return failure(answer);
  return readFriendlyAddress(answer.status, answer.body);
}

const FRIENDLY_ROUTE = "/internal/v1/organization/friendly-address";

// GET /internal/v1/organization/friendly-address?origin=<origin>.
export async function organizationFriendlyAddress(ctx: RequestContext, credential: string, origin: string): Promise<FriendlyResult<FriendlyAddress>> {
  return addressOf(await call(ctx, "GET", `${FRIENDLY_ROUTE}?origin=${encodeURIComponent(origin)}`, credential));
}

// POST /internal/v1/organization/friendly-address with exactly {origin, csrf_token, enabled}. The answer must report the
// submitted value as stored; anything else is malformed (an outcome core may have committed).
export async function setFriendlyAddress(ctx: RequestContext, credential: string, m: Mutation, enabled: boolean): Promise<FriendlyResult<FriendlyAddress>> {
  const r = addressOf(await call(ctx, "POST", FRIENDLY_ROUTE, credential, { origin: m.origin, csrf_token: m.csrfToken, enabled }));
  if (!r.ok) return r;
  return r.value.enabled === enabled ? r : { ok: false, error: "malformed" };
}

// OS008 (Plan r3 §5.3): the Account page's Workspace address. Core's friendly origin while the friendly address is on and
// the short name redirects; otherwise the request's own origin, exactly as the member reached the page. Fails closed to
// the own origin on any refusal or unknown outcome. OS005's picker takes its address from the same rule.
export function workspaceAddress(r: FriendlyResult<FriendlyAddress>, ownOrigin: string): string {
  return r.ok && r.value.friendlyOrigin !== null ? r.value.friendlyOrigin : ownOrigin;
}

// --- page and form helpers (pure; unit-tested in friendly-address-client.test.mjs) --------------------------------------

export const DOMAINS_PATH = "/organization/domains";

// The two choices of the form's one radio group ("address"), and the stored flag each sets.
export type AddressChoice = "generated" | "friendly";

type Get = (name: string) => string | undefined | symbol;

// Exactly one "address" field naming one of the two choices; anything else is no form.
export function readAddressChoice(get: Get): AddressChoice | undefined {
  const v = get("address");
  return v === "generated" || v === "friendly" ? v : undefined;
}

// The choice the form starts from: Friendly only while the stored flag is on and the short name redirects; a stored flag
// whose name is no longer eligible shows Generated (with the unavailable sentence).
export function selectedChoice(a: FriendlyAddress): AddressChoice {
  return a.friendlyOrigin !== null ? "friendly" : "generated";
}

// Whether the Friendly choice can be saved: a friendly host exists and the short name is eligible now.
export function friendlyAvailable(a: FriendlyAddress): boolean {
  return a.friendlyHost !== null && a.routable;
}

// Fixed copy (Plan r3 §5.1, verbatim; the Organization is "workspace" in user-facing text).
export const DOMAINS_EXPLANATION = "Your generated address is harder to guess. A friendly address uses your workspace's short name and takes visitors to your generated address.";
export const FRIENDLY_UNAVAILABLE = "A friendly address isn't available for this short name. Your generated address still works.";

// The closed ?status= codes of the page (the choice core reports as stored); the message names that state only.
export const FRIENDLY_STATUS: Readonly<Record<AddressChoice, string>> = {
  friendly: "Friendly address is on. Visitors to it are taken to your generated address.",
  generated: "Generated address is on. The friendly address no longer redirects.",
};

export function friendlyStatusMessage(status: unknown): string | undefined {
  return typeof status === "string" && Object.hasOwn(FRIENDLY_STATUS, status) ? FRIENDLY_STATUS[status as AddressChoice] : undefined;
}

// The page's refusal for a failed read, in the shared frame's closed codes: core's store failure is the frame's
// unavailable page, a refusal it does not name is "invalid_request"; the others pass through.
export function friendlyPageError(error: FriendlyError): OnboardingError {
  switch (error) {
    case "domains_unavailable":
      return "onboarding_unavailable";
    case "unsupported_media_type":
    case "friendly_address_unavailable":
      return "invalid_request";
    default:
      return error;
  }
}

// A core outcome that may have committed: no answer in time, no connection after sending, a malformed answer or core's
// store failure.
export function friendlyOutcomeUnknown(error: FriendlyError): boolean {
  return error === "timeout" || error === "unreachable" || error === "malformed" || error === "domains_unavailable";
}

// `link` replaces the page's Back link (Sign in, Account).
type Refusal = { status: number; title: string; lines: readonly string[]; link?: StatusLink };

// The fixed presentation of each refused set; nothing changed in each case.
export function friendlyRefusal(error: FriendlyError): Refusal {
  switch (error) {
    case "friendly_address_unavailable":
      return { status: 409, title: "Not changed", lines: [FRIENDLY_UNAVAILABLE, "Nothing was changed."] };
    case "unauthenticated":
      return { status: 401, title: "Not signed in", lines: ["Sign in first, then try again. Nothing was changed."], link: { href: "/sign-in", label: "Sign in" } };
    case "csrf_failed":
      return { status: 403, title: "Form expired", lines: ["This form is no longer valid. Reload the page and try again. Nothing was changed."] };
    case "origin_rejected":
      return { status: 403, title: "Request refused", lines: ["This request did not come from this site's own page. Nothing was changed."] };
    case "not_available":
      return { status: 403, title: "Not available", lines: ["This is not available for your account in this workspace. Nothing was changed."], link: { href: "/account", label: "Account" } };
    case "forbidden":
      return { status: 403, title: "Not permitted", lines: ["Only an owner or admin of this workspace can change its addresses.", "Nothing was changed."] };
    case "not_found":
      return { status: 404, title: "Not found", lines: ["That item does not exist or is not available to you. Nothing was changed."] };
    default:
      return { status: 400, title: "Request not understood", lines: ["This request could not be read. Nothing was changed."] };
  }
}

const UNKNOWN: Refusal = { status: 503, title: "Outcome unknown", lines: ["Your request may or may not have completed. Check the current address before trying again."] };

const BACK: StatusLink = { href: DOMAINS_PATH, label: "Back to Domains" };

// Whether the request came from the page's script (it asks for the JSON answer); a native form submission does not.
function wantsJson(request: Request): boolean {
  return request.headers.get("accept") === "application/json";
}

function answer(json: boolean, r: Refusal): Response {
  if (json) return jsonResponse(r.status, { outcome: r.status === 503 ? "unknown" : "refused", message: r.lines.join(" ") });
  return onboardingPage(r.status, r.title, r.lines, [r.link ?? BACK]);
}

// POST /organization/domains/action: the form layer (method, form encoding, exact Origin, 16 KiB body), the closed form
// (csrf_token and exactly one address), the session, then core decides (owner or admin, CSRF, eligibility). Without
// script success is a 303 to the same page with the choice core stored as ?status=; with script (Accept:
// application/json) it is {outcome: "saved", status, message}, and the page re-reads core. A refusal is a fixed page or
// {outcome: "refused", message}; an outcome core may have committed is "Outcome unknown", never success and never retried.
export async function friendlyAddressActionRoute(request: Request): Promise<Response> {
  const json = wantsJson(request);
  const form = await readForm(request);
  if (!form.ok) return form.response;
  const get = (name: string) => field(form.fields, name);
  const csrfToken = get("csrf_token");
  const choice = readAddressChoice(get);
  if (typeof csrfToken !== "string" || csrfToken === "" || choice === undefined) {
    return json ? jsonResponse(400, { outcome: "refused", message: friendlyRefusal("invalid_request").lines.join(" ") }) : badRequest();
  }
  const credential = readCookie(form.cookie, "session", form.profile);
  if (credential === undefined) return answer(json, friendlyRefusal("unauthenticated"));
  const r = await setFriendlyAddress(deriveContext(request.headers), credential, { origin: form.origin, csrfToken }, choice === "friendly");
  if (r.ok) {
    const stored: AddressChoice = r.value.enabled ? "friendly" : "generated";
    if (json) return jsonResponse(200, { outcome: "saved", status: stored, message: FRIENDLY_STATUS[stored] });
    return seeOther(`${DOMAINS_PATH}?status=${stored}`);
  }
  return answer(json, friendlyOutcomeUnknown(r.error) ? UNKNOWN : friendlyRefusal(r.error));
}
