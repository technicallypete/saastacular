import {
  confirmPickerReturn,
  fieldError,
  isId,
  outcomeUnknown,
  pickerHint,
  pickerSavedLocation,
  PROFILE_FORM_BYTES,
  profileLocation,
  readProfileInput,
  refusalPage,
  unknownOutcomePage,
  updateProfile,
  type StatusLink,
} from "@/lib/onboarding-client";
import { lookupContext } from "@/lib/host";
import { deriveContext } from "@/lib/request-context";
import { badRequest, field, methodNotAllowed, readCookie, readForm, seeOther } from "@/lib/session";

// Save the shared Business Profile (G018 Plan r5 §1.5–§1.6): replaces its editable details; the last save wins. The
// existing form-route order with the profile form budget (PROFILE_FORM_BYTES), then core checks the session, the CSRF
// token and the update decision on fresh facts (a member is forbidden: nothing changed). An outcome core may have
// committed is the unknown-state page, which never retries. OS005: a picker return carrier on the action URL is navigation
// only; after the save core answers, it is re-confirmed by core's read of that Group, and a dropped one is never echoed.
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const form = await readForm(request, { maxBytes: PROFILE_FORM_BYTES });
  if (!form.ok) return form.response;
  if (!isId(id)) return refusalPage("not_found", { href: "/business-profiles", label: "Your Business Profiles" });
  const back: StatusLink = { href: `/business-profiles/${id}`, label: "Back to the Business Profile" };
  const get = (name: string) => field(form.fields, name);
  const csrfToken = get("csrf_token");
  const input = readProfileInput(get);
  if (typeof csrfToken !== "string" || csrfToken === "" || input === undefined) return badRequest();
  const credential = readCookie(form.cookie, "session", form.profile);
  if (credential === undefined) return refusalPage("unauthenticated", back);
  const ctx = deriveContext(request.headers);
  const result = await updateProfile(ctx, credential, { origin: form.origin, csrfToken }, id, input);
  // OS005 L5: a picker carrier on the action counts only after core answers this viewer's read of that Group. The
  // update keeps ctx's request ID (core keeps one completion record per ID); the Group read is a separate lookup with a
  // fresh ID and the same trace, Origin and session, made only for a carrier that passes the syntax stage.
  const confirmed = () => confirmPickerReturn(lookupContext(ctx), credential, form.origin, pickerHint(new URL(request.url).searchParams));
  if (result.ok) {
    const ret = await confirmed();
    return seeOther(ret === undefined ? `/business-profiles/${id}?status=updated` : pickerSavedLocation(ret));
  }
  const refused = fieldError(result.field);
  if (result.error === "invalid_request" && refused !== undefined && refused.field !== "name" && refused.field !== "slug") {
    const ret = await confirmed();
    return seeOther(profileLocation(`/business-profiles/${id}?error=${result.field}`, ret));
  }
  if (outcomeUnknown(result.error)) return unknownOutcomePage("update", id);
  return refusalPage(result.error, back);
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
