"use client";

import { LogOut, Settings } from "lucide-react";
import { useId } from "react";

import { NESTED_POPUP } from "@/components/controls/nested-popup";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { settingsHref } from "@/lib/settings-model";

import { AppearanceControl } from "./appearance-control";

// OS005 (Plan r5 §3.1): the profile part of the Workspace launcher. One Settings row: the Settings link on the left and,
// at the row's right edge, the existing icon-only Appearance control (the theme provider's one manager, accessible name
// "Appearance", its own keyboard and focus behaviour). The two are sibling controls: no button inside the link, so
// choosing a mode never navigates, and there is no visible Appearance label. Sign out is the existing current-session
// native POST /auth/logout carrying this render's CSRF token with the existing pending submit. No GET or provider
// substitute, and the form nests in no other form (the launcher's popup is portalled to the document body).
// The Settings link is the Settings hub, carrying only the launcher's resolved current Workspace id as a closed identity
// hint (settingsHref drops anything that is not a valid non-nil UUID).
// The one native sign-out form, shared by this launcher and any rail-less Settings host. Exactly the existing
// current-session POST /auth/logout with the caller's fresh render csrf_token and the existing PendingSubmit: no handler
// or route change, no GET, no stored token. The caller must not place it inside another form.
export function SignOutForm({
  csrfToken,
  testId,
  className,
  buttonClassName,
  icon = true,
  block = false,
}: {
  csrfToken: string;
  testId: string;
  className?: string;
  buttonClassName?: string;
  icon?: boolean;
  block?: boolean;
}) {
  return (
    <form method="post" action="/auth/logout" data-testid={testId} className={className}>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      {icon ? <LogOut aria-hidden="true" className="size-4 text-muted-foreground" /> : null}
      <PendingSubmit label="Sign out" pendingLabel="Signing out…" variant="ghost" size="sm" block={block} className={buttonClassName} />
    </form>
  );
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

// The picker's sign-out row is two adjacent controls. Left: the red Sign out, still the one current-session SignOutForm
// above (native POST /auth/logout, this render's csrf_token, PendingSubmit; test id profile-sign-out), with no leading
// icon, a muted red fill at rest and a stronger red on hover (the kit destructive tokens; the label keeps the
// foreground colour for contrast). Right: a circular Lucide LogOut icon button, "Sign-out options", that only opens a
// nested popup (no form, no request).
const SIGN_OUT_ROW = "flex items-center gap-2";
const SIGN_OUT_RED_FORM = "flex min-w-0 flex-1";
const SIGN_OUT_RED =
  `h-auto min-h-11 w-full justify-start rounded-2xl px-3 text-left text-[15px] font-normal text-foreground bg-destructive/15 hover:bg-destructive/30 hover:text-foreground dark:bg-destructive/20 dark:hover:bg-destructive/30 lg:min-h-10 ${FOCUS}`;
const OPTIONS_TRIGGER =
  `flex size-11 shrink-0 items-center justify-center rounded-full border border-foreground/10 bg-foreground/[0.04] text-foreground transition-colors hover:bg-muted dark:bg-foreground/[0.06] dark:hover:bg-foreground/[0.12] aria-expanded:bg-muted dark:aria-expanded:bg-foreground/[0.12] lg:size-10 ${FOCUS}`;
// The nested popup: the Quick Appearance pattern (above the row, end-aligned, the raised Dark surface) with the shared
// nested-layer depth. Each choice is its own native form to an existing route with this render's csrf_token and the
// existing PendingSubmit; the visible caption describes the button (aria-describedby). The button covers the whole choice
// (label line plus caption), and the caption passes pointer events through to it.
const OPTIONS_CONTENT = `w-[min(300px,calc(100vw-1.5rem))] gap-0.5 rounded-[20px] p-1.5 dark:bg-secondary dark:text-secondary-foreground ${NESTED_POPUP}`;
const CHOICE_FORM = "relative flex flex-col px-3 pt-[30px] pb-2.5";
const CHOICE_BUTTON =
  `absolute inset-0 h-auto items-start justify-start rounded-2xl px-3 pt-2 text-left text-[15px] font-medium text-foreground hover:bg-muted hover:text-foreground dark:hover:bg-foreground/[0.08] ${FOCUS}`;
const CHOICE_CAPTION = "pointer-events-none relative text-[13px] leading-snug text-muted-foreground";

type Choice = Readonly<{ key: string; action: string; label: string; pendingLabel: string; caption: string }>;

// The two existing authenticated POST routes of this application: the current session and every session.
export function signOutChoices(): readonly Choice[] {
  return [
    { key: "this", action: "/auth/logout", label: "Sign out", pendingLabel: "Signing out…", caption: "End this session in this browser." },
    { key: "everywhere", action: "/auth/logout-all", label: "Sign out everywhere", pendingLabel: "Signing out everywhere…", caption: "End all your sessions on every device." },
  ];
}

function SignOutOptions({ csrfToken }: { csrfToken: string }) {
  const id = useId();
  return (
    <Popover>
      <PopoverTrigger aria-label="Sign-out options" data-testid="profile-sign-out-options" className={OPTIONS_TRIGGER}>
        <LogOut aria-hidden="true" className="size-[18px]" />
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} data-testid="profile-sign-out-popup" data-nested-popup="" className={OPTIONS_CONTENT}>
        {signOutChoices().map((c) => (
          <form key={c.key} method="post" action={c.action} data-testid={`profile-sign-out-${c.key}`} className={CHOICE_FORM}>
            <input type="hidden" name="csrf_token" value={csrfToken} />
            <PendingSubmit label={c.label} pendingLabel={c.pendingLabel} variant="ghost" aria-describedby={`${id}-${c.key}`} className={CHOICE_BUTTON} />
            <span id={`${id}-${c.key}`} className={CHOICE_CAPTION}>
              {c.caption}
            </span>
          </form>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function ProfileMenu({ csrfToken, workspaceId }: { csrfToken: string; workspaceId?: string }) {
  return (
    <div data-testid="profile-menu" className="flex flex-col gap-1">
      <div data-testid="profile-settings-row" className="flex min-h-9 items-center gap-2 pr-2">
        <a
          href={settingsHref(workspaceId)}
          data-testid="profile-settings"
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-sm text-foreground no-underline hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
        >
          <Settings aria-hidden="true" className="size-4 text-muted-foreground" />
          Settings
        </a>
        <AppearanceControl />
      </div>
      <div data-testid="profile-sign-out-row" className={SIGN_OUT_ROW}>
        <SignOutForm csrfToken={csrfToken} testId="profile-sign-out" icon={false} className={SIGN_OUT_RED_FORM} buttonClassName={SIGN_OUT_RED} />
        <SignOutOptions csrfToken={csrfToken} />
      </div>
    </div>
  );
}
