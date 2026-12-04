import { Plus, Settings2, UserPlus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import type { TenantRequest } from "@/components/branding/tenant-frame";
import type { ShellMode } from "@/components/layout/shell-context";
import { PAGE_PLAIN_COLUMN } from "@/components/layout/surfaces";
import { D31_BADGE, D31_BADGE_TONE, D31_CARD, D31_NOTE, D31_TITLE } from "@/components/settings/draft-face";
import { Kicker } from "@/components/vestive/typography";
import { noGroupView, type NoGroupView } from "@/lib/no-group-model";

import { NO_WORKSPACE_COPY, NO_WORKSPACE_LINKS } from "./entry-copy";
import { organizationAdmin, workspacePicker } from "@/lib/shell-data";

// The main-area No-Workspace body. Rendered by the tenant root inside the Workspace shell frame, only for a member whose
// existing authorized Group list is complete and empty (lib/no-group-model.ts). The main-area cards and footnote are
// canonical; the shell owner's presentation seam suppresses the rail's duplicate admin cards/footnote only when this
// body renders, keyed on the root element below (NO_GROUP_BODY_TESTID). Links only: every destination asks core again.
//
// Contract:
//   resolveNoGroup(req, credential, origin, mode) -> NoGroupView   (server; cached shared reads, no second request)
//   <NoGroupBody organization admin />                              (presentational; renders the canonical body)
//   root: <section id="no-group" data-testid="no-group" data-no-group-admin="true|false">
//   cards: no-group-cards (ul), no-group-create, no-group-staff, no-group-settings (the links); no-group-footnote (p)

export const NO_GROUP_BODY_TESTID = "no-group";

// The member's No-Workspace view from the Workspace shell's own per-request React-cached reads: workspacePicker (shared
// with the rail and launcher) and, only when the list is complete and empty, organizationAdmin (shared with the rail's
// no-Workspace layout, which reads it whenever no Workspace is selected, as on the tenant root). A nonmember (mode
// "legacy") causes no read here. req must be this request's tenantRequest() object (the cache key).
export async function resolveNoGroup(req: TenantRequest, credential: string, origin: string, mode: ShellMode): Promise<NoGroupView> {
  if (mode !== "workspace") return noGroupView({ mode, picker: undefined, admin: undefined });
  const picker = await workspacePicker(req.ctx, credential, origin);
  const view = noGroupView({ mode, picker, admin: undefined });
  if (view.kind !== "no-group") return view;
  return noGroupView({ mode, picker, admin: await organizationAdmin(req.ctx, credential, origin) });
}

function NoGroupCard({
  testId,
  href,
  icon: Icon,
  title,
  description,
  admin,
}: {
  testId: string;
  href: string;
  icon: LucideIcon;
  title: ReactNode;
  description: string;
  admin?: boolean;
}) {
  return (
    <li className="min-w-0">
      {/* A full-width stacked card: the action card keeps its 40px primary icon tile; the administrator cards draw no
          tile, the 500-weight title and the "Admin" badge, then the 13px muted line. The title link stretches over the
          card (one link per card, its name the title); the badge is outside it. */}
      <div
        className={`${D31_CARD} relative flex-row items-center gap-3.5 transition-colors hover:bg-muted has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-ring has-[a:focus-visible]:outline-solid`}
      >
        {admin ? null : (
          <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Icon className="size-5" />
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2 font-sans text-[0.9375rem] leading-snug font-medium [overflow-wrap:anywhere]">
            <Link href={href} prefetch={false} data-testid={testId} className={`text-foreground no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none`}>
              {title}
            </Link>
            {admin ? <span className={`${D31_BADGE} ${D31_BADGE_TONE.proposed}`}>{NO_WORKSPACE_COPY.adminBadge}</span> : null}
          </div>
          <p className={`${D31_NOTE} [overflow-wrap:anywhere]`}>{description}</p>
        </div>
      </div>
    </li>
  );
}

// organization: the tenant display name the shell shows (brand label, else the configured product name), rendered as
// text. admin: organizationAdmin() === true for this request (NoGroupView "no-group".admin); false shows Create
// Workspace only. member: a proven ordinary Organization member, who also sees the role guidance; an unknown role sees
// neither footnote. workspace (the host request's own shell mode) puts the body on the shared content column
// (layout/surfaces.ts PAGE_PLAIN_COLUMN), left-aligned; any other caller keeps the standalone column.
export function NoGroupBody({ organization, admin, member, workspace = false }: { organization: string; admin: boolean; member?: boolean; workspace?: boolean }) {
  const c = NO_WORKSPACE_COPY;
  const links = NO_WORKSPACE_LINKS;
  return (
    <section
      id="no-group"
      aria-labelledby="no-group-title"
      data-testid={NO_GROUP_BODY_TESTID}
      data-no-group-admin={admin ? "true" : "false"}
      className={workspace ? `flex flex-col ${PAGE_PLAIN_COLUMN.content}` : "flex w-full min-w-0 max-w-[792px] flex-col px-4 pt-4 pb-7 lg:px-14 lg:pt-9 lg:pb-14"}
    >
      <Kicker className="[overflow-wrap:anywhere]">{organization}</Kicker>
      <h1 id="no-group-title" className={D31_TITLE}>
        {c.heading}
      </h1>
      <p className={`mt-1.5 max-w-[40rem] ${D31_NOTE}`}>{c.lead}</p>
      {/* The column gap is 14px on the phone and 18px on the desktop, both above the first card and between the cards. */}
      <ul data-testid="no-group-cards" className="m-0 mt-3.5 grid list-none grid-cols-1 gap-3.5 p-0 lg:mt-[18px] lg:gap-[18px]">
        <NoGroupCard testId="no-group-create" href={links.create} icon={Plus} title={c.create.title} description={c.create.description} />
        {admin ? (
          <>
            <NoGroupCard testId="no-group-staff" href={links.invite} icon={UserPlus} title={c.invite.title} description={c.invite.description} admin />
            <NoGroupCard testId="no-group-settings" href={links.settings} icon={Settings2} title={c.settings.title} description={c.settings.description} admin />
          </>
        ) : null}
      </ul>
      {admin ? (
        <p data-testid="no-group-footnote" className={`mt-3.5 max-w-[40rem] ${D31_NOTE} [overflow-wrap:anywhere]`}>
          {c.footnote}
        </p>
      ) : member === true ? (
        // A proven ordinary member's role guidance; an unknown role shows neither sentence.
        <p data-testid="no-group-member-footnote" className={`mt-3.5 max-w-[40rem] ${D31_NOTE} [overflow-wrap:anywhere]`}>
          {c.memberFootnote}
        </p>
      ) : null}
    </section>
  );
}
