import { ButtonLink } from "@/components/controls/button-link";
import { TAP_TEXT } from "@/components/controls/app-action";
import { LIST_GROUP_DESCRIPTION, LIST_GROUP_ITEM, LIST_GROUP_TITLE, ListGroup } from "@/components/layout/list-group";
import { ReadState } from "@/components/layout/read-state";
import { PAGE_COLUMN } from "@/components/layout/surfaces";
import { Heading, Text, TextLink } from "@/components/layout/typography";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { StateBadge } from "@/components/onboarding/state-badge";
import { Section } from "@/components/vestive/layout";
import { runtimeConfig } from "@/lib/config";
import { isId, listGroups, ONBOARDING_NOT_ADMINISTERED, outcomeUnknown, PAGE_SIZE } from "@/lib/onboarding-client";
import { cn } from "@/lib/utils";

// G018 (Plan r5 §1.6): the Groups of this host's Organization that core lets the viewer read, one keyset page at a time
// in core's order, each with its derived onboarding state and its next action. Server-rendered and never cached.
// G060 (r1 C6): Organization owners and admins read every Group's metadata; "Resume onboarding" appears only on a Group
// core says the viewer manages (can_manage), any other incomplete Group shows the notice and an Open link.
// Plan r5 §3.4: the Workspace list, presentation only (the read above is unchanged). The application title scale with no
// eyebrow, the shared list group (one full-width link per row with the status badge before its chevron) and the shared
// read state for the empty first page and for a list whose outcome is unknown; any other refusal keeps the frame's
// refusal. Built-in copy names Workspaces; the routes, ids and the New Workspace href are unchanged.
export const dynamic = "force-dynamic";

// The list group's simple-row face (layout/list-group.tsx ListGroupRow) on a row that keeps its own accessible name: the
// one link fills the row and the chevron is decorative.
const ROW_LINK =
  "flex min-h-[52px] min-w-0 items-center gap-3 px-[18px] py-2.5 text-foreground no-underline hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export default async function Groups({ searchParams }: { searchParams: SearchParams }) {
  const r = await onboardingRequest({ config: runtimeConfig(), area: "groups", kicker: "Workspaces", nav: [{ href: "#groups", label: "Workspaces" }] });
  if (!r.ready) return r.page;
  const params = await searchParams;
  const after = param(params.after);
  const page = await listGroups(r.lookup(), r.credential, r.origin, { after: isId(after) ? after : undefined, limit: PAGE_SIZE });
  // An outcome core may or may not have answered is the shared unavailable read state; a refusal keeps the frame's.
  if (!page.ok && !outcomeUnknown(page.error)) return r.refused(page.error);
  const first = !isId(after);

  return r.frame(
    // DESIGN R27: the shared 720px Settings-page column (layout/surfaces.ts).
    <Section id="groups" aria-labelledby="groups-title" containerClassName={PAGE_COLUMN.form}>
      <Heading level={1} id="groups-title" className="m-0">
        Workspaces
      </Heading>
      <Text className="mt-8">
        A Workspace is where people work together. Each Workspace is onboarded with one Business Profile: a new one, or one you
        can already select.
      </Text>
      <ButtonLink href="/groups/new" className="mt-8">
        New Workspace
      </ButtonLink>
      {!page.ok ? (
        <ReadState
          kind="unavailable"
          title="Workspaces are unavailable right now"
          detail="Please try again later."
          testId="groups-unavailable"
          className="mt-12"
        />
      ) : page.value.groups.length === 0 && first && page.value.next === null ? (
        // The complete empty first page. Its only action is the create link above (no second create action); it claims
        // nothing beyond this authorized read's answer.
        <ReadState kind="empty" face="block" title="No Workspaces yet" detail="Workspaces you create or are added to appear here." testId="groups-empty" className="mt-12" />
      ) : page.value.groups.length === 0 ? (
        <ReadState kind="empty" title={first ? "No Workspaces yet" : "There are no more Workspaces"} testId="groups-empty" className="mt-12" />
      ) : (
        // The shared list group: one full-width link per row, the Workspace name (with its slug and any not-administered
        // notice) at the left, the onboarding status badge immediately before the trailing chevron, hairline dividers. The
        // row's destination is unchanged: Open (the Workspace) for a complete or unmanaged Workspace, Resume onboarding only
        // on one the viewer manages; the link keeps its accessible name and describes itself by the status and notice.
        <ListGroup labelledBy="groups-title" className="mt-12" testId="group-list">
          {page.value.groups.map((g) => {
            const managed = !g.complete && g.canManage;
            return (
              <li key={g.id} className={LIST_GROUP_ITEM}>
                <a
                  href={managed ? `/groups/${g.id}/onboarding` : `/groups/${g.id}`}
                  aria-label={managed ? `Resume onboarding for ${g.name}` : `Open ${g.name}`}
                  aria-describedby={`group-state-${g.id}${managed || g.complete ? "" : ` group-note-${g.id}`}`}
                  className={ROW_LINK}
                  data-testid="group-row"
                >
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className={cn("block whitespace-normal [overflow-wrap:anywhere]", LIST_GROUP_TITLE)} data-testid="group-name">
                      {g.name}
                    </span>
                    <span className={cn("block", LIST_GROUP_DESCRIPTION, "whitespace-normal [overflow-wrap:anywhere]")}>{g.slug}</span>
                    {g.complete || g.canManage ? null : (
                      <span id={`group-note-${g.id}`} className={cn("block", LIST_GROUP_DESCRIPTION, "whitespace-normal")} data-testid="onboarding-not-administered">
                        {ONBOARDING_NOT_ADMINISTERED}
                      </span>
                    )}
                  </span>
                  <span id={`group-state-${g.id}`} className="shrink-0">
                    <StateBadge complete={g.complete} />
                  </span>
                  <Chevron />
                </a>
              </li>
            );
          })}
        </ListGroup>
      )}
      <div className="mt-10 flex flex-wrap gap-8">
        {first ? null : (
          <TextLink href="/groups" className={TAP_TEXT}>
            First page
          </TextLink>
        )}
        {!page.ok || page.value.next === null ? null : (
          <TextLink href={`/groups?after=${page.value.next}`} className={TAP_TEXT}>
            Next page
          </TextLink>
        )}
      </div>
    </Section>,
  );
}
