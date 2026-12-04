import "server-only";

import { runtimeConfig } from "./config";
import { isId, MAX_DISPLAY_NAME, MAX_PAGE, PAGE_SIZE, roleOf, type MembershipError, type MembershipResult, type Role } from "./membership-client";
import { errorCategory, outboundHeaders, type RequestContext } from "./request-context";

// OS009 (Plan r3 §4.1, §4.2, S10, S17): the server-only client of core's read-only Group roster,
// GET /internal/v1/groups/{id}/roster, for a current member of that exact Group who does not administer its members.
// It sends exactly the request's diagnostic headers and "Authorization: Session <credential>" (the membership client's
// mechanism); core resolves the Organization from its trusted host registry and decides the read: admission is the
// caller's own current membership of that Group, never a hint or Organization authority. A row is exactly
// {user_id, display_name, role, self}: names and Group roles only, never an address, a hint, a capability, an
// Organization role or a disabled flag. Answers are validated against a strict shape with a byte bound; anything outside
// the contract is "malformed", and the caller shows no partial data. A caller that is not a current member of that Group
// (an unknown or foreign Group, an Organization owner or admin without an own Group role) is 404 not_found.

export const ROSTER_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024; // every refusal

// A roster row: a UUID (38), a 200-code-point name escaped at 6 bytes each (1,202), the longest Group role (14), a
// boolean (5) and about 50 bytes of keys and syntax = 1,309 ≤ 1,400. A page: MAX_PAGE rows, the commas and a 128-byte
// envelope (the membership client's arithmetic).
export const ROSTER_ROW_MAX_BYTES = 1_400;
const ENVELOPE_BYTES = 128;
export const ROSTER_MAX_BYTES = ENVELOPE_BYTES + (MAX_PAGE - 1) + MAX_PAGE * ROSTER_ROW_MAX_BYTES;

// core's closed membership refusal codes (the membership client's set).
const KNOWN_ERRORS: ReadonlySet<string> = new Set([
  "invalid_request",
  "ambiguous_parameter",
  "origin_rejected",
  "unauthenticated",
  "csrf_failed",
  "not_available",
  "forbidden",
  "not_found",
  "method_not_allowed",
  "conflict",
  "membership_unavailable",
]);

export type RosterMember = { userId: string; displayName: string | null; role: Role; self: boolean };
export type RosterPage = { members: RosterMember[]; next: string | null };

type Json = Readonly<Record<string, unknown>>;
type Answer = { kind: "answered"; status: number; body: unknown } | { kind: "failed"; error: "timeout" | "unreachable" | "malformed" };

const ROW_KEYS = ["user_id", "display_name", "role", "self"];

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactly(o: Json, keys: readonly string[]): boolean {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
}

function displayName(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0 && Array.from(value).length <= MAX_DISPLAY_NAME);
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

async function get(ctx: RequestContext, path: string, credential: string): Promise<Answer> {
  const headers: Record<string, string> = { ...outboundHeaders(ctx), Authorization: `Session ${credential}` };
  let response: Response;
  try {
    response = await fetch(new URL(path, runtimeConfig().coreInternalUrl), {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(ROSTER_TIMEOUT_MS),
    });
  } catch (error) {
    return { kind: "failed", error: errorCategory(error) === "TimeoutError" ? "timeout" : "unreachable" };
  }
  try {
    const ok = response.status >= 200 && response.status < 300;
    const body = await readBounded(response, ok ? ROSTER_MAX_BYTES : MAX_RESPONSE_BYTES);
    if (body === undefined) return { kind: "failed", error: "malformed" };
    return { kind: "answered", status: response.status, body: JSON.parse(body) as unknown };
  } catch (error) {
    if (errorCategory(error) === "TimeoutError") return { kind: "failed", error: "timeout" };
    return { kind: "failed", error: "malformed" };
  }
}

// A refusal must be exactly {"error": <closed code>}; a read carries no field.
function failure(answer: Answer): { ok: false; error: MembershipError } {
  if (answer.kind === "failed") return { ok: false, error: answer.error };
  const body = answer.body;
  if (answer.status >= 400 && isObject(body) && typeof body.error === "string" && KNOWN_ERRORS.has(body.error) && hasExactly(body, ["error"])) {
    return { ok: false, error: body.error as MembershipError };
  }
  return { ok: false, error: "malformed" };
}

// One row: exactly the four keys, a UUID, a display name or null, one of the Group roles the member decoder accepts and a
// boolean self marker.
export function rosterRow(value: unknown): RosterMember | undefined {
  if (!isObject(value) || !hasExactly(value, ROW_KEYS)) return undefined;
  const role = roleOf("group", value.role);
  const { user_id: userId, display_name: name, self } = value;
  if (!isId(userId) || !displayName(name) || role === undefined || typeof self !== "boolean") return undefined;
  return { userId, displayName: name, role, self };
}

export type RosterQuery = { after?: string; limit?: number };

// GET /internal/v1/groups/{id}/roster?origin=&limit=[&after=]: one keyset page of the Group's members ordered by user id;
// next is the following page's cursor or null. At most `limit` rows, strictly ascending ids, at most one self row, next
// null or a UUID not below the last row.
export async function groupRoster(ctx: RequestContext, credential: string, origin: string, groupId: string, page: RosterQuery = {}): Promise<MembershipResult<RosterPage>> {
  const limit = page.limit ?? PAGE_SIZE;
  if (!isId(groupId) || (page.after !== undefined && !isId(page.after)) || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    return { ok: false, error: "invalid_request" };
  }
  const q = `origin=${encodeURIComponent(origin)}&limit=${limit}${page.after === undefined ? "" : `&after=${page.after}`}`;
  const answer = await get(ctx, `/internal/v1/groups/${groupId}/roster?${q}`, credential);
  if (answer.kind !== "answered" || answer.status !== 200) return failure(answer);
  const body = answer.body;
  if (!isObject(body) || !hasExactly(body, ["members", "next"]) || !Array.isArray(body.members) || body.members.length > limit) {
    return { ok: false, error: "malformed" };
  }
  const members: RosterMember[] = [];
  for (const item of body.members as unknown[]) {
    const row = rosterRow(item);
    if (row === undefined || (members.length > 0 && row.userId <= members[members.length - 1].userId)) return { ok: false, error: "malformed" };
    members.push(row);
  }
  if (members.filter((m) => m.self).length > 1) return { ok: false, error: "malformed" };
  const next = body.next;
  if (!(next === null || (isId(next) && (members.length === 0 || next >= members[members.length - 1].userId)))) return { ok: false, error: "malformed" };
  return { ok: true, value: { members, next } };
}
