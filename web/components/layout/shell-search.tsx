"use client";

import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { createPortal } from "react-dom";

import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  SEARCH_COPY,
  SEARCH_GROUP_ORDER,
  SEARCH_MAX_QUERY,
  isKeyboardHelpHref,
  matchCandidates,
  searchCandidates,
  searchGroupOf,
  type ShellSearchData,
} from "./shell-search-model";

// OS005 (Plan r5 §3.1): the shell's browser-only "Search this Workspace" filter. It filters, in this browser only, the
// targets the server already authorized for this render (the rail's destinations, its picker Workspaces and the
// server-filtered Settings rows; shell-search-model.ts). The query is component state only: no request, route
// parameter, index, content read, query history or memory of visited places, and the field has no name and sits in no
// form, so nothing is submitted. The visible line states that content search is not available. Label and helper copy
// use the kit Field controls; the empty field's visible cue is the native placeholder, with the real label kept as the
// accessible name. A result is ordinary navigation and the target page reauthorizes.

// Each result is a 70px card row (14px radius, 1px border, 18px inset) with title, detail and chevron, on the opt-in
// panel surface (bg-panel) so tenant appearance overrides still apply.
const RESULT = "flex min-h-[70px] items-center justify-between gap-3 rounded-[14px] border border-border bg-panel px-[18px] py-3 text-sm text-foreground no-underline transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid";

// The desktop rail's search is a 40px full pill (radius 20) with the 16px glyph at 12px; the phone drawer's field is
// the same 40px pill (glyph at 12px, text at 36px). Presentation only.
const FIELD = { rail: "h-10 rounded-full pl-9", drawer: "h-10 rounded-full pl-9" } as const;
const GLYPH = { rail: "left-3", drawer: "left-3" } as const;
// The rail's quiet limitation line sits 8px under the pill: the Field's 4px gap plus 4px here. The drawer keeps its own
// spacing.
const LIMIT_TOP = { rail: "pt-1", drawer: "pt-1" } as const;

// Client-mount detection without an effect: the server/hydration snapshot is false, the client snapshot true.
const subscribeNever = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function ShellSearch({ data, className, inDrawer = false }: { data: ShellSearchData; className?: string; inDrawer?: boolean }) {
  const fit = inDrawer ? "drawer" : "rail";
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const base = React.useId();
  const inputId = `${base}-input`;
  const helpId = `${base}-help`;
  const limitId = `${base}-limit`;
  const listId = `${base}-results`;

  const candidates = React.useMemo(() => searchCandidates(data), [data]);
  const results = React.useMemo(() => matchCandidates(candidates, query), [candidates, query]);
  const active = query.trim().length > 0;

  const links = () => Array.from(listRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-testid=shell-search-result]") ?? []);

  const reset = () => setQuery("");
  // The desktop view is portalled to the document body (client only), so it waits for the mount: false for the server
  // render and the hydration pass, true afterwards (useSyncExternalStore; no setState in an effect).
  const mounted = React.useSyncExternalStore(subscribeNever, clientSnapshot, serverSnapshot);
  const clearToRail = () => {
    reset();
    inputRef.current?.focus();
  };
  const selectedId = data.workspace.kind === "selected" ? data.workspace.id : undefined;

  // The results grouped as drawn, Pages (this Workspace's destinations), Workspaces and Settings, each a card row with a
  // detail line and a chevron. Same filtered, authorized candidates, same links, test ids and keyboard model (arrows
  // move between results, Escape returns to the field). The Settings rows are only those the server listed for this
  // viewer (shell-search-model.ts `settings`).
  // The Keyboard help result's detail is the keyboard hint; the hint's own line is drawn only when that result is not
  // listed (the same test id on either carrier).
  const keyboardRow = results.some((r) => r.section === "setting" && isKeyboardHelpHref(r.href));
  const detailOf = (r: (typeof results)[number]): string =>
    r.section === "setting"
      ? isKeyboardHelpHref(r.href)
        ? SEARCH_COPY.keyboard
        : (r.detail ?? SEARCH_COPY.groups.settings)
      : r.section === "workspace"
        ? r.href === `/groups/${selectedId}` ? SEARCH_COPY.current : SEARCH_COPY.sections.workspace
        : SEARCH_COPY.sections[r.section];
  // Called from the returned JSX (after the key handlers below are defined).
  const renderResults = () =>
    results.length === 0 ? (
      <p data-testid="shell-search-empty" className={cn("m-0 text-[13px] text-muted-foreground", inDrawer ? "px-3" : "mt-7 px-0.5")}>
        {SEARCH_COPY.empty}
      </p>
    ) : (
      <div
        ref={listRef}
        id={listId}
        role="group"
        aria-label={SEARCH_COPY.label}
        className={cn("flex flex-col gap-4", inDrawer ? "mt-1" : "mt-0")}
        onKeyDown={onListKeyDown}
      >
        {!inDrawer ? (
          <p className="m-0 mt-3.5 px-0.5 text-xs/[1.5] text-muted-foreground" data-testid="shell-search-view-help">
            {SEARCH_COPY.viewHelp}
          </p>
        ) : null}
        {SEARCH_GROUP_ORDER.map((g) => {
          const rows = results.filter((r) => searchGroupOf(r.section) === g);
          if (rows.length === 0) return null;
          const headingId = `${base}-group-${g}`;
          return (
            <div key={g} data-search-group={g}>
              <h2 id={headingId} className="m-0 px-0.5 pt-3 pb-3 text-[13px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
                {SEARCH_COPY.groups[g]}
              </h2>
              <ul aria-labelledby={headingId} className="m-0 flex list-none flex-col gap-2 p-0">
                {rows.map((r) => (
                  <li key={r.key}>
                    <Link href={r.href} prefetch={false} data-testid="shell-search-result" data-search-section={r.section} className={RESULT} onClick={reset}>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[15px]">{r.label}</span>
                        <span
                          className="truncate text-xs text-foreground/85"
                          data-testid={r.section === "setting" && isKeyboardHelpHref(r.href) ? "shell-search-keyboard" : undefined}
                        >
                          {detailOf(r)}
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {keyboardRow ? null : (
          <p className="m-0 px-0.5 text-xs text-muted-foreground" data-testid="shell-search-keyboard">
            {SEARCH_COPY.keyboard}
          </p>
        )}
      </div>
    );

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // An input method composition owns its keys: the Enter that confirms a candidate, or an Escape/arrow that cancels or
    // moves within the candidate list, must not navigate, clear or move focus.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      // Never a submission: Enter goes to the best result, or does nothing.
      event.preventDefault();
      const first = results[0];
      if (first !== undefined) {
        reset();
        router.push(first.href);
      }
    } else if (event.key === "Escape" && query.length > 0) {
      event.preventDefault();
      reset();
    } else if (event.key === "ArrowDown" && results.length > 0) {
      event.preventDefault();
      links()[0]?.focus();
    }
  };

  const onListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const all = links();
    const at = all.findIndex((a) => a === document.activeElement);
    if (at < 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      all[Math.min(at + 1, all.length - 1)]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (at === 0) inputRef.current?.focus();
      else all[at - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      inputRef.current?.focus();
    }
  };

  return (
    <div data-testid="shell-search" className={cn("flex flex-col gap-2", className)}>
      {/* The rounded search field with a leading icon. The empty field shows the native placeholder (the app-owned
          placeholder colour in app/globals.css); the real <label> stays as the visually hidden accessible name, so nothing
          is overlaid. The longer help stays the accessible description only, and the honest limitation stays one short
          visible line. */}
      <Field className="gap-1">
        <div className="relative">
          <Search aria-hidden="true" className={cn("pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted-foreground", GLYPH[fit])} />
          <FieldLabel htmlFor={inputId} className="sr-only">
            {SEARCH_COPY.label}
          </FieldLabel>
          <Input
            ref={inputRef}
            id={inputId}
            type="search"
            placeholder={SEARCH_COPY.label}
            data-testid="shell-search-input"
            value={query}
            maxLength={SEARCH_MAX_QUERY}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            aria-describedby={`${helpId} ${limitId}`}
            aria-controls={active ? listId : undefined}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            className={cn("border-transparent bg-muted pr-3.5 text-[15px] shadow-none md:text-[15px]", FIELD[fit], inDrawer && active ? "pr-14" : undefined)}
          />
          {/* The drawn Esc hint at the end of the active phone field. */}
          {inDrawer && active ? <EscHint onClear={clearToRail} /> : null}
        </div>
        {/* The pinned kit Field widens a direct sr-only child (`[&>.sr-only]:w-auto`), so this nowrap help was its full
            text width: invisible, but it widened the drawer's scroll area sideways. max-w-px keeps it the 1px visually
            hidden box; the accessible description is unchanged. */}
        <FieldDescription id={helpId} className="sr-only max-w-px">
          {SEARCH_COPY.help}
        </FieldDescription>
        <FieldDescription id={limitId} data-testid="shell-search-limitation" className={cn("px-3 pb-2 text-xs leading-[1.5]", LIMIT_TOP[fit])}>
          {/* While searching on a phone the line is the view's full helper (it keeps the limitation). */}
          {inDrawer && active ? SEARCH_COPY.viewHelp : SEARCH_COPY.limitation}
        </FieldDescription>
      </Field>
      <p role="status" aria-live="polite" data-testid="shell-search-status" className="sr-only">
        {active ? (results.length === 0 ? SEARCH_COPY.empty : `${results.length} ${results.length === 1 ? "match" : "matches"}`) : ""}
      </p>
      {!active ? null : inDrawer ? (
        renderResults()
      ) : mounted ? (
        createPortal(
          // Desktop: the drawn main-area results view, over the main column beside the rail (the rail stays usable).
          <section
            aria-label={SEARCH_COPY.label}
            data-testid="shell-search-view"
            className={cn("fixed inset-y-0 right-0 z-30 overflow-y-auto bg-background", data.workspace.kind === "none" ? "left-[278px]" : "left-[317px]")}
          >
            <div className="ml-14 max-w-[640px] pt-9 pb-16">
              <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label={SEARCH_COPY.label}
                  data-testid="shell-search-view-input"
                  value={query}
                  maxLength={SEARCH_MAX_QUERY}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  aria-controls={listId}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    // Escape here clears and returns focus to the rail field (this view then closes).
                    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      clearToRail();
                    } else onInputKeyDown(event);
                  }}
                  className="h-11 rounded-full border-transparent bg-muted pr-14 pl-10 text-[15px] shadow-none"
                />
                <EscHint onClear={clearToRail} />
              </div>
              {renderResults()}
            </div>
          </section>,
          document.body,
        )
      ) : null}
    </div>
  );
}

// The drawn "Esc" hint at the end of the field: a real control that clears the search (Escape does the same).
function EscHint({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      aria-label={SEARCH_COPY.clear}
      data-testid="shell-search-clear"
      onClick={onClear}
      className="absolute top-1/2 right-3 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-background/40 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
    >
      Esc
    </button>
  );
}
