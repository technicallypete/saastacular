# Design language

This document gives the signed-in app one component for each job and one set of tokens for type, spacing, radii and control sizes. It records the patterns the `web/` package ships and proposes the remaining changes.

- **Authority.** The `web/` package is the design source. The pinned UI kit in `web/src` stays unaltered, and themes change through tokens ([docs/foundation/WEB-SHELL.md](docs/foundation/WEB-SHELL.md)). An approved Work Spec governs any change to this guide and its exceptions.
- **Scope.** The signed-in app, as an Organization owner or Workspace admin sees it. Signed-out entry pages (sign-in, signup, join, invitations) are covered by the tokens only.
- **Rule numbers** (`R1`–`R57`) are stable. The [rule index](#rule-index) lists the rules this app applies and the reusable rules it keeps for future screens (R19, R41–R44), each marked with what ships today. A missing number is a rule for a screen this app does not ship.
- **Paths** are relative to the repository root.

## Current state

This section records what the source does now where it differs from the proposals below. Where a later section still describes a proposal, this section and the [rule index](#rule-index) take precedence. A rule or token not listed here as shipped remains a proposal.

**Page header (R1–R8)**

- A host opts in through `level` (`root`, `detail`, `task` or `settings`, `web/components/layout/page-levels.ts`) on its `pageHead` (`WorkspacePageHead` in `web/components/layout/workspace-shell.tsx`), or by drawing `PageHeader` (`web/components/layout/page-header.tsx`) itself with a level. A page with no level keeps the previous shell output.
- **Root pages** draw the shared bar with the Menu variant: the drawer toggle, the one-line page title and the current Workspace for assistive technology only. It shows below 1024px only and never has a desktop bar.
- **Other levels** draw the bar below 1024px when the host supplies a same-host Back: a 40px round bordered link named by the host ("Back to …") and the one-line title. When the page has a record panel, its openers sit at the trailing end.
- **Desktop bar.** A host draws the bar from 1024px too by setting `desktopBar` on its `pageHead` or passing `desktop` to its own `PageHeader`. The Organization and Workspace Members pages and both Transfer ownership pages do this. The two Invite pages draw the bar below 1024px only. Elsewhere from 1024px the page shows one in-body Back link and no bar, so "one header at every width" does not hold everywhere.
- A leveled content column carries `data-page-level`. It uses the leveled gutter (`--app-gutter`: 16px, 32px from 640px, 56px from 1024px) and the 24px top offset (`PAGE_TOP_OFFSET`, `web/components/layout/surfaces.ts`).

**Type and spacing (R9, R10, R25–R29)**

- The application heading scale is opt-in: `PageHeading scale="app"` (`web/components/layout/page-heading.tsx`: 30px/700 title, 20px/600 section, 15px/600 subhead). The default `workspace` scale stays for pages that have not adopted it. Hosts that use it include the Account, AI connections, Members, Invite, Business Profiles, Business Profile, Onboarding, Enrollment, Workspace administration and member profile pages.
- Shipped tokens, on `:where(html)` in `web/app/globals.css`: `--spacing-bar` (56px), `--spacing-page-top` (24px), `--spacing-title` (32px), `--container-content` (880px), `--container-form` (720px), `--radius-sheet` (22px) and `--app-gutter`. The type, radius, control and other spacing tokens in [Tokens](#tokens) are deferred. `--app-title-size` and the other workspace type variables remain in use.
- **Accepted exceptions (R27, R28).** The invitations inbox (`/invitations`) keeps its layout and has no page level. Some narrower inner forms are intentional.

**Actions and controls (R12–R22)**

- **R15.** Page action pills (`APP_ACTION`) have a 40px face, row action pills (`APP_ACTION_ROW`) and uniform segments (`SEGMENTED_ITEM_UNIFORM`) a 32px face, each with a 44px hit area at every width. The hit area grows through an `::after` (`APP_HIT_44` for page actions) without changing the face. None has a phone-only size. All four live in `web/components/controls/app-action.ts` and `web/components/controls/segmented-filter.tsx`.
- **R15, below 44px today.** Text inputs and selects; plain-label checkboxes and radios; text links; dropdown and menu rows; the rail, drawer and shell search; footer links; the not-found and error pages; entry, signup, join and enrollment pages. This list is not a rendered measurement of every control.
- **R21.** The on/off control is `SwitchField` (`web/components/controls/switch-field.tsx`), not the kit `Switch`. Each switch is one native POST form whose submit button has `role="switch"` and posts the opposite `enabled` value (`web/components/controls/switch-field-model.ts`), so it works without scripting. The Workspace administration setting (`GroupAuthorityCard`, `web/components/enrollment/group-authority-card.tsx`) draws it.

**Overlays, edits and confirmations (R30–R34)**

- `TaskSheet` (`web/components/layout/task-sheet.tsx`) and `SheetHandle` (`web/components/layout/sheet-handle.tsx`) exist. The handle is a native button named by the host ("Close …") with a 44px hit area (R32).
- **Pages and sheets.** Invite member and Transfer ownership are Task pages. Create Workspace (`/groups/new`) has no Task bar.
- **R34.** Remove member confirms in a `TaskSheet` with script (`ConfirmSubmit` in `web/components/membership/row-menu.tsx`); without script, and on a press before hydration, it stays a one-step native POST, because no addressable confirmation route exists for it.

**Forms, badges and wording (R37, R40, R51)**

- **R37.** Field error text is 12px (`FIELD_ERROR` in `web/components/controls/field-variants.ts`).
- **R40.** The lime `--d31-badge-active-*` tokens stay in `web/app/globals.css`; the merge into Positive is deferred. `StatusBadge` exists.
- **R51.** Visible "Organization" and "Workspace" are authored copy; canonical Organization and Group payloads and routes are unchanged (`web/lib/settings-model.ts`). Some older strings that say "Group" remain.

**Label filters and dates (R19, R41–R44): kept for future screens**

- **R19.** No list in this app filters by label yet. Labels are defined on `/organization/labels` and `/groups/[id]/labels`, and the Workspace page reads them, but no list takes a label filter, and `LabelFilter` and `FilterLink` do not exist. The rule and D13 apply to the first screen that filters a list by label.
- **R41, R42.** No shared date module exists. The invitations list, the account page and AI connections each format with their own `en-GB` `Intl.DateTimeFormat` (`dateStyle: "medium"`, `timeStyle: "short"`, in UTC): `web/components/membership/invitation-list.tsx`, `web/components/account/account-sections.tsx`, `web/components/account/connection-manager.tsx`. These are the call sites a shared formatter replaces.
- **R43.** No Workspace timezone setting or read exists. `expiresDisplay` (`web/components/membership/invitation-submit.ts`) already shows a local day and time with its zone beside the UTC time when it is given a zone. Both Invite pages pass none (`timeZone={null}`), so the invitation expiry shows in UTC only.
- **R44.** No form enters a date, and no date input or `DatePick` exists.

**Settings, not found and appearance (R48, R54, R55)**

- **R55.** `/settings` opens the index at every width; a section opens beside it from 1024px.
- **R54.** Foreign, revoked, deleted and unknown records give the static not-found frame (`web/app/not-found.tsx`). `web/app/error.tsx` uses the same frame.
- **R48.** Appearance has one home in Settings (`AppearanceChoices`, `web/components/settings/appearance-choices.tsx`). The account page does not render `AppearanceSegment`.

## Decisions

Each row is an open rule and its resolution. Follow the governing Work Spec where its disposition differs.

| # | Rule | Choice | Reason |
| --- | --- | --- | --- |
| D1 | R1 Page levels | Four levels: **Root**, **Detail**, **Task**, **Settings page**. Every page route is assigned in the [route map](#route-map). | These four cover every page template in `web/app`. A fifth level would only be a second name for Task. |
| D2 | R3 Menu or Back, per route | Root pages get Menu. Every other page gets Back, including every page under Settings. | A screen you reach by choosing something is an inner page. |
| D3 | R5 Bar title | The page's name: the record **type** on a record page ("Business Profile"), the page title everywhere else ("Members", "Transfer ownership"). | A record name does not fit. At 390px the bar holds Back and a panel opener, which leaves about 180px. The type always fits, and the record name is the page title directly below. |
| D4 | R6 Panel openers on desktop | The same slot as on phone: the trailing end of the bar, at every width. | Follows from R2. `DetailPanelToggle` draws the icon and label. |
| D5 | R7 Bar build | 56px high, 40px controls, title 15px semibold on one line, hairline bottom border always, no subtitle, **sticky**. | Sticky keeps Back and the panel openers in reach on long pages. The Workspace name stays in the sidebar and the drawer, so the bar needs no second line. |
| D6 | R10 Section headings | Two steps: **section** 20px semibold and **subhead** 15px semibold. | 30 → 20 → 15 reads as three clear levels. `--app-section-title-size` in `web/app/globals.css` is already 20px. |
| D7 | R11 Eyebrow | One recipe: sans, 13px semibold, uppercase, 2px tracking (`EYEBROW` in `web/components/layout/typography.tsx`). Gold above a Root page title, where it names the Workspace. Muted as a group label. No eyebrow on Detail, Task or Settings pages. | The bar title carries the record type, so an eyebrow naming the type would say it twice. |
| D8 | R12 Action hierarchy | A **command** is a button. A **destination** is a text link. One primary pill per region; every other command is the outline pill. Opening a list row is the row itself. | `APP_ACTION`, `APP_ACTION_SECONDARY` and `APP_ACTION_ROW` in `web/components/controls/app-action.ts` carry the three tiers. |
| D9 | R14 Gold limit | At most one gold-filled button per screen, only on a Root page, only for the main first call to action. | Keeps gold meaning "start here". Adding one is an owner decision, not a styling choice. |
| D10 | R16 Labels | Create: **"Create {Noun}"** in full at every width. Edit: **"Save"**. A surface that saves nothing itself closes with **"Done"**. **"Cancel"** is on every form and overlay. | Removes variants such as "Save changes", "Save name" and phone-only "Create". |
| D11 | R17 Primary placement | In the title block, at the trailing end of the title row. It wraps under the description when the row is too narrow. | One position at every width, with flex-wrap and no breakpoint. |
| D12 | R18 Destructive | The opener is an outline pill with destructive-colored text (`APP_ACTION_DESTRUCTIVE`). The button that confirms is the solid destructive pill (`D31_DANGER_FILL`). | Solid red stays rare, so it reads as the point of no return. |
| D13 | R19 Label filter | One bordered select in a GET form (`LabelFilter`). It applies on change. Without script it shows an "Apply filter" button. Choosing "Any label" clears it. Not built: no list filters by label yet (see [current state](#current-state)). | Labels are defined by each Organization and Workspace and grow without limit, which a select absorbs and a pill row does not. |
| D14 | R20 Status filters | A **status filter** is the segmented pill track (`SegmentedFilter`), for a closed set of up to five states. Tabs and view switches use other shapes. | A tab is never mistaken for a filter. The segmented track keeps the one job it was written for. |
| D15 | R23 List variants | `ListGroup` rows take a description line, a chips line, a leading avatar or icon, a trailing badge or text, and a trailing action in place of the chevron. Member lists use the trailing-action row, not a table. | A table breaks a name across several lines at 390px. A list opens a record per row, which the list group does well. |
| D16 | R24 Empty state | `ReadState kind="empty"`: a bordered block with "No {Plural} yet", one sentence saying what the thing is for, and the create action when the viewer may create. | `ReadState` takes a title, detail and action for every read outcome. |
| D17 | R31 Short forms | A create or edit form opens as an overlay when it has **three fields or fewer**, none of them a long text body and none a nested picker. Anything larger is a Task page. Invite member and Transfer ownership are Task pages. | Short tasks stay in context; longer ones get a page. |
| D18 | R32 Sheet base | Three components share one anatomy: `WorkspaceDrawer`, `DetailPanel`, and `TaskSheet` for confirm, pick and short forms. Every switch happens at **1024px**. On wide screens `TaskSheet` is a centered dialog. | `DetailPanel` must stay mounted so staged edits survive. A centered dialog keeps modal tasks apart from the docked, non-modal record panel. One switch point leaves exactly two layouts. |
| D19 | R34 What confirms | Confirm when the action destroys data, cannot be undone from the same screen, or changes someone's access: Delete, Remove member, Transfer, Revoke. Do not confirm when it only detaches something that can be remade in one step. Remove member confirms with script and stays one step without it (see [current state](#current-state)). | Confirmation should cost a tap only where a mistake costs more. |
| D20 | R37 Validation | The inline error leads. Forms set `noValidate`, so the browser bubble never appears. Messages name the problem ("Enter a description."). The error is announced and the first invalid field takes focus. | One voice and one style on every browser. |
| D21 | R38 Success feedback | An inline banner, `StatusMessage tone="ok"`, directly under the page header. Never a toast. | Outcomes arrive on a server redirect as a closed `?status=` code and render without script. |
| D22 | R48 Profile, AI, Appearance | Profile (`/account`) and AI connections (`/connections/mcp`) use the Settings page template. Appearance has one home: Settings › Appearance. | The profile menu keeps its quick Appearance menu as a shortcut. |
| D24 | R51 Names | On screen: **Workspace** and **Organization**. **Group** appears only in code, routes and payloads. | `web/lib/settings-model.ts` records this as the intent. Every "Group" on screen is leftover copy. |
| D25 | R52 Case | Sentence case everywhere, with domain nouns capitalized wherever they appear. | Gives "Create Workspace", "Workspace labels" and "Transfer ownership". |

### Recommended rules not adopted as written

| Rule | What changed | Why |
| --- | --- | --- |
| R36 Field anatomy | Label stays **13px medium** and helper text **12px**, not 14px and 13px. Everything else in R36 is adopted. | `FIELD_LABEL` and `FIELD_HINT` in `web/components/controls/field-variants.ts` are the shared values. |
| R22 Disclosure | Adopted. A native `<details>` may also remain as the no-script fallback of a menu or popover. | Menus keep working without JavaScript this way (`web/components/membership/row-menu.tsx`). |
| R54 Not-found page | Adopted, but with a static frame and one link home in place of the full sidebar. | `web/app/not-found.tsx` deliberately reads nothing, so an unknown, foreign and revoked address all look the same. The sidebar needs session and Workspace reads. |
| R55 Breakpoints | Adopted. One consequence: `/settings` shows the index alone at every width. | Content must not change with width. |

### Fixed parts

- The sidebar (`web/components/layout/workspace-rail.tsx`), including the Organization Settings rows shown with no Workspace selected and its condensed label face.
- The Sign out control and its options in the profile menu (`web/components/layout/profile-menu.tsx`).

### Needs a second look

1. **Field label size** (R36). Keeping 13px and 12px matches the shipped fields. If 14px and 13px are preferred, it is a two-value change in `web/components/controls/field-variants.ts`.
2. **Merging the two greens** (R40). "Active" (lime) and "Positive" (green) become one green. The lime values are pinned by a CI allowlist, so removing them needs that list edited (see [constraints](#constraints-from-the-code)). Deferred: the lime tokens stay.
3. **Switch without script** (R21). Settled: `SwitchField` is a native POST form per switch, so it saves without JavaScript. The primitive `Switch` is not used.

## Constraints from the code

These are facts about the repository that shape every rule below.

- **`web/src` is pinned.** The 69 primitive files under `web/src` are checked byte for byte by CI (`B-WEB-COMPONENTS` in `infra/validation/run.sh`). No design change edits them. App components in `web/components` wrap them and pass classes through `className`.
- **No color literals in app code.** `B-WEB-TOKENS` rejects a hex, `rgb()` or `oklch()` value and any palette utility (`text-red-500`, `bg-white`) in app-owned code under `web/app`, `web/components` and `web/lib`. Colors are semantic tokens (`bg-panel`, `text-muted-foreground`, `text-gold`, `border-border`) or `color-mix()` over them. Accent surface utilities are rejected too. The one exception is the signed-out page renderer (`web/app/auth/logout-return/signed-out-page.ts`), whose copied palette values must equal their canonical sources.
- **One pinned palette rule.** The dark values of `--app-panel` and the `--d31-*` badge and note tones are an exact allowlist (`TOKEN_MOCK_DECLS` in `infra/validation/lib.sh`). Adding or removing one means editing that list.
- **`data-slot` is a closed set.** App code may write only the primitives' slot names plus `UI_APP_SLOTS` in `infra/validation/lib.sh` (`button`, `field-select-chevron`, `form-frame`, `form-frame-status`, `read-state-notice`, `segmented-filter`, `status-badge`, `switch-field`, `task-sheet-footer`). New components identify themselves with `data-testid`, or the list is extended.
- **No `web/components/ui`.** The check fails if that directory exists. Shared app components go in `web/components/layout`, `web/components/controls` and `web/components/forms`.
- **No placeholder attribute** in app pages and components (`B-WEB-COMPONENTS`). An example value goes in the helper text.
- **Pages work without JavaScript.** Forms are native POST forms, filters are GET links, and outcomes come back as closed `?status=` codes. An overlay is therefore an enhancement over a route that still exists.
- **Tokens must reach overlays.** Dialogs render at the document root, outside the `[data-testid="workspace-shell"] main` scope where the current `--app-*` type variables live. Tokens are declared on `:where(html)`, as `--app-panel` already is.
- **Tests pin the current look.** The browser specs in `web/tests/browser/` assert test IDs and carry style and geometry checks. A design change updates them with it.

## Tokens

Deferred except where noted: only `--spacing-bar`, `--spacing-page-top`, `--spacing-title`, `--container-content`, `--container-form`, `--radius-sheet` and `--app-gutter` ship, as plain variables on `:where(html)` without `@theme` utilities ([current state](#current-state)). The rest of this section is the proposal.

Declared once in `web/app/globals.css` on `:where(html)` and exposed as Tailwind utilities through `@theme inline`. They replace arbitrary values such as `text-[1.875rem]`, `rounded-[18px]` and `px-[18px]` (R29).

### Type

The sans face is the only face in app content. The condensed label face stays in the sidebar only.

| Token | Utility | Size | Weight | Line height | Use |
| --- | --- | --- | --- | --- | --- |
| `--text-title` | `text-title` | 30px | 700 | 1.15, tracking −0.3px | Page title, every page, every width |
| `--text-section` | `text-section` | 20px | 600 | 1.25 | Section heading (`h2`) |
| `--text-subhead` | `text-subhead` | 15px | 600 | 1.35 | Card title, list-group section title, bar title, panel title |
| `--text-body` | `text-body` | 15px | 400 | 1.5 | Body text, row titles (at 500), field text |
| `--text-control` | `text-control` | 14px | 500 | 1 | Buttons, segmented items, panel body |
| `--text-meta` | `text-meta` | 13px | 400 | 1.4 | Meta lines, field labels (at 500) |
| `--text-caption` | `text-caption` | 12px | 400 | 1.5 | Helper text, row descriptions, badges (at 600) |
| `--text-eyebrow` | `text-eyebrow` | 13px | 600 | 1.3, uppercase, tracking 2px | Eyebrow and group label |
| `--text-hero` | `text-hero` | 36px | 700 | 1.05 | Workspace Home title only |

Existing variables to retire into these: `--app-title-size` (a fluid clamp today), `--app-section-title-size`, `--app-card-title-size`.

### Spacing

| Token | Utility | Value | Relationship |
| --- | --- | --- | --- |
| `--spacing-section` | `mt-section` | 48px | Space above a section heading |
| `--spacing-heading` | `mt-heading` | 16px | Section heading to its content |
| `--spacing-card-y`, `--spacing-card-x` | `py-card-y px-card-x` | 16px, 18px | Card padding, block and inline |
| `--spacing-stack` | `gap-stack` | 16px | Gap between stacked cards |
| `--spacing-page-top` | `pt-page-top` | 24px | Bar to the title block |
| `--spacing-title` | `mt-title` | 32px | Title block to the first content |
| `--spacing-form` | `gap-form` | 16px | Between fields in a form |
| `--spacing-label` | `gap-label` | 6px | Label to field, field to helper text |
| `--app-gutter` | `px-gutter` | 16px below 640px, 32px from 640px, 56px from 1024px | Page side margin |

Section spacing rises to 48px (R26). The card gap is fixed at 16px. Any other gap uses a standard Tailwind step; no arbitrary pixel value.

### Widths

| Token | Utility | Value | Use |
| --- | --- | --- | --- |
| `--container-content` | `max-w-content` | 880px | Root, Detail and Settings index pages |
| `--container-form` | `max-w-form` | 720px | Task pages and Settings pages |
| `--app-panel-width` | `w-panel` | 400px | Docked record panel |
| `--app-sheet-width` | `max-w-sheet` | 480px | Centered `TaskSheet`; bottom sheets cap at 640px |

Content starts at the gutter and is not centered, at every width, so titles line up from page to page (R27). These two widths replace `DESKTOP_COLUMN` (`web/components/layout/columns.ts`) and the per-page `max-w-[…]` values.

### Radii

A closed set of four (R29). Three already exist in the theme; one is new.

| Token | Utility | Value | Use |
| --- | --- | --- | --- |
| — | `rounded-full` | Full | Buttons, badges, segmented track, avatars |
| `--radius-control` (new) | `rounded-control` | 12px | Fields, selects, menu items, notes |
| `--radius-card` (= `--radius-2xl`) | `rounded-card` | 18px | Cards, list groups, dialogs |
| `--radius-sheet` (= `--radius-3xl`) | `rounded-sheet` | 22px | Top corners of a bottom sheet |

Retired: 14px, 16px, 20px and 30px, and `rounded-xl`.

### Control sizes

One set at every width (R15, R56). No `max-sm:` or `max-lg:` height.

| Token | Utility | Value | Use |
| --- | --- | --- | --- |
| `--spacing-control` | `h-control` | 40px | Every button and pill: page, section and form actions, bar controls |
| `--spacing-control-sm` | `h-control-sm` | 32px | Row actions and segmented items |
| `--spacing-field` | `h-field` | 42px | Inputs and selects |
| `--spacing-hit` | `min-h-hit` | 44px | Minimum pointer target, for every interactive element |
| `--spacing-bar` | `h-bar` | 56px | Page bar |
| `--spacing-row` | `min-h-row` | 52px | List-group row |
| `--spacing-badge` | `h-badge` | 22px | Badge |

A control shorter than 44px reaches the hit size with a stretched pseudo-element, the technique in `APP_HIT_44` and `TAP_TEXT` (`web/components/controls/app-action.ts`). It applies at every width, so text links and row actions are no longer 20–30px targets.

### Color roles

No new colors. Roles in use:

| Role | Token | Meaning |
| --- | --- | --- |
| Primary action | `bg-primary` (blue) | The one main command of a region. Never a badge. |
| First call to action | `bg-gold` | See D9. |
| Link | `text-gold` | A destination. |
| Destructive | `text-destructive`, `bg-destructive` | See D12. |
| Surface | `bg-background`, `bg-panel`, `bg-card` | Page; cards and the docked panel; sheets and dialogs. |
| Status | `--d31-badge-*` and the note tones | Badge and banner tones. |

## Page levels and the header

### The four levels (R1)

| Level | What it is | Lead control | Bar title | Width |
| --- | --- | --- | --- | --- |
| **Root** | A page the sidebar opens | Menu, shown below 1024px | Page title | Content |
| **Detail** | One record | Back to its parent | Record type | Content |
| **Task** | Create, edit, pick or confirm: something the user finishes or cancels | Back to where it was opened | Page title | Form |
| **Settings page** | A Settings section, or a page below one | Back to the Settings screen that listed it | Page title | Form |

The [route map](#route-map) assigns every route.

### One header: `PageHeader` (R2–R8)

*Exists:* `web/components/layout/page-header.tsx`, mounted by `WorkspaceShell` for a page whose `pageHead` sets `level`, or drawn by the page itself. The shipped bar differs from the proposal below: Root pages show it below 1024px only; other levels show it below 1024px and, where the host opts in, from 1024px too; elsewhere from 1024px the page keeps one in-body Back. Back is a round link, not a button. See [current state](#current-state). Proposal: one component at every width.

```
┌ bar, 56px, sticky ──────────────────────────────────────────────┐
│ [Menu or Back]  Bar title                 [Details] [Discussion] │
├──────────────────────────────────────────────────────────────────┤
│ EYEBROW (Root pages only)                                        │
│ Page title                                  [Primary] [Secondary]│
│ One-line description or meta                                     │
└──────────────────────────────────────────────────────────────────┘
```

**The bar**

- 56px, sticky to the top of the content column, page background, hairline bottom border on every page (R7).
- **Lead control.** Root pages: the Menu button that opens `WorkspaceDrawer`. It shows only below 1024px, where the sidebar is hidden; this is the one place the bar differs by width. Every other page: Back.
- **Back is one control** (R4): a 40px round, bordered link with a left chevron, named "Back to {parent}" for assistive technology. It replaces the text links (`SettingsBackLink` in `web/components/settings/settings-back-link.tsx`, `VIEW_BACK` in `web/components/membership/field-styles.ts`).
- **Bar title** (R5): 15px semibold, one line, truncated. See D3.
- **Trailing slot** (R6): the openers of the record panel and nothing else. Each is `DetailPanelToggle` with an icon and a visible label. Page actions do not go here.

**The title block**

- **Page title** (R8, R9): `PageHeading level={1}` (`web/components/layout/page-heading.tsx`), 30px bold, on every page at every width. It is never hidden.
- **Eyebrow** (R11): Root pages inside a Workspace show the Workspace name. No other level has one.
- **Actions** (R17): at the trailing end of the title row, primary first. They wrap under the description when the row is too narrow.
- **Spacing** (R28): 24px from the bar to the title block, 32px from the title block to the first content (`PAGE_TOP_OFFSET` and the `TITLE_BLOCK_END*` constants in `web/components/layout/surfaces.ts`).

**Named exceptions to the title style** (R9)

| Style | Where | Note |
| --- | --- | --- |
| Hero | Workspace Home (`web/components/home/home-view.tsx`) | 36px. Today it rises to 38px from 640px, which R56 removes. |

`/groups` and Workspace administration take the standard title. The entry pages outside the app frame, including `/`, keep their own headings.

## Components

One component per capability. *Exists* means use it as the single implementation. *Extend* means it exists and takes on the listed duplicates.

| Capability | Component | File | State |
| --- | --- | --- | --- |
| App frame | `WorkspaceShell` | `web/components/layout/workspace-shell.tsx` | Exists |
| Sidebar | `WorkspaceRail` | `web/components/layout/workspace-rail.tsx` | Fixed |
| Navigation drawer | `WorkspaceDrawer` | `web/components/layout/workspace-drawer.tsx` | Exists |
| Page header and Back | `PageHeader` | `web/components/layout/page-header.tsx` | Exists; opted in by `level` |
| Page title, section heading | `PageHeading` with `scale="app"` | `web/components/layout/page-heading.tsx` | Exists; the app scale is opt-in |
| Eyebrow, group label | `Kicker`, `Eyebrow` | `web/components/layout/typography.tsx` | Extend |
| Button | `ButtonLink` with `APP_ACTION` | `web/components/controls/button-link.tsx`, `web/components/controls/app-action.ts` | Extend |
| Submit | `PendingSubmit` | `web/components/controls/pending-submit.tsx` | Exists |
| Text link | `TextLink` | `web/components/layout/typography.tsx` | Extend |
| Status filter | `SegmentedFilter` (`size="uniform"`) | `web/components/controls/segmented-filter.tsx` | Exists |
| On or off setting | `SwitchField` | `web/components/controls/switch-field.tsx`, `web/components/controls/switch-field-model.ts` | Exists; the kit `Switch` stays unused |
| Two-to-four-option setting | `RadioChoice` | `web/components/controls/radio-choice.tsx` | Exists |
| Menu | `DropdownMenu` | `web/src/components/ui/dropdown-menu.tsx` | Exists |
| Row menu and confirm | `RowMenu`, `ConfirmSubmit` | `web/components/membership/row-menu.tsx` | Exists |
| List | `ListGroup`, `ListGroupRow`, `ListGroupActionRow` | `web/components/layout/list-group.tsx` | Exists |
| Page column | `PAGE_COLUMN`, `PAGE_PLAIN_COLUMN`, `PAGE_TOP_OFFSET` and the title-gap constants | `web/components/layout/surfaces.ts` | Exists |
| Card | `CARD` | `web/components/layout/surfaces.ts` | Deferred: not in `surfaces.ts` |
| Table | `Table` | `web/src/components/ui/table.tsx` | Exists |
| Empty and other read states | `ReadState` | `web/components/layout/read-state.tsx` | Extend |
| Record panel | `DetailPanel`, `DetailPanelToggle` | `web/components/layout/detail-panel.tsx` | Exists |
| Confirm, pick, short form | `TaskSheet` | `web/components/layout/task-sheet.tsx` | Exists |
| Sheet handle | `SheetHandle` | `web/components/layout/sheet-handle.tsx`; drag tracking in `web/components/controls/sheet-swipe.tsx` | Exists |
| Form frame | `FormFrame` | `web/components/layout/form-frame.tsx` | Extend |
| Field | `FormField`, `FIELD` | `web/components/onboarding/form-field.tsx`, `web/components/controls/field-variants.ts` | Extend |
| Select | `FormSelect` | `web/components/controls/form-select.tsx` | Exists |
| Outcome banner | `StatusMessage` | `web/components/account/status-message.tsx` | Extend |
| Badge | `StatusBadge` | `web/components/controls/status-badge.tsx` | Exists |
| Settings | `SettingsView`, `SettingsNav`, `SettingsPane` | `web/components/settings/` | Exists |
| Navigation strings | `SETTINGS_SECTIONS`, `settingsSections` | `web/lib/settings-model.ts` | Exists |
| Not found, error | — | `web/app/not-found.tsx`, `web/app/error.tsx` | Exists |

The class sets that hold the same recipes today, and fold into the components above: `D31_*` (`web/components/settings/draft-face.ts`), `WORK_*` (`web/components/forms/work-form.tsx`), `VIEW_*` (`web/components/membership/field-styles.ts`) and the local constants in page files.

### Type (R9–R11)

- **Page title.** `PageHeading level={1}`. It replaces `WORK_FORM_TITLE`, `D31_TITLE` and `VIEW_TITLE`, which are one recipe written three times.
- **Section heading.** `PageHeading level={2}` at 20px and `level={3}` at 15px. They replace `D31_H2` (18px) and local section-heading constants.
- **Eyebrow and group label.** `Kicker` or `Eyebrow` with a `tone` of gold or muted. It replaces `D31_KICK`, `D31_SEC`, `SETTINGS_KICKER` and the local `KICKER` and `EYEBROW` constants. It shows at every width.
- **Heading levels.** One `h1` per page. Sections are `h2` and nothing skips a level.

### Actions (R12–R18)

**Hierarchy**

| Kind | Draws as | Used for |
| --- | --- | --- |
| Primary | Blue filled pill, 40px | The one main command of a region: create in a title block, submit in a form |
| Secondary | Outline pill, 40px | Every other command: Edit, Cancel, Upload logo, Reset |
| Row action | Outline pill, 32px, 44px hit area | A command on one row: Remove |
| Text link | Gold, underlined | A destination |
| Row | The whole `ListGroupRow` | Opening a record |

- A region is a title block, a form or an overlay. A Settings page that stacks several forms has one primary per card.
- **Sizes** come from `APP_ACTION`, `APP_ACTION_SECONDARY` and `APP_ACTION_ROW` in `web/components/controls/app-action.ts`. They replace `D31_PILL`, `D31_PILL_PRIMARY`, `VIEW_PILL` and `VIEW_PILL_OUTLINE`.
- **One text link** (R13): `TextLink` drawing the `QUIET_LINK` recipe from `app-action.ts`. It replaces `APP_LINK`, `D31_LINK` and `HINT_LINK`.
- **Not kept:** unstyled foreground links and muted links.
- **Gold** (R14): see D9. Blue is the primary action everywhere else.

**Labels** (R16)

| Action | Label |
| --- | --- |
| Submit a create form | "Create {Noun}": Create Workspace |
| Submit an add or invite form | The opener's own words |
| Submit an edit form | Save |
| Close a surface that saves nothing itself | Done |
| Leave without saving | Cancel |
| Confirm a destructive step | The verb and the noun: Remove member, Revoke invitation |

- The label is the same at every width. `shortLabel` on `PendingSubmit` is removed.
- Where one page has several Save buttons, each takes an accessible name that adds its card's title.
- On a page form the order is primary, then Cancel, at the start of the row. In an overlay footer it is Cancel, then primary, at the end (`APP_ACTION_OVERLAY_FOOTER`).
- Cancel is the outline pill.

**Destructive** (R18)

- Opener: outline pill, destructive-colored text (`APP_ACTION_DESTRUCTIVE`), last in its group. A page-level delete sits in the final section of a Detail page.
- Confirming button: the solid destructive pill, `D31_DANGER_FILL` in `web/components/settings/draft-face.ts`.

### Status filters, choices and disclosures (R20–R22)

| Job | Component |
| --- | --- |
| Filter a list by status | `SegmentedFilter`, a closed set of up to five states (`SEGMENTED_MAX_ITEMS`) |
| On or off | `SwitchField`, as in `GroupAuthorityCard` |
| Two to four options | `RadioChoice` list with a Save button |
| Choose from a menu | `DropdownMenu`, or the row menu in `web/components/membership/row-menu.tsx` |
| Inline help | A native disclosure |

- **Label filter** (R19, D13). For future screens; nothing ships it yet. A list filtered by label uses `LabelFilter`, one bordered select in a GET form on its own row above the list. Where the list also has a status filter, the status filter comes first and the two are separate controls. Like every filter (R57), it keeps a native GET link or form for direct visits and updates in place with script.
- **`SegmentedFilter`** is for a closed set of up to five states. It is not used for tabs, view switches, label filters or settings.
- **The disclosure does one job** (R22): inline help. A native `<details>` may also stay as the no-script form of a menu or popover.

### Update the current screen in place (R57)

When a filter changes, update the results in the current screen. When a confirmation belongs to the current task, open it there. On a confirmed save, update the affected content and announce the outcome. Keep focus, scroll position and unrelated input stable. These interactions should feel immediate, including while waiting for the server.

Keep existing URLs, links and form actions for direct visits, bookmarks and native operation. A shareable filter may update the URL in place and should restore correctly through Back, Forward and reload. A temporary confirmation or success message needs no redirect or status query in the enhanced flow. Navigate when the user opens another destination or the current record is gone or inaccessible.

Accepted exception: the Workspace administration switch settles by native navigation on the same owner-authorized route.

### Lists, cards and empty states (R23, R24)

**`ListGroup` is the default list.** One bordered container at the card radius, rows divided by hairlines, 18px side padding, 52px minimum row height. The whole row is the link, with a chevron at the end.

It replaces copies of the same recipe: `SETTINGS_LIST` and `SETTINGS_ROW` (`web/components/settings/settings-nav.tsx`) and `D31_LIST` and `D31_ROW`.

| Row part | Content |
| --- | --- |
| Leading | An avatar or icon (optional) |
| Title | 15px medium |
| Description | One muted 12px line, truncated (optional) |
| Chips | A line of badges, such as labels (optional) |
| Trailing | A badge, or muted text such as a status (optional) |
| End | A chevron; or, in the action variant, a row action or menu |

In the action variant the row is not one big link. The title is the link when the row has a destination.

| List | Form |
| --- | --- |
| Settings index | Link rows |
| `/groups` (`web/app/groups/page.tsx`) | Link rows with a trailing badge |
| Organization members, Workspace members (`web/components/membership/member-table.tsx`) | Action variant: avatar, name, role badge, menu |

- **A card is allowed** when one record needs more than three lines, a visual, or its own controls, or for a form. Cards use the one `CARD` recipe (deferred: not yet in `surfaces.ts`) (panel surface, card radius, 16px and 18px padding), which replaces `D31_CARD` and `VIEW_CARD`.
- **A table is allowed** when rows are compared across three or more columns of numbers or dates. A table scrolls sideways inside its container when it does not fit. It never squeezes a column.

**Empty state** (R24): `ReadState kind="empty"`.

- Title: "No {Plural} yet".
- One sentence: what the thing is for.
- The create action as a primary pill, when the viewer may create. The title block keeps its own, so the button's position does not move when the first record arrives.
- For an empty filter result: "No {Plural} match this filter."
- It uses Workspace, never Group.

### Overlays and sheets (R30–R34)

**Three surfaces, one anatomy** (R32). Each has the card surface, a header row with a 15px semibold title, a scrim when modal, and focus that returns to the opener.

| Surface | Component | Below 1024px | From 1024px |
| --- | --- | --- | --- |
| Navigation | `WorkspaceDrawer` | Sheet from the left | Not shown; the sidebar is visible |
| Record panel | `DetailPanel` | Modal bottom sheet, 640px at most, centered | Docked side panel, 400px, not modal |
| Confirm, pick, short form | `TaskSheet` | Modal bottom sheet, 640px at most, centered, with `SheetHandle` | Centered modal dialog, 480px |

- Animate sheets and side panels on both entry and dismissal. Keep the surface mounted through its exit. Respect reduced motion by settling immediately.
- Below 1024px, give bottom sheets a visible top drag handle and omit the separate header Close button. Dragging the handle down tracks the gesture. Releasing past the dismissal threshold closes the sheet. A short or cancelled drag returns it to rest. Keep sheet contents scrollable. The handle also works as a named Close button with a 44px hit area for tap, keyboard and assistive technology. Route every dismissal through the same cancel and unsaved-change safeguards. Desktop panels and dialogs keep a visible Close button. The left navigation drawer keeps its existing controls.
- The record panel switches at 1024px (`PANEL_DESKTOP_QUERY` in `web/components/layout/layout-state.ts`).
- A confirmation uses `TaskSheet` with the alert-dialog role and no outside-press dismissal.

**What opens in a `TaskSheet`** (R30, R31)

- **Every overlay keeps its route.** The opener is a link to that route. With script it opens the overlay; without, it navigates. The route renders the same form as a Task page. Remove member is the one exception (see [current state](#current-state)).
- **Stay as pages:** Create Workspace, Invite member, Transfer ownership.
- A new form applies the three-field test (D17) when it is built.

**One edit mechanism** (R33). A record is read first. An **Edit** outline pill in the title block opens its form: a `TaskSheet` when the form passes the three-field test, otherwise a Task page at `…/edit`. The form is the create form's template. Settings pages are different: they are forms from the start, with fields open and a Save button.

**What confirms** (R34): see D19.

| Confirms | Acts at once, then shows the banner |
| --- | --- |
| Delete (including a label definition and an uploaded logo); branding Reset; Remove logo; invitation Revoke; Transfer ownership; Revoke a connection; Remove member (with script) | Detaching something that can be remade in one step |

Without scripting, a confirmation uses a native disclosure with a separate submit. Remove member has no native confirmation and posts in one step.

### Forms, validation and feedback (R35–R39)

**One form template** (R35). A Task page is `PageHeader`, then `FormFrame`, then the actions.

- Title: the standard page title. One muted line under it is optional.
- Fields: in one card, 16px apart, in the 720px column.
- Actions: in a row under the card, primary then Cancel, **inline at every width**.
- The phone-only sticky bar goes (`WORK_FORM_ACTIONS_ANCHORED` in `web/components/forms/work-form.tsx`, `VIEW_ACTIONS` in `web/components/membership/field-styles.ts`).
- In a `TaskSheet` the fields sit directly in the sheet, without a card, and the actions are its footer.

**Field anatomy** (R36)

| Part | Rule | Source |
| --- | --- | --- |
| Input, select | 42px, 12px radius, 15px text, bordered, page fill | `FIELD` in `web/components/controls/field-variants.ts` |
| Select | `FormSelect` with `FIELD.select` everywhere | `web/components/controls/form-select.tsx` |
| Label | 13px medium, above the field | `FIELD_LABEL` |
| Required or optional | A muted word after the label, "Required" or "Optional". No brackets, no rule inside the label. | `FormField` |
| Helper text | 12px muted, under the field. Limits such as "1 to 80 characters" and any example value go here. | `FIELD_HINT` |
| Error | Replaces the helper text, in the existing red style, 12px | `FIELD_ERROR`; through `FormField` |
| Textarea | Three starting heights: 84px for a description, 128px for notes, 224px for a long body | `FIELD.textarea` |
| Placeholder | None | Enforced by CI (`B-WEB-COMPONENTS`) |

`FormField` (`web/components/onboarding/form-field.tsx`) is the one field component and always uses `FIELD`. `D31_FIELDS` folds into it.

**Validation** (R37)

- Forms set `noValidate` and keep `required` for assistive technology. The server's inline error is the only error the user sees.
- A message names the problem and how to fix it: "Enter a description." or "Use 4,000 characters or fewer." It does not restate the whole rule, and it never repeats what the user typed.
- The message is tied to its field and announced (`role="alert"`). Focus moves to the first invalid field, as `FormField` does.

**Feedback** (R38)

- `StatusMessage` with a tone is the one outcome banner. Its place is directly under the page header, above the first content, on the page the user lands on.
- Four tones, each with an icon: ok, info, warn, bad.
- It replaces `NoteAlert` (`web/components/settings/note-alert.tsx`), the tone-less face of `StatusMessage`, and other banner positions.
- An error inside a `TaskSheet` shows inside it. Success closes the sheet and shows the banner on the page.

**Where an action returns** (R39)

| After | The user lands on | Reason |
| --- | --- | --- |
| Any `TaskSheet` action | The page it was opened from | They never left it |
| Create, from a page | The new record | The next step is to work on it |
| Edit | The record | Where they started |
| Delete | The record's parent list | The record is gone |
| Link or unlink | The page where the action started | Where they started |

### Badges (R40)

`StatusBadge`: 22px, pill, 12px semibold. Built from `D31_BADGE` and `STATUS_BADGE_TONE` (`web/components/settings/draft-face.ts`). One meaning per tone, and each label has exactly one tone.

| Tone | Meaning | Labels |
| --- | --- | --- |
| `positive` | A good or live state | Active, Complete, Available |
| `neutral` | A marker or flag | Default, Draft |
| `outline` | A role or a user-defined label | Owner, Admin, Member; label names |
| `unavailable` | A value that could not be shown | Status unavailable |
| `attention` | Needs someone to act | Pending, Incomplete, Needs review |
| `stopped` | Ended or destructive | Stopped, Revoked, Expired |

- **Blue is never a badge**, so blue always means an action. The primitive `Badge variant="default"` leaves the onboarding page (`web/app/groups/[id]/onboarding/page.tsx`).
- Replaced: `ROLE_PILL` (`web/components/membership/member-table.tsx`) and other local pill recipes.
- The lime "active" tone merges into Positive. Removing `--d31-badge-active-*` needs the CI allowlist edited. Deferred: the lime tokens stay in `web/app/globals.css`.

### Dates and times (R41–R44)

Reusable guidance for every screen that shows or enters a date. What ships today is in [current state](#current-state). A shared formatter, a Workspace timezone and a date picker do not exist yet; the first screen that needs one adds it under its own Work Spec, and this rule describes the target.

One shared formatting module replaces the separate `Intl.DateTimeFormat` instances (R41). The formats (R42):

| Kind | Format | Example |
| --- | --- | --- |
| Date | Short month and day; the year when it is not the current year | Nov 28 · Nov 28, 2025 |
| Date and time | Date, time, zone | Nov 28, 5:27 PM EST |
| Range | En dash; the year once when shared | Dec 1 – Dec 15, 2026 · Dec 1, 2026 – Jan 30, 2027 |
| Recent activity, under a week | Relative, with the exact date on hover | 2 days ago |
| Meta line | Verb and date | Added Nov 22 · Updated Nov 22 |

- **Zone** (R43). By default, a moment in time is shown in the Workspace's local timezone. A calendar day, such as a planned date, has no zone and is not converted. "UTC" appears beside the local time only where an agreement or other commitment depends on an exact UTC instant, if a screen has one. `expiresDisplay` in `web/components/membership/invitation-submit.ts` already follows this shape when given a zone. Until a Workspace timezone can be read, a moment shows in UTC and says so.
- **Entry** (R44). A date is entered with a calendar popover (`DatePick`, to be added with the first date field), never the browser's date input. The field shows `MM/DD/YYYY` and posts the ISO `YYYY-MM-DD` value. A time is a text field beside it.

### IDs (R45)

A raw ID never reaches the screen. A record is named. Where its ID is needed, it is a row in the Details tab of the record panel (`PanelFacts` in `web/components/layout/detail-panel.tsx`) with a copy control. Two records with the same name are told apart by their created date. A record whose name cannot be read is "Untitled {Noun}".

### Settings (R46–R49)

- **Rows** (R46). A Settings row opens a section only when the section has two or more destinations. Otherwise it opens its page. `sectionDirectHref` in `web/components/settings/settings-nav.tsx` does this.
- **Back** returns to the screen that listed the row (`settingsBack` in `web/lib/settings-model.ts`). When the section is one that opens directly, Back goes to the Settings index.
- **One template** (R47) for every page below Settings: Back in the bar, the standard title, the 720px column, and cards built from `CARD` (deferred). `D31_PAGE` is the base.
- **A Settings section** shows its name as the pane's `h2` (`web/components/settings/settings-pane.tsx`); the page H1 stays "Settings" at every width. From 1024px the index sits beside the section; below, they are separate screens. The Accessibility row opens the keyboard help (`web/components/settings/keyboard-help-row.tsx`), which uses the same list group as other sections.
- **Profile and AI** (R48) use the template at their current routes.
- **Appearance** (R48) lives in Settings › Appearance (`AppearanceChoices`).
- **Strings** (R49). `SETTINGS_SECTIONS` is the one definition, and the sidebar's Organization rows are built from `settingsSections` (`web/components/layout/rail-organization.ts`). `SETTINGS_SECTION_DETAIL` (`settings-nav.tsx`) and `SETTINGS_ENTRY_DETAIL` (`settings-pane.tsx`) move into `web/lib/settings-model.ts`, so a label and its description are edited in one file.
- **An unknown section** falls back to the index with an info banner: "That Settings section isn't available." (`SETTINGS_SECTION_UNAVAILABLE` in `web/components/settings/settings-view.tsx`).
- **R55.** `/settings` opens the index at every width. Below 1024px the open section's Back is the shell bar.

### Not found and errors (R54)

- `web/app/not-found.tsx` is a designed page: the product name, the standard title "Page not found", one sentence, and a primary button that links to `/`.
- It reads nothing and looks the same for a foreign, a revoked, a deleted and an unknown record.
- `web/app/error.tsx` uses the same frame: "Something went wrong" and "Try again", with the link home as an outline link.
- Form and server errors follow [validation and feedback](#forms-validation-and-feedback-r35r39).

## Wording (R51–R53)

**Names** (R51)

| On screen | In code | Use |
| --- | --- | --- |
| Workspace | Group | Where one team's or client's work happens |
| Organization | Organization | The business that runs the Workspaces |

"Group" does not appear in the interface. `/groups` is "Workspaces". The Group authority page is "Workspace administration". The Labels pages use Organization and Workspace only. The empty states say Workspace.

**Case** (R52)

- Sentence case for titles, headings, buttons, links, labels, menu items and badges.
- These nouns are capitalized wherever they appear: Workspace, Organization, Business Profile.
- Lowercase: member, label, invitation, connection.
- Uppercase is applied in CSS and only for the eyebrow.

Examples: Create Workspace, Invite member, Transfer ownership, Workspace labels.

**Other**

- Navigation items and list titles are plural: Workspaces.
- A page has one name. The bar, the title and the Settings row that opens it use the same words.
- American spelling (R53): "color", not "colour", in interface copy.

## Breakpoints (R55, R56)

Two breakpoints only: **640px**, where the gutter changes, and **1024px**, where the shell changes. A tablet follows the same rules as a phone below 1024px; it is not a third layout.

| May change with width | May not change with width |
| --- | --- |
| The page gutter: 16, 32 or 56px | Which component does a job |
| Whether items sit side by side or wrap | Any label or other text |
| Sidebar or drawer, and so whether the Menu button shows | What content is present, including the page title and eyebrow |
| Record panel: docked or sheet | Control heights and type sizes |
| `TaskSheet`: centered or bottom sheet | Spacing tokens |
| Settings index: beside the section or its own screen | Where a page's actions sit |

`max-sm:` and `max-lg:` utilities that set a size, a label or visibility are removed. Those to start with:

- Labels: `shortLabel` in `PendingSubmit`.
- Position: the phone-only sticky form actions (`WORK_FORM_ACTIONS_ANCHORED`, `VIEW_ACTIONS`).
- Gaps: the `max-sm:` gap steps in `PAGE_STACK` and `TITLE_BLOCK_END_STACK` (`web/components/layout/surfaces.ts`).

## Rule index

| # | Rule | Outcome | Component and files |
| --- | --- | --- | --- |
| 1 | Page levels, every route assigned | Decided, D1 | [Route map](#route-map) |
| 2 | One header at every width | Adopted; the desktop bar is opt-in per host, other pages show one in-body Back from 1024px | `PageHeader`, mounted in `web/components/layout/workspace-shell.tsx` |
| 3 | Menu on main pages, Back on inner | Mapped, D2; Root pages have the Menu bar below 1024px | `PageHeader`; `level` on `pageHead` or `PageHeader` |
| 4 | One Back control | Adopted; one Back per width (the bar's below 1024px, an in-body link from 1024px unless the host opts in to the desktop bar) | `PageHeader`; in-body Back links such as `SettingsBackLink` remain from 1024px |
| 5 | Bar title | Decided, D3 | `PageHeader` |
| 6 | Panel openers in the header | Same slot on desktop, D4 | `DetailPanelToggle` in `web/components/layout/detail-panel.tsx` |
| 7 | One bar build | Decided, D5 | `PageHeader`; `--spacing-bar` |
| 8 | Title always present | Adopted | `PageHeading`; `web/components/settings/settings-view.tsx` |
| 9 | One page-title component, named exceptions | Adopted; the exception is Workspace Home. The app scale is opt-in per host (`scale="app"`) | `PageHeading`; `web/components/home/home-view.tsx` |
| 10 | Section-heading scale | Decided, D6; applies where a host uses `scale="app"` | `PageHeading level={2,3} scale="app"` |
| 11 | One eyebrow | Decided, D7 | `Kicker`, `Eyebrow` in `web/components/layout/typography.tsx` |
| 12 | Action hierarchy | Decided, D8 | `APP_ACTION*` in `web/components/controls/app-action.ts`; `ButtonLink` |
| 13 | One text link | Adopted | `TextLink` with `QUIET_LINK` |
| 14 | Blue primary, gold reserved | Limit set, D9 | — |
| 15 | One control size | Adopted for page and row action pills and uniform segments: 40 and 32px faces, 44px hit, no phone-only size. Other controls are listed under R15 as below 44px (control tokens deferred) | `APP_ACTION`, `APP_HIT_44`, `APP_ACTION_ROW`, `SEGMENTED_ITEM_UNIFORM` |
| 16 | Save, Create, Done, Cancel | Decided, D10 | `PendingSubmit` |
| 17 | Primary placement | Decided, D11 | `PageHeader` title block |
| 18 | Destructive treatment | Decided, D12 | `APP_ACTION_DESTRUCTIVE`; `D31_DANGER_FILL` |
| 19 | Label filter | Decided not the pill, D13; kept for future screens, not built | `LabelFilter` (to be added); GET form, updates in place (R57) |
| 20 | Status filters | Decided, D14 | `SegmentedFilter` |
| 21 | Switch and choice setting | Adopted | `SwitchField` (native POST form), `RadioChoice`; `web/components/enrollment/group-authority-card.tsx` |
| 22 | Disclosure does one job | Adopted, with a no-script fallback | Native `<details>`; `web/components/membership/row-menu.tsx` |
| 23 | List group is the default | Variants set, D15 | `ListGroup`, `ListGroupRow`, `ListGroupActionRow` |
| 24 | One empty state | Decided, D16 | `ReadState` in `web/components/layout/read-state.tsx` |
| 25 | Four spacing values | Adopted; only `--spacing-bar`, `--spacing-page-top` and `--spacing-title` shipped, the rest deferred | Spacing tokens in `web/app/globals.css` |
| 26 | More room between sections; card gap fixed | 48px and 16px | `--spacing-section`, `--spacing-stack` |
| 27 | Content width and side margin | Adopted: two widths, three gutters, on leveled pages. Accepted exceptions: the invitations inbox keeps its layout (no level); some narrower inner forms are intentional | `--container-*`, `--app-gutter`, `PAGE_COLUMN` in `web/components/layout/surfaces.ts` |
| 28 | One title offset and title gap | Adopted: 24px and 32px | `PAGE_TOP_OFFSET`, `TITLE_BLOCK_END*` in `web/components/layout/surfaces.ts` |
| 29 | Closed radii, tokens over arbitrary values | Adopted: four radii; only `--radius-sheet` shipped, the rest deferred | Radius tokens |
| 30 | Confirm and pick as overlays | Decided. Invite member and Transfer ownership stay Task pages | `TaskSheet` |
| 31 | Which short forms are overlays | Decided, D17 | `TaskSheet` |
| 32 | One sheet base | Decided, D18; the sheet handle is a named native button | `WorkspaceDrawer`, `DetailPanel`, `TaskSheet`, `SheetHandle` in `web/components/layout/sheet-handle.tsx` |
| 33 | One edit mechanism | Adopted | Edit pill; `TaskSheet` or `…/edit` Task page |
| 34 | Which actions confirm | Decided, D19; Remove member confirms with script and stays one step without it | `TaskSheet` confirm, `ConfirmSubmit`; native disclosure without scripting |
| 35 | One form template | Adopted | `FormFrame` in `web/components/layout/form-frame.tsx` |
| 36 | Field anatomy | Adopted, except label and helper size, and no placeholder | `FormField`, `FIELD`, `FormSelect` |
| 37 | Validation | Decided, D20; field error text is 12px | `FormField`, `FIELD_ERROR` |
| 38 | Success feedback | Decided, D21 | `StatusMessage` |
| 39 | Return to where you started | Adopted, with a table | — |
| 40 | Badge meanings | Adopted; the lime tokens stay | `StatusBadge` in `web/components/controls/status-badge.tsx` |
| 41 | Friendly, month-first dates | Kept for future screens; not applied (separate `en-GB` formatters today) | A shared formatter (to be added); [Dates and times](#dates-and-times-r41r44) |
| 42 | The four formats | Kept for future screens; not applied | A shared formatter (to be added) |
| 43 | Workspace-local time; UTC only where an exact instant matters | Kept for future screens; partly in `expiresDisplay`, no Workspace timezone read yet | `web/components/membership/invitation-submit.ts` |
| 44 | Calendar popover for dates | Kept for future screens; no date entry ships | `DatePick` (to be added) |
| 45 | No raw IDs | Adopted | `PanelFacts` |
| 46 | Settings rows and Back | Adopted | `sectionDirectHref`, `settingsBack` |
| 47 | One template below Settings | Adopted; `CARD` deferred | `D31_PAGE`, `PAGE_COLUMN`, `PageHeader` |
| 48 | Profile, AI, Appearance | Decided, D22 | `web/app/account/page.tsx`, `web/app/connections/mcp/page.tsx`, `AppearanceChoices` |
| 49 | One source for navigation strings | Already true in code; descriptions move | `web/lib/settings-model.ts`, `web/components/layout/rail-organization.ts` |
| 51 | One name each | Decided, D24; partly applied | Copy across `web/app` and `web/components` |
| 52 | Case and capitalized nouns | Decided, D25 | Copy |
| 53 | American spelling | Adopted | Copy |
| 54 | Designed not-found and error page | Adopted, with a static frame; foreign, revoked, deleted and unknown records all give it | `web/app/not-found.tsx`, `web/app/error.tsx` |
| 55 | What may change by width | Adopted; `/settings` opens the index at every width | [Breakpoints](#breakpoints-r55-r56) |
| 56 | No phone-only sizing or labels | Adopted | Control tokens; `PendingSubmit` |
| 57 | Update same-screen interactions in place | Adopted; accepted exception: the Workspace administration switch settles by native navigation on the same owner-authorized route | Status filters, confirmations and same-screen feedback |

## Route map

Every page template in `web/app`, and the one route handler that draws a page. "Opted in" marks a page that sets its level on the current source; the others keep the previous shell output until they do.

### Root: Menu

| Route | Page |
| --- | --- |
| `/groups/[id]` | Workspace Home |
| `/business-profiles` | Business Profiles (opted in) |
| `/settings` | Settings index |

### Detail: Back to the parent

| Route | Bar title | Back to |
| --- | --- | --- |
| `/business-profiles/[id]` | Business Profile | Business Profiles (opted in) |
| `/profiles/[id]` | Member | Where it was opened |

### Task: Back to where it was opened

| Route | Kind | Sheet |
| --- | --- | --- |
| `/groups/new` | Create; no Task bar | No |
| `/organization/members/invite`, `/groups/[id]/members/invite` | Create (opted in) | No: Invite stays a Task page |
| `/organization/members/transfer`, `/groups/[id]/members/transfer` | Confirm (opted in, with the desktop bar) | No: Transfer stays a Task page |

### Settings page: Back to the Settings screen that listed it

| Route | Page |
| --- | --- |
| `/settings?section=…` | A Settings section |
| `/account` | Profile |
| `/connections/mcp` | AI connections |
| `/organization/branding` | Branding |
| `/organization/domains` | Domains |
| `/organization/labels` | Organization labels |
| `/groups`, `/organization/enrollment`, `/organization/group-authority` | Workspaces, Enrollment, Workspace administration |
| `/organization/members` | Organization members (opted in, with the desktop bar) |
| `/groups/[id]/members` | Workspace members (opted in, with the desktop bar) |
| `/groups/[id]/labels` | Workspace labels |
| `/groups/[id]/onboarding` | Business Profile onboarding (opted in) |

### Outside the app frame

`/` (the Organization entry page, or the platform landing page on the platform host), `/sign-in`, `/signup`, `/signup/details`, `/join`, `/join/status`, `/join/invitations/[id]`, `/invitations`, `/invitations/[id]`, and the signed-out page drawn by `/auth/logout-return` (`web/app/auth/logout-return/signed-out-page.ts`). These use the entry frames. They take the tokens and nothing else from this document.
