"use client";

import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import * as React from "react";

import { BrandPreview } from "@/components/branding/brand-preview";
import { useTheme } from "@/components/layout/theme-provider";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { APPEARANCE_MODES, DEFAULT_APPEARANCE, parseAppearanceMode, type AppearanceMode } from "@/lib/appearance";
import { cn } from "@/lib/utils";

// Plan r5 §3.4 (copied): the Settings Appearance choices. One controlled kit RadioGroup bound to the single theme manager
// (useTheme, the same state the launcher's AppearanceControl reads); one control, two layouts:
// - desktop: three tiles directly in the pane (3 columns, gap 10), each a plain appearance swatch (Light, Dark or a split
//   System), then a 16px icon beside the 500 label and a 12px description; the selected tile has a gold outline;
// - phone: one filled card of rows, each a left icon tile, the label and description, and a gold check on the selected
//   row.
// The kit radio stays the control on both: it covers its whole tile/row (transparent, layout classes only), so a click or
// tap anywhere selects that option (its hit area bounded to its own tile/row), and the tile/row draws the keyboard focus
// outline the covered radio cannot show. Real radios, labels, descriptions and the radiogroup name are unchanged.
// Immediate (no Save); the default until hydrated, then the stored preference, as AppearanceControl. No new storage key,
// no account sync and no tenant-branding write. The kit radio and label render unaltered apart from layout/type (no
// colour or border class). Swatches, icons and the check are decorative (aria-hidden); the swatches are BrandPreview
// surfaces (one appearance's kit palette, whatever the page's appearance), drawn with semantic tokens only, no portal.
// CurrentAppearance is the index's Appearance row value, the same client-known theme (nothing before hydration; no read).

const LABELS: Record<AppearanceMode, string> = { light: "Light", dark: "Dark", system: "System" };
const DESCRIPTIONS: Record<AppearanceMode, string> = {
  light: "Light surfaces with dark text.",
  dark: "Dark surfaces with light text.",
  system: "Matches your device's setting.",
};
const SYMBOLS: Record<AppearanceMode, LucideIcon> = { light: Sun, dark: Moon, system: Monitor };

const subscribeNever = () => () => {};

// False for the server render and the hydration pass, true afterwards (no effect and no state update).
function useHydrated(): boolean {
  return React.useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

// The index's Appearance value: the current theme's icon and label, rendered only after hydration (the server cannot know
// the stored preference). Decorative duplicate of the Appearance section (aria-hidden), so the row link's accessible name
// stays "Appearance".
export function CurrentAppearance({ className }: Readonly<{ className?: string }>) {
  const { theme } = useTheme();
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const mode = parseAppearanceMode(theme);
  const Icon = SYMBOLS[mode];
  return (
    <span
      aria-hidden="true"
      data-appearance-current={mode}
      className={cn("inline-flex shrink-0 items-center gap-1.5 text-[0.9375rem] text-muted-foreground", className)}
    >
      <Icon className="size-4" />
      {LABELS[mode]}
    </span>
  );
}

// A plain surface in one appearance (the mock's solid swatch).
function Miniature({ appearance, label }: Readonly<{ appearance: "light" | "dark"; label: string }>) {
  return <BrandPreview label={label} appearance={appearance} className="h-full min-w-0" />;
}

function Swatch({ mode }: Readonly<{ mode: AppearanceMode }>) {
  return (
    <div
      aria-hidden="true"
      data-appearance-swatch={mode}
      className={`hidden h-16 overflow-hidden rounded-[10px] border border-border lg:grid ${mode === "system" ? "grid-cols-2" : "grid-cols-1"}`}
    >
      {mode === "system" ? (
        <>
          <Miniature appearance="light" label="appearance-system-light" />
          <Miniature appearance="dark" label="appearance-system-dark" />
        </>
      ) : (
        <Miniature appearance={mode} label={`appearance-${mode}`} />
      )}
    </div>
  );
}

// The tile/row draws the covered radio's keyboard focus outline (inside on phone rows, outside on desktop tiles).
// Phone: a 60px row (34px icon tile, padding 8/14), the label regular weight 15px and the description 13px muted.
// Desktop: a tile (radius 16, padding 10, gap 6, a 2px outline, gold when selected) on the page surface.
const ROW =
  "group/appearance relative flex min-w-0 items-center gap-3 px-3.5 py-3 max-lg:min-h-[60px] max-lg:py-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid max-lg:has-[:focus-visible]:-outline-offset-2 lg:flex-col lg:items-stretch lg:gap-1.5 lg:rounded-2xl lg:border-2 lg:border-border lg:bg-background lg:p-2.5 lg:has-[:focus-visible]:outline-offset-2 lg:has-[[data-checked]]:border-gold";
// The kit radio: transparent over its whole tile/row, its hit area bounded to that tile/row (the kit's negative after:
// insets would otherwise reach into the neighbouring options).
const RADIO =
  "absolute inset-0 z-10 m-0 aspect-auto size-auto rounded-none opacity-0 after:inset-x-0 after:inset-y-0";

// The Account page's Appearance card draws the same choice as a compact segmented control (frame .seg: an inline pill
// track with a 1px border and 3px inset; each option 5/12 padding, 13px muted; the selected option filled and 500). One
// kit RadioGroup on the same single theme manager, the radio transparent over its whole segment as above; immediate, no
// new storage key.
const SEGMENT =
  "relative flex min-w-0 items-center justify-center rounded-2xl px-3 py-[5px] text-[0.8125rem] text-muted-foreground has-[[data-checked]]:bg-muted has-[[data-checked]]:font-medium has-[[data-checked]]:text-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid";

export function AppearanceSegment({ labelledBy }: Readonly<{ labelledBy: string }>) {
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();
  const mode = hydrated ? parseAppearanceMode(theme) : DEFAULT_APPEARANCE;
  const idBase = React.useId();
  return (
    <RadioGroup
      aria-labelledby={labelledBy}
      value={mode}
      onValueChange={(value) => setTheme(parseAppearanceMode(value))}
      data-testid="account-appearance"
      data-appearance-value={mode}
      className="inline-flex w-fit max-w-full gap-0 rounded-[20px] border border-border p-[3px]"
    >
      {APPEARANCE_MODES.map((option) => {
        const itemId = `${idBase}-${option}`;
        return (
          <div key={option} data-appearance-option={option} className={SEGMENT}>
            <RadioGroupItem id={itemId} value={option} data-testid={`account-appearance-${option}`} className={RADIO} />
            <Label htmlFor={itemId} className="block text-[0.8125rem] leading-snug font-[inherit] text-inherit">
              {LABELS[option]}
            </Label>
          </div>
        );
      })}
    </RadioGroup>
  );
}

export function AppearanceChoices({ labelledBy }: Readonly<{ labelledBy: string }>) {
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();
  const mode = hydrated ? parseAppearanceMode(theme) : DEFAULT_APPEARANCE;
  const idBase = React.useId();
  return (
    // The phone draws one card (radius 16, the panel surface with the hairline border; a saved tenant palette keeps its
    // card colour) with a 12px note 10px below; desktop puts the tiles and the 12px note 14px apart.
    <div className="flex min-w-0 flex-col gap-2.5 lg:gap-3.5">
      <div
        data-testid="settings-appearance-group"
        className="min-w-0 overflow-hidden rounded-2xl border border-border bg-panel text-card-foreground lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent"
      >
        <RadioGroup
          aria-labelledby={labelledBy}
          value={mode}
          onValueChange={(value) => setTheme(parseAppearanceMode(value))}
          data-testid="settings-appearance"
          data-appearance-value={mode}
          className="gap-0 divide-y divide-border/70 lg:grid-cols-3 lg:gap-2.5 lg:divide-y-0"
        >
          {APPEARANCE_MODES.map((option) => {
            const Icon = SYMBOLS[option];
            const itemId = `${idBase}-${option}`;
            const descriptionId = `${itemId}-description`;
            return (
              <div key={option} data-appearance-option={option} className={ROW}>
                <Swatch mode={option} />
                {/* The mock's rounded muted icon tile (34px, radius 10). A saved tenant palette may set --muted equal to
                    --card, so a 1px border-border edge keeps the tile's shape visible in every palette without changing
                    the tenant's colours. */}
                <span
                  aria-hidden="true"
                  className="flex size-[34px] shrink-0 items-center justify-center rounded-[10px] border border-border bg-muted text-foreground lg:hidden"
                >
                  <Icon className="size-[18px]" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-2 leading-snug">
                    <Icon aria-hidden="true" className="hidden size-4 shrink-0 text-foreground lg:block" />
                    <RadioGroupItem
                      id={itemId}
                      value={option}
                      aria-describedby={descriptionId}
                      data-testid={`settings-appearance-${option}`}
                      className={RADIO}
                    />
                    <Label htmlFor={itemId} className="block min-w-0 text-[0.9375rem] leading-snug font-normal [overflow-wrap:anywhere] lg:font-medium">
                      {LABELS[option]}
                    </Label>
                  </div>
                  <p id={descriptionId} className="m-0 text-[0.8125rem] leading-snug text-muted-foreground lg:text-xs">
                    {DESCRIPTIONS[option]}
                  </p>
                </div>
                <Check
                  aria-hidden="true"
                  className="invisible size-4 shrink-0 text-gold group-has-[[data-checked]]/appearance:visible lg:hidden"
                />
              </div>
            );
          })}
        </RadioGroup>
      </div>
      <p className="m-0 text-xs text-muted-foreground max-lg:px-1">Saved in this browser for this site.</p>
    </div>
  );
}
