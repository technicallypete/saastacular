import { redirect } from "next/navigation";

import { StatusMessage } from "@/components/account/status-message";
import { PageHeading } from "@/components/layout/page-heading";
import { PAGE_PLAIN_COLUMN, TITLE_BLOCK_END } from "@/components/layout/surfaces";
import type { WorkspacePageHead } from "@/components/layout/workspace-shell";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { TextLink } from "@/components/vestive/typography";
import { runtimeConfig } from "@/lib/config";
import { confirmPickerReturn, isId, listProfiles, PAGE_SIZE, pickerHint } from "@/lib/onboarding-client";

// G018 (Plan r5 §1.5–§1.6): the Business Profiles index, as summaries, one keyset page at a time (a page may hold fewer
// rows than its size while a next page exists). Each opens the one shared profile page. Server-rendered and never cached.
// G060 (r1 C2): the listing is every profile core lets the viewer read in this host's Organization (metadata); core's
// can_update hint marks each row editable or read-only, and the shared page re-reads its own hint.
// OS005 (Plan r4 §3.3, §4.5): the target keeps this catalog (the source turned it into a redirect). It serves members
// without a selected Workspace and the profile page's list link. Presentation only, in the ported list face: the page
// column, the 30px title and muted lead, one bordered list of hairline rows (name, muted industry line, the Read-only
// badge) and the small gold links. Same reads, ids, test ids, accessible names and links as before.
// The legacy Workspace entry: a /business-profiles request carrying a Workspace hint (workspace=<id>, with or without
// via=picker; lib/onboarding-client.ts pickerHint) goes to that Workspace's picker, only after core answers this
// viewer's read of that Group; the picker's Settings carrier is kept when pane=workspace. Any other hint is dropped and
// never echoed, and the request is the catalog exactly as without one. Next's server-render redirect answers 307 (a GET
// stays a GET); the carrier grants nothing.
export const dynamic = "force-dynamic";

// The ported faces as page-local class strings (source components/settings/draft-face.ts, not imported across lanes).
// OS005 L5b (Plan r5 §3.4): in the Workspace frame the catalog is a Root-level page (it has no Back target): the shared
// page bar (L2 PageHeader through the frame's pageHead) with the shell's own Menu lead, on the shared 880px content column
// at the shell gutter and 24px top offset (layout/surfaces.ts). The legacy frame draws no bar and keeps its column.
const PAGE = `flex flex-col gap-[18px] ${PAGE_PLAIN_COLUMN.content}`;
const LEGACY_PAGE = "flex w-full min-w-0 max-w-[832px] flex-col gap-[18px] px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14";
// G121 R47: the standard application title (PageHeading scale "app").
const TITLE = "m-0 [overflow-wrap:anywhere]";
const PAGE_NAME = "Business Profiles";
const NOTE = "m-0 text-[0.8125rem] leading-normal text-muted-foreground";
const LIST = "m-0 flex list-none flex-col divide-y divide-border/70 overflow-hidden rounded-[14px] border border-border p-0";
const ROW = "flex min-h-11 min-w-0 items-start justify-between gap-4 px-[18px] py-3.5";
const BADGE = "inline-flex h-[22px] shrink-0 items-center rounded-[11px] border border-border bg-transparent px-[9px] text-xs font-semibold whitespace-nowrap text-muted-foreground";
// The links are the kit TextLink (the base's link here), restyled to the ported small gold link: the overrides replace
// its heading face, size and bottom rule through the kit's class merge.
const LINK =
  "border-b-0 pb-0 font-sans normal-case tracking-normal text-gold underline decoration-gold/45 underline-offset-[3px] hover:text-gold hover:decoration-gold";

export default async function BusinessProfiles({ searchParams }: { searchParams: SearchParams }) {
  const r = await onboardingRequest({
    config: runtimeConfig(),
    area: "business-profiles",
    kicker: "Business Profiles",
    nav: [{ href: "#business-profiles", label: "Business Profiles" }],
  });
  if (!r.ready) return r.page;
  const query = await searchParams;
  const ret = await confirmPickerReturn(r.lookup(), r.credential, r.origin, pickerHint(query, true));
  if (ret !== undefined) redirect(ret.back);
  const after = param(query.after);
  const page = await listProfiles(r.lookup(), r.credential, r.origin, { after: isId(after) ? after : undefined, limit: PAGE_SIZE });
  if (!page.ok) return r.refused(page.error);
  const { profiles, next } = page.value;
  const first = !isId(after);

  const workspace = r.mode === "workspace";
  const pageHead: WorkspacePageHead = { title: PAGE_NAME, titleText: PAGE_NAME, level: "root" };
  const headerClass = "flex min-w-0 flex-col gap-1.5";
  return r.frame(
    <section id="business-profiles" aria-labelledby="business-profiles-title" className={workspace ? PAGE : LEGACY_PAGE}>
      <header className={workspace ? `${headerClass} ${TITLE_BLOCK_END}` : headerClass}>
        <PageHeading level={1} scale="app" id="business-profiles-title" className={TITLE}>
          {PAGE_NAME}
        </PageHeading>
        <p className={NOTE}>
          Business Profiles you can read in this Organization. A profile is shared: every Workspace that uses it shows the
          same details. Those marked read-only you can view but not change.
        </p>
      </header>
      {profiles.length === 0 ? (
        <StatusMessage
          message={
            first && next === null ? "There are no Business Profiles to show yet. Onboarding a Workspace creates one." : "There are no Business Profiles on this page."
          }
        />
      ) : (
        <ul className={LIST} data-testid="profile-list">
          {profiles.map((p) => (
            <li key={p.id} className={ROW}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="m-0 min-w-0 font-sans text-[0.9375rem] leading-snug font-semibold text-foreground [overflow-wrap:anywhere]">
                    {p.displayName}
                  </h2>
                  {p.canUpdate ? null : (
                    <span className={BADGE} data-testid="profile-read-only">
                      Read-only
                    </span>
                  )}
                </span>
                {p.industry === null ? null : <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.industry}</span>}
              </div>
              <TextLink href={`/business-profiles/${p.id}`} aria-label={`Open ${p.displayName}`} className={`shrink-0 text-sm leading-snug ${LINK}`}>
                Open
              </TextLink>
            </li>
          ))}
        </ul>
      )}
      {first && next === null ? null : (
        <div className="flex flex-wrap gap-6 text-xs">
          {first ? null : (
            <TextLink href="/business-profiles" className={`text-xs ${LINK}`}>
              First page
            </TextLink>
          )}
          {next === null ? null : (
            <TextLink href={`/business-profiles?after=${next}`} className={`text-xs ${LINK}`}>
              Next page
            </TextLink>
          )}
        </div>
      )}
    </section>,
    undefined,
    undefined,
    undefined,
    pageHead,
  );
}
