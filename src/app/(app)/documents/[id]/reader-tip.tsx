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
const writes = ({ key, metaKey, ctrlKey }: KeyboardEvent) =>
  metaKey || ctrlKey
    ? key === 'v' || key === 'x'
    : (key.length === 1 && key !== ' ') || key === 'Enter' || key === 'Backspace' || key === 'Delete';

export function ReaderTip({ editor, role }: { editor: Editor; role: DocumentRole }) {
  const [at, setAt] = useState<At | null>(null);
  const tip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const listening = new AbortController();
    const { signal } = listening;
    const hide = () => setAt(null);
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
            setAt({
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
        // The text has the focus, or nothing has and the selection is in the text.
        const here =
          event.target === editor.view.dom ||
          (event.target === document.body && inText(getSelection()?.anchorNode ?? null));
        if (!here || !writes(event)) return;
        // By the editor's own place in the text, which it keeps while it cannot be edited.
        const caret = editor.view.coordsAtPos(editor.state.selection.head);
        setAt({ x: caret.left, top: caret.top, bottom: caret.bottom });
      },
      { capture: true, signal },
    );
    window.addEventListener('scroll', hide, { capture: true, passive: true, signal });
    return () => listening.abort();
  }, [editor]);

  // Above the line where there is room, and else under it; inside the window; and gone after a while.
  useLayoutEffect(() => {
    const box = tip.current;
    if (!at || !box) return;
    const { width, height } = box.getBoundingClientRect();
    const view = document.documentElement;
    const above = at.top - GAP - height;
    const top = above >= MARGIN ? above : at.bottom + GAP;
    box.style.left = `${Math.max(MARGIN, Math.min(at.x - width / 2, view.clientWidth - width - MARGIN))}px`;
    box.style.top = `${Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN))}px`;
    const timer = setTimeout(() => setAt(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [at]);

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
