import { ChevronLeft } from "lucide-react";
import { notFound } from "next/navigation";

import { StatusMessage } from "@/components/account/status-message";
import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { PageHeading } from "@/components/layout/page-heading";
import { PAGE_PLAIN_COLUMN, TITLE_BLOCK_END } from "@/components/layout/surfaces";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { ProfileFields, VALUE_OF } from "@/components/onboarding/profile-fields";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import {
  confirmPickerReturn,
  FIELD_LABELS,
  fieldError,
  getProfile,
  isId,
  pickerHint,
  PROFILE_FIELDS,
  profileLocation,
  type ProfileField,
} from "@/lib/onboarding-client";

// G018 (Plan r5 §1.5–§1.6): the one shared Business Profile page. Core's can_update display hint chooses the editor or
// the read-only view; every update is re-decided by core on fresh facts. Saving replaces the whole record and the last
// save wins, which the page discloses. The page shows the profile only: never its Groups, sibling Groups or people.
// Unknown and foreign ids are the fixed 404. Server-rendered and never cached.
// OS005 (Plan r4 §3.3, §4.5): the ported profile composition, presentation only. The page column with an 18px rhythm,
// the "‹ Business Profiles" back link to the catalog, the 30px title, the toned notice, then for an editor the read view
// (#profile-summary) with an Edit link and the mounted edit form (#edit-profile) on one card, or for a reader the read-only
// values. Same reads, form, field names, ids, test ids and save route as before. The Workspace return carrier
// (workspace=<id>&via=picker[&pane=workspace], lib/settings-model.ts) counts only after core answers this viewer's read
// of that Group (lib/onboarding-client.ts pickerHint/confirmPickerReturn): then the back link returns to that
// Workspace's picker and the save form carries the same carrier. Anything else is dropped, never echoed, and the page
// is exactly the plain one with its "All Business Profiles" link. The carrier grants nothing.
export const dynamic = "force-dynamic";

// The ported faces as page-local class strings (source components/settings/draft-face.ts, not imported across lanes).
// The card fill is the ported panel surface when the shared theme defines it, else the kit card.
// OS005 L5b (source G121 MR 2): the shared 720px column at the shell gutter and 24px top offset (layout/surfaces.ts) in
// the Workspace frame; the legacy frame keeps its previous column.
const PAGE = `flex flex-col gap-[18px] ${PAGE_PLAIN_COLUMN.form}`;
const LEGACY_PAGE = "flex w-full min-w-0 max-w-[832px] flex-col gap-[18px] px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14";
// G121 R47: the standard application title (PageHeading scale "app").
const TITLE = "m-0 min-w-0 [overflow-wrap:anywhere]";
const CARD = "flex min-w-0 flex-col rounded-[18px] border border-border bg-[var(--app-panel,var(--card))] px-[18px] py-4 text-card-foreground";
const NOTE = "m-0 text-[0.8125rem] leading-normal text-muted-foreground";
const PILL = "h-10 rounded-full px-4 text-sm max-lg:h-11";
const PILL_PRIMARY = "h-10 rounded-full px-[18px] text-sm font-medium max-lg:h-11";
// The back link is the kit TextLink (the base's link at this site), restyled to the ported face: the overrides replace
// the TextLink's heading face, gold colour and bottom rule through the kit's class merge.
const BACK =
  "inline-flex items-center gap-1.5 self-start rounded-sm border-b-0 pb-0 font-sans text-sm normal-case tracking-normal text-foreground/85 no-underline hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";
// The read-only value box (the field shape: 42px, 12px radius, hairline border, 12px inset, 15px).
const VALUE_BOX =
  "m-0 flex rounded-xl border border-input bg-background px-3 font-sans text-[0.9375rem] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]";

// The drawn order of the read views (Display name, Legal name, Industry, Website, Description). Presentation order only:
// the posted names, the record contract and its validation order (PROFILE_FIELDS) are unchanged.
const DISPLAY_ORDER: readonly ProfileField[] = ["display_name", "legal_name", "industry", "website", "description"];
if (DISPLAY_ORDER.length !== PROFILE_FIELDS.length || PROFILE_FIELDS.some((f) => !DISPLAY_ORDER.includes(f))) {
  throw new Error("DISPLAY_ORDER must list exactly the PROFILE_FIELDS");
}

// An editor's page shows ONE panel at a time with no script and no query: the read view (#profile-summary) by default,
// or the mounted edit form (#edit-profile) when it is the URL target or a refused save is being shown. The header's
// "Edit" link and the form's "Back to details" link are plain fragment links; the section they name becomes the :target,
// which shows it and hides the other (CSS :target and :has only, so the no-JS form post, its fields and Back/Forward hash
// history are unchanged, and the form is never unmounted). Literal class strings per default so Tailwind sees each one.
const PANELS = {
  read: {
    summary: "flex min-w-0 flex-col gap-[18px] outline-none group-has-[#edit-profile:target]/bp:hidden",
    editor: "hidden min-w-0 flex-col gap-[18px] outline-none target:flex",
    toggle: "group-has-[#edit-profile:target]/bp:hidden",
  },
  edit: {
    summary: "hidden min-w-0 flex-col gap-[18px] outline-none target:flex",
    editor: "flex min-w-0 flex-col gap-[18px] outline-none group-has-[#profile-summary:target]/bp:hidden",
    toggle: "hidden group-has-[#profile-summary:target]/bp:inline-flex",
  },
} as const;

const STATUS: Readonly<Record<string, string>> = {
  updated: "The Business Profile was saved. Every Workspace that uses it shows these details now.",
};

export default async function BusinessProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  const r = await onboardingRequest({
    config: runtimeConfig(),
    area: "business-profiles",
    kicker: "Business Profile",
    nav: [{ href: "#business-profile", label: "Business Profile" }],
  });
  if (!r.ready) return r.page;
  const read = await getProfile(r.lookup(), r.credential, r.origin, id);
  if (!read.ok) return r.refused(read.error);
  const { profile, canUpdate } = read.value;
  const query = await searchParams;
  const ret = await confirmPickerReturn(r.lookup(), r.credential, r.origin, pickerHint(query));
  const status = param(query.status);
  const refusal = canUpdate ? fieldError(param(query.error)) : undefined;
  const message =
    refusal !== undefined
      ? "A value was not in the accepted form, so nothing was changed."
      : status !== undefined && Object.hasOwn(STATUS, status)
        ? STATUS[status]
        : undefined;
  const panels = refusal === undefined ? PANELS.read : PANELS.edit;
  const values = (testId: string) => (
    <dl className={`${CARD} m-0 gap-3.5`} data-testid={testId}>
      {DISPLAY_ORDER.map((name) => {
        const value = VALUE_OF[name](profile);
        return (
          <div key={name} className="grid gap-1.5">
            <dt className="font-sans text-[0.8125rem] font-medium text-foreground">{FIELD_LABELS[name]}</dt>
            <dd className={name === "description" ? `${VALUE_BOX} min-h-[84px] items-start py-2.5` : `${VALUE_BOX} min-h-[42px] items-center py-2`}>
              {value ?? <span className="text-muted-foreground">Not provided</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );

  // OS005 L5b (Plan r5 §3.4; source G121 R1/R3, sh1): a detail page in every entry. In the Workspace frame the shared page
  // bar (L2 PageHeader through the frame's pageHead, "dedicated" variant) draws the page's one round Back to the same
  // core-confirmed target as the in-page link (the confirmed Workspace's picker, else the catalog), and the in-page link
  // then hides below lg (one Back per width). The legacy frame draws no bar, so there the link stays at every width.
  const workspace = r.mode === "workspace";
  const pageHead: WorkspacePageHead = {
    title: "Business Profile",
    titleText: "Business Profile",
    back:
      ret === undefined
        ? { href: "/business-profiles", label: "Back to Business Profiles" }
        : { href: ret.back as `/${string}`, label: "Back to the Workspace's Business Profiles" },
    level: "detail",
  };
  const backClass = workspace ? `${BACK} max-lg:hidden` : BACK;
  const headerClass = "flex min-w-0 items-start justify-between gap-4";
  return r.frame(
    <section id="business-profile" aria-labelledby="business-profile-title" className={`group/bp ${workspace ? PAGE : LEGACY_PAGE}`}>
      {ret === undefined ? (
        <TextLink href="/business-profiles" data-testid="business-profiles-back-link" className={backClass}>
          <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
          All Business Profiles
        </TextLink>
      ) : (
        <TextLink href={ret.back} data-testid="profile-picker-back-link" className={backClass}>
          <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
          Back to the Workspace&apos;s Business Profiles
        </TextLink>
      )}
      <header className={workspace ? `${headerClass} ${TITLE_BLOCK_END}` : headerClass}>
        <PageHeading level={1} scale="app" id="business-profile-title" className={TITLE}>
          {profile.displayName}
        </PageHeading>
        {canUpdate ? (
          <ButtonLink href="#edit-profile" variant="outline" data-testid="profile-edit-toggle" className={`${PILL} shrink-0 ${panels.toggle}`}>
            Edit
          </ButtonLink>
        ) : null}
      </header>
      <StatusMessage message={message} />
      {canUpdate ? (
        <>
          <section id="profile-summary" aria-labelledby="profile-summary-title" tabIndex={-1} className={panels.summary}>
            <h2 id="profile-summary-title" className="sr-only">
              Business Profile details
            </h2>
            {values("profile-summary")}
          </section>
          <section id="edit-profile" aria-labelledby="edit-profile-title" tabIndex={-1} className={panels.editor}>
            <h2 id="edit-profile-title" className="sr-only">
              Edit the Business Profile
            </h2>
            <p className={NOTE} data-testid="last-save-wins">
              This profile is shared by every Workspace that uses it: a change is visible in each of them. Saving replaces all
              of its details; if someone else saves after you loaded this page, the last save is kept.
            </p>
            <form method="post" action={profileLocation(`/business-profiles/${profile.id}/update`, ret)} className="grid min-w-0 gap-[18px]" data-testid="profile-edit-form">
              <input type="hidden" name="csrf_token" value={r.csrfToken} />
              <div className={`${CARD} gap-3.5`}>
                <ProfileFields values={profile} error={refusal} />
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <PendingSubmit label="Save" pendingLabel="Saving the Business Profile…" className={PILL_PRIMARY} />
                <ButtonLink href="#profile-summary" variant="outline" data-testid="profile-edit-close" className={PILL}>
                  Back to details
                </ButtonLink>
              </div>
            </form>
          </section>
        </>
      ) : (
        <>
          <p className={NOTE}>You can view this Business Profile. Changing it is not available for your role.</p>
          {values("profile-view")}
        </>
      )}
    </section>,
    undefined,
    undefined,
    "dedicated",
    pageHead,
  );
}
