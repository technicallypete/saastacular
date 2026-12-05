"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { PANEL_DESKTOP_QUERY, type PanelPresentation, type PanelTab } from "./layout-state";

// The client state of the one detail panel of a page. Open state is
// client UI state only (no storage, cookie or account preference) and starts closed. It belongs to one scopeKey
// (account | Workspace | exact subject, computed by the host on the server): when the key changes the stored state is
// reset to closed (so returning to an earlier key never resurrects it), and the panel renders its content under that
// key, so a changed account, Workspace or subject discards staged values and scroll. One matchMedia subscription drives
// the presentation of the same mounted element at every width.

type PanelState = Readonly<{
  scopeKey: string;
  open: boolean;
  presentation: PanelPresentation;
  hydrated: boolean;
  panelId: string;
  titleId: string;
  toggleRef: RefObject<HTMLButtonElement | null>;
  // The trigger that last opened the panel (panel or Discussion trigger); focus returns to it on close.
  openerRef: RefObject<HTMLElement | null>;
  // Set by the mounted DetailPanel: dismisses an open nested layer (a kit popup inside the panel) and reports whether
  // one was open, so Back closes the innermost layer first.
  innerLayerRef: RefObject<(() => boolean) | null>;
  // The requested tab (last selected or last requested by a trigger); undefined until one is chosen. The panel
  // resolves it against the tabs it renders. Reset with the open state on a scope change.
  tab: PanelTab | undefined;
  // The tabs the mounted DetailPanel renders (empty until it mounts), so each opener can resolve its own
  // tab and the selected one with the same rule as the panel (layout-state.ts panelOpenerActive).
  visibleTabs: readonly PanelTab[];
  setVisibleTabs: (tabs: readonly PanelTab[]) => void;
  selectTab: (tab: PanelTab) => void;
  // Opens the panel, on `tab` when given (otherwise the last-used tab).
  openPanel: (tab?: PanelTab, opener?: HTMLElement | null) => void;
  closePanel: () => void;
  // Without a tab: closes when open, otherwise opens on the last-used tab. With a tab: closes when open on that tab,
  // otherwise opens (or switches the open panel) to it.
  togglePanel: (tab?: PanelTab, opener?: HTMLElement | null) => void;
}>;

const PanelContext = createContext<PanelState | null>(null);

// The panel of this page, or null where the page renders without one (the legacy frame mounts no PanelProvider).
export function useOptionalPanel(): PanelState | null {
  return useContext(PanelContext);
}

export function usePanel(): PanelState {
  const value = useContext(PanelContext);
  if (value === null) throw new Error("usePanel: no PanelProvider");
  return value;
}

function subscribeDesktop(onChange: () => void): () => void {
  const query = window.matchMedia(PANEL_DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const presentationSnapshot = (): PanelPresentation => (window.matchMedia(PANEL_DESKTOP_QUERY).matches ? "aside" : "sheet");
// The server cannot know the width; the panel is closed (hidden) on first paint either way.
const serverPresentation = (): PanelPresentation => "aside";
const noSubscribe = () => () => {};

export function PanelProvider({ scopeKey, children }: { scopeKey: string; children: ReactNode }) {
  const [state, setState] = useState<{ scopeKey: string; open: boolean; tab: PanelTab | undefined }>({ scopeKey, open: false, tab: undefined });
  // A new scope replaces the stored state outright (render-time reset, no stale open state or tab kept for a later
  // return).
  if (state.scopeKey !== scopeKey) setState({ scopeKey, open: false, tab: undefined });
  const open = state.scopeKey === scopeKey && state.open;
  const tab = state.scopeKey === scopeKey ? state.tab : undefined;
  const presentation = useSyncExternalStore(subscribeDesktop, presentationSnapshot, serverPresentation);
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const innerLayerRef = useRef<(() => boolean) | null>(null);
  const openRef = useRef(open);
  // Stored by its joined key so an unchanged list from a re-render keeps the same value (no update loop).
  const [visibleKey, setVisibleKey] = useState("");
  const visibleTabs = useMemo(() => (visibleKey === "" ? [] : (visibleKey.split(" ") as PanelTab[])), [visibleKey]);
  const setVisibleTabs = useCallback((tabs: readonly PanelTab[]) => setVisibleKey(tabs.join(" ")), []);
  // Phone Back: opening the sheet adds one same-URL history entry; Back (popstate) closes the panel, and any other close
  // consumes that entry. The entry carries the router's own state unchanged, so no navigation happens.
  const historyEntry = useRef(false);

  const setOpen = useCallback((next: boolean) => setState((prev) => ({ scopeKey, open: next, tab: prev.scopeKey === scopeKey ? prev.tab : undefined })), [scopeKey]);
  const selectTab = useCallback((next: PanelTab) => setState((prev) => ({ scopeKey, open: prev.scopeKey === scopeKey && prev.open, tab: next })), [scopeKey]);
  const openPanel = useCallback(
    (next?: PanelTab, opener?: HTMLElement | null) => {
      if (opener !== undefined) openerRef.current = opener;
      setState((prev) => ({ scopeKey, open: true, tab: next ?? (prev.scopeKey === scopeKey ? prev.tab : undefined) }));
    },
    [scopeKey],
  );
  const closePanel = useCallback(() => {
    if (historyEntry.current) {
      historyEntry.current = false;
      window.history.back();
    }
    setOpen(false);
  }, [setOpen]);
  const togglePanel = useCallback(
    (next?: PanelTab, opener?: HTMLElement | null) => {
      if (open && (next === undefined || next === tab)) {
        if (opener !== undefined) openerRef.current = opener;
        closePanel();
        return;
      }
      openPanel(next, opener);
    },
    [open, tab, closePanel, openPanel],
  );

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const sheetOpen = open && presentation === "sheet";
  useEffect(() => {
    if (!sheetOpen || historyEntry.current) return;
    historyEntry.current = true;
    window.history.pushState(window.history.state, "", window.location.href);
  }, [sheetOpen]);

  useEffect(() => {
    const onPopState = () => {
      if (!historyEntry.current) return;
      if (!openRef.current) {
        historyEntry.current = false;
        return;
      }
      // An open nested layer consumes Back: it is dismissed and the panel keeps its entry for the next Back.
      if (innerLayerRef.current?.() === true) {
        window.history.pushState(window.history.state, "", window.location.href);
        return;
      }
      historyEntry.current = false;
      setOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [setOpen]);

  // A new subject is a new page: its entry, if any, no longer belongs to an open panel.
  useEffect(() => {
    historyEntry.current = false;
  }, [scopeKey]);

  const value = useMemo<PanelState>(
    () => ({
      scopeKey,
      open,
      presentation,
      hydrated,
      panelId: `${id}-panel`,
      titleId: `${id}-panel-title`,
      toggleRef,
      openerRef,
      innerLayerRef,
      tab,
      visibleTabs,
      setVisibleTabs,
      selectTab,
      openPanel,
      closePanel,
      togglePanel,
    }),
    [scopeKey, open, presentation, hydrated, id, tab, visibleTabs, setVisibleTabs, selectTab, openPanel, closePanel, togglePanel],
  );
  return <PanelContext.Provider value={value}>{children}</PanelContext.Provider>;
}
