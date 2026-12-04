import { MutationFields } from "@/components/branding/branding-form";
import { APP_ACTION, APP_ACTION_SECONDARY } from "@/components/controls/app-action";
import { FIELD } from "@/components/controls/field-variants";
import { PendingSubmit } from "@/components/controls/pending-submit";
import { D31_FIELDS, D31_HINT, D31_LIST, D31_SEC } from "@/components/settings/draft-face";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { BrandingView, ManagedLogo } from "@/lib/branding";

// G017 (Plan r2 §1.4, §5.4): the logo part of the branding management page — the current logo (shown through this host's
// own versioned logo route), the upload form (PNG or JPEG up to 512 KiB; core validates and re-encodes it), the remove
// form, and the uploads that are not the current logo, each with a guarded delete form. Upload state is core's; an
// object whose publication outcome was uncertain appears here as an upload until it is deleted.

const STATE: Readonly<Record<string, string>> = {
  pending: "Upload in progress or incomplete",
  ready: "Stored",
  deleting: "Being deleted",
  deleted: "Deleted",
  absent: "No longer stored",
};

// The destructive-text outline actions: the 40px pill (Remove logo) and the 32px row action (Delete this upload).
const DANGER_PILL =
  "relative h-10 rounded-full px-4 text-sm text-destructive after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']";
const DANGER_ROW = "h-8 rounded-full px-3 text-xs text-destructive";

function size(bytes: number): string {
  return bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KiB`;
}

function kind(logo: ManagedLogo): string {
  return logo.contentType === "image/png" ? "PNG" : logo.contentType === "image/jpeg" ? "JPEG" : "Unknown type";
}

// The logo row: the current logo (or the name as a bordered wordmark) with the muted file facts, the upload as the shared
// field and outline pill, Remove logo as the destructive-text outline pill, and the other uploads as a hairline list
// card. Same forms, fields, actions and test ids.
function Current({ view, label }: { view: BrandingView; label: string }) {
  const logo = view.logo;
  if (logo === null) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span aria-hidden="true" className="max-w-full rounded-[10px] border border-foreground/15 px-3 py-1.5 text-lg font-semibold [overflow-wrap:anywhere]">
          {label}
        </span>
        <p className={D31_HINT} data-testid="branding-logo-none">
          No logo is set. The display label is shown instead.
        </p>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="branding-logo-current" data-state={logo.state}>
      {logo.version !== null && logo.state === "ready" ? (
        <span className="flex h-16 max-w-full min-w-0 items-center rounded-[10px] border border-foreground/15 bg-background p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- this host's own versioned logo route, sized by its box */}
          <img src={`/branding/logo?v=${logo.version}`} alt={`Current logo of ${label}`} className="h-full w-auto max-w-full min-w-0 object-contain" data-testid="branding-logo-preview" />
        </span>
      ) : null}
      <p className={D31_HINT}>{`${kind(logo)} · ${size(logo.byteSize)} · ${STATE[logo.state] ?? "Unknown state"}`}</p>
    </div>
  );
}

export function LogoForms({ view, csrfToken, label }: { view: BrandingView; csrfToken: string; label: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-3.5 ${D31_FIELDS}`}>
      <Current view={view} label={label} />
      <form
        method="post"
        action="/organization/branding/logo"
        encType="multipart/form-data"
        className="flex min-w-0 flex-col items-start gap-2.5"
        data-testid="branding-logo-upload"
      >
        <MutationFields csrfToken={csrfToken} version={view.version} />
        <Field className="min-w-0">
          <FieldLabel htmlFor="logo-file">New logo</FieldLabel>
          {/* G069 S12: the kit Input (its file-button styles), in the shared field shape. */}
          <Input className={`${FIELD.input} py-2`} id="logo-file" name="logo" type="file" accept="image/png,image/jpeg" required aria-describedby="logo-help" />
          <FieldDescription id="logo-help">
            PNG or JPEG, at most 512 KiB, from 16 to 2048 pixels on each side. The image is checked and re-encoded before
            it is used; animated images, SVG and other formats are refused.
          </FieldDescription>
        </Field>
        <PendingSubmit label="Upload logo" pendingLabel="Uploading…" variant="outline" className={`${APP_ACTION} ${APP_ACTION_SECONDARY}`} />
      </form>
      {view.logo !== null ? (
        <form method="post" action="/organization/branding/logo/remove" className="flex flex-col items-start gap-1" data-testid="branding-logo-remove">
          <MutationFields csrfToken={csrfToken} version={view.version} />
          <PendingSubmit label="Remove logo" pendingLabel="Removing…" variant="outline" className={DANGER_PILL} />
          <p className={D31_HINT}>Stop showing the current logo. The image stays listed below until you delete it.</p>
        </form>
      ) : null}
      <div className="flex min-w-0 flex-col gap-2.5">
        <h3 className={D31_SEC}>Other uploads</h3>
        {view.uploads.length === 0 ? (
          <p className={D31_HINT} data-testid="branding-uploads-empty">
            There are no other uploads.
          </p>
        ) : (
          <ul aria-label="Other uploads" className={D31_LIST}>
            {view.uploads.map((u) => (
              <li key={u.objectId} className="flex min-w-0 flex-wrap items-center gap-3 px-[18px] py-3" data-testid="branding-upload" data-state={u.state}>
                <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{`${kind(u)} · ${size(u.byteSize)} · ${STATE[u.state] ?? "Unknown state"}`}</span>
                <form method="post" action="/organization/branding/objects/delete">
                  <MutationFields csrfToken={csrfToken} version={view.version} />
                  <input type="hidden" name="object_id" value={u.objectId} />
                  <PendingSubmit label="Delete this upload" pendingLabel="Deleting…" variant="outline" className={DANGER_ROW} />
                </form>
              </li>
            ))}
          </ul>
        )}
        {view.uploadsTotal > view.uploads.length ? (
          <p className={D31_HINT}>{`Showing ${view.uploads.length} of ${view.uploadsTotal} uploads.`}</p>
        ) : null}
      </div>
    </div>
  );
}
