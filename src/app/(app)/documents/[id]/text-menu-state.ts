// When the menus of the formatting toolbar open and close (./text-menu.tsx), as plain functions so that each rule can
// be tested without a browser: one menu is open at a time, a press outside the row closes it, and Escape closes it and
// gives the button the focus only when the focus was in the panel.

/** The name of the menu that is open, or none. */
export type OpenMenu = string | null;

/** A menu was asked to open or to close. Opening one closes the other; closing one leaves another that is open. */
export const afterChange = (open: OpenMenu, name: string, next: boolean): OpenMenu =>
  next ? name : open === name ? null : open;

/** A press somewhere: inside the row (a button, a panel) changes nothing; anywhere else closes the menu. */
export const afterPress = (open: OpenMenu, insideRow: boolean): OpenMenu => (insideRow ? open : null);

/**
 * Escape: it closes the menu wherever the focus is. From inside the panel the focus goes back to the menu's button,
 * which would otherwise be dropped to the page; from anywhere else (the text) it stays where it is.
 */
export function afterEscape(open: OpenMenu, focusInPanel: boolean): { open: OpenMenu; focusButton: boolean } {
  return { open: null, focusButton: open !== null && focusInPanel };
}
