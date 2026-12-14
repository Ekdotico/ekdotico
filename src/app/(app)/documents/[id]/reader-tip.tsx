'use client';

// The tip of a reader (/4's "read-only tip"; the owner's decision of 3 December
// 2026): a person whose role cannot edit, who presses in the text or presses a
// key that would write or delete, is told so where they did it. The line above
// the text stays (./reader-line.ts). Drawn here because the design package's
// `Tooltip` opens on a control's hover or focus and cannot stand at a point.
import type { Editor } from '@tiptap/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DocumentRole } from '../../../../lib/documents/permissions.ts';
import styles from './editor.module.css';
import { readerTip } from './reader-line.ts';
import { SCROLL_THRESHOLD } from './status-room.ts';

const SHOWN_MS = 3200;
/** The least distance from the window's edge, and from the line: the design package's tooltip's own. */
const MARGIN = 8;
const GAP = 6;
/** How far a pointer may move and the press still be a press. */
const SLOP = 4;
/** What a press or a key in the text belongs to, where it is one of these. */
const CONTROL = 'a, button, input, select, textarea, label';

/** Where the tip stands: along `x`, clear of the line from `top` to `bottom`. In the window's pixels. */
type At = { x: number; top: number; bottom: number };

/** A key that would write or delete. Not Space, which a reader presses to scroll on. */
const writes = ({ key, metaKey, ctrlKey }: KeyboardEvent) => {
  if (key === 'Enter' || key === 'Backspace' || key === 'Delete') return true;
  // With Cmd or Ctrl only paste and cut write. In either case: Shift and Caps Lock give the capital.
  if (metaKey || ctrlKey) return ['v', 'x'].includes(key.toLowerCase());
  return key.length === 1 && key !== ' ';
};

export function ReaderTip({ editor, role }: { editor: Editor; role: DocumentRole }) {
  const [at, setAt] = useState<At | null>(null);
  const tip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const listening = new AbortController();
    const { signal } = listening;
    const hide = () => setAt(null);
    /** Where the page stood when the tip was last put on it. */
    let stood = 0;
    const show = (next: At) => {
      stood = window.scrollY;
      setAt(next);
    };
    /** The text, or a place in it: not a control that stands in it. */
    const inText = (node: EventTarget | null) =>
      !editor.isDestroyed &&
      node instanceof Node &&
      editor.view.dom.contains(node) &&
      !(node instanceof Element ? node : node.parentElement)?.closest(CONTROL);

    document.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0 || !inText(event.target)) return hide();
        // A press that starts a selection is reading, to copy: the tip waits for the release.
        const released = new AbortController();
        const either = { signal: AbortSignal.any([signal, released.signal]) };
        window.addEventListener(
          'pointerup',
          (up) => {
            released.abort();
            const moved = Math.hypot(up.clientX - event.clientX, up.clientY - event.clientY) >= SLOP;
            if (moved || getSelection()?.toString()) return hide();
            const found = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
            const line = found ? editor.view.coordsAtPos(found.pos) : null;
            show({
              x: event.clientX,
              top: line?.top ?? event.clientY,
              bottom: line?.bottom ?? event.clientY,
            });
          },
          either,
        );
        // The browser took the press to scroll with.
        window.addEventListener('pointercancel', () => released.abort(), either);
      },
      { capture: true, signal },
    );
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') return hide();
        // The text has the focus, or nothing has and the selection is in the text.
        const here =
          event.target === editor.view.dom ||
          (event.target === document.body && inText(getSelection()?.anchorNode ?? null));
        if (!here || !writes(event)) return;
        // By the editor's own place in the text, which it keeps while it cannot be edited.
        const caret = editor.view.coordsAtPos(editor.state.selection.head);
        show({ x: caret.left, top: caret.top, bottom: caret.bottom });
      },
      { capture: true, signal },
    );
    // The page's own scroll; an element's does not reach the window. Only where the page has moved since the
    // tip was put on it: the event of an earlier scroll, such as the one that brings the focused text into view,
    // arrives a frame later, after the key.
    window.addEventListener(
      'scroll',
      () => {
        if (Math.abs(window.scrollY - stood) >= SLOP) hide();
      },
      { passive: true, signal },
    );
    return () => listening.abort();
  }, [editor]);

  // Above the line where there is room, and else under it; inside what can be seen of the page, under the top
  // bar (and the title row where it is stuck) and over the status line; and gone after a while.
  useLayoutEffect(() => {
    const box = tip.current;
    if (!at || !box) return;
    const { width, height } = box.getBoundingClientRect();
    const view = document.documentElement;
    const clearTop = SCROLL_THRESHOLD.top;
    const clearBottom = window.innerHeight - SCROLL_THRESHOLD.bottom;
    // With the cursor's line out of sight, the tip stands at the nearer edge, on the text's column.
    const unseen = at.bottom < clearTop || at.top > clearBottom;
    const column = editor.view.dom.getBoundingClientRect();
    const x = unseen ? column.left + column.width / 2 : at.x;
    const above = at.top - GAP - height;
    const top = above >= clearTop + MARGIN ? above : at.bottom + GAP;
    box.style.left = `${Math.max(MARGIN, Math.min(x - width / 2, view.clientWidth - width - MARGIN))}px`;
    box.style.top = `${Math.max(clearTop + MARGIN, Math.min(top, clearBottom - height - MARGIN))}px`;
    const timer = setTimeout(() => setAt(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [at, editor]);

  return (
    // One region, in the page throughout, that holds the words that are seen. A press while the tip stands
    // moves it and changes no word, so nothing is said again.
    <div role="status" data-reader-tip="">
      {at ? (
        <div ref={tip} className={styles.tip}>
          {readerTip(role)}
        </div>
      ) : null}
    </div>
  );
}
