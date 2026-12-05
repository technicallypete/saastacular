import { replaceProfileRoute } from "@/lib/onboarding-client";
import { methodNotAllowed } from "@/lib/session";

// OS005 (Plan r5 §7.1, E1; lane L5c; source G119 Plan r2 §4.2, §4.4, §5.3): the completed picker's save. POST replaces a
// completed Workspace's Business Profile with an existing one or a new one against the expected association the picker
// read; every redirect returns to this Workspace's picker, with the Settings carrier only when it names this path Group.
// The handler body lives in lib/onboarding-client.ts (replaceProfileRoute), which holds the request context, so this
// route imports none. Every other method is 405.
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  return replaceProfileRoute(request, id);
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
