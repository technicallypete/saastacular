"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { keepOpenForNestedEscape } from "@/components/controls/nested-popup";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

import { AppearanceControlStyleProvider } from "./appearance-control";
import { OrganizationAddress } from "./organization-address";
import { ProfileMenu } from "./profile-menu";
import type { RailData } from "./workspace-rail";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";
// 44px rows at 15px with a 12px icon gap; the current Workspace is a filled rounded row (existing muted surface) with
// the gold check in a fixed leading 16px column, so every Workspace name and the Create Workspace plus share one left
// edge. No counts, no new read; the same links, aria-current and focus outline.
// Phone rows stay 44px; desktop rows are 40px (the profile menu's Settings and Sign out pitch). The selected Workspace
// pill is the full row inside the 8px card padding: ~289x44 phone, ~278 wide desktop.
// On the Dark raised card (CARD, the muted surface) the hover and current pills take one lighter step (6% foreground
// over the card) so they stay visible; Light keeps bg-muted on white.
const ROW = `flex min-h-11 items-center gap-3 rounded-2xl px-3 py-1.5 text-[15px] leading-snug text-foreground no-underline hover:bg-muted aria-[current=true]:bg-muted aria-[current=true]:font-medium dark:hover:bg-foreground/[0.06] dark:aria-[current=true]:bg-foreground/[0.06] lg:min-h-10 ${FOCUS}`;
const CHECK_SLOT = "flex size-4 shrink-0 items-center justify-center";
// The profile part (profile-menu.tsx, not owned here) takes the same row metrics through page-local descendant classes.
const PROFILE_ROWS =
  "[&_[data-testid=profile-settings-row]]:min-h-11 [&_[data-testid=profile-settings]]:min-h-11 [&_[data-testid=profile-settings]]:px-3 [&_[data-testid=profile-settings]]:text-[15px] lg:[&_[data-testid=profile-settings-row]]:min-h-10 lg:[&_[data-testid=profile-settings]]:min-h-10 dark:[&_[data-testid=profile-settings]:hover]:bg-foreground/[0.06]";
// Card placement/size: phone 366 wide at x12-378, i.e. the viewport less 12px each side, aligned to the trigger at x12
// inside the drawer's 12px padding (no shift); desktop 295 wide at x10-305 inside the 317px rail (trigger at x12, shift
// -2px).
// A visual translate only: the kit positioner, side/align, collision handling and focus return are unchanged.
// The Dark card is raised above the rail (one warm-stone step above the rail; the kit popover equals the rail fill), so
// Dark takes the muted surface (the kit's stone 800 step) with the foreground ink. OS005-J: not the brand secondary,
// which an Organization may brand as a light action colour (the synthetic gallery's light blue put the rows at 1.1-1.8:1);
// muted is the tenant surface paired with foreground, muted-foreground and the gold accent. Light keeps the kit
// popover (white): Light secondary would put the muted rows at ~4.47:1, below AA.
const CARD =
  "w-[min(366px,calc(100vw-1.5rem))] gap-2 rounded-[20px] p-2 dark:bg-muted dark:text-foreground lg:w-[295px] lg:-translate-x-0.5";

// OS005 (Plan r5 §3.1): the rail-footer launcher. The closed trigger shows the current Workspace (or "No Workspace" /
// "Workspace unavailable") and the signed-in name with the tenant brand. The kit popover (portalled, Escape and outside
// press dismiss, focus returns to the trigger) lists the permitted Workspaces from the existing Group list (no counts,
// no other Organization, no Organization switch), Create Workspace (the existing /groups/new), then the profile part:
// one Settings row (Settings link with the Appearance shortcut at its right edge), then Sign out.
export function WorkspaceLauncher({ data }: { data: RailData }) {
  const titleId = useId();
  const current = data.workspace.kind === "selected" ? data.workspace.id : undefined;
  const title =
    data.workspace.kind === "selected" ? data.workspace.name : data.workspace.kind === "unavailable" ? "Workspace unavailable" : "No Workspace";
  const who = `${data.user.displayName ?? "Your account"} · ${data.brandName}`;
  return (
    <Popover onOpenChange={keepOpenForNestedEscape}>
      <PopoverTrigger
        data-testid="workspace-launcher"
        aria-label={`${title}, ${who}: Workspaces and profile`}
        // The rail foot: a 16px-radius card with a 10% foreground hairline, 10px/12px padding and 10px gaps; 36px
        // initials disc (12px/600); the Workspace at 14px/600 over the quiet "Person · Organization" line (12px muted),
        // line-height 1.3; the paired up/down chevron (16px) in the text colour.
        className={cn(
          "group/launcher flex w-full min-w-0 items-center gap-2.5 rounded-2xl border border-foreground/10 px-3 py-2.5 text-left transition-colors hover:bg-muted",
          FOCUS,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted font-sans text-xs font-semibold text-foreground"
        >
          {data.user.initials}
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-[1.3]">
          <span data-testid="workspace-launcher-title" className="truncate text-sm font-semibold text-foreground">
            {title}
          </span>
          {/* The mock's inline `.xs` line sits on its 15px parent's 1.3 strut: a 19.5px line box, not 12px x 1.3.
              Light muted-foreground is 4.76:1 on the rail but 4.41:1 on the trigger's hover:bg-muted (axe 4.5:1 at 12px),
              so the quiet line takes the foreground colour only while the trigger is hovered (scoped, no token change). */}
          <span className="truncate text-xs leading-[19.5px] text-muted-foreground group-hover/launcher:text-foreground">{who}</span>
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-foreground" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        data-testid="workspace-launcher-popup"
        className={cn(CARD, PROFILE_ROWS)}
      >
        <section aria-labelledby={titleId} className="flex flex-col gap-1">
          <p id={titleId} className="px-3 pt-1 font-sans text-xs font-semibold tracking-[0.18em] text-gold uppercase [overflow-wrap:anywhere]">
            {data.brandName}
          </p>
          {/* The Organization's public address and Copy, before every picker state below. */}
          <OrganizationAddress friendlyOrigin={data.friendlyOrigin} />
          {data.picker.kind === "unavailable" ? (
            <p data-testid="launcher-workspaces-unavailable" className="px-2 text-sm text-muted-foreground">
              Your Workspaces are unavailable right now.
            </p>
          ) : data.picker.groups.length === 0 ? (
            <p data-testid="launcher-workspaces-empty" className="px-2 text-sm text-muted-foreground">
              {"You're not in a Workspace yet"}
            </p>
          ) : (
            <ul data-testid="launcher-workspaces" className="m-0 flex list-none flex-col gap-0.5 p-0">
              {data.picker.groups.map((g) => (
                <li key={g.id}>
                  <a href={`/groups/${g.id}`} aria-current={g.id === current ? "true" : undefined} className={ROW}>
                    <span aria-hidden="true" className={CHECK_SLOT}>
                      {g.id === current ? <Check className="size-4 text-gold" /> : null}
                    </span>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{g.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          {data.picker.kind === "ok" && data.picker.more ? (
            <Link href="/groups" data-testid="launcher-all-workspaces" className={cn(ROW, "text-muted-foreground")}>
              <span aria-hidden="true" className={CHECK_SLOT} />
              All Workspaces
            </Link>
          ) : null}
          <Link href="/groups/new" data-testid="launcher-create-workspace" className={cn(ROW, "text-muted-foreground")}>
            <Plus aria-hidden="true" className="size-4 shrink-0" />
            Create Workspace
          </Link>
        </section>
        <Separator />
        <AppearanceControlStyleProvider value="menu">
          <ProfileMenu csrfToken={data.csrfToken} workspaceId={current} />
        </AppearanceControlStyleProvider>
      </PopoverContent>
    </Popover>
  );
}
