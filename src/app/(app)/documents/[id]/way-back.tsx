// The way back (register D662; FR-ED-05): after a footnote marker, its sidenote or a link of a contents list is
// followed, a notice offers to return the person to where they were. The place left is kept in memory alone.
// Cmd or Ctrl with Z stays undo.
//
// The box is the design package's `FormFault` with its `Button`; the package has no notice that goes by itself,
// so the going is here:
// - followed by the pointer, it stands for eight seconds, and for as long as the pointer or the focus is on it;
// - followed by the keyboard or a screen reader, it stands until it is used, put away with Escape, or replaced
//   by the next jump (WCAG 2.2.1), or until the person has clearly left the place they jumped to: a writer's
//   second move or change of their own outside it in a row (a letter typed counts as much as the cursor
//   moved), a reader's focus leaving it (register D662, answer v4a7-notice-leaves).
// The keyboard reaches it by Alt+F10, the key to the controls (./editor.tsx), where no toolbar and no block's
// controls answer it: Tab from the text goes to the first marker (S20-12), and in a paragraph writes a tab.
'use client';

import type { Editor } from '@tiptap/react';
import type { Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, FormFault } from '@ekdotico/domico/components';
import pageStyles from '../../../pages.module.css';
import styles from './editor.module.css';
import { FOLLOWING, type Following } from './footnotes.ts';
import { Heard } from './heard.tsx';
import { placeGoneTo, watchLeaving, type Place } from './place-gone-to.ts';
import { keptNow, putBack, type Kept } from './place-left.ts';
import { SCROLL_THRESHOLD } from './status-room.ts';
import { GO_BACK, PLACE_GONE, WAY_BACK_KEY, youAreAt } from './way-back-words.ts';

const SHOWN_MS = 8000;

/** The place left, as it was before the jump. */
interface Left extends Following, Kept {
  /** The place landed on, as it stands now, for when the person has left it. */
  place: Place;
  /** Which jump of this page it is, so that the words are said again at the next. */
  turn: number;
  scrollY: number;
  /** How far down the window the link followed stood. */
  linkTop: number | null;
  /** The link followed had the focus, by the keyboard. A press gives it the focus only for a moment. */
  onLink: boolean;
}

/** The focus back to the text. A document that cannot be edited takes none itself, so the link left has it. */
function focusText(editor: Editor, left: Left) {
  editor.view.focus();
  if (!editor.isEditable) left.link()?.focus({ preventScroll: true });
}

/** The selection, the focus and the scroll, as they were. True where the place left is gone. */
function goBack(editor: Editor, left: Left): boolean {
  // A link outside the text is no place in it and does not scroll with it (./contents.tsx).
  const inText = () => (left.outside ? null : left.link());
  const gone = putBack(editor, left, inText());
  focusText(editor, left);
  if (left.onLink) left.link()?.focus({ preventScroll: true });
  // By the link, so that what another has written above does not move the reader; by the page's own place where
  // the link is gone.
  const link = inText();
  if (link && left.linkTop !== null) {
    window.scrollBy({ top: link.getBoundingClientRect().top - left.linkTop, behavior: 'instant' });
  } else window.scrollTo({ top: left.scrollY, behavior: 'instant' });
  return gone;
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
  /** The jump whose place was gone when Go back was pressed: it is said once the notice has left. */
  const [lost, setLost] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const turns = useRef(0);
  /** The place of the latest jump, which stops being held when the next one is made or the editor goes. */
  const places = useRef<Place | null>(null);
  /** Where the pointer last moved to, in the window. */
  const pointer = useRef({ x: -1, y: -1 });
  /** What had the focus before the notice took it: where Escape returns it. */
  const cameFrom = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const text = editor.view.dom;
    // The press on a link of the text moves the cursor to the link: the selection is kept as it stood before,
    // and the press is left alone. A press elsewhere forgets it.
    let pressed: { link: Element; kept: Kept } | null = null;
    const press = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      pressed = link && text.contains(link) ? { link, kept: keptNow(editor) } : null;
    };
    // A press that ends elsewhere, or as a drag, makes no click: what it kept is not for a later one.
    const release = (event: Event) => {
      if (event.type === 'dragstart' || !pressed?.link.contains(event.target as Node)) pressed = null;
    };
    const follow = (event: Event) => {
      const following = (event as CustomEvent<Following>).detail;
      const link = following.link();
      const kept = !following.keyboard && pressed && pressed.link === link ? pressed.kept : keptNow(editor);
      pressed = null;
      setLost(0);
      turns.current += 1;
      setHeld({ pointer: false, focus: false });
      // The place of the jump before it is not wanted any more; a reader's holds it by a listener.
      places.current?.stop();
      places.current = placeGoneTo(editor, following.landed);
      setLeft({
        ...following,
        ...kept,
        place: places.current,
        turn: turns.current,
        scrollY: window.scrollY,
        linkTop: link?.getBoundingClientRect().top ?? null,
        onLink: following.keyboard && link !== null && document.activeElement === link,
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
      // In a window too short for the whole notice the box scrolls, and the focus is not left on a button it has
      // cut out of sight (WCAG 2.4.7). The box alone scrolls: it is fixed, and the window stays where it is.
      button.scrollIntoView({ block: 'nearest' });
    };
    const moved = ({ clientX: x, clientY: y }: PointerEvent) => (pointer.current = { x, y });
    window.addEventListener('pointermove', moved, true);
    window.addEventListener('mousedown', press, true);
    window.addEventListener('mouseup', release, true);
    window.addEventListener('dragstart', release, true);
    text.addEventListener(FOLLOWING, follow);
    text.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('mousedown', press, true);
      window.removeEventListener('mouseup', release, true);
      window.removeEventListener('dragstart', release, true);
      text.removeEventListener(FOLLOWING, follow);
      text.removeEventListener('keydown', key);
    };
  }, [editor]);

  // Eight seconds from the jump, and again from when the pointer comes or goes. A pointer resting on the notice
  // holds it. A browser may not say that the pointer has left, and may go on answering that it is there (WebKit,
  // where the notice moves from under a still one), so when the time is up the place it last moved to is compared
  // with where the notice stands.
  const stays = left?.keyboard || held.focus;
  useEffect(() => {
    if (!left || stays) return;
    let timer: ReturnType<typeof setTimeout>;
    const under = () => {
      const own = box.current?.getBoundingClientRect();
      const { x, y } = pointer.current;
      return own !== undefined && x >= own.left && x <= own.right && y >= own.top && y <= own.bottom;
    };
    const wait = () => {
      timer = setTimeout(() => {
        if (held.pointer && under()) wait();
        else setLeft(null);
      }, SHOWN_MS);
    };
    wait();
    return () => clearTimeout(timer);
  }, [left, stays, held.pointer]);

  useEffect(() => () => places.current?.stop(), [editor]);

  // Followed by the keyboard, it also goes by itself once the person has clearly left the place they jumped to,
  // and says nothing as it goes (./place-gone-to.ts). Followed by the pointer, it keeps its eight seconds.
  // It takes away its own notice only: the watching of one jump can see the move that the next makes.
  useEffect(() => {
    if (!left?.keyboard) return;
    return watchLeaving(
      editor,
      left.place.range,
      () => box.current,
      () => setLeft((was) => (was === left ? null : was)),
    );
  }, [editor, left]);

  // Said until this writer next changes the document, by an undo too, as the editor's other statements are.
  // Another's change does not take it away, which could be before it was heard.
  useEffect(() => {
    if (!lost) return;
    const written = ({ transaction }: { transaction: Transaction }) => {
      // The binding marks this writer's undo as a change of its own too, and says that it is an undo.
      const by = transaction.getMeta(ySyncPluginKey) as
        { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
      if (transaction.docChanged && (!by?.isChangeOrigin || by.isUndoRedoOperation)) setLost(0);
    };
    editor.on('transaction', written);
    return () => {
      editor.off('transaction', written);
    };
  }, [editor, lost]);

  useLayoutEffect(() => {
    if (!left || !box.current) return;
    return keepClear(editor, box.current, left.target);
  }, [editor, left]);

  // The footnote gone to, deleted while the notice stands, by anyone: the notice says so in place of where the person
  // is, and is heard again (answer v4fn-wayback-deleted-words). Put back by an undo, it is where the person is again.
  // Held as the jump whose footnote is gone, so that the next jump starts with its own.
  const [goneAt, setGoneAt] = useState(0);
  useEffect(() => {
    if (!left || !('footnote' in left.landed)) return;
    const read = () => setGoneAt(left.place.range() === null ? left.turn : 0);
    editor.on('transaction', read);
    return () => {
      editor.off('transaction', read);
    };
  }, [editor, left]);
  const said = left ? youAreAt(left.landed, goneAt === left.turn) : '';

  return (
    <>
      <Heard
        kind="way-back"
        words={left ? `${said} ${WAY_BACK_KEY}` : lost ? PLACE_GONE : ''}
        again={String(left?.turn ?? lost)}
      />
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
                <p className={styles.wayBackWords}>{said}</p>
                <p className={`${pageStyles.meta} ${styles.wayBackKey}`}>{WAY_BACK_KEY}</p>
              </div>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  if (goBack(editor, left)) setLost(left.turn);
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
