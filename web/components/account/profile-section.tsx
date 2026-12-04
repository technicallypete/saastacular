import { CircleAlert, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { FIELD } from "@/components/controls/field-variants";
import { PendingSubmit } from "@/components/controls/pending-submit";
import {
  D31_CARD,
  D31_CARD_TITLE,
  D31_FIELDS,
  D31_HINT,
  D31_KV,
  D31_LINK,
  D31_NOTE_BOX,
  D31_NOTE_TONE,
  D31_PILL,
} from "@/components/settings/draft-face";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { OwnProfile, ProfileResult } from "@/lib/profile-client";
import { cn } from "@/lib/utils";

// G074 (Plan r3.1 §3.10): the Profile section of My Account — the signed-in user's own global presentation name and
// avatar, with three native POST forms (name, avatar upload, avatar removal) carrying this session's CSRF token and the
// profile's optimistic version. Server-rendered from the page's one own-profile read (or the fixture's scripted value);
// no cookie access and no client component of its own beyond the shared pending-submit control. Outcome notices come
// from a closed table keyed by the page's profile_status parameter; nothing read from the request is reflected. Also
// exports the avatar thumbnail used by the members tables.
// OS005 L4f (Plan r5 §3.4; presentation only): one panel card titled "Profile": the 56px avatar beside the avatar upload
// (an outline pill) and its removal (a gold text-link submit), then the name field (42px, 12px muted hint) with its Save
// pill. Every form, field name, action, label and test ID is unchanged.

type Param = string | string[] | undefined;

// The closed outcomes of the profile form routes (lib/profile.ts PROFILE_STATUSES).
const STATUS: Readonly<Record<string, string>> = {
  profile_saved: "Your name was saved. People you work with see it on newly loaded pages.",
  avatar_set: "Your new avatar was checked, stored and is now shown.",
  avatar_removed: "Your avatar was removed. Your initials are shown instead.",
  stale_version:
    "Your profile changed since this page was loaded, for example in another tab. Review the current values below and try again. Nothing was changed.",
  invalid_name: "That name was not saved. Use up to 200 characters without line breaks or control characters. Nothing was changed.",
  invalid_image:
    "That file is not an accepted avatar: use a PNG or JPEG from 16 to 2048 pixels on each side. Animated images, SVG and other formats are refused. Nothing was changed.",
  payload_too_large: "That file is larger than 512 KiB. Nothing was changed.",
  storage_unavailable: "The change could not be confirmed right now. Your current profile is shown below; check it before trying again.",
  avatar_hold:
    "Your avatar could not be replaced yet because an earlier upload or removal is still being cleaned up. Try again in a moment.",
};

// OS005 L4f (the frames' A-States notes): a changed-underneath or unconfirmed outcome is the warn note, a refused value
// the bad note; the saved outcomes keep the plain kit notice.
const WARN: ReadonlySet<string> = new Set(["storage_unavailable", "avatar_hold"]);
const SAVED: ReadonlySet<string> = new Set(["profile_saved", "avatar_set", "avatar_removed"]);

// The initials shown when there is no avatar to show: the first letter of the first and last words of the name, or "?"
// when there is no name. Code points, never UTF-16 halves.
export function initials(name: string | null): string {
  const words = (name ?? "").trim().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return "?";
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
  return `${first}${last}`.toLocaleUpperCase();
}

// The versioned, session-authorized avatar route of one user (app/profiles/[id]/avatar).
export function avatarSrc(userId: string, version: number): string {
  return `/profiles/${userId}/avatar?v=${version}`;
}

// A members-table thumbnail: the avatar only when core reported a version for this viewer (the relationship predicate
// admitted it and the subject has an avatar), otherwise initials. Decorative: the adjacent name is the accessible
// identity, so the image has empty alternative text and the whole mark is hidden from assistive technology.
export function MemberAvatar({ userId, name, version }: { userId: string; name: string | null; version: number | null }) {
  return (
    <Avatar aria-hidden="true" data-testid="member-avatar">
      {version !== null ? <AvatarImage src={avatarSrc(userId, version)} alt="" loading="lazy" data-testid="member-avatar-image" /> : null}
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

type NoteTone = "bad" | "warn";
const NOTE_ICON = { bad: CircleAlert, warn: TriangleAlert } as const;
// The kit Alert colours its leading svg with a child variant, so the tone colour is set through that same variant.
const NOTE_SVG: Readonly<Record<NoteTone, string>> = {
  bad: "*:[svg]:text-(color:--d31-note-bad)",
  warn: "*:[svg]:text-(color:--d31-note-warn)",
};

// The frame's note face on the kit Alert: the tone border and leading icon. Without `role` the kit Alert keeps its own
// (alert) role; the key is omitted rather than passed undefined so that role is never cleared.
function Note({ tone, role, testId, children }: { tone: NoteTone; role?: "status"; testId: string; children: ReactNode }) {
  const Icon = NOTE_ICON[tone];
  return (
    <Alert
      {...(role === undefined ? {} : { role })}
      data-testid={testId}
      className={cn(D31_NOTE_BOX, D31_NOTE_TONE[tone].box, "text-foreground", NOTE_SVG[tone])}
    >
      <Icon aria-hidden="true" className={D31_NOTE_TONE[tone].icon} />
      <AlertDescription className="text-foreground">{children}</AlertDescription>
    </Alert>
  );
}

function Notice({ status }: { status: Param }) {
  if (typeof status !== "string" || !Object.hasOwn(STATUS, status)) return null;
  // A stale version is an alert (the kit Alert's own role); every other outcome is a polite status notice.
  if (status === "stale_version") {
    return (
      <Note tone="warn" testId="profile-alert">
        {STATUS[status]}
      </Note>
    );
  }
  if (SAVED.has(status)) {
    return (
      <Alert role="status" data-testid="profile-status">
        <AlertDescription>{STATUS[status]}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Note role="status" tone={WARN.has(status) ? "warn" : "bad"} testId="profile-status">
      {STATUS[status]}
    </Note>
  );
}

// One profile form: its field over its submit, 10px apart (the frame card's gap).
const FORM = "flex min-w-0 flex-col items-start gap-2.5";

function Hidden({ csrfToken, version }: { csrfToken: string; version: number }) {
  return (
    <>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="expected_version" value={version} />
    </>
  );
}

export type ProfileSectionProps = {
  // The page's own-profile read (GET /internal/v1/profiles/me) or the fixture's scripted answer.
  result: ProfileResult<OwnProfile>;
  csrfToken: string;
  // The raw profile_status parameter (validated here, never reflected).
  status: Param;
};

export function ProfileSection({ result, csrfToken, status }: ProfileSectionProps) {
  return (
    <section id="profile" aria-labelledby="profile-title" className={D31_CARD}>
      <h2 id="profile-title" className={D31_CARD_TITLE}>
        Profile
      </h2>
      <p className={D31_HINT}>
        Your name and avatar are the same in every workspace you belong to. In each workspace they are shown to its owners
        and admins and to members of Groups you share there. Your email address and sign-in details are never shown.
      </p>
      {!result.ok ? (
        <Note role="status" tone="bad" testId="profile-unavailable">
          Your profile is unavailable right now. Your account and sign-out still work. Please try again later.
        </Note>
      ) : (
        <ProfileForms profile={result.value} csrfToken={csrfToken} status={status} />
      )}
    </section>
  );
}

function ProfileForms({ profile, csrfToken, status }: { profile: OwnProfile; csrfToken: string; status: Param }) {
  const shown = profile.effectiveName;
  return (
    <>
      <Notice status={status} />
      {/* OS005 L4f: the 56px avatar with the avatar actions beside it (the native file field and the Upload avatar pill,
          then the gold Remove avatar text submit when an avatar is set), then the name field with its hint. The
          current-values list stays in the document for assistive technology and the record, visually hidden. */}
      <div className="flex min-w-0 flex-wrap items-center gap-3.5" data-testid="profile-current">
        <Avatar className="size-14" data-testid="profile-avatar">
          {profile.avatar !== null ? (
            <AvatarImage src={avatarSrc(profile.userId, profile.avatar.version)} alt="Your current avatar" data-testid="profile-avatar-image" />
          ) : null}
          {/* The initials are 18px semibold, below large text, so they take the foreground ink. */}
          <AvatarFallback aria-hidden="true" className="text-lg font-semibold text-foreground" data-testid="profile-avatar-fallback">
            {initials(shown)}
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <form
            method="post"
            action="/account/profile/avatar"
            encType="multipart/form-data"
            className="flex min-w-0 flex-wrap items-center gap-2"
            data-testid="profile-avatar-form"
          >
            <Hidden csrfToken={csrfToken} version={profile.version} />
            <label htmlFor="profile-avatar-file" className="sr-only">
              New avatar (PNG or JPEG, at most 512 KiB)
            </label>
            {/* The kit Input (its file-button styles), compact beside the avatar. */}
            <Input
              id="profile-avatar-file"
              className={`${FIELD.input} w-auto max-w-[16rem] py-2 text-sm`}
              name="avatar"
              type="file"
              accept="image/png,image/jpeg"
              required
              aria-describedby="profile-avatar-help"
            />
            <PendingSubmit label="Upload avatar" pendingLabel="Uploading…" variant="outline" className={D31_PILL} />
          </form>
          {profile.avatar !== null ? (
            <form method="post" action="/account/profile/avatar/remove" className="contents" data-testid="profile-avatar-remove-form">
              <Hidden csrfToken={csrfToken} version={profile.version} />
              <PendingSubmit label="Remove avatar" pendingLabel="Removing…" variant="link" className={`h-auto px-0 text-sm ${D31_LINK}`} />
            </form>
          ) : null}
        </div>
      </div>
      <p id="profile-avatar-help" className={D31_HINT}>
        Avatar: PNG or JPEG, 16 to 2048 pixels on each side, at most 512 KiB. It is checked and re-encoded before it is shown;
        animated images, SVG and other formats are refused. Without one, your initials are shown.
      </p>
      <div className="sr-only">
        <dl className={`${D31_KV} min-w-0 flex-1`}>
          <dt>Shown as</dt>
          <dd data-testid="profile-effective-name">{shown ?? "Name not provided"}</dd>
          <dt>Name source</dt>
          <dd data-testid="profile-name-source">{profile.name !== null ? "The name you chose" : "Your sign-in provider"}</dd>
          <dt>Avatar</dt>
          <dd data-testid="profile-avatar-state">{profile.avatar !== null ? "Set" : "Not set; your initials are shown"}</dd>
        </dl>
      </div>
      <div className={`grid min-w-0 gap-y-3.5 ${D31_FIELDS}`}>
        <form method="post" action="/account/profile/update" className={FORM} data-testid="profile-name-form">
          <Hidden csrfToken={csrfToken} version={profile.version} />
          <Field className="min-w-0">
            <FieldLabel htmlFor="profile-name">Name</FieldLabel>
            <Input
              id="profile-name"
              className={FIELD.input}
              name="name"
              type="text"
              defaultValue={profile.name ?? ""}
              placeholder="First and last name"
              maxLength={400} // UTF-16 units: core's authoritative limit is 200 code points (up to 2 units each)
              autoComplete="off"
              spellCheck={false}
              aria-describedby="profile-name-help"
            />
            <FieldDescription id="profile-name-help">
              Shown to people you work with; leave empty to use the name from your sign-in provider
            </FieldDescription>
          </Field>
          <PendingSubmit label="Save name" pendingLabel="Saving…" variant="outline" className={D31_PILL} />
        </form>
      </div>
    </>
  );
}
