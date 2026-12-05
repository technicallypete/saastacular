import { notFound } from "next/navigation";

import { StatusMessage } from "@/components/account/status-message";
import { LabelCreateForm } from "@/components/labels/label-form";
import { LabelList, ReadOnlyLabelList } from "@/components/labels/label-list";
import { SETTINGS_PAGE_COLUMN, TITLE_BLOCK_END_14 } from "@/components/layout/surfaces";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { D31_CARD, D31_CARD_TITLE, D31_NOTE, D31_TITLE } from "@/components/settings/draft-face";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { groupLabelsPath, isId, LABEL_STATUS, LABELS_NO_TARGETS, LABELS_NOT_ADMINISTERED, labelsPageError, listLabels } from "@/lib/labels-client";
import { getGroup } from "@/lib/onboarding-client";

// G020 (Plan r2 §1.5, D-7, D-8): one Group's own label definitions, which are Group content. Core's Group read gives the
// caller's actual Group role (self_role), which chooses the view; core decides every read and write on the exact Group:
// an owner or admin (label.group.manage) lists, creates (name and visibility), renames, changes visibility and deletes;
// a member (label.group.read) gets the read-only list of the definitions shared with members (target_members). A
// readable Group without a Group role (Organization owners and admins, with the Group-administration override on or off)
// gets a notice and no list: the definitions are never requested for them. Absent, foreign and unreadable Groups are the
// fixed 404. Server-rendered and never cached.
// OS005 L4h (presentation only): the settings page column with its 30px title, a "Manage definitions" card (the muted
// targets line, the notice and the definition rows), the create card, and for members a "Labels shared with members"
// card. Same reads, anchors, ids, texts, forms and links.
export const dynamic = "force-dynamic";

export default async function GroupLabelsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isId(id)) notFound();
  const r = await onboardingRequest({ config: runtimeConfig(), area: "groups", kicker: "Group labels", nav: [{ href: "#labels", label: "Labels" }] });
  if (!r.ready) return r.page;
  const g = await getGroup(r.lookup(), r.credential, r.origin, id);
  if (!g.ok) return r.refused(g.error);
  const group = g.value;
  const search = await searchParams;
  const path = groupLabelsPath(group.id);
  const heading = (
    <header className={`flex min-w-0 flex-col gap-3.5 ${TITLE_BLOCK_END_14}`}>
      <h1 id="labels-title" className={D31_TITLE}>
        {`Labels of ${group.name}`}
      </h1>
    </header>
  );
  const links = (
    <div className="flex flex-wrap gap-x-9 gap-y-3">
      <TextLink href={`/groups/${group.id}`}>Back to the Group</TextLink>
      <TextLink href="/groups">All Groups</TextLink>
    </div>
  );
  if (group.selfRole === null) {
    return r.frame(
      <section id="labels" aria-labelledby="labels-title" className={SETTINGS_PAGE_COLUMN}>
        {heading}
        <p className={D31_NOTE} data-testid="labels-not-administered">
          {LABELS_NOT_ADMINISTERED}
        </p>
        {links}
      </section>,
      { groupId: group.id },
    );
  }
  const after = param(search.after);
  const list = await listLabels(r.lookup(), r.credential, r.origin, "group", group.id, isId(after) ? after : undefined);
  if (!list.ok) return r.refused(list.error === "forbidden" ? "not_found" : labelsPageError(list.error));
  const next = list.value.next === null ? undefined : (`${path}?after=${list.value.next}` as const);
  const manager = group.selfRole === "group_owner" || group.selfRole === "group_admin";
  const status = param(search.status);
  const notice = manager && status !== undefined && Object.hasOwn(LABEL_STATUS, status) ? LABEL_STATUS[status] : undefined;
  return r.frame(
    <section id="labels" aria-labelledby="labels-title" className={SETTINGS_PAGE_COLUMN}>
      {heading}
      {manager ? (
        <>
          <section className={D31_CARD} aria-labelledby="labels-manage-title">
            <h2 id="labels-manage-title" className={D31_CARD_TITLE}>
              Manage definitions
            </h2>
            <p className={D31_NOTE} data-testid="labels-no-targets">
              {LABELS_NO_TARGETS}
            </p>
            {notice === undefined ? null : (
              <div data-testid="labels-status">
                <StatusMessage message={notice} tone={status === "organization_context_required" ? "bad" : undefined} />
              </div>
            )}
            <LabelList scope="group" labels={list.value.labels} action={`${path}/action`} csrfToken={r.csrfToken} next={next} />
          </section>
          <LabelCreateForm scope="group" action={`${path}/action`} csrfToken={r.csrfToken} />
        </>
      ) : (
        <section className={D31_CARD} aria-labelledby="labels-shared-title">
          <h2 id="labels-shared-title" className={D31_CARD_TITLE}>
            Labels shared with members
          </h2>
          <ReadOnlyLabelList labels={list.value.labels} next={next} />
        </section>
      )}
      {links}
    </section>,
    { groupId: group.id },
  );
}
