import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { ButtonLink } from "@/components/controls/button-link";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { RadioChoice } from "@/components/controls/radio-choice";
import type { ShellNavItem } from "@/components/layout/app-shell";
import { PageHeading } from "@/components/layout/page-heading";
import { PAGE_PLAIN_COLUMN, TITLE_BLOCK_END } from "@/components/layout/surfaces";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { onboardingRequest, param, type FrameContext, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { ProfileFields } from "@/components/onboarding/profile-fields";
import { StateBadge } from "@/components/onboarding/state-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { Text, TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import {
  ASSOCIATION_CHANGED,
  fieldError,
  getGroup,
  getProfile,
  isId,
  listProfiles,
  ONBOARDING_NOT_ADMINISTERED,
  PAGE_SIZE,
  PICKER_SAVED,
  pickerReadRows,
  replaceStatus,
  selectableProfiles,
  STALE_ASSOCIATION,
  type PickerReadRows,
  type PickerRow,
} from "@/lib/onboarding-client";
import { ONBOARDING_PANE, onboardingLocation, onboardingNav, pickerNav, PROFILE_PANE, settingsBack, withNav } from "@/lib/settings-model";

// G018 (Plan r5 §1.6): onboard a Group with exactly one Business Profile through two explicit choices: create a new
// profile (the five fields) or select one of "My Business Profiles" (one keyset page of core's selectable summaries,
// native radios). Both post to the completion route, where core re-decides the choice on fresh facts. A completed Group
// shows its state instead of the forms. Server-rendered and never cached.
// G060 (r1 C2, C6; correction02 §P): a readable Group the viewer does not manage (core's can_manage hint) shows its
// metadata, state and a notice, never the forms (a forged completion is refused by core: group.complete_onboarding).
// The picker offers only the rows core marks can_select; the cursor and the First/Next links stay the unfiltered page's.
// G069 S12: the picker's options are a kit RadioGroup (one submitted business_profile_id, required) inside the kit
// FieldSet, on a kit Card.
// OS005 (Plan r4 §4.5; lane L5): this page is the Workspace's Business Profiles picker. Its first use (an incomplete
// Group's manager) keeps the two forms above. A completed Group shows its Business Profiles as a read list: the attached
// profile (core's association from the Group read, never a list value) marked Current in place or, when it is not on
// this page, read by id and pinned once above the rows; each row opens the profile screen with the picker carrier, and a
// row core marks can_update also offers Edit. A completed Workspace's non-manager sees only that core-confirmed attached
// profile (read by id) with Open: no form, no Edit; the authorized catalog stays /business-profiles. Opened from
// Settings › Workspace (the counted Workspace carrier), every view drawn after core answers the Group read shows the
// Settings Back first and keeps the carrier on its paging links and form actions; a refusal or failure before that read
// never shows it. The first use also offers a non-mutating Skip to the Workspace. Nothing here grants anything: core
// decides every row, every read and every write.
// OS005 L5c (Plan r5 §4.5 "Manager, Workspace complete", §7.1, E1; source G119 Plan r2 §5.3, §5.4): a completed
// Workspace's manager replaces the attached profile here. The read list becomes a radio form posting to the replace route
// with the server-read association as expected_business_profile_id and its row checked; Create new posts mode=new to the
// same route; the secondary action is Cancel. The first use, the non-manager view and refusals are unchanged.
// OS005 L5b (Plan r5 §3.4, §5 lane L5; source G121 R46, R47, MR 2): every view drawn after core answers the Group read
// is a Settings-level page of the Workspace frame: the shared page bar (L2 PageHeader through the frame's pageHead,
// "dedicated" variant) titled with the page's name, its one round Back to the Settings section that lists this page (the
// counted carrier's, else this core-confirmed path Workspace's own, the same closed settingsBack destination). Below lg
// the in-page Settings Back then hides in Workspace mode (one Back per width); the legacy frame draws no bar, so there
// it stays at every width. The views sit on the shared 720px Settings-page column (layout/surfaces.ts) with the
// application heading scale and no eyebrow; the legacy frame keeps its previous column. Presentation only.
export const dynamic = "force-dynamic";

const NAV = [
  { href: "#new-profile", label: "Create new" },
  { href: "#existing-profile", label: "Choose existing" },
] as const;
// G060: the read-only view renders only its #new-profile section (metadata and the notice, no forms), so its Primary
// navigation offers only that section, under a label that promises no form.
const READ_ONLY_NAV = [{ href: "#new-profile", label: "Workspace onboarding" }] as const;
// OS005: a completed Group's manager view renders only its #business-profile section.
const COMPLETE_NAV = [{ href: "#business-profile", label: "Business Profile" }] as const;
// OS005: the first use's two choices, existing profiles first: native in-page links to the two native forms' sections
// (one shown at a time, below; each form keeps its native keyboard and submit behavior). These links keep the same targets.
const CHOICE_NAV = "Business Profile choice";
const CHOICES = [
  { href: "#existing-profile", label: "Choose existing" },
  { href: "#new-profile", label: "Create new" },
] as const;
// OS005 polish (Beginify G115 E-Onboard / G121 AC3 parity): the choices as the in-page segmented control. From lg each
// 32px segment keeps a 44px-tall hit area (6px above and below); below lg the segments are 44px themselves.
const SEG = "m-0 inline-flex w-fit max-w-full min-w-0 list-none flex-wrap gap-1 rounded-full border border-border p-1 lg:gap-y-3";
const SEG_ITEM =
  "relative lg:after:absolute lg:after:inset-x-0 lg:after:-inset-y-1.5 lg:after:content-[''] inline-flex min-h-11 items-center rounded-full px-3.5 text-[13px] no-underline transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid lg:min-h-8";
// One panel at a time with no script: the default is "Choose existing" when this page offers selectable profiles (and no
// create refusal is shown), otherwise "Create new"; following the other segment's anchor makes its section the :target,
// which shows it and hides the default (CSS :target and :has only, so the native forms, ids and hash history are
// unchanged). Literal class strings per default so Tailwind sees each variant. The selected segment also carries a
// visually hidden "(selected)" in its link name, shown to assistive technology by the same selector that styles the
// segment (display:none removes the other segment's text from the accessibility tree), so the state follows a hash
// change without script and the server never renders a stale aria-current.
const PANELS = {
  existing: {
    shownSection: "relative flex min-w-0 flex-col gap-[18px] group-has-[#new-profile:target]/ob:hidden",
    hiddenSection: "relative hidden min-w-0 flex-col gap-[18px] target:flex",
    existingItem: "bg-muted font-medium text-foreground group-has-[#new-profile:target]/ob:bg-transparent group-has-[#new-profile:target]/ob:font-normal group-has-[#new-profile:target]/ob:text-muted-foreground",
    newItem: "text-muted-foreground group-has-[#new-profile:target]/ob:bg-muted group-has-[#new-profile:target]/ob:font-medium group-has-[#new-profile:target]/ob:text-foreground",
    existingState: "sr-only group-has-[#new-profile:target]/ob:hidden",
    newState: "sr-only hidden group-has-[#new-profile:target]/ob:inline",
  },
  new: {
    shownSection: "relative flex min-w-0 flex-col gap-[18px] group-has-[#existing-profile:target]/ob:hidden",
    hiddenSection: "relative hidden min-w-0 flex-col gap-[18px] target:flex",
    existingItem: "text-muted-foreground group-has-[#existing-profile:target]/ob:bg-muted group-has-[#existing-profile:target]/ob:font-medium group-has-[#existing-profile:target]/ob:text-foreground",
    newItem: "bg-muted font-medium text-foreground group-has-[#existing-profile:target]/ob:bg-transparent group-has-[#existing-profile:target]/ob:font-normal group-has-[#existing-profile:target]/ob:text-muted-foreground",
    existingState: "sr-only hidden group-has-[#existing-profile:target]/ob:inline",
    newState: "sr-only group-has-[#existing-profile:target]/ob:hidden",
  },
} as const;
// The outlined pill of the secondary actions (Skip, Cancel), as the Create Workspace wizard's.
const PILL = "h-10 rounded-full px-[18px] text-sm font-medium";
// The first use's action row, as the Create Workspace wizard's: the primary action, then the outlined Skip beside it.
const ACTIONS = "flex flex-wrap items-center gap-3";

// OS005 L5b (source G121 MR 2): the shared 720px Settings-page column at the shell gutter and 24px top offset in the
// Workspace frame; the legacy frame keeps its previous column. Parts sit 18px apart.
const PAGE = `flex flex-col gap-[18px] ${PAGE_PLAIN_COLUMN.form}`;
const LEGACY_PAGE = "flex w-full min-w-0 max-w-[832px] flex-col gap-[18px] px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14";
const SECTION = "flex min-w-0 flex-col gap-[18px]";
// G121 R47: the standard application title (PageHeading scale "app").
const TITLE = "m-0 [overflow-wrap:anywhere]";
// G121 (DESIGN route map): the page bar's title.
const PAGE_NAME = "Business Profiles";

// OS005: fixed page copy (closed: no request value is ever shown).
const ALREADY_COMPLETE = "This Workspace's onboarding is already complete: it has a Business Profile.";
const PROFILE_UPDATED = "The Business Profile was saved.";
const CURRENT_UNAVAILABLE = "The Business Profile attached to this Workspace could not be read just now.";
const NO_READABLE = "There are no Business Profiles you can read on this page.";

type Row = PickerRow;
type RowLinks = { edit: (id: string) => string; open: (id: string) => string };
// The completed picker's rows: the listed page in core's order, the attached profile marked in place or pinned first.
type ReadRows = PickerReadRows;

function profileFacts(p: Pick<Row, "industry">): string {
  return p.industry ?? "Industry not provided";
}

// OS005: one read list of Business Profile rows (no radio, no form). A row names its profile, marks the attached one
// Current and a row this viewer may not edit Read-only, and offers Open and (where edits are offered and core marks the
// row can_update) Edit, each named with the row's profile.
function ProfileReadRows({ rows, edits, links }: { rows: readonly Row[]; edits: boolean; links: RowLinks }) {
  return (
    <ul aria-label="Business Profiles" className="m-0 grid min-w-0 list-none gap-0 divide-y divide-border rounded-lg border border-border p-0" data-testid="profile-rows">
      {rows.map((p) => {
        const editable = edits && p.canUpdate;
        return (
          <li key={p.id} className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3" data-testid="profile-row-read-only">
            <div className="min-w-0 text-sm leading-snug">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">{p.displayName}</span>
                {p.current ? (
                  <Badge variant="default" data-testid="profile-row-current">
                    Current
                  </Badge>
                ) : null}
                {editable ? null : (
                  <Badge variant="outline" data-testid="profile-read-only">
                    Read-only
                  </Badge>
                )}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="profile-row-facts">
                {profileFacts(p)}
              </span>
            </div>
            <div className="flex flex-wrap gap-4 text-sm" data-testid="profile-row-actions">
              <TextLink href={links.open(p.id)} aria-label={`Open ${p.displayName}`}>
                Open
              </TextLink>
              {editable ? (
                <TextLink href={links.edit(p.id)} aria-label={`Edit ${p.displayName}`} data-testid="profile-row-edit">
                  Edit
                </TextLink>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// OS005 L5c: one replace row's name line (the Current and Read-only badges) and facts line.
function PickRowText({ p, readOnly }: { p: Row; readOnly: boolean }) {
  return (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">{p.displayName}</span>
        {p.current ? (
          <Badge variant="default" data-testid="profile-row-current">
            Current
          </Badge>
        ) : null}
        {readOnly ? (
          <Badge variant="outline" data-testid="profile-read-only">
            Read-only
          </Badge>
        ) : null}
      </span>
      <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="profile-row-facts">
        {profileFacts(p)}
      </span>
    </>
  );
}

// OS005 L5c (source G119 Plan r2 §5.3): the completed manager's replace rows, in the read list's order. A usable row
// (core's can_select hint on the listed page, or the attached profile itself) is a kit RadioChoice of the enclosing
// RadioGroup; any other row draws the same text with the Read-only badge. Every row keeps Open, and a row core marks
// can_update also offers Edit, each named with the row's profile. Without a usable row this is a plain list (no radio).
function ProfilePickRows({ rows, usable, links }: { rows: readonly Row[]; usable: (p: Row) => boolean; links: RowLinks }) {
  const choices = rows.some(usable);
  return (
    <div
      role={choices ? undefined : "list"}
      aria-label={choices ? undefined : "Business Profiles"}
      className="grid min-w-0 gap-0 divide-y divide-border rounded-lg border border-border"
      data-testid="profile-rows"
    >
      {rows.map((p) => {
        const choice = usable(p);
        return (
          <div
            key={p.id}
            role={choices ? undefined : "listitem"}
            className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3"
            data-testid={choice ? undefined : "profile-row-read-only"}
          >
            {choice ? (
              // The kit radio is named from its Label only once hydrated, so the server-rendered radio carries the
              // Label's own visible text as its name.
              <RadioChoice value={p.id} aria-label={`${p.displayName} ${profileFacts(p)}`}>
                <PickRowText p={p} readOnly={false} />
              </RadioChoice>
            ) : (
              <div className="min-w-0 text-sm leading-snug">
                <PickRowText p={p} readOnly />
              </div>
            )}
            <div className="flex flex-wrap gap-4 text-sm" data-testid="profile-row-actions">
              <TextLink href={links.open(p.id)} aria-label={`Open ${p.displayName}`}>
                Open
              </TextLink>
              {p.canUpdate ? (
                <TextLink href={links.edit(p.id)} aria-label={`Edit ${p.displayName}`} data-testid="profile-row-edit">
                  Edit
                </TextLink>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default async function GroupOnboarding({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  // The frame renders this array when a view calls r.frame, so a view that renders fewer sections narrows it first.
  const nav: ShellNavItem[] = [...NAV];
  const query = await searchParams;
  // OS005: opened from Settings › Workspace the request carries the allowlisted Workspace hint (pane "workspace"). It
  // counts only when the validated hint equals this path Group (identity only; the Group read below decides what this
  // viewer sees); otherwise it is ignored and never carried. When it counts, a view drawn after core answers this
  // viewer's Group read shows the Settings Back first; the sign-in, unavailable and refusal pages (including core's
  // refusal of that read) never show it, so an unconfirmed Workspace is never echoed. Every href is byte-identical to
  // before without it.
  const fromSettings = onboardingNav(query, id);
  const r = await onboardingRequest({ config: runtimeConfig(), area: "groups", kicker: "Workspace onboarding", nav });
  if (!r.ready) return r.page;
  const g = await getGroup(r.lookup(), r.credential, r.origin, id);
  if (!g.ok) return r.refused(g.error);
  const group = g.value;
  const context: FrameContext = { scope: "group", label: group.name, groupId: group.id };
  // OS005 L5b (source G121 R46, R47): the Settings-level page bar's one round Back, to the Settings section that lists this
  // page: the counted carrier's when present, else this path Workspace's own (core confirmed it with the Group read
  // above). Drawn only by the Workspace frame, and only for the views below (never for a refusal or failure).
  const back = { href: settingsBack(fromSettings ?? { workspace: group.id, pane: ONBOARDING_PANE }) as `/${string}`, label: "Back to Settings" };
  const pageHead: WorkspacePageHead = { title: PAGE_NAME, titleText: PAGE_NAME, back, level: "settings" };
  const column = r.mode === "workspace" ? PAGE : LEGACY_PAGE;
  const headerClass = r.mode === "workspace" ? `min-w-0 ${TITLE_BLOCK_END}` : "min-w-0";
  const settingsReturn =
    fromSettings === undefined ? null : (
      <div className={r.mode === "workspace" ? "flex max-lg:hidden" : "flex"} data-testid="onboarding-settings-back">
        <TextLink href={settingsBack(fromSettings)}>Back to Settings</TextLink>
      </div>
    );
  const view = (children: ReactNode) => r.frame(children, context, undefined, "dedicated", pageHead);
  const at = (location: string): string => onboardingLocation(location, fromSettings);
  const action = at(`/groups/${group.id}/onboarding/complete`);
  // A row's Open and Edit links open the profile screen with the picker carrier (this path Group and via "picker", plus
  // the Settings pane only when this request's counted Settings carrier is present), so its Back returns here.
  const carrier = pickerNav(group.id, fromSettings);
  const links: RowLinks = {
    open: (pid) => (carrier === undefined ? `/business-profiles/${pid}` : withNav(`/business-profiles/${pid}`, carrier, PROFILE_PANE)),
    edit: (pid) => (carrier === undefined ? `/business-profiles/${pid}#edit-profile` : withNav(`/business-profiles/${pid}#edit-profile`, carrier, PROFILE_PANE)),
  };
  const after = param(query.after);
  const first = !isId(after);
  const paging = (next: string | null) =>
    first && next === null ? null : (
      <div className="flex flex-wrap gap-8">
        {first ? null : <TextLink href={at(`/groups/${group.id}/onboarding#existing-profile`)}>First page</TextLink>}
        {next === null ? null : <TextLink href={at(`/groups/${group.id}/onboarding?after=${next}#existing-profile`)}>Next page</TextLink>}
      </div>
    );
  // The closed save status a picker-carried profile save returns with (presentation only; it changes nothing).
  const saved =
    param(query.status) === PICKER_SAVED ? (
      <div data-testid="onboarding-profile-updated">
        <StatusMessage message={PROFILE_UPDATED} />
      </div>
    ) : null;
  const listPage = () => listProfiles(r.lookup(), r.credential, r.origin, { after: isId(after) ? after : undefined, limit: PAGE_SIZE });

  if (!group.canManage) {
    nav.splice(0, nav.length, ...READ_ONLY_NAV);
    // OS005 (attached non-manager): only the core-confirmed attached profile (the Group read's association, read by id;
    // core decides that read) as one read-only row with its Open link: no radio, no form, no Edit, no paging. A refused or
    // failed read is the unavailable notice. The authorized catalog stays /business-profiles. Not attached: unchanged.
    let readable: ReadRows | undefined;
    if (group.complete) {
      readable = await pickerReadRows({ profiles: [], next: null }, group.businessProfileId, (pid) => getProfile(r.lookup(), r.credential, r.origin, pid));
    }
    return view(
      <section id="new-profile" aria-labelledby="onboarding-title" className={column}>
        {settingsReturn}
        {/* G121 D7, R47: no eyebrow; the standard application title. */}
        <header className={headerClass}>
          <PageHeading level={1} scale="app" id="onboarding-title" className={TITLE}>
            {group.name}
          </PageHeading>
        </header>
        <div className="flex flex-wrap items-center gap-6">
          <StateBadge complete={group.complete} />
          <Text variant="meta" className="[overflow-wrap:anywhere]">
            {group.slug}
          </Text>
        </div>
        {saved}
        <Text data-testid="onboarding-not-administered">{ONBOARDING_NOT_ADMINISTERED}</Text>
        {readable === undefined ? null : <ReadList rows={readable} edits={false} links={links} paging={paging} />}
        <div>
          <TextLink href={`/groups/${group.id}`}>Open the Workspace</TextLink>
        </div>
      </section>,
    );
  }

  if (group.complete) {
    nav.splice(0, nav.length, ...COMPLETE_NAV);
    const page = await listPage();
    if (!page.ok) return r.refused(page.error);
    const rows = await pickerReadRows(page.value, group.businessProfileId, (pid) => getProfile(r.lookup(), r.credential, r.origin, pid));
    // OS005 L5c (Plan r5 §4.5; source G119 Plan r2 §5.3, §5.4): the read list is the replace form. A listed row core marks
    // can_select, and the attached profile itself (saving it again is core's no-op), gets a radio; any other row stays
    // Read-only with Open. The checked radio and expected_business_profile_id are the Group read's association only (never
    // a list or query value); a failed current read checks nothing, so the required radio demands an explicit choice. Both
    // forms post to the replace route (with the counted Settings carrier), where core re-decides every write.
    const selectable = new Set(page.value.profiles.filter((p) => p.canSelect).map((p) => p.id));
    const usable = (p: Row) => p.current || selectable.has(p.id);
    const association = group.businessProfileId;
    const checked = rows.rows.some((p) => p.current) ? association : null;
    const replaceAction = at(`/groups/${group.id}/onboarding/replace`);
    const refusal = fieldError(param(query.error));
    const replaced = replaceStatus(param(query.status));
    const stale = param(query.error) === ASSOCIATION_CHANGED;
    const expected = association === null ? null : <input type="hidden" name="expected_business_profile_id" value={association} />;
    // Cancel writes nothing: to the originating Settings section when the request's counted carrier is present, else the
    // Workspace.
    const cancel = (
      <ButtonLink href={fromSettings === undefined ? `/groups/${group.id}` : settingsBack(fromSettings)} variant="outline" className={PILL}>
        Cancel
      </ButtonLink>
    );
    return view(
      <section id="business-profile" aria-labelledby="onboarding-title" className={column}>
        {settingsReturn}
        {/* G121 D7, R47: no eyebrow; the Workspace's name stays visible under the standard application title. */}
        <header className={headerClass}>
          <PageHeading level={1} scale="app" id="onboarding-title" className={TITLE}>
            Business Profile
          </PageHeading>
          <Text variant="meta" className="mt-1.5 [overflow-wrap:anywhere]">
            {group.name}
          </Text>
        </header>
        {saved}
        {replaced === undefined ? null : (
          <div data-testid="onboarding-replace-status">
            <StatusMessage message={replaced} />
          </div>
        )}
        {stale ? (
          <div data-testid="onboarding-replace-stale">
            <StatusMessage message={STALE_ASSOCIATION} />
          </div>
        ) : null}
        <StatusMessage message={ALREADY_COMPLETE} />
        <div id="existing-profile" className="grid min-w-0 gap-6" data-testid="profile-read-list">
          {rows.currentUnavailable ? (
            <div data-testid="onboarding-current-unavailable">
              <StatusMessage message={CURRENT_UNAVAILABLE} />
            </div>
          ) : null}
          {rows.rows.length === 0 ? (
            <StatusMessage message={NO_READABLE} />
          ) : rows.rows.some(usable) ? (
            <form method="post" action={replaceAction} className="grid min-w-0 gap-6" data-testid="profile-existing-form">
              <input type="hidden" name="csrf_token" value={r.csrfToken} />
              <input type="hidden" name="mode" value="existing" />
              {expected}
              <FieldSet className="min-w-0">
                <FieldLegend id="existing-profile-legend" variant="label">
                  My Business Profiles
                </FieldLegend>
                <RadioGroup name="business_profile_id" required defaultValue={checked ?? undefined} aria-labelledby="existing-profile-legend">
                  <ProfilePickRows rows={rows.rows} usable={usable} links={links} />
                </RadioGroup>
              </FieldSet>
              <div className="flex flex-wrap items-center gap-6" data-testid="profile-existing-actions">
                <PendingSubmit label="Attach profile" pendingLabel="Attaching the Business Profile…" />
                {cancel}
              </div>
            </form>
          ) : (
            <>
              <ProfilePickRows rows={rows.rows} usable={usable} links={links} />
              <div data-testid="profile-existing-cancel">{cancel}</div>
            </>
          )}
          {paging(rows.next)}
        </div>
        <section id="new-profile" aria-labelledby="new-profile-title" className={`${SECTION} mt-6`}>
          <PageHeading level={2} scale="app" id="new-profile-title">
            Create a new Business Profile
          </PageHeading>
          <StatusMessage message={refusal === undefined ? undefined : "A value was not in the accepted form, so nothing was changed."} />
          <form method="post" action={replaceAction} aria-labelledby="new-profile-title" className="grid min-w-0 gap-8" data-testid="profile-new-form">
            <input type="hidden" name="csrf_token" value={r.csrfToken} />
            <input type="hidden" name="mode" value="new" />
            {expected}
            <ProfileFields error={refusal} />
            <div className="flex flex-wrap items-center gap-6" data-testid="profile-new-actions">
              <PendingSubmit label="Create and attach" pendingLabel="Creating the Business Profile…" />
              {cancel}
            </div>
          </form>
        </section>
        <div>
          <TextLink href={`/groups/${group.id}`}>Open the Workspace</TextLink>
        </div>
      </section>,
    );
  }

  const page = await listPage();
  if (!page.ok) return r.refused(page.error);
  const { profiles, next } = selectableProfiles(page.value);
  const refusal = fieldError(param(query.error));

  // OS005 polish (Beginify E-Onboard parity): the title, lead and notices, then the segmented choice and its two panels
  // (one shown at a time). Each panel's action row ends with Skip, the outlined pill beside its primary action (or alone
  // when the existing panel has no form), still a plain GET link to the Workspace (nothing is attached).
  const panels = profiles.length > 0 && refusal === undefined ? PANELS.existing : PANELS.new;
  const existingSection = panels === PANELS.existing ? panels.shownSection : panels.hiddenSection;
  const newSection = panels === PANELS.new ? panels.shownSection : panels.hiddenSection;
  const itemTone: Record<string, string> = { "#existing-profile": panels.existingItem, "#new-profile": panels.newItem };
  const itemState: Record<string, string> = { "#existing-profile": panels.existingState, "#new-profile": panels.newState };
  const skip = (
    <ButtonLink href={`/groups/${group.id}`} variant="outline" className={PILL} data-testid="onboarding-skip">
      Skip
    </ButtonLink>
  );
  return view(
    <div className={`group/ob ${column}`}>
      {settingsReturn}
      {/* G121 D7, R47: no eyebrow; the standard application title and its lead. */}
      <header className={headerClass}>
        <PageHeading level={1} scale="app" id="onboarding-title" className={TITLE}>
          Onboard {group.name}
        </PageHeading>
        <Text className="mt-1.5">A Workspace is onboarded with one Business Profile. Choose one you can already use, or create a new one.</Text>
      </header>
      {saved}
      <StatusMessage message={refusal === undefined ? undefined : "A value was not in the accepted form, so nothing was changed."} />
      <nav aria-label={CHOICE_NAV} data-testid="onboarding-choice" className="min-w-0">
        <ul className={SEG}>
          {CHOICES.map((c) => (
            <li key={c.href}>
              <a href={c.href} className={`${SEG_ITEM} ${itemTone[c.href]}`}>
                {c.label}
                <span className={itemState[c.href]} data-testid="onboarding-choice-state">
                  {" (selected)"}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section id="existing-profile" aria-labelledby="existing-profile-title" className={existingSection}>
        <h2 id="existing-profile-title" className="sr-only">
          Select an existing Business Profile
        </h2>
        {profiles.length === 0 ? (
          <>
            <StatusMessage message={first && next === null ? "No Business Profile you can attach. Create a new one above." : "There are no selectable Business Profiles on this page."} />
            <div className={ACTIONS} data-testid="onboarding-actions">
              {skip}
            </div>
          </>
        ) : (
          <form method="post" action={action} className="grid min-w-0 gap-8" data-testid="profile-existing-form">
            <input type="hidden" name="csrf_token" value={r.csrfToken} />
            <input type="hidden" name="mode" value="existing" />
            <Card className="min-w-0">
              <CardContent>
                <FieldSet className="min-w-0">
                  <FieldLegend id="existing-profile-legend" variant="label">
                    My Business Profiles
                  </FieldLegend>
                  <div data-testid="profile-rows" className="min-w-0">
                    <RadioGroup name="business_profile_id" required aria-labelledby="existing-profile-legend">
                      {profiles.map((p) => (
                        <RadioChoice key={p.id} value={p.id}>
                          {p.displayName}
                          {p.industry === null ? null : <span className="text-muted-foreground"> · {p.industry}</span>}
                        </RadioChoice>
                      ))}
                    </RadioGroup>
                  </div>
                </FieldSet>
              </CardContent>
            </Card>
            <div className={ACTIONS} data-testid="onboarding-actions">
              <PendingSubmit label="Attach selected" pendingLabel="Attaching the Business Profile…" />
              {skip}
            </div>
          </form>
        )}
        {paging(next)}
      </section>
      <section id="new-profile" aria-labelledby="new-profile-title" className={newSection}>
        <h2 id="new-profile-title" className="sr-only">
          Create a new Business Profile
        </h2>
        <form method="post" action={action} aria-labelledby="new-profile-title" className="grid min-w-0 gap-8" data-testid="profile-new-form">
          <input type="hidden" name="csrf_token" value={r.csrfToken} />
          <input type="hidden" name="mode" value="new" />
          <ProfileFields error={refusal} />
          <div className={ACTIONS} data-testid="onboarding-actions">
            <PendingSubmit label="Create and attach" pendingLabel="Creating the Business Profile…" />
            {skip}
          </div>
        </form>
      </section>
    </div>,
  );
}

// OS005: a completed Group's read list: its rows (or the empty-page notice), the current-profile notice and paging.
function ReadList({ rows, edits, links, paging }: { rows: ReadRows; edits: boolean; links: RowLinks; paging: (next: string | null) => ReactNode }) {
  return (
    <div className="grid min-w-0 gap-6" data-testid="profile-read-list">
      {rows.currentUnavailable ? (
        <div data-testid="onboarding-current-unavailable">
          <StatusMessage message={CURRENT_UNAVAILABLE} />
        </div>
      ) : null}
      {rows.rows.length === 0 ? <StatusMessage message={NO_READABLE} /> : <ProfileReadRows rows={rows.rows} edits={edits} links={links} />}
      {paging(rows.next)}
    </div>
  );
}
