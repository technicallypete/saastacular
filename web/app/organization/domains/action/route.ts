import { friendlyAddressActionRoute } from "@/lib/friendly-address-client";
import { methodNotAllowed } from "@/lib/session";

// OS008 (Plan r3 §4.2, §5.1): POST /organization/domains/action — the Organization's friendly address choice; core
// decides the authority (organization.manage_domains: owner or admin), the CSRF token and the short name's eligibility.
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return friendlyAddressActionRoute(request);
}

export function GET(): Response {
  return methodNotAllowed("POST");
}

export function PUT(): Response {
  return methodNotAllowed("POST");
}

export function PATCH(): Response {
  return methodNotAllowed("POST");
}

export function DELETE(): Response {
  return methodNotAllowed("POST");
}

export function OPTIONS(): Response {
  return methodNotAllowed("POST");
}
