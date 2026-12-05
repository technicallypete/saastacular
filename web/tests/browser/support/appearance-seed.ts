import { expect, test, type Page, type TestInfo } from "@playwright/test";

// Relative, not "@/lib/appearance": playwright.config.ts loads this module before any test, so it must resolve without
// the tsconfig path alias.
import { APPEARANCE_STORAGE_KEY } from "../../../lib/appearance";

// OS005 (Codex disposition 1c2bb62b, E9 follow-up): an unset appearance preference resolves to Dark, so a *-light
// project's colorScheme alone no longer renders Light. Each *-light project (playwright.config.ts) seeds the stored
// preference "light" for its own origin through its browser context's storageState: written once when the context is
// created, before the first app paint, and never rewritten per navigation (no init script), so a test that changes the
// preference keeps its change across reloads. Only the default context fixture takes the project's storageState; a
// context a spec creates itself with browser.newContext() starts empty unless the spec passes one.
export type AppearanceStorageState = {
  cookies: never[];
  origins: { origin: string; localStorage: { name: string; value: string }[] }[];
};

// The stored preference "light" for each given origin (a base URL or any URL on it).
export function lightAppearanceState(...urls: (string | undefined)[]): AppearanceStorageState {
  return {
    cookies: [],
    origins: urls.filter((url): url is string => Boolean(url)).map((url) => ({ origin: new URL(url).origin, localStorage: [{ name: APPEARANCE_STORAGE_KEY, value: "light" }] })),
  };
}

// The local opt-out: a test (or describe block) that asserts the unset preference, a saved preference it writes itself,
// switching, blocked storage or a System/OS-following appearance uses test.use({ storageState: UNSEEDED_STATE }) so it
// starts from the state it asserts, whichever project runs it.
// The storageState for a context a spec creates itself with browser.newContext(): the same stored "light" for the given
// origins when this project is a seeded *-light project, otherwise none (a *-dark project keeps the unset Dark default).
export function contextAppearanceState(testInfo: TestInfo, ...urls: (string | undefined)[]): AppearanceStorageState | undefined {
  return testInfo.project.use.storageState ? lightAppearanceState(...urls) : undefined;
}

export const UNSEEDED_STATE: AppearanceStorageState = { cookies: [], origins: [] };

// The shared resolved-theme precondition: before a Light project measures palette, contrast or design tokens, the
// document must actually resolve to that appearance (the class next-themes writes on <html> and the computed
// color-scheme), so a missing seed fails here by name rather than as a palette mismatch.
export async function expectResolvedTheme(page: Page, want: "light" | "dark", where: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const c = document.documentElement.classList;
          const resolved = c.contains("dark") ? "dark" : c.contains("light") ? "light" : null;
          return `${resolved}/${getComputedStyle(document.documentElement).colorScheme}`;
        }),
      { message: `${where}: the resolved theme (class/color-scheme) is ${want} before measuring` },
    )
    .toBe(`${want}/${want}`);
}

// The precondition a project-appearance measuring test states before it measures: a *-light project (seeded Light)
// resolves to Light and a *-dark project (unset preference) to Dark. A test that stored System itself to follow the
// emulated OS (it switches the scheme mid-test) resolves to the emulated OS appearance instead.
export async function expectProjectTheme(page: Page, where: string): Promise<void> {
  const env = await page.evaluate((key) => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(key);
    } catch {
      stored = null;
    }
    return { stored, os: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" };
  }, APPEARANCE_STORAGE_KEY);
  const project = test.info().project.use.colorScheme === "dark" ? "dark" : "light";
  await expectResolvedTheme(page, env.stored === "system" ? (env.os as "light" | "dark") : project, where);
}
