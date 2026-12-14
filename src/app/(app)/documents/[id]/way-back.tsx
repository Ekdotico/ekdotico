// The way back (register D662; FR-ED-05): after a footnote marker, its sidenote or a link of a contents list is
// followed, a notice offers to return the person to where they were. The place left is kept in memory alone.
// Cmd or Ctrl with Z stays undo.
//
// The box is the design package's `FormFault` with its `Button`; the package has no notice that goes by itself,
// so the going is here:
// - followed by the pointer, it stands for eight seconds, and for as long as the pointer or the focus is on it;
// - followed by the keyboard or a screen reader, it stands until it is used, put away with Escape, or replaced
//   by the next jump (WCAG 2.2.1).
// The keyboard reaches it by Alt+F10, the key to the controls (./editor.tsx), where no toolbar and no block's
// controls answer it: Tab from the text goes to the first marker (S20-12), and in a paragraph writes a tab.
'use client';

import { TextSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { Button, FormFault } from '@ekdotico/domico/components';
import pageStyles from '../../../pages.module.css';
import styles from './editor.module.css';
import { FOLLOWING, type Following } from './footnotes.ts';
import { Heard } from './heard.tsx';
import { SCROLL_THRESHOLD } from './status-room.ts';

// For the owner's approval (register D665).
const WAY_BACK = 'Go back to previous position';
const WAY_BACK_KEY = 'Alt+F10 moves to Go back.';
const GO_BACK = 'Go back';

const SHOWN_MS = 8000;

/** A selection by the shared document's own positions, which what others write does not move. */
interface Kept {
  anchor: Y.RelativePosition | null;
  head: Y.RelativePosition | null;
}

/** The place left, as it was before the jump. */
interface Left extends Following, Kept {
  /** Which jump of this page it is, so that the words are said again at the next. */
  turn: number;
  scrollY: number;
  /** How far down the window the link followed stood. */
  linkTop: number | null;
  /** The link followed had the focus. */
  onLink: boolean;
}

const bindingOf = (editor: Editor) =>
  (ySyncPluginKey.getState(editor.state) as { binding: ProsemirrorBinding | null } | undefined)?.binding;

function keptNow(editor: Editor): Kept {
  const binding = bindingOf(editor);
  const named = (position: number) =>
    binding
      ? (absolutePositionToRelativePosition(position, binding.type, binding.mapping) as Y.RelativePosition)
      : null;
  const { anchor, head } = editor.state.selection;
  return { anchor: named(anchor), head: named(head) };
}

/** The focus back to the text. A document that cannot be edited takes none itself, so the link left has it. */
function focusText(editor: Editor, left: Left) {
  editor.view.focus();
  if (!editor.isEditable) left.link()?.focus({ preventScroll: true });
}

/** The selection, the focus and the scroll, as they were. */
function goBack(editor: Editor, left: Left) {
  const binding = bindingOf(editor);
  const at = (position: Y.RelativePosition | null) =>
    binding && position
      ? relativePositionToAbsolutePosition(binding.doc, binding.type, position, binding.mapping)
      : null;
  const anchor = at(left.anchor);
  const head = at(left.head);
  if (anchor !== null && head !== null) {
    const { doc, tr } = editor.state;
    editor.view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head))));
  }
  focusText(editor, left);
  const link = left.link();
  if (left.onLink) link?.focus({ preventScroll: true });
  // By the link, so that what another has written above does not move the reader; by the page's own place where
  // the link is gone.
  if (link && left.linkTop !== null) {
    window.scrollBy({ top: link.getBoundingClientRect().top - left.linkTop, behavior: 'instant' });
  } else window.scrollTo({ top: left.scrollY, behavior: 'instant' });
}

/**
 * Where the notice stands: over the status line, and no higher than the room between it and the top bar
 * (./status-room.ts). Where it would lie on the line of the cursor or on the place gone to (the foot of the
 * document, in a narrow window), it stands under the top bar instead (WCAG 2.4.11). It changes sides only when
 * it covers something where it is, so that it does not hop as the page is scrolled.
 */
function keepClear(editor: Editor, element: HTMLElement, target: Following['target']) {
  let above = false;
  let frame = 0;
  const put = (up: boolean) => {
    const { top, bottom } = SCROLL_THRESHOLD;
    element.style.insetBlockStart = up ? `${top}px` : 'auto';
    element.style.insetBlockEnd = up ? 'auto' : `${bottom}px`;
    element.style.maxBlockSize = `calc(100dvh - ${top + bottom}px - 2 * var(--sp-4))`;
    element.toggleAttribute('data-above', up);
  };
  /** What the box lies on: the cursor's line before all else, then how much of the place gone to. */
  const covers = () => {
    const own = element.getBoundingClientRect();
    const on = (other: { top: number; bottom: number; left: number; right: number }) =>
      other.right >= own.left && other.left <= own.right
        ? Math.max(0, Math.min(own.bottom, other.bottom) - Math.max(own.top, other.top))
        : 0;
    const to = target()?.getBoundingClientRect();
    const line = editor.isEditable ? editor.view.coordsAtPos(editor.state.selection.head) : null;
    return (line && on(line) > 0 ? 1e6 : 0) + (to ? on(to) : 0);
  };
  const place = () => {
    frame = 0;
    if (editor.isDestroyed) return;
    put(above);
    const here = covers();
    if (here === 0) return;
    put(!above);
    if (covers() < here) above = !above;
    else put(above);
  };
  const later = () => {
    frame ||= requestAnimationFrame(place);
  };
  place();
  window.addEventListener('resize', later);
  window.addEventListener('scroll', later, { passive: true });
  editor.on('transaction', later);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', later);
    window.removeEventListener('scroll', later);
    editor.off('transaction', later);
  };
}

export function WayBack({ editor }: { editor: Editor }) {
  const [left, setLeft] = useState<Left | null>(null);
  const [held, setHeld] = useState({ pointer: false, focus: false });
  const box = useRef<HTMLDivElement>(null);
  const turns = useRef(0);
  /** What had the focus before the notice took it: where Escape returns it. */
  const cameFrom = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const text = editor.view.dom;
    // The press on a link of the text moves the cursor to the link: the selection is kept as it stood before,
    // and the press is left alone. A press elsewhere forgets it.
    let pressed: (Kept & { link: Element }) | null = null;
    const press = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      pressed = link && text.contains(link) ? { link, ...keptNow(editor) } : null;
    };
    const follow = (event: Event) => {
      const following = (event as CustomEvent<Following>).detail;
      const link = following.link();
      const { anchor, head } =
        !following.keyboard && pressed?.link === link && pressed ? pressed : keptNow(editor);
      pressed = null;
      turns.current += 1;
      setHeld({ pointer: false, focus: false });
      setLeft({
        ...following,
        anchor,
        head,
        turn: turns.current,
        scrollY: window.scrollY,
        linkTop: link?.getBoundingClientRect().top ?? null,
        onLink: link !== null && document.activeElement === link,
      });
    };
    // Alt+F10 from the text, where the editor's own answer (the toolbar, a block's controls) did not take it:
    // a listener of its own, since a document that cannot be edited runs no key of the editor's.
    const key = (event: KeyboardEvent) => {
      if (!event.altKey || event.key !== 'F10' || event.defaultPrevented) return;
      const button = box.current?.querySelector('button');
      if (!button) return;
      event.preventDefault();
      button.focus({ preventScroll: true });
    };
    window.addEventListener('mousedown', press, true);
    text.addEventListener(FOLLOWING, follow);
    text.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', press, true);
      text.removeEventListener(FOLLOWING, follow);
      text.removeEventListener('keydown', key);
    };
  }, [editor]);

  const stays = left?.keyboard || held.pointer || held.focus;
  useEffect(() => {
    if (!left || stays) return;
    const timer = setTimeout(() => setLeft(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [left, stays]);

  useLayoutEffect(() => {
    if (!left || !box.current) return;
    return keepClear(editor, box.current, left.target);
  }, [editor, left]);

  return (
    <>
      <Heard kind="way-back" words={left ? `${WAY_BACK}. ${WAY_BACK_KEY}` : ''} again={String(left?.turn)} />
      {left ? (
        <div
          ref={box}
          className={styles.wayBack}
          data-way-back=""
          onPointerEnter={() => setHeld((was) => ({ ...was, pointer: true }))}
          onPointerLeave={() => setHeld((was) => ({ ...was, pointer: false }))}
          onFocus={(event) => {
            const from = event.relatedTarget as HTMLElement | null;
            if (!event.currentTarget.contains(from)) cameFrom.current = from;
            setHeld((was) => ({ ...was, focus: true }));
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setHeld((was) => ({ ...was, focus: false }));
            }
          }}
          onKeyDown={(event) => {
            // Back to where the focus was, and the notice away.
            if (event.key !== 'Escape') return;
            event.preventDefault();
            const from = cameFrom.current;
            // A reader's entry or heading takes the focus again; the text itself takes it with its selection.
            if (from && from !== editor.view.dom && editor.view.dom.contains(from)) {
              from.focus({ preventScroll: true });
            }
            if (document.activeElement !== from) focusText(editor, left);
            setLeft(null);
          }}
        >
          <FormFault tone="neutral" announce="off" autoFocus={false}>
            <div className={styles.wayBackRow}>
              <div>
                <p>{WAY_BACK}</p>
                <p className={`${pageStyles.meta} ${styles.wayBackKey}`}>{WAY_BACK_KEY}</p>
              </div>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  goBack(editor, left);
                  setLeft(null);
                }}
              >
                {GO_BACK}
              </Button>
            </div>
          </FormFault>
        </div>
      ) : null}
    </>
  );
}
