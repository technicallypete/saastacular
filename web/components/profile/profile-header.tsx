import { ChevronLeft } from "lucide-react";

import { avatarSrc, initials } from "@/components/account/profile-section";
import { ButtonLink } from "@/components/controls/button-link";
import { PageHeading } from "@/components/layout/page-heading";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { VisibleProfile } from "@/lib/profile-client";

// G075 (Plan r2 §3.7, C9): the header of the composite profile page — G074's global presentation name and avatar of the
// subject exactly as core's relationship predicate shows them to this viewer now (GET /internal/v1/profiles/{user_id}).
// The avatar is the kit Avatar through G074's session-authorized avatar route, initials otherwise; it is decorative (the
// heading carries the name), so it is hidden from assistive technology. Never an email, a sign-in identity, an
// Organization role or a Business Profile.
//
// OS005 L4k (Plan r5 §3.4, profile row; Draft 3.1 A-Profile): the frame's header — an optional muted 14px back link with
// a chevron, then a 56px avatar beside the 30px name (the shared application page title). No kicker (the frame draws
// none). backHref, when given, is the page's Back link to a members page (a fixed path the page builds from closed
// parts); backLabel, when given, is its visible text ("Members of <Workspace>", from a name the page already read),
// otherwise "Back to members". Same anchor, ids, test ids and name text.
export function ProfileHeader({ profile, backHref, backLabel }: { profile: VisibleProfile; backHref?: string; backLabel?: string }) {
  return (
    <section id="profile" aria-labelledby="profile-title" data-testid="member-profile-header" className="flex min-w-0 flex-col gap-[18px]">
      {backHref === undefined ? null : (
        <div>
          <ButtonLink
            href={backHref}
            variant="link"
            className="h-auto gap-1.5 px-0 text-sm font-normal text-foreground/85 no-underline hover:text-foreground hover:underline"
            data-testid="profile-back-link"
          >
            <ChevronLeft aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere] whitespace-normal">{backLabel ?? "Back to members"}</span>
          </ButtonLink>
        </div>
      )}
      <div className="flex min-w-0 items-center gap-3.5">
        <Avatar aria-hidden="true" className="size-14 shrink-0" data-testid="member-profile-avatar">
          {profile.avatar !== null ? (
            <AvatarImage src={avatarSrc(profile.userId, profile.avatar.version)} alt="" data-testid="member-profile-avatar-image" />
          ) : null}
          <AvatarFallback className="font-semibold" data-testid="member-profile-avatar-fallback">
            {initials(profile.name)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <PageHeading level={1} scale="app" id="profile-title" className="m-0 min-w-0 text-foreground [overflow-wrap:anywhere]" data-testid="member-profile-name">
            {profile.name ?? "Name not provided"}
          </PageHeading>
        </div>
      </div>
    </section>
  );
}
