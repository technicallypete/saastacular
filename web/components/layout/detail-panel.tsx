"use client";

import { MessageSquare, XIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type TransitionEvent,
} from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { PANEL_DESKTOP_QUERY, PANEL_TAB_LABELS, PANEL_TABS, panelAttributes, panelOpenerActive, resolvePanelTab, rovingTabIndex, sampleBadge, visiblePanelTabs, wrapFocusIndex, type PanelTab, type PanelTriggers } from "./layout-state";
import { useOptionalPanel, usePanel } from "./panel-context";
import { SheetHandle } from "./sheet-handle";

// The page's one detail panel. It is ONE app-owned element at one position in the tree, never the kit Sheet and never a
// portal (the Sheet portals and unmounts its content, which would lose staged edits). Its content mounts once under the
// provider's scopeKey and stays mounted while closed and across the breakpoint, so authorized staged field values and
// the body's scroll survive close, reopen and resize; nothing is committed or stored by any layout action.
//
// One app-owned tablist (Details, Links,
// Activity, Discussion; a tab the host did not supply is not rendered). Every supplied tabpanel stays mounted (the
// unselected ones `hidden`), so staged values survive tab switches, and the body's scroll is retained per tab. The
// selected tab is client state of the provider, reset with the open state on a subject change.
//
// - closed (any width): `hidden` and `inert`: not focusable, not in the accessibility tree, still mounted;
// - desktop open: a nonmodal complementary pane beside main; Escape with focus inside it closes it (D-B4 = a: no
//   outside-click dismissal, the page stays usable);
// - phone open: the same element as a modal dialog sheet; every other region is inert, focus is contained,
//   Escape/Close/Back/scrim dismiss;
// - an open nested kit popup owned by the panel takes Escape/Back first;
// - closing returns focus to the trigger that opened the panel (or the toggle, or main).
//
// The panel carries content only from its host: no discussion transport, AI, invite, composer, count or approval
// command of its own.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const FOCUS_OUTLINE = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring focus-visible:outline-solid";

// The desktop pane's open/close motion. It reveals from its right edge with a fade (a clip,
// not a translate, so the moving pane never widens the page's scrollable area). Opening transitions from the starting
// style as the pane leaves `hidden`; closing keeps the pane drawn but already inert while it clips out, then sets
// `hidden` at the transition end (a timer backs a missed transitionend). Reduced motion: no transition and no closing
// phase, so the pane is hidden at once. The phone sheet keeps its own presentation (handle and swipe).
const PANEL_MOTION_MS = 200;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const ASIDE_MOTION =
  "transition-[clip-path,opacity] duration-200 ease-out motion-reduce:transition-none [clip-path:inset(0)] starting:[clip-path:inset(0_0_0_100%)] starting:opacity-0";
const ASIDE_CLOSING = "[clip-path:inset(0_0_0_100%)] opacity-0 ease-in";
// An opted-in (sheetHandle) phone sheet's entry and exit. It slides up from the bottom as it leaves
// `hidden` and, on close, stays drawn (already inert) while it slides down, then is hidden at the transition end, the
// same closing phase as the pane. The CSS `translate` property is the one the shared handle's drag writes inline, so a
// drag composes with it and a swiped-off sheet stays off-screen until hidden. Reduced motion: no travel, hidden at once.
const SHEET_MOTION = "transition-[translate] duration-200 ease-out motion-reduce:transition-none starting:translate-y-full";
const SHEET_CLOSING = "translate-y-full ease-in";

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0);
}

// The innermost open nested layer this panel owns, resolved from ARIA linkage instead of focus: an expanded trigger inside
// the panel (or inside an owned layer, for nesting) whose aria-controls names a popup portaled outside it. A layer opened
// a moment ago may not hold focus yet (a Back right after it opened). Content that no owned trigger controls, hidden or
// inert content, disclosures whose controlled region is inside the panel, and the panel's own toggle are never returned.
function deepestOwnedLayer(panel: HTMLElement, panelId: string): HTMLElement | null {
  let layer: HTMLElement | null = null;
  let scope: HTMLElement = panel;
  const seen = new Set<HTMLElement>([panel]);
  for (;;) {
    let next: HTMLElement | null = null;
    for (const trigger of Array.from(scope.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-controls]'))) {
      const id = trigger.getAttribute("aria-controls");
      const popup = id === null || id === "" || id === panelId ? null : document.getElementById(id);
      if (popup === null || seen.has(popup) || !popup.isConnected || panel.contains(popup) || scope.contains(popup)) continue;
      if (popup.closest("[inert], [hidden], [aria-hidden='true']") !== null) continue;
      next = popup;
      break;
    }
    if (next === null) return layer;
    seen.add(next);
    layer = next;
    scope = next;
  }
}

function usable(el: HTMLElement | null): el is HTMLElement {
  return el !== null && el.isConnected && el.closest("[inert]") === null && el.getClientRects().length > 0;
}

function returnFocus(...candidates: (HTMLElement | null)[]) {
  const target = candidates.find(usable);
  if (target !== undefined) {
    target.focus();
    return;
  }
  document.getElementById("main")?.focus();
}

type DetailPanelProps = {
  // The panel's accessible name and visible title.
  title: string;
  // The viewed subject line under the title; presentation only.
  subtitle?: ReactNode;
  // Content per tab; an undefined tab is not rendered.
  tabs?: Readonly<Partial<Record<PanelTab, ReactNode>>>;
  // Single-content mounts (fixture hosts): rendered as the Details tab when `tabs.details` is not supplied.
  children?: ReactNode;
  className?: string;
  // Opts the phone sheet into the shared top handle (which replaces the header Close below 1024px) and its slide
  // entry/exit. Default false: the previous sheet, with the visible header Close at every width and no sheet motion,
  // so hosts that do not opt in keep their current behaviour.
  sheetHandle?: boolean;
};

type Retained = { scopeKey: string; tops: Partial<Record<PanelTab, number>> };

export function DetailPanel({ title, subtitle, tabs: suppliedTabs, children, className, sheetHandle = false }: DetailPanelProps) {
  const tabs: Readonly<Partial<Record<PanelTab, ReactNode>>> = { ...suppliedTabs, details: suppliedTabs?.details ?? children };
  const { scopeKey, open, presentation, hydrated, panelId, titleId, toggleRef, openerRef, innerLayerRef, tab, selectTab, closePanel, setVisibleTabs } = usePanel();
  // The closing phase of the desktop pane (see ASIDE_MOTION), derived at render from the open transition.
  // An opted-in (sheetHandle) phone sheet has the same closing phase (SHEET_MOTION); otherwise the sheet
  // has none and is hidden at once, as before.
  const [motion, setMotion] = useState<{ open: boolean; closing: boolean }>({ open, closing: false });
  if (motion.open !== open) setMotion({ open, closing: !open && (sheetHandle || presentation === "aside") && !reducedMotion() });
  const closing = motion.closing && !open;
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scroll = useRef<Retained>({ scopeKey, tops: {} });
  const wasOpen = useRef(false);
  const lastScope = useRef(scopeKey);
  // The last focused element of a nested layer: a portaled kit popup rendered by the panel's content. React focus events
  // bubble through portals to the panel, while the DOM does not contain the popup.
  const layerFocus = useRef<HTMLElement | null>(null);
  const attrs = panelAttributes(open, presentation);
  const sheet = presentation === "sheet";
  const visible = visiblePanelTabs({
    details: tabs.details !== undefined,
    links: tabs.links !== undefined,
    activity: tabs.activity !== undefined,
    discussion: tabs.discussion !== undefined,
  });
  const selected = resolvePanelTab(tab, visible);
  const tabId = (t: PanelTab) => `${panelId}-tab-${t}`;
  const tabPanelId = (t: PanelTab) => `${panelId}-tabpanel-${t}`;
  const visibleKey = visible.join(" ");

  // The openers resolve their active state against the tabs this panel renders.
  useLayoutEffect(() => {
    setVisibleTabs(visibleKey === "" ? [] : (visibleKey.split(" ") as PanelTab[]));
  }, [visibleKey, setVisibleTabs]);

  // A closing phase whose transitionend never arrives (an interrupted or unsupported transition) still ends hidden.
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => setMotion((m) => (m.closing ? { ...m, closing: false } : m)), PANEL_MOTION_MS + 150);
    return () => window.clearTimeout(timer);
  }, [closing]);

  const onTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !closing) return;
    setMotion((m) => (m.closing ? { ...m, closing: false } : m));
  };

  // Dismisses an open nested layer (focus is in it) with the layer's own Escape handling; true when one was open.
  useEffect(() => {
    innerLayerRef.current = () => {
      const panel = panelRef.current;
      if (panel === null) return false;
      let layer = layerFocus.current;
      if (layer === null || !layer.isConnected || panel.contains(layer) || document.activeElement !== layer) {
        // Focus has not (yet) entered an open nested layer, for example Back right after it opened while its trigger
        // still holds focus: the innermost layer this panel owns is still the surface Back and Escape dismiss first.
        layer = deepestOwnedLayer(panel, panelId);
        if (layer === null) return false;
      }
      layer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      return true;
    };
    return () => {
      innerLayerRef.current = null;
    };
  }, [innerLayerRef, panelId]);

  // A hidden element loses its scroll offset; restore the retained one for the selected tab whenever the body becomes
  // visible again, changes presentation or shows another tab.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!open || body === null || selected === undefined) return;
    if (scroll.current.scopeKey === scopeKey) body.scrollTop = scroll.current.tops[selected] ?? 0;
  }, [open, presentation, scopeKey, selected]);

  // Opening by request moves focus into the panel; closing returns it to the opener when it was in the panel.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) return;
    if (open && !wasOpen.current) panel.focus({ preventScroll: true });
    if (!open && wasOpen.current) {
      // A nested layer never outlives its panel.
      innerLayerRef.current?.();
      const active = document.activeElement;
      if (active === null || active === document.body || panel.contains(active)) returnFocus(openerRef.current, toggleRef.current);
    }
    wasOpen.current = open;
  }, [open, toggleRef, openerRef, innerLayerRef]);

  // A changed account, Workspace or subject removes the old content; focus that was inside it goes to the opener/main.
  useEffect(() => {
    if (lastScope.current === scopeKey) return;
    lastScope.current = scopeKey;
    scroll.current = { scopeKey, tops: {} };
    const active = document.activeElement;
    if (active === null || active === document.body) returnFocus(openerRef.current, toggleRef.current);
  }, [scopeKey, toggleRef, openerRef]);

  // Phone modal: every region outside the panel's ancestor chain becomes inert while the sheet is open (restored after).
  useEffect(() => {
    const panel = panelRef.current;
    if (!attrs.modal || panel === null) return;
    // Entering the modal (a resize with the pane open) while a nested layer is open: its portal is a body-level sibling
    // the walk below makes inert, which would leave it visible but unreachable. Dismiss it first, with the same inner
    // dismissal Escape/Back/Close use.
    innerLayerRef.current?.();
    const changed: Element[] = [];
    for (let node: Element = panel; node !== document.body && node.parentElement !== null; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (sibling === node || sibling.hasAttribute("inert") || sibling.hasAttribute("data-panel-scrim") || sibling.tagName === "SCRIPT") continue;
        sibling.setAttribute("inert", "");
        changed.push(sibling);
      }
    }
    // Entering the modal by a resize while focus was in the page (now inert): focus moves into the sheet.
    const active = document.activeElement;
    if (active === null || !panel.contains(active)) panel.focus({ preventScroll: true });
    return () => {
      for (const el of changed) el.removeAttribute("inert");
    };
  }, [attrs.modal, innerLayerRef]);

  const onFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    layerFocus.current = panelRef.current?.contains(target) ? null : target;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open || event.defaultPrevented) return;
    // A key pressed inside a nested layer (a portal, outside the panel's DOM) belongs to that layer first.
    if (panelRef.current === null || !panelRef.current.contains(event.target as Node)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      // An open nested layer the panel owns (focus still on its trigger) is dismissed first; the panel stays open.
      if (innerLayerRef.current?.() === true) return;
      closePanel();
      return;
    }
    if (!attrs.modal || event.key !== "Tab") return;
    const items = focusables(panelRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const target = wrapFocusIndex(index, items.length, event.shiftKey);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    if (target === null) return;
    event.preventDefault();
    items[target].focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = selected === undefined ? -1 : visible.indexOf(selected);
    const next = rovingTabIndex(current, visible.length, event.key);
    if (next === null) return;
    event.preventDefault();
    selectTab(visible[next]);
    document.getElementById(tabId(visible[next]))?.focus();
  };

  const onScroll = () => {
    const body = bodyRef.current;
    if (!open || body === null || selected === undefined || body.getClientRects().length === 0) return;
    // Between a breakpoint crossing and the presentation update the body has a transitional width; a scroll event
    // then (clamping, reflow) is not the reader's position and is not retained.
    if (window.matchMedia(PANEL_DESKTOP_QUERY).matches !== (presentation === "aside")) return;
    scroll.current = { scopeKey, tops: { ...scroll.current.tops, [selected]: body.scrollTop } };
  };

  return (
    <>
      {/* Draft 3.1 scrim: the page dimmed toward the dark page fill (not a light/foreground wash). */}
      {attrs.modal ? <div data-panel-scrim="" aria-hidden="true" className="fixed inset-0 z-40 bg-background/60" onClick={closePanel} /> : null}
      <div
        ref={panelRef}
        id={panelId}
        role={attrs.role}
        aria-modal={attrs.modal ? true : undefined}
        aria-labelledby={titleId}
        // Inert from the start of the closing phase, hidden at its end.
        hidden={attrs.hidden && !closing}
        inert={attrs.inert}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onFocusCapture={onFocusCapture}
        onTransitionEnd={onTransitionEnd}
        data-testid="detail-panel"
        data-panel-state={open ? "open" : "closed"}
        data-panel-motion={closing ? "closing" : undefined}
        data-panel-presentation={presentation}
        data-panel-hydrated={hydrated ? "true" : "false"}
        data-panel-tab={selected}
        className={cn(
          // Draft 3.1 S-Panel: a 400px pane on the panel surface (bg-panel) with a hairline left rule. S-Panel-Phone /
          // S-Discussion-Phone: a 22px-radius sheet on the card surface with a hairline top/side edge; its top differs
          // per state at 390x844 (Details/Links/Activity 200px, Discussion 160px), scaled down on short viewports.
          // The top corners take the shared sheet radius token (--radius-sheet, app/globals.css).
          "flex flex-col text-card-foreground outline-none",
          // The sheet spans the view from its left and right edges (no translate centring: the handle's drag
          // writes the element's inline `translate`). The opted-in sheet (sheetHandle) is 640px at most, centred by
          // inset-x-0 with mx-auto; any other host's sheet keeps the full width.
          sheet
            ? cn(
                "fixed inset-x-0 bottom-0 z-50 mx-auto rounded-t-[var(--radius-sheet)] border border-b-0 border-foreground/[0.12] bg-card shadow-lg",
                selected === "discussion" ? "top-[min(160px,19dvh)]" : "top-[min(200px,24dvh)]",
                sheetHandle && "max-w-[640px]",
                sheetHandle && SHEET_MOTION,
                sheetHandle && closing && SHEET_CLOSING,
              )
            : cn("sticky top-0 h-screen w-[min(400px,40vw)] shrink-0 border-l border-border bg-panel", ASIDE_MOTION, closing && ASIDE_CLOSING),
          className,
        )}
      >
        {/* Below 1024px the sheet's top drag handle is its named Close (tap,
            keyboard and assistive technology; a completed drag down dismisses, a short or cancelled one returns). Every
            activation takes the Close button's own path (closePanel: the history entry, then focus back to the opener, the
            toggle or main), and the sheet is the element that travels. From 1024px it is not rendered (lg:hidden). Only an
            opted-in host (sheetHandle) draws it; any other host keeps its header Close at every width. */}
        {sheetHandle ? (
          <SheetHandle label={`Close ${title}`} open={open} onDismiss={closePanel} sheetRef={panelRef} className="mt-1" testId="detail-panel-handle" />
        ) : null}
        {/* Draft 3.1: 18px padding; title row (15px/700, X at the right), 10px, then the segmented tabs, 12px. With the
            handle, below 1024px the handle above takes the top padding. */}
        <div className={sheetHandle ? "flex shrink-0 flex-col gap-2.5 px-[18px] pt-1 pb-3 lg:pt-[18px]" : "flex shrink-0 flex-col gap-2.5 px-[18px] pt-[18px] pb-3"}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="m-0 font-sans text-[15px] leading-[1.5] font-bold [overflow-wrap:anywhere]">
                {title}
              </h2>
              {subtitle === undefined ? null : <p className="m-0 mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</p>}
            </div>
            {/* The visible header Close; with the handle (sheetHandle), below 1024px the handle replaces it (no separate
                Close), and without it the Close stays at every width. */}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              data-testid="detail-panel-close"
              onClick={closePanel}
              className={cn("-my-1.5 -mr-1.5 size-8 shrink-0 rounded-full text-foreground", sheetHandle && "max-lg:hidden")}
            >
              <XIcon aria-hidden="true" className="size-[18px]" />
            </Button>
          </div>
          {visible.length === 0 ? null : (
            <div
              role="tablist"
              aria-label={`${title} sections`}
              aria-orientation="horizontal"
              data-testid="detail-panel-tabs"
              onKeyDown={onTabKeyDown}
              className="inline-flex max-w-full items-center self-start overflow-x-auto rounded-[20px] border border-foreground/[0.14] p-[3px]"
            >
              {visible.map((t) => {
                const isSelected = t === selected;
                return (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    id={tabId(t)}
                    aria-selected={isSelected}
                    aria-controls={tabPanelId(t)}
                    tabIndex={isSelected ? 0 : -1}
                    data-testid={`detail-panel-tab-${t}`}
                    onClick={() => selectTab(t)}
                    className={cn(
                      // Draft 3.1 .seg span: 5px 12px, radius 16, 13px; the selected tab is a filled pill (500). The fill is
                      // a foreground tint so it stays visible on any saved palette's card/panel surface.
                      "h-[29.5px] shrink-0 cursor-pointer rounded-2xl px-3 font-sans text-[13px] leading-none whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none",
                      FOCUS_OUTLINE,
                      isSelected ? "bg-foreground/[0.09] font-medium text-foreground" : "font-normal text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {PANEL_TAB_LABELS[t]}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {/* overflow-anchor: none keeps the retained scroll offset through the reflow of a resize; browser scroll
            anchoring would otherwise shift it as the content rewraps (and record the shifted value).
            The scrolling body is itself a named, focusable region, so keyboard users can reach and scroll
            content with no focusable control of its own (a static preview). It inherits the panel's hidden/inert
            exclusion while closed and is one stop in the phone sheet's contained Tab cycle. */}
        <div
          ref={bodyRef}
          onScroll={onScroll}
          role="region"
          aria-labelledby={titleId}
          tabIndex={0}
          data-testid="detail-panel-body"
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-[18px] pb-[18px] text-sm [overflow-anchor:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
          )}
        >
          <div key={scopeKey} data-panel-scope="">
            {PANEL_TABS.map((t) =>
              tabs[t] === undefined ? null : (
                <div key={t} role="tabpanel" id={tabPanelId(t)} aria-labelledby={tabId(t)} hidden={t !== selected} data-testid={`detail-panel-tabpanel-${t}`}>
                  {tabs[t]}
                </div>
              ),
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// Optional shared tab-content primitives for hosts. PanelFacts is the
// label/value row grid (labels muted, 14px, 6px row and 16px column gaps); PanelNote is the muted 12px note under it.
// Values are the host's; an honest empty state is the host's value text, never a fabricated fact.
export function PanelFacts({ rows, className }: { rows: readonly Readonly<{ label: string; value: ReactNode }>[]; className?: string }) {
  return (
    <dl data-testid="detail-panel-facts" className={cn("m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm leading-[1.5]", className)}>
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PanelNote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("m-0 mt-3 text-xs leading-[1.5] text-muted-foreground", className)}>{children}</p>;
}

// The Links tab around the host's already-read links. `shown` is the rendered list (null when there is
// nothing to list); `failed` says one of the host's existing reads feeding it failed, disclosed instead of silently
// showing a shorter list (no retry, no new request).
export function PanelLinksState({ shown, failed, empty }: { shown: ReactNode | null; failed: boolean; empty: string }) {
  return (
    <div className="grid min-w-0 gap-3" data-testid="panel-links-state">
      {shown ?? (failed ? null : <PanelNote className="mt-0">{empty}</PanelNote>)}
      {failed ? (
        <p className="m-0 text-xs text-muted-foreground" data-testid="panel-links-failed">
          {shown === null ? "These links couldn't be loaded." : "Some links couldn't be loaded."}
        </p>
      ) : null}
    </div>
  );
}

// The honest Activity state for a host whose activity history is not available in the panel yet.
export function PanelActivityUnavailable({ kindLabel }: { kindLabel: string }) {
  return (
    <p className="m-0 text-sm text-muted-foreground" data-testid="detail-panel-activity-unavailable">
      {`Activity for this ${kindLabel} isn't available yet.`}
    </p>
  );
}

type DetailPanelToggleProps =Omit<ComponentProps<typeof Button>, "onClick" | "aria-expanded" | "aria-controls" | "ref"> & {
  children: ReactNode;
  // The tab this trigger opens (the Discussion trigger passes "discussion"); without it the trigger opens the
  // last-used tab.
  tab?: PanelTab;
};

// The named opener: reports its state (aria-expanded) and the panel it controls, and receives focus when the panel it
// opened closes. Without a PanelProvider (a page rendered in the legacy frame, which has no panel) it renders nothing.
//
// aria-expanded and the click behaviour are unchanged. The highlight is the
// app-owned `data-panel-opener` state from panelOpenerActive (open, on this opener's own resolved tab); the kit's
// expanded fill (outline/ghost `aria-expanded:bg-muted`) is neutralized back to the variant's resting fill, so an opener
// whose panel is open on another tab does not look selected.
const OPENER_ACTIVE = "bg-muted text-foreground dark:bg-muted dark:hover:bg-muted";
const OPENER_IDLE: Readonly<Partial<Record<NonNullable<ComponentProps<typeof Button>["variant"]>, string>>> = {
  outline: "aria-expanded:bg-background dark:aria-expanded:bg-transparent aria-expanded:hover:bg-muted dark:aria-expanded:hover:bg-input/30",
  ghost: "aria-expanded:bg-transparent aria-expanded:hover:bg-muted dark:aria-expanded:hover:bg-muted/50",
};

export function DetailPanelToggle({ children, tab, variant = "outline", className, ...props }: DetailPanelToggleProps) {
  const panel = useOptionalPanel();
  if (panel === null) return null;
  const { open, panelId, toggleRef, togglePanel } = panel;
  const expanded = tab === undefined ? open : open && panel.tab === tab;
  const active = panelOpenerActive(open, tab, panel.tab, panel.visibleTabs);
  // A link-look opener has no fill of its own; its active state is its current-page underline instead.
  const look = variant === "link" ? (active ? "underline" : undefined) : active ? OPENER_ACTIVE : OPENER_IDLE[variant ?? "outline"];
  return (
    <Button
      ref={tab === undefined ? toggleRef : undefined}
      variant={variant}
      data-testid="detail-panel-toggle"
      aria-expanded={expanded}
      aria-controls={panelId}
      data-panel-opener={active ? "active" : "idle"}
      onClick={(event: MouseEvent<HTMLButtonElement>) => togglePanel(tab, event.currentTarget)}
      {...props}
      className={cn(className, look)}
    >
      {children}
    </Button>
  );
}

// The host header's two triggers of the ONE panel/sheet: the panel trigger (last-used tab) and, when given,
// the Discussion trigger (opens the Discussion tab of the same panel). D-B5: the Discussion trigger shows the labelled
// SAMPLE count badge only when the host supplies `sampleCount` (desktop and phone); never a live count, no default.
export function DetailPanelTriggers({
  triggers,
  size = "sm",
  className,
  variant,
  toggleClassName,
  withPanelToggle = true,
}: {
  triggers: PanelTriggers;
  size?: ComponentProps<typeof Button>["size"];
  className?: string;
  // An optional look for both triggers (the link style); default outline.
  variant?: ComponentProps<typeof Button>["variant"];
  toggleClassName?: string;
  // False when the host places the panel trigger elsewhere itself
  // (one DetailPanelToggle per page); this group then holds the Discussion trigger only. Default true: both, as before.
  withPanelToggle?: boolean;
}) {
  const badge = sampleBadge(triggers.discussion?.sampleCount);
  // An undefined variant must not override DetailPanelToggle's own outline default (its props spread last).
  const look = variant === undefined ? { className: toggleClassName } : { variant, className: toggleClassName };
  return (
    <div className={cn("flex items-center gap-2", className)} data-testid="detail-panel-triggers">
      {withPanelToggle ? (
        <DetailPanelToggle size={size} {...look}>
          {triggers.panel.label}
        </DetailPanelToggle>
      ) : null}
      {triggers.discussion === undefined ? null : (
        <DetailPanelToggle size={size} {...look} tab="discussion" data-testid="detail-panel-discussion-toggle">
          {/* The shared opener draws the discussion icon with its visible label at its right; the label is
              its own element so it is placed (and measured) apart from the sample badge. */}
          <MessageSquare aria-hidden="true" data-panel-opener-icon="" />
          <span>{triggers.discussion.label}</span>
          {badge === null ? null : (
            <span
              data-testid="detail-panel-discussion-sample-count"
              data-sample-count=""
              className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-muted px-1.5 font-sans text-[11px] leading-none font-semibold text-foreground tabular-nums"
            >
              {badge}
              <span className="sr-only"> sample</span>
            </span>
          )}
        </DetailPanelToggle>
      )}
    </div>
  );
}
