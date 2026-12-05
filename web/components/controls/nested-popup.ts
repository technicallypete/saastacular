// The one shared treatment for a popup opened from inside another popup (Plan r5; the Quick Appearance menu and the
// sign-out options popup, both inside the Workspace/profile launcher card). Every kit popup draws
// the same shallow shadow and 5%/10% ring, so a nested layer on the launcher's raised Dark surface read as part of its
// parent. The nested layer takes a deeper shadow and a stronger ring (kit foreground at a higher step in each appearance)
// so it reads as a separate layer above the card. Utilities on kit tokens only: no colour literal, no kit change.
// The nested popup's marker attribute. A parent popover keeps itself open for an Escape while a marked
// nested popup is mounted (keepOpenForNestedEscape), so Escape closes only the nested popup and focus returns to its
// trigger inside the still-open parent.
export const NESTED_POPUP_ATTR = "data-nested-popup";

export function keepOpenForNestedEscape(open: boolean, details: { reason: string; cancel: () => void }) {
  if (!open && details.reason === "escape-key" && document.querySelector(`[${NESTED_POPUP_ATTR}]`) !== null) details.cancel();
}

export const NESTED_POPUP = "shadow-2xl ring-1 ring-foreground/15 dark:ring-foreground/25";
