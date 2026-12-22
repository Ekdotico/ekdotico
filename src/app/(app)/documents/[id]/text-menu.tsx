// A tool of the formatting toolbar that opens a panel (the /4 adoption, `useTextMenus` and `TEXT_MENUS` of
// `chrome.tsx` in ui-exploration). The button and the panel are the pattern of `@ekdotico/domico`, "A panel inside the
// row": the package keeps the row's arrow keys off what the panel holds (`data-toolbar-panel`), and what it leaves to
// the application is written here once, for every menu: one open at a time, a press outside closes it, Escape closes
// it, and the panel stands above the row where there is room under the top bar and under it otherwise.
'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import type { Editor } from '@tiptap/react';
import { Tooltip, ToggleButton } from '@ekdotico/domico/components';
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

/**
 * A menu of the row: its name, the words of its button, what the button shows of the selection, and what its panel
 * holds. Both are components, so that each reads the selection for itself.
 */
export type TextMenuEntry = {
  name: string;
  label: string;
  Face: (props: { editor: Editor }) => ReactNode;
  Panel: (props: { editor: Editor }) => ReactNode;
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
      const gap = parseFloat(getComputedStyle(row).marginBlockEnd) || 0;
      const at = row.getBoundingClientRect();
      // What lies over the panel above the row: the top bar, and the page's working row, which stays under it once the
      // page is scrolled to it (SCROLL_THRESHOLD counts it there) but before that stands where it is in the page, over
      // whatever is drawn across it, a swatch of the panel among them.
      const working = document.querySelector<HTMLElement>('[data-working-row]');
      const workingEnd =
        working && getComputedStyle(working).position === 'sticky'
          ? working.getBoundingClientRect().bottom
          : 0;
      const roomAbove = at.top - Math.max(0, SCROLL_THRESHOLD.top, workingEnd);
      if (row.dataset.below !== undefined) {
        // The row stands under the selection, and the panel under it unless the window's foot (and the status line)
        // cuts it off there and the room above the row holds it: then it covers the selection and is whole.
        const roomBelow = window.innerHeight - SCROLL_THRESHOLD.bottom - at.bottom;
        const need = panel.offsetHeight + gap;
        return setSide(roomBelow >= need || roomAbove < need ? 'below' : 'above');
      }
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
  // The panel's end edge is the button's. Where that puts an edge of the panel past the row's, it is moved along the
  // row by what it overhangs, and a panel wider than the row has its start edge on the row's.
  const [shift, setShift] = useState(0);
  const shifted = useRef(0);
  useLayoutEffect(() => {
    const box = panel.current;
    const row = box?.closest('[role="toolbar"]');
    if (!open || !box || !row) return;
    const put = (by: number) => {
      shifted.current = by;
      setShift(by);
    };
    const rect = box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const rtl = getComputedStyle(box).direction === 'rtl';
    // Where it stands with no shift.
    const left = rect.left - shifted.current;
    const right = rect.right - shifted.current;
    let by = 0;
    if (rect.width >= rowRect.width) by = rtl ? rowRect.right - right : rowRect.left - left;
    else if (left < rowRect.left) by = rowRect.left - left;
    else if (right > rowRect.right) by = rowRect.right - right;
    put(by);
    // Under the row near the window's foot, the panel would stand under the status line: the page is brought to it,
    // as far as the bars' room (`keepClearOfBars`) allows.
    box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open, side]);
  return (
    <div className={styles.holder}>
      <Tooltip content={label}>
        <ToggleButton
          pressed={null}
          chevron
          label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onOpenChange(!open)}
        >
          <span className={styles.face} aria-hidden="true">
            {face}
          </span>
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
          style={
            {
              ...(shift ? { translate: `${shift}px 0` } : null),
              // The room the status line takes at the window's foot, which the page is given beyond the panel (the
              // stylesheet), so that it can be scrolled clear of the line where it stands under the row.
              '--clear-below': `${SCROLL_THRESHOLD.bottom}px`,
            } as CSSProperties
          }
          className={styles.panel}
          // A press on the panel leaves the selection in the text, as a press on a tool of the row does. A field
          // that takes typing is left alone, since it needs the focus; a radio or a box does not, and takes its
          // click all the same.
          onMouseDown={(event) => {
            const typed = 'input:not([type="radio"], [type="checkbox"], [type="button"]), select, textarea';
            if (!(event.target as HTMLElement).closest(typed)) event.preventDefault();
          }}
          // A press on the label of a radio is passed on to the radio here. Chromium does not pass it on itself
          // while a range of text is selected elsewhere in the page, as the writer's is while the panel is open,
          // and the choice would be lost.
          onClick={(event) => {
            const target = event.target as HTMLElement;
            const input = target.closest('label')?.querySelector<HTMLInputElement>('input[type="radio"]');
            if (!input || target === input) return;
            event.preventDefault();
            input.click();
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
