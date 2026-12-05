"use client";

import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import * as React from "react";

import { NESTED_POPUP } from "@/components/controls/nested-popup";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger } from "@/components/ui/select";
import { APPEARANCE_MODES, DEFAULT_APPEARANCE, parseAppearanceMode, type AppearanceMode } from "@/lib/appearance";

import { useTheme } from "./theme-provider";

const LABELS: Record<AppearanceMode, string> = { light: "Light", dark: "Dark", system: "System" };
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

// The kit's compound Select (owner preview finding, G069 r2: the control's own list, not the browser's). The closed
// trigger, the combobox named "Appearance", shows only the selected preference's symbol: Sun (Light), Moon (Dark) or
// Monitor (System, also while the OS resolves System to Light or Dark), with the kit's chevron. The selected
// preference's label (Dark, Light or System) is the combobox's text value for assistive technology, visually hidden
// (sr-only) so the shipped icon-only trigger is unchanged; data-appearance-value mirrors it for tests. Its popup portals
// into document.body (the kit's select-content, right-aligned under the trigger) and lists the modes with their symbols
// inside the kit's padded group, in the order Dark, Light, System (lib/appearance.ts APPEARANCE_MODES). Enter, Space or
// an arrow key opens it, the arrow keys move, Enter chooses, Escape closes and returns focus. G069 (Plan r1 S5, S6): the
// preference lives in the theme provider. The server cannot know it, so until hydration the symbol follows the palette
// already resolved on <html> (Sun or Moon, by the kit's dark variant) and the value is the default (Dark); after
// hydration both follow the stored preference.
// OS005 (Plan r5 §3.1), presentation only. "menu" is the Workspace launcher's profile row: the closed trigger is the
// bare selected-mode glyph (no field surface, border or chevron; same combobox, name, value, focus ring and keyboard),
// and the kit popup opens above the row with 44px rows, a 20px radius and a gold selected check. Provided only by
// workspace-launcher.tsx around its ProfileMenu; every other consumer (the AppShell utility bar) keeps "default". No new
// storage, read or theme behaviour: the same provider preference and setTheme.
// In Dark both popup variants are the raised muted surface with the foreground ink (one step above the rail's surface,
// like the launcher card; OS005-J: never the brandable secondary action colour), consumer-scoped with no kit change. The kit item's focus fill equals that surface in Dark, so the focused
// option takes 8% foreground over it; the selected option keeps its check. Light is unchanged.
const RAISED_CONTENT = "dark:bg-muted dark:text-foreground";
const RAISED_ITEM = "dark:focus:bg-foreground/[0.08]";
export type AppearanceControlStyle = "default" | "menu";
const AppearanceStyleContext = React.createContext<AppearanceControlStyle>("default");

export function AppearanceControlStyleProvider({ value, children }: { value: AppearanceControlStyle; children: React.ReactNode }) {
  return <AppearanceStyleContext.Provider value={value}>{children}</AppearanceStyleContext.Provider>;
}

const MENU_TRIGGER =
  "w-9 justify-center gap-0 rounded-full border-0 bg-transparent p-0 text-foreground hover:bg-muted data-[size=default]:h-9 dark:bg-transparent dark:hover:bg-foreground/[0.06] [&>svg:last-child]:hidden";
// Phone sub-menu 192px wide with 44px rows; desktop 172px wide with 34px rows. In the launcher the menu is a nested
// popup, so it takes the shared nested-layer depth (NESTED_POPUP).
const MENU_CONTENT = `min-w-48 rounded-[20px] p-1 lg:min-w-[172px] lg:p-0.5 ${RAISED_CONTENT} ${NESTED_POPUP}`;
const MENU_ITEM = `min-h-11 gap-3 rounded-2xl pl-3 text-[15px] lg:min-h-[34px] lg:rounded-xl ${RAISED_ITEM}`;
// The kit's focused-item rule colours every descendant of the focused item (the check included) with the accent's
// foreground, and the selected item is the focused one when the menu opens. The selected theme's check stays gold
// through a plain rule on `data-appearance-item` in app/globals.css, so the attribute below is that hook, not a style.

export function AppearanceControl() {
  const { theme, setTheme } = useTheme();
  const style = React.useContext(AppearanceStyleContext);
  const menu = style === "menu";
  const hydrated = useHydrated();
  const mode = hydrated ? parseAppearanceMode(theme) : DEFAULT_APPEARANCE;
  const size = menu ? "size-5" : "size-4";
  const icon = (option: AppearanceMode) => {
    if (hydrated) return option === mode ? `block ${size}` : "hidden";
    if (option === "light") return `block ${size} dark:hidden`;
    if (option === "dark") return `hidden ${size} dark:block`;
    return "hidden";
  };
  return (
    <span data-appearance-control="" data-appearance-style={menu ? "menu" : undefined} className="inline-flex">
      <Select value={mode} onValueChange={(value) => setTheme(parseAppearanceMode(value))}>
        <SelectTrigger aria-label="Appearance" data-appearance-value={mode} className={menu ? MENU_TRIGGER : undefined}>
          <Sun data-appearance-icon="light" className={icon("light")} />
          <Moon data-appearance-icon="dark" className={icon("dark")} />
          <Monitor data-appearance-icon="system" className={icon("system")} />
          <span data-appearance-label="" className="sr-only">
            {LABELS[mode]}
          </span>
        </SelectTrigger>
        <SelectContent align="end" side={menu ? "top" : undefined} alignItemWithTrigger={false} className={menu ? MENU_CONTENT : RAISED_CONTENT}>
          <SelectGroup>
            {APPEARANCE_MODES.map((option) => {
              const Icon = SYMBOLS[option];
              return (
                <SelectItem key={option} value={option} className={menu ? MENU_ITEM : RAISED_ITEM} data-appearance-item={menu ? "" : undefined}>
                  <Icon />
                  {LABELS[option]}
                </SelectItem>
              );
            })}
          </SelectGroup>
        </SelectContent>
      </Select>
    </span>
  );
}
