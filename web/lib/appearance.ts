// User appearance preference: Dark (the default when no valid preference is stored), Light or System. It is a browser
// display preference only, never in a cookie, an account or an Organization, and it carries no authorization
// meaning. G069 (Plan r1 S5): the theme provider (components/layout/theme-provider.tsx) keeps it under
// APPEARANCE_STORAGE_KEY and resolves it to the light or dark class on <html>; every valid stored choice is kept, and
// System follows the OS preference live. OS005 (Plan r5 §3.1): the option order is Dark, Light, System and an unset
// preference resolves to Dark; the storage key and the stored values are unchanged, so no stored preference migrates.
// These constants are the vocabulary of the appearance control and the browser specs.
export const APPEARANCE_MODES = ["dark", "light", "system"] as const;
export type AppearanceMode = (typeof APPEARANCE_MODES)[number];

export const APPEARANCE_STORAGE_KEY = "appearance-mode";
export const DEFAULT_APPEARANCE: AppearanceMode = "dark";

export function parseAppearanceMode(value: unknown): AppearanceMode {
  return value === "light" || value === "dark" || value === "system" ? value : DEFAULT_APPEARANCE;
}
