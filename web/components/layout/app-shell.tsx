import type { ReactNode } from "react";

import { ButtonLink } from "@/components/controls/button-link";
import { Container } from "@/components/vestive/layout";
import { Text, TextLink } from "@/components/vestive/typography";
import type { Indicator } from "@/lib/branding";
import { productMark } from "@/lib/product-mark";

import { AppearanceControl } from "./appearance-control";
import { BrandMark, ProductMarkImage } from "./brand-mark";
import { ContextIndicator } from "./context-indicator";
import { EntryPhoneMenu } from "./entry-phone-menu";
import { ShellHelpDialog } from "./shell-help-dialog";

export type ShellNavItem = { href: `#${string}`; label: string };

// The workspace area a page belongs to. Kept for existing callers only: this frame draws no areas navigation; Groups,
// Business Profiles and Members stay reachable through the workspace shell. The links were navigation, never authority:
// each area's page asks core, which decides every read and write.
export type WorkspaceArea = "groups" | "business-profiles" | "members";

// G017: the tenant frame of a platform or custom host (Plan r0 §1.5). label and logo come from core's public branding
// projection (null = platform default), indicator the session's membership fact. G069 (Plan r1 S7): the Organization's
// colour overrides are not the frame's; the root layout's tenant stylesheet renders them for the whole document.
export type ShellBrand = {
  label: string | null;
  logo: { version: string } | null;
  indicator: Indicator;
  // The tenant entry page carries the one Sign in action in its body, so the header omits its own.
  entry?: boolean;
};

type AppShellProps = {
  productName: string;
  platformBaseDomain: string;
  nav: ShellNavItem[];
  brand?: ShellBrand;
  // The workspace area this page belongs to. Accepted for existing callers; the frame draws no areas navigation.
  area?: WorkspaceArea;
  // Set only by a public landing whose in-page Primary link repeats the body's sole call to action. The Primary
  // navigation and its links stay in the page, the accessibility tree and the Tab order; each link is visually hidden
  // until it takes focus, when it shows with the usual focus outline. Unset = unchanged.
  quietPrimary?: boolean;
  // Set explicitly by the entry and onboarding callers only (the public landing and signup pages, the tenant entry, the
  // join, invitation and status pages). The header omits Keyboard help and, on a phone, ends its top row with the
  // appearance control. Never derived from the pathname or DOM; product pages leave it unset and keep the help trigger.
  // Unset = unchanged.
  entryChrome?: boolean;
  // Set explicitly, together with entryChrome, only by the invitation recipient pages. A compact brand-only bar: on a
  // phone one row (menu button + name, hairline) whose menu holds the appearance control and the sign-in/account
  // indicator; from sm up only the wordmark (those controls are drawn in the phone menu only), and no footer. Needs a
  // tenant brand. Never derived from the pathname; unset = unchanged.
  recipientEntry?: boolean;
  // OS005-J (Beginify 18696f8 /join parity): set explicitly, together with entryChrome, only by the tenant /join page.
  // One bar on every width with no phone menu, no visible Primary link and no header Sign in (the body carries the
  // page's sign-in): the wordmark column at the left (it wraps inside its column), the quiet Primary link, then the
  // appearance control at the right; a signed-in viewer's indicator follows it. No footer. Needs a tenant brand and is
  // ignored with recipientEntry. Never derived from the pathname; unset = unchanged.
  joinEntry?: boolean;
  // Set explicitly by the generic public landing only: a public page in the standard chrome (Keyboard help kept) whose
  // main region is not an application page, so its last section keeps its band (globals.css, data-app-main). Never
  // derived from the pathname; unset = unchanged.
  publicBands?: boolean;
  children: ReactNode;
};

// The quiet Primary link: screen-reader only until focused (never display:none or aria-hidden, so a keyboard user
// still reaches and sees it).
const QUIET_LINK = "sr-only focus:not-sr-only";

// The footer attribution's reference face and size (12px body sans).
const FOOTER_TEXT = "font-sans text-xs leading-normal";

// The recipient entry bar: one compact row (62px on a phone; 72px from sm up), wordmark first. It wraps only without
// JavaScript, where the utilities stay an ordinary in-flow row under the wordmark on a phone. From sm up the brand-only
// bar is 80px with the wordmark 64px from the left edge (no container cap).
const ENTRY_BAR = "flex min-h-[72px] flex-wrap items-center gap-x-3 gap-y-2 py-3 max-sm:min-h-[62px] max-sm:py-2";
const RECIPIENT_BAR = "sm:min-h-0 sm:max-w-none sm:px-16 sm:pt-[50px] sm:pb-0.5";

// The /join bar's brand column: it takes the row's free width and may shrink, so a long label or a logo wraps inside it
// while the appearance control keeps its place at the right of the same row.
const ENTRY_BRAND_COLUMN = "flex min-w-0 flex-1 items-center";

// The shell's solid 2px focus outline on its links (the kit's links draw no focus indicator of their own).
const FOCUS_OUTLINE = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

// The generic application frame: skip link, ruled header with configured identity, primary
// navigation, appearance choice, keyboard help, the Account link, main content and footer. No domain
// or tenant surface. G017: with brand (a tenant host), the header shows the brand mark and the current-Organization
// indicator, and the footer the platform attribution. Without brand the frame is unchanged. No areas navigation follows
// the header. Entry frames (brand.entry) draw no header rule and pack their phone rows tighter.
// G069 (Plan r1 S13): the header is the app's own composition on the kit's Container, Button and typography (the kit's
// SiteHeader is a sticky marketing bar with a logo URL and default links). It is not sticky, so it never covers
// focused content.
// OS002 (Plan r1 S6, F4): the default product mark sits before the identity text only where that text is the configured
// product name: the generic frame (the shared auth host's sign-in page among others) and a frame whose label and logo
// are both null (a tenant without saved branding, and the public entry frame PLATFORM_ENTRY of the platform root and
// www.<domain>). A tenant frame with a label or a logo renders exactly as before. The host gate serves the mark file on
// the root, www and auth hosts (lib/host.ts productAssetAllows). The mark shows only while its file exists
// (lib/product-mark.ts); deleting it returns every frame to text only. The img sits inside the identity paragraph, so
// that paragraph (and its text) stays the container's direct child.
function markFor(brand: ShellBrand | undefined): string | null {
  const productIdentity = brand === undefined || (brand.label === null && brand.logo === null);
  return productIdentity ? productMark() : null;
}

export function AppShell({ productName, platformBaseDomain, nav, brand, quietPrimary, entryChrome, recipientEntry, joinEntry, publicBands, children }: AppShellProps) {
  const name = brand?.label ?? productName;
  const mark = markFor(brand);
  // The opt-in recipient bar needs a tenant brand (the depicted frames are tenant-host pages).
  const recipient = recipientEntry === true && brand !== undefined;
  const joinBar = joinEntry === true && brand !== undefined && !recipient;
  // Both opt-in entry bars draw no footer.
  const footerless = recipient || joinBar;
  const quiet = quietPrimary === true;
  return (
    <div className="flex min-h-screen flex-col">
      <TextLink
        href="#main"
        className={`fixed top-0 left-0 z-50 -translate-y-full bg-background px-[var(--vx-gutter)] pt-3 focus:translate-y-0 ${FOCUS_OUTLINE}`}
      >
        Skip to main content
      </TextLink>
      {joinBar ? (
        // The /join bar: one row with a hairline on a phone only; no menu button and no header Sign in.
        <header data-slot="site-header" data-entry-variant="mock" className="relative bg-background max-sm:border-b max-sm:border-border">
          <Container className={ENTRY_BAR}>
            <div data-testid="entry-brand-column" className={ENTRY_BRAND_COLUMN}>
              <BrandMark name={name} logoVersion={brand.logo?.version ?? null} mark={mark} />
            </div>
            <nav aria-label="Primary" className="flex font-sans text-sm font-medium">
              {nav.map((l) => (
                <a key={l.href} href={l.href} className={`inline-flex min-h-8 items-center text-foreground/80 no-underline transition-colors hover:text-gold ${FOCUS_OUTLINE} ${QUIET_LINK}`}>
                  {l.label}
                </a>
              ))}
            </nav>
            <div data-testid="entry-utilities" data-entry-utilities="join" className="ml-auto flex flex-wrap items-center justify-end gap-4">
              <AppearanceControl />
              {brand.indicator.kind === "anonymous" ? null : <ContextIndicator indicator={brand.indicator} />}
            </div>
          </Container>
        </header>
      ) : recipient ? (
        // The recipient entry bar. One row; hairline on a phone only (the desktop frames draw none).
        <header data-slot="site-header" data-entry-variant="mock" className="relative bg-background max-sm:border-b max-sm:border-border">
          <Container className={`${ENTRY_BAR} ${RECIPIENT_BAR}`}>
            <EntryPhoneMenu
              phoneOnly
              lead={<BrandMark name={name} logoVersion={brand.logo?.version ?? null} mark={mark} />}
              nav={
                <nav aria-label="Primary" className="flex font-sans text-sm font-medium">
                  {nav.map((l) => (
                    <a key={l.href} href={l.href} className={`inline-flex min-h-8 items-center text-foreground/80 no-underline transition-colors hover:text-gold ${FOCUS_OUTLINE} ${QUIET_LINK}`}>
                      {l.label}
                    </a>
                  ))}
                </nav>
              }
            >
              <AppearanceControl />
              {brand.entry === true && brand.indicator.kind === "anonymous" ? null : <ContextIndicator indicator={brand.indicator} />}
            </EntryPhoneMenu>
          </Container>
        </header>
      ) : (
        <header data-slot="site-header" className={`relative bg-background ${brand?.entry === true ? "" : "border-b border-border"}`}>
          <Container className={`flex min-h-[72px] flex-wrap items-center justify-between ${entryChrome === true ? "gap-x-4 sm:gap-x-10" : "gap-x-10"} ${brand?.entry === true ? "gap-y-2 py-2 sm:py-3" : "gap-y-4 py-3"}`}>
            {brand === undefined ? (
              <p className="max-w-full min-w-0 font-heading text-lg font-semibold tracking-[1.2px] uppercase [overflow-wrap:anywhere]">
                {mark === null ? null : <ProductMarkImage src={mark} />}
                {productName}
              </p>
            ) : (
              <BrandMark name={name} logoVersion={brand.logo?.version ?? null} mark={mark} />
            )}
            <nav aria-label="Primary" className="flex flex-wrap gap-x-8 gap-y-2 font-sans text-sm font-medium">
              {nav.map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  className={`inline-flex min-h-8 items-center text-foreground/80 no-underline transition-colors hover:text-gold ${FOCUS_OUTLINE}${quiet ? ` ${QUIET_LINK}` : ""}`}
                >
                  {l.label}
                </a>
              ))}
            </nav>
            {/* entryChrome: no Keyboard help on the entry and onboarding pages; on a phone the appearance control ends the
                top row at the right (auto margin, DOM and Tab order unchanged). */}
            <div className={`flex flex-wrap items-center gap-4${entryChrome === true ? " max-sm:ml-auto" : ""}`}>
              <AppearanceControl />
              {entryChrome === true ? null : <ShellHelpDialog />}
              {brand === undefined ? (
                <ButtonLink href="/account" size="sm">Account</ButtonLink>
              ) : (
                brand.entry === true && brand.indicator.kind === "anonymous" ? null : <ContextIndicator indicator={brand.indicator} />
              )}
            </div>
          </Container>
        </header>
      )}
      {/* An inner application page (not an entry or onboarding frame) marks its main region, so its last root page
          section draws no trailing rule (globals.css, data-app-main); entry and public pages keep their bands. */}
      <main id="main" tabIndex={-1} data-app-main={entryChrome === true || quiet || footerless || publicBands === true ? undefined : ""} className="flex-1 outline-none">
        {children}
      </main>
      {/* The recipient and /join entry frames draw no footer, so the attribution is not rendered there only. */}
      {footerless ? null : (
        <footer className="border-t border-border">
          {/* The footer line in the reference body sans at 12px, not the kit's condensed meta face; muted-foreground colour
              unchanged. */}
          <Container className="py-6">
            {brand === undefined ? (
              <Text variant="meta" className={FOOTER_TEXT}>{platformBaseDomain}</Text>
            ) : (
              <Text variant="meta" data-testid="platform-attribution" className={`${FOOTER_TEXT} [overflow-wrap:anywhere]`}>
                {`${productName} · ${platformBaseDomain}`}
              </Text>
            )}
          </Container>
        </footer>
      )}
    </div>
  );
}
