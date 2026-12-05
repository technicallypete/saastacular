import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { StatusMessage } from "@/components/account/status-message";
import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { AddressCheck } from "@/components/onboarding/address-check";
import { FormField } from "@/components/onboarding/form-field";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import {
  ADDRESS_ADVISORY,
  codePoints,
  CREATE_CONFLICT,
  FIELD_LABELS,
  fieldError,
  isSlug,
  listGroups,
  MAX_NAME,
  MAX_SLUG,
  suggestSlug,
  type GroupView,
} from "@/lib/onboarding-client";

// G018 (Plan r5 §1.4, §1.6): create a Group in two steps on one page. Step 1 takes the name (a GET form); step 2 shows
// core's suggested, editable address (slug) for that name and posts both to /groups/create. A name is echoed only after
// core accepted it for a suggestion; a refused value is never echoed. Server-rendered and never cached. G018 M1: core's
// definitive conflict on the address returns here as slug_taken with the refused (grammar-valid) address, which a fresh
// authorized read resolves to a holder only when the viewer can read it; the slug field carries the advisory hint.
export const dynamic = "force-dynamic";

const INVALID_NAME = fieldError("invalid_name")?.message;
const ADVISORY_ID = "slug-advisory";

// Presentation only. The 30px title, the 13px muted step line, one hairline card holding the fields, then the 40px
// primary pill and the outline pill link 18px below it (inside the same form).
const TITLE = "m-0 font-sans text-[1.875rem] font-semibold leading-tight tracking-[-0.5px] [overflow-wrap:anywhere]";
const NOTE = "m-0 text-[0.8125rem] leading-normal text-muted-foreground [overflow-wrap:anywhere]";
const CARD = "grid min-w-0 gap-4 rounded-2xl border border-foreground/10 bg-card p-5 sm:p-7";
const PILL = "h-10 rounded-full px-[18px] text-sm font-medium";
const ACTIONS = "flex flex-wrap items-center gap-3";
const BACK_LINK =
  "inline-flex items-center gap-1.5 self-start rounded-sm text-sm text-foreground/85 no-underline hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

export default async function NewGroup({ searchParams }: { searchParams: SearchParams }) {
  // The entry/setup chrome; signed out, the "Sign in first" notice also offers the mode-aware /join entry (open and
  // request_access only); invite_only and an unreadable mode keep the unchanged notice (onboarding-frame joinEntry).
  const r = await onboardingRequest({
    config: runtimeConfig(),
    area: "groups",
    kicker: "New Workspace",
    nav: [{ href: "#new-group", label: "New Workspace" }],
    entryChrome: true,
    joinEntry: true,
  });
  if (!r.ready) return r.page;
  const params = await searchParams;
  // A create refused by core for a field returns here with its closed code (never the submitted value).
  const refusal = fieldError(param(params.error));
  const rawName = param(params.name);
  let nameError = refusal?.field === "name" ? refusal.message : undefined;
  let step2: { name: string; slug: string } | undefined;
  if (nameError === undefined && rawName !== undefined && rawName !== "") {
    if (codePoints(rawName) > MAX_NAME) {
      nameError = INVALID_NAME;
    } else {
      const suggestion = await suggestSlug(r.lookup(), r.credential, { origin: r.origin, csrfToken: r.csrfToken }, rawName);
      if (suggestion.ok) step2 = { name: rawName, slug: suggestion.value };
      else if (suggestion.error === "invalid_request" && fieldError(suggestion.field)?.field === "name") nameError = fieldError(suggestion.field)?.message;
      else return r.refused(suggestion.error);
    }
  }
  const slugError = step2 !== undefined && refusal?.field === "slug" ? refusal.message : undefined;
  // slug_taken (core's conflict): the refused address is shown again only when grammar-valid, and its holder only when a
  // fresh authorized read returns it (a failed or empty read shows none).
  const taken = step2 !== undefined && param(params.error) === "slug_taken";
  const echoed = param(params.slug);
  const takenSlug = taken && isSlug(echoed) ? echoed : undefined;
  let holder: GroupView | undefined;
  if (takenSlug !== undefined) {
    const read = await listGroups(r.lookup(), r.credential, r.origin, { slug: takenSlug, limit: 1 });
    holder = read.ok ? read.value.groups[0] : undefined;
  }
  const summary = taken
    ? CREATE_CONFLICT.summary
    : nameError !== undefined || slugError !== undefined
      ? "A value was not in the accepted form, so nothing was created."
      : undefined;

  return r.frame(
    <section
      id="new-group"
      aria-labelledby="new-group-title"
      className="mx-auto flex w-full min-w-0 max-w-[792px] flex-col gap-[18px] px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14"
    >
      {/* The back link to the Workspace list (an ordinary link to an existing page). */}
      <Link href="/groups" data-testid="new-group-back-link" className={BACK_LINK}>
        <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
        Workspaces
      </Link>
      <header className="min-w-0" data-testid="new-group-title-block">
        <h1 id="new-group-title" className={TITLE}>
          {step2 === undefined ? "Create Workspace" : "Choose its address"}
        </h1>
        <p className={`mt-1.5 ${NOTE}`}>
          {step2 === undefined
            ? "Step 1 of 2. You will own the new Workspace. Next, you choose its address, then attach a Business Profile."
            : "Step 2 of 2. The address is suggested from the name; you can change it. It is unique in this workspace."}
        </p>
      </header>
      <StatusMessage message={summary} />
      {/* The existing two-step forms, unchanged, inside the card composition: the card holds only the fields; the action
          pills sit below it, inside the same form. */}
      {step2 === undefined ? (
        <form method="get" action="/groups/new" className="flex min-w-0 max-w-[40rem] flex-col gap-[18px]" data-testid="group-name-form">
          <div data-testid="group-create-card" className={CARD}>
            <FormField name="name" label={FIELD_LABELS.name} required error={nameError} />
          </div>
          <div className={ACTIONS}>
            <Button type="submit" className={PILL}>
              Continue
            </Button>
            <ButtonLink href="/groups" variant="outline" className={PILL}>
              Cancel
            </ButtonLink>
          </div>
        </form>
      ) : (
        <form method="post" action="/groups/create" className="flex min-w-0 max-w-[40rem] flex-col gap-[18px]" data-testid="group-create-form">
          <input type="hidden" name="csrf_token" value={r.csrfToken} />
          <div data-testid="group-create-card" className={CARD}>
            <FormField name="name" label={FIELD_LABELS.name} required defaultValue={step2.name} />
            <AddressCheck copy={ADDRESS_ADVISORY} maxSlug={MAX_SLUG} advisoryId={ADVISORY_ID}>
              <FormField
                name="slug"
                label={FIELD_LABELS.slug}
                required
                hint="Lowercase letters, digits and hyphens, up to 63 characters."
                error={slugError}
                defaultValue={takenSlug ?? step2.slug}
                spellCheck={false}
                describedBy={ADVISORY_ID}
              >
                {holder === undefined ? null : (
                  <FieldDescription data-testid="address-holder" className="[overflow-wrap:anywhere]">
                    {CREATE_CONFLICT.holder} {holder.name}. <TextLink href={`/groups/${holder.id}`}>Open {holder.name}</TextLink>{" "}
                    {CREATE_CONFLICT.interrupted}
                  </FieldDescription>
                )}
              </FormField>
            </AddressCheck>
          </div>
          <div className={ACTIONS}>
            <PendingSubmit label="Create Workspace" pendingLabel="Creating the Workspace…" className={PILL} />
            <ButtonLink href="/groups/new" variant="outline" className={PILL}>
              Change the name
            </ButtonLink>
          </div>
        </form>
      )}
    </section>,
  );
}
