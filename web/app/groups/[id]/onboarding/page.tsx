import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { StatusMessage } from "@/components/account/status-message";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { RadioChoice } from "@/components/controls/radio-choice";
import type { ShellNavItem } from "@/components/layout/app-shell";
import { onboardingRequest, param, type FrameContext, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { ProfileFields } from "@/components/onboarding/profile-fields";
import { StateBadge } from "@/components/onboarding/state-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { Section } from "@/components/vestive/layout";
import { Heading, Kicker, Text, TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import {
  fieldError,
  getGroup,
  getProfile,
  isId,
  listProfiles,
  ONBOARDING_NOT_ADMINISTERED,
  PAGE_SIZE,
  PICKER_SAVED,
  pickerReadRows,
  selectableProfiles,
  type PickerReadRows,
  type PickerRow,
} from "@/lib/onboarding-client";
import { onboardingLocation, onboardingNav, pickerNav, PROFILE_PANE, settingsBack, withNav } from "@/lib/settings-model";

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
// decides every row, every read and every write. Replacing the attached profile is not offered here.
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
// OS005: the first use's two choices, existing profiles first: native in-page links to the two native forms (both
// sections stay shown, so each form keeps its native keyboard and submit behavior). The kit segmented presentation of
// this choice waits on L2's shell contract; these links are its native fallback and keep the same targets.
const CHOICE_NAV = "Business Profile choice";
const CHOICES = [
  { href: "#existing-profile", label: "Choose existing" },
  { href: "#new-profile", label: "Create new" },
] as const;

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
  const context: FrameContext = { scope: "group", label: group.name };
  const settingsReturn =
    fromSettings === undefined ? null : (
      <div className="flex" data-testid="onboarding-settings-back">
        <TextLink href={settingsBack(fromSettings)}>Back to Settings</TextLink>
      </div>
    );
  const view = (children: ReactNode) =>
    r.frame(
      <>
        {settingsReturn}
        {children}
      </>,
      context,
    );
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
      <div className="mt-10 flex flex-wrap gap-8">
        {first ? null : <TextLink href={at(`/groups/${group.id}/onboarding#existing-profile`)}>First page</TextLink>}
        {next === null ? null : <TextLink href={at(`/groups/${group.id}/onboarding?after=${next}#existing-profile`)}>Next page</TextLink>}
      </div>
    );
  // The closed save status a picker-carried profile save returns with (presentation only; it changes nothing).
  const saved =
    param(query.status) === PICKER_SAVED ? (
      <div data-testid="onboarding-profile-updated" className="mt-10">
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
      <Section id="new-profile" aria-labelledby="onboarding-title">
        <Kicker>Workspace onboarding</Kicker>
        <Heading level={1} id="onboarding-title" className="mt-6 [overflow-wrap:anywhere]">
          {group.name}
        </Heading>
        <div className="mt-8 flex flex-wrap items-center gap-6">
          <StateBadge complete={group.complete} />
          <Text variant="meta" className="[overflow-wrap:anywhere]">
            {group.slug}
          </Text>
        </div>
        {saved}
        <Text className="mt-10" data-testid="onboarding-not-administered">
          {ONBOARDING_NOT_ADMINISTERED}
        </Text>
        {readable === undefined ? null : <ReadList rows={readable} edits={false} links={links} paging={paging} />}
        <div className="mt-10">
          <TextLink href={`/groups/${group.id}`}>Open the Workspace</TextLink>
        </div>
      </Section>,
    );
  }

  if (group.complete) {
    nav.splice(0, nav.length, ...COMPLETE_NAV);
    const page = await listPage();
    if (!page.ok) return r.refused(page.error);
    const rows = await pickerReadRows(page.value, group.businessProfileId, (pid) => getProfile(r.lookup(), r.credential, r.origin, pid));
    return view(
      <Section id="business-profile" aria-labelledby="onboarding-title">
        <Kicker className="[overflow-wrap:anywhere]">{group.name}</Kicker>
        <Heading level={1} id="onboarding-title" className="mt-6">
          Business Profile
        </Heading>
        {saved}
        <StatusMessage message={ALREADY_COMPLETE} className="mt-10" />
        <ReadList rows={rows} edits links={links} paging={paging} />
        <div className="mt-10">
          <TextLink href={`/groups/${group.id}`}>Open the Workspace</TextLink>
        </div>
      </Section>,
    );
  }

  const page = await listPage();
  if (!page.ok) return r.refused(page.error);
  const { profiles, next } = selectableProfiles(page.value);
  const refusal = fieldError(param(query.error));

  return view(
    <>
      <Section id="new-profile" aria-labelledby="onboarding-title">
        <Kicker>Workspace onboarding</Kicker>
        <Heading level={1} id="onboarding-title" className="mt-6 [overflow-wrap:anywhere]">
          Onboard {group.name}
        </Heading>
        <Text className="mt-10">
          A Workspace is onboarded with one Business Profile. Choose one you can already use, or create a new one.
        </Text>
        {/* OS005: Skip is a plain link to the Workspace page (a GET; nothing is attached or changed, the Workspace stays
            incomplete and onboarding can be resumed from it). */}
        <div className="mt-6" data-testid="onboarding-skip">
          <TextLink href={`/groups/${group.id}`}>Skip</TextLink>
        </div>
        {saved}
        <nav aria-label={CHOICE_NAV} data-testid="onboarding-choice" className="mt-10 min-w-0">
          <ul className="m-0 flex list-none flex-wrap gap-6 p-0">
            {CHOICES.map((c) => (
              <li key={c.href}>
                <TextLink href={c.href}>{c.label}</TextLink>
              </li>
            ))}
          </ul>
        </nav>
        <StatusMessage message={refusal === undefined ? undefined : "A value was not in the accepted form, so nothing was changed."} className="mt-10" />
        <Heading level={2} id="new-profile-title" className="mt-12">
          Create a new Business Profile
        </Heading>
        <form method="post" action={action} aria-labelledby="new-profile-title" className="mt-10 grid max-w-[48rem] gap-8" data-testid="profile-new-form">
          <input type="hidden" name="csrf_token" value={r.csrfToken} />
          <input type="hidden" name="mode" value="new" />
          <ProfileFields error={refusal} />
          <div>
            <PendingSubmit label="Create and attach" pendingLabel="Creating the Business Profile…" />
          </div>
        </form>
      </Section>
      <Section id="existing-profile" aria-labelledby="existing-profile-title" tone="muted">
        <Heading level={2} id="existing-profile-title">
          Select an existing Business Profile
        </Heading>
        {profiles.length === 0 ? (
          <StatusMessage
            message={first && next === null ? "No Business Profile you can attach. Create a new one above." : "There are no selectable Business Profiles on this page."}
            className="mt-10"
          />
        ) : (
          <form method="post" action={action} className="mt-10 grid max-w-[48rem] gap-8" data-testid="profile-existing-form">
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
            <div>
              <PendingSubmit label="Attach selected" pendingLabel="Attaching the Business Profile…" />
            </div>
          </form>
        )}
        {paging(next)}
      </Section>
    </>,
  );
}

// OS005: a completed Group's read list: its rows (or the empty-page notice), the current-profile notice and paging.
function ReadList({ rows, edits, links, paging }: { rows: ReadRows; edits: boolean; links: RowLinks; paging: (next: string | null) => ReactNode }) {
  return (
    <div className="mt-10 grid min-w-0 gap-6" data-testid="profile-read-list">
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
