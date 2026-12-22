// A tool of the formatting toolbar that opens a panel (the /4 adoption, `useTextMenus` and `TEXT_MENUS` of
// `chrome.tsx` in ui-exploration). The button and the panel are the pattern of `@ekdotico/domico`, "A panel inside the
// row": the package keeps the row's arrow keys off what the panel holds (`data-toolbar-panel`), and what it leaves to
// the application is written here once, for every menu: one open at a time, a press outside closes it, Escape closes
// it, and the panel stands above the row where there is room under the top bar and under it otherwise.
'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Tooltip, ToggleButton } from '@ekdotico/domico/components';
import { ChevronDownIcon } from '@ekdotico/domico/icons';
import { toolbarSide } from '../../../../lib/editor/toolbar-side.ts';
import { SCROLL_THRESHOLD } from './status-room.ts';
import { afterChange, afterEscape, afterPress, type OpenMenu } from './text-menu-state.ts';
import styles from './text-menu.module.css';

/** What `TextMenu` takes of the state that `useTextMenus` keeps, for one menu. */
export type TextMenuState = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the panel stands against the row. */
  side: 'above' | 'below';
};

const panelId = (name: string) => `text-menu-${name}`;

/**
 * The state of every menu in the row `holder` is, one open at a time. Call it in a component that stands inside the
 * row, so that the state goes with the row when it is taken away. It returns what `TextMenu` needs for a name.
 *
 * The panel stands above the row unless the row is itself under the selection (the row carries `data-below`, which
 * ./selection-toolbar.tsx sets), or the top bar would cover it.
 */
export function useTextMenus(holder: RefObject<HTMLElement | null>): (name: string) => TextMenuState {
  const [open, setOpen] = useState<OpenMenu>(null);
  const [side, setSide] = useState<'above' | 'below'>('below');

  // The panel is drawn under the button first and measured there, then moved before it is painted.
  useLayoutEffect(() => {
    const row = holder.current;
    const panel = row?.querySelector<HTMLElement>('[data-toolbar-panel]');
    if (!open || !row || !panel) return;
    const put = () => {
      if (row.dataset.below !== undefined) return setSide('below');
      const gap = parseFloat(getComputedStyle(row).marginBlockEnd) || 0;
      const roomAbove = row.getBoundingClientRect().top - Math.max(0, SCROLL_THRESHOLD.top);
      setSide(toolbarSide(roomAbove, panel.offsetHeight, gap));
    };
    put();
  }, [open, holder]);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) =>
      setOpen((now) => afterPress(now, !!holder.current?.contains(event.target as globalThis.Node)));
    // Caught first, so that it closes this and not what is behind it (a dialog, a tooltip, the row's own Escape).
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const inPanel = !!holder.current
        ?.querySelector('[data-toolbar-panel]')
        ?.contains(document.activeElement);
      const after = afterEscape(open, inPanel);
      setOpen(after.open);
      if (after.focusButton)
        holder.current?.querySelector<HTMLElement>(`[aria-controls="${panelId(open)}"]`)?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, holder]);

  return (name) => ({
    open: open === name,
    onOpenChange: (next) => setOpen((now) => afterChange(now, name, next)),
    side,
  });
}

/**
 * The button of a menu: its face (a picture or a letter, drawn by the caller) and a small chevron, named `label`, and
 * while it is open the panel, which holds `children`. The button is no toggle (`pressed={null}`): it says it opens a
 * dialog and whether it is open, and the controls in the panel say what is chosen.
 */
export function TextMenu({
  name,
  label,
  face,
  open,
  onOpenChange,
  side,
  children,
}: TextMenuState & {
  /** What the menu is called in the page: its id and the key of its button. */
  name: string;
  /** The button's name, the tooltip's words and the panel's name. */
  label: string;
  /** What the button shows of the value the selection holds. Hidden from a screen reader: the label names the button. */
  face: ReactNode;
  children: ReactNode;
}) {
  const id = panelId(name);
  const panel = useRef<HTMLDivElement>(null);
  // The panel's end edge is the button's. A menu near the row's start would put its panel past the row's start edge,
  // so there it opens towards the row's middle instead.
  const [align, setAlign] = useState<'start' | 'end'>('end');
  useLayoutEffect(() => {
    const box = panel.current;
    const row = box?.closest('[role="toolbar"]');
    if (!open || !box || !row) return;
    const rect = box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const rtl = getComputedStyle(box).direction === 'rtl';
    setAlign(
      rtl ? (rect.right > rowRect.right ? 'start' : 'end') : rect.left < rowRect.left ? 'start' : 'end',
    );
  }, [open, side]);
  return (
    <div className={styles.holder}>
      <Tooltip content={label}>
        <ToggleButton
          pressed={null}
          label={label}
          className={styles.tool}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onOpenChange(!open)}
        >
          <span className={styles.face} aria-hidden="true">
            {face}
          </span>
          <ChevronDownIcon size={10} />
        </ToggleButton>
      </Tooltip>
      {open ? (
        <div
          id={id}
          role="dialog"
          aria-label={label}
          data-toolbar-panel=""
          ref={panel}
          data-side={side}
          data-align={align}
          className={styles.panel}
          // A press on the panel leaves the selection in the text, as a press on a tool of the row does.
          onMouseDown={(event) => {
            if (!(event.target as HTMLElement).closest('input, select, textarea')) event.preventDefault();
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
