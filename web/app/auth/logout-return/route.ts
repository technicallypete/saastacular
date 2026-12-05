import { resolveBranding } from "@/lib/branding";
import { runtimeConfig } from "@/lib/config";
import { lookupContext } from "@/lib/host";
import { providerLogoutReturn, type ProviderReturnOutcome } from "@/lib/identity-client";
import { deriveContext } from "@/lib/request-context";
import { clearCookie, cookieProfile, methodNotAllowed, ownOrigin, readCookie, type CookieProfile } from "@/lib/session";

import { signedOutPage, type SignedOutFrame, type SignedOutTone } from "./signed-out-page";

// The notification step of a provider sign-out (Plan r5 §3.5; C7 addendum §2). The host-only logout cookie names the
// one-use outcome that core recorded; this route consumes it once through core, shows the closed-map message and
// clears the cookie in this same response. It only reads notification state: it never revokes or changes a session,
// and nothing from the request is reflected. A missing, malformed, duplicate, expired, forged or replayed reference
// never claims a provider outcome. Plan r5 §3.7: the GET page is drawn by this route's own styled renderer
// (./signed-out-page.ts, the signed-out sign-in look) with statusPage's exact headers; refused methods keep statusPage.
export const dynamic = "force-dynamic";

const PROVIDER_RETURN: Readonly<Record<ProviderReturnOutcome, string>> = {
  provider_session_revoked: "Signed out of this application. The WorkOS session for this sign-in was revoked.",
  provider_revoke_failed: "Signed out of this application. The WorkOS session for this sign-in could not be revoked or confirmed.",
  local_revoked: "Signed out of this application.",
};

const NOTHING = "There is no sign-out outcome to show here.";

function profileOrUndefined(): CookieProfile | undefined {
  try {
    return cookieProfile();
  } catch {
    return undefined;
  }
}

function productNameOrFallback(): string {
  try {
    return runtimeConfig().productName;
  } catch {
    return "account";
  }
}

// The sign-in screen's brand header: this origin's public brand text and logo, read after the outcome step so it can
// never change it. The brand text is the Organization's display label, else the product name. A loopback profile, an
// unroutable host or any read failure keeps the product name as text alone. Display text only; the read carries a lookup
// request ID.
async function frameOf(request: Request, profile: CookieProfile | undefined): Promise<SignedOutFrame> {
  const productName = productNameOrFallback();
  const plain: SignedOutFrame = { name: productName, logoVersion: null, productName };
  if (profile === undefined || profile === "loopback-http") return plain;
  const origin = ownOrigin(request.headers, profile);
  if (origin === undefined) return plain;
  try {
    const brand = await resolveBranding(lookupContext(deriveContext(request.headers)), origin);
    if (!brand.ok) return plain;
    return { name: brand.value.label ?? productName, logoVersion: brand.value.logo?.version ?? null, productName };
  } catch {
    return plain;
  }
}

export async function GET(request: Request): Promise<Response> {
  const profile = profileOrUndefined();
  if (profile === undefined) {
    return signedOutPage(503, await frameOf(request, profile), "bad", "Sign-out status unavailable", "The sign-out outcome cannot be shown right now.");
  }
  const cleared = clearCookie("logout", profile);
  const ref = readCookie(request.headers.get("cookie"), "logout", profile);
  if (ref === undefined) return signedOutPage(200, await frameOf(request, profile), "info", "Signed out", NOTHING, cleared);
  const result = await providerLogoutReturn(deriveContext(request.headers), ref);
  const frame = await frameOf(request, profile);
  if (!result.ok) {
    return signedOutPage(503, frame, "bad", "Sign-out status unavailable", "The sign-out outcome could not be read right now. Nothing was changed.", cleared);
  }
  // A provider session that could not be revoked or confirmed is a warning, not a success.
  const tone: SignedOutTone = result.value === "provider_revoke_failed" ? "bad" : "ok";
  return signedOutPage(200, frame, tone, "Signed out", PROVIDER_RETURN[result.value], cleared);
}

export function POST(): Response {
  return methodNotAllowed("GET");
}

export function PUT(): Response {
  return methodNotAllowed("GET");
}

export function PATCH(): Response {
  return methodNotAllowed("GET");
}

export function DELETE(): Response {
  return methodNotAllowed("GET");
}

export function OPTIONS(): Response {
  return methodNotAllowed("GET");
}
