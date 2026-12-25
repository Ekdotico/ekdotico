// The contents box (register D1062), as the prototype /4 draws it: the headings of the document, each with its
// number, the section the reader is in marked, and a press going to it. It has two forms, and one list:
// - where the desk left of the sheet has room for it, a box docked at the window's left edge, with a button that
//   opens and folds it, kept in this browser;
// - otherwise, and while the box is folded, /4's "Table of contents" menu in the row under the title. A document with
//   no headings has no menu. The box is never drawn over the sheet: the sheet's left margin is too narrow to stand
//   over without covering the text.
//
// Nothing here writes to the document or to the server.
//
// Keyboard: the box comes after the text and the inspector in the Tab order; the menu is where the eye finds it, at
// the start of the row. Escape in the box returns to the text.
'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useEditorState, type Editor } from '@tiptap/react';
import type { Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { Button, MenuButton } from '@ekdotico/domico/components';
import { ListTreeIcon } from '@ekdotico/domico/icons';
import { headingAtCursor, headingAtLine, keyKeeper, outlineOf } from './contents-outline.ts';
import { TOC_TITLE, goToHeading, tocEmpty } from './extensions.tsx';
import { FOLLOWING, type Following } from './footnotes.ts';
import { OPEN_FROM, keep, kept } from './inspector.tsx';
import { CONTENTS_SLOT } from './people-slot.ts';
import panel from './inspector.module.css';
import styles from './contents.module.css';

/** /4's words for the box's button; the box, the menu and their empty states are the contents block's. */
export const CONTENTS_TEXT = {
  show: 'Show table of contents',
  hide: 'Hide table of contents',
} as const;

const OPEN_KEY = 'ekd:contents';

/**
 * The desk the box needs left of the sheet, in rem: its least width of 12rem, as the inspector's, its padding and rule,
 * and the space kept from the sheet (./contents.module.css).
 */
const ROOM = 15;

const levelled = (level: number) => ({ '--_level': level - 1 }) as CSSProperties;

/** One entry of the list, and the key it keeps (./contents-outline.ts, `keyKeeper`). */
type Entry = { key: number; level: number; text: string; coordinate: string | null };

/**
 * The heading of the section the reader is in, by its place in the list; -1 where there is none. It is the cursor's
 * section, until the page is scrolled: then the last heading that has passed a third of the way down the window,
 * until the cursor moves again. A document that cannot be edited has no cursor, and is always read by the page. A
 * heading just gone to from a list stays the one marked until the person moves the page, so that a short section is
 * not passed over by the next.
 */
function useCurrent(editor: Editor): number {
  const [current, setCurrent] = useState(-1);
  const at = useRef<{ by: 'cursor' | 'scroll'; held: Element | null; y: number | null }>({
    by: 'cursor',
    held: null,
    y: null,
  });
  useEffect(() => {
    const text = editor.view.dom;
    let frame = 0;
    const read = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      const headings = outlineOf(editor.state.doc);
      const { by, held } = at.current;
      if (held && text.contains(held)) {
        const pos = editor.view.posAtDOM(held, 0) - 1;
        setCurrent(headings.findIndex((heading) => heading.pos === pos));
      } else if (by === 'cursor' && editor.isEditable) {
        setCurrent(headingAtCursor(headings, editor.state.selection.head));
      } else {
        const top = (index: number) =>
          (editor.view.nodeDOM(headings[index]!.pos) as HTMLElement | null)?.getBoundingClientRect().top ??
          Infinity;
        setCurrent(headingAtLine(headings.length, top, window.innerHeight / 3));
      }
    };
    const later = () => {
      frame ||= requestAnimationFrame(read);
    };
    const scrolled = () => {
      // The scroll of a jump itself.
      if (at.current.y !== null && Math.abs(window.scrollY - at.current.y) < 2) return;
      at.current = { by: 'scroll', held: null, y: null };
      later();
    };
    // A cursor this person moved: not one that another's change carried along.
    const moved = ({ transaction }: { transaction: Transaction }) => {
      const by = transaction.getMeta(ySyncPluginKey) as
        { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
      if (by?.isChangeOrigin && !by.isUndoRedoOperation) return;
      at.current = { ...at.current, by: 'cursor', held: null };
    };
    const changed = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged || transaction.selectionSet) later();
    };
    // Every list says that it is being followed before the page moves (./extensions.tsx, `goToHeading`).
    const followed = (event: Event) => {
      const { landed, target } = (event as CustomEvent<Following>).detail;
      if (!('heading' in landed)) return;
      queueMicrotask(() => {
        at.current = { by: 'cursor', held: editor.isEditable ? null : target(), y: window.scrollY };
        later();
      });
    };
    editor.on('selectionUpdate', moved);
    editor.on('transaction', changed);
    text.addEventListener(FOLLOWING, followed);
    window.addEventListener('scroll', scrolled, { passive: true });
    window.addEventListener('resize', later);
    later();
    return () => {
      cancelAnimationFrame(frame);
      editor.off('selectionUpdate', moved);
      editor.off('transaction', changed);
      text.removeEventListener(FOLLOWING, followed);
      window.removeEventListener('scroll', scrolled);
      window.removeEventListener('resize', later);
    };
  }, [editor]);
  return current;
}

export function Contents({ editor }: { editor: Editor }) {
  const side = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLElement>(null);
  /** The entries as drawn: the box's links, or the menu's items. */
  const entries = () => [
    ...(side.current?.querySelectorAll<HTMLElement>('nav a') ?? []),
    ...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []),
  ];
  const [keysOf] = useState(keyKeeper);
  const read = useRef<{ doc: unknown; list: Entry[] }>({ doc: null, list: [] });
  /** The entry that had the focus as the list was about to change: its key, and its place. */
  const focused = useRef<{ key: number; at: number } | null>(null);
  // The list without positions, which typing anywhere above would change: it is made again only when it differs, so
  // that typing in the text costs no more than reading the headings.
  const headings = useEditorState({
    editor,
    selector: ({ editor: now }) => {
      const { doc } = now.state;
      if (read.current.doc === doc) return read.current.list;
      const was = read.current.list;
      const outline = outlineOf(doc);
      const same =
        outline.length === was.length &&
        outline.every(
          ({ level, text, coordinate }, index) =>
            level === was[index]!.level && text === was[index]!.text && coordinate === was[index]!.coordinate,
        );
      if (same) {
        read.current = { doc, list: was };
        return was;
      }
      const at = entries().indexOf(document.activeElement as HTMLElement);
      if (at >= 0) focused.current = { key: was[at]!.key, at };
      // Each heading's element of the shared document, found by the node the collaboration drew from it.
      const shared = new Map<unknown, object>();
      ySyncPluginKey.getState(now.state)?.binding?.mapping.forEach((node: unknown, type: object) => {
        shared.set(node, type);
      });
      const keys = keysOf(outline.map(({ node }) => shared.get(node) ?? node));
      const list = outline.map(({ level, text, coordinate }, index) => ({
        key: keys[index]!,
        level,
        text,
        coordinate,
      }));
      read.current = { doc, list };
      return list;
    },
  });
  // The focus stays with the heading it was on. Domico's menu draws its items by their place, so another writer's
  // heading added above would leave the focus on an item that now names something else; a heading removed with the
  // focus on it hands it to the entry that took its place.
  useLayoutEffect(() => {
    const was = focused.current;
    focused.current = null;
    if (!was) return;
    const drawn = entries();
    const at = headings.findIndex((heading) => heading.key === was.key);
    drawn[at >= 0 ? at : Math.min(was.at, drawn.length - 1)]?.focus({ preventScroll: true });
  }, [headings]);
  const editable = useEditorState({ editor, selector: ({ editor: now }) => now.isEditable });
  const current = useCurrent(editor);
  const id = useId();
  // This module is loaded in the browser alone (./document-view.tsx), so the window is there to read.
  const [open, setOpen] = useState<boolean>(() => {
    const stored = kept(OPEN_KEY);
    return stored === null ? window.innerWidth >= OPEN_FROM : stored === 'open';
  });
  const [slot] = useState(() => document.getElementById(CONTENTS_SLOT));
  /** The menu's latest press was made by no pointer. */
  const byKey = useRef(false);

  // The desk left of the sheet, for the box and its button to keep to it. Not known before the sheet is measured, and
  // nothing is drawn till it is.
  const [room, setRoom] = useState<boolean | null>(null);
  useEffect(() => {
    const sheet = document.querySelector<HTMLElement>('[data-sheet]');
    const own = side.current;
    if (!sheet || !own) return;
    const put = () => {
      const desk = sheet.getBoundingClientRect().left;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      own.style.setProperty('--desk', `${desk}px`);
      setRoom(desk / rem >= ROOM);
    };
    const watcher = new ResizeObserver(put);
    watcher.observe(sheet);
    window.addEventListener('resize', put);
    return () => {
      watcher.disconnect();
      window.removeEventListener('resize', put);
    };
  }, []);
  const shown = room === true && open;

  const go = (index: number, keyboard: boolean, link: (to: HTMLElement) => HTMLElement | null) => {
    const heading = outlineOf(editor.state.doc)[index];
    if (heading) goToHeading(editor, heading, { keyboard, link, outside: true });
  };

  return (
    <>
      <div ref={side} className={styles.side}>
        {room ? (
          <Button
            variant="quiet"
            className={styles.toggle}
            icon={ListTreeIcon}
            label={open ? CONTENTS_TEXT.hide : CONTENTS_TEXT.show}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => {
              setOpen(!open);
              keep(OPEN_KEY, open ? 'closed' : 'open');
            }}
          />
        ) : null}
        {shown ? (
          <nav
            id={id}
            data-contents="box"
            className={styles.box}
            aria-label={TOC_TITLE}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.defaultPrevented) return;
              // A text that cannot be edited takes no focus from the editor's command (./find-bar.tsx does the same).
              // The focus alone, without a scroll: the reader has no cursor to be taken back to.
              if (editor.isEditable) editor.commands.focus();
              else editor.view.dom.focus({ preventScroll: true });
            }}
          >
            <div className={panel.panel}>
              <h2 className={panel.heading}>{TOC_TITLE}</h2>
              {headings.length > 0 ? (
                <ol className={styles.list} role="list">
                  {headings.map((heading, index) => (
                    <li key={heading.key} style={levelled(heading.level)}>
                      <a
                        // The id the heading is drawn with: numbered by place (./heading-ids.ts).
                        href={`#heading-${index + 1}`}
                        className={styles.link}
                        aria-current={index === current ? 'location' : undefined}
                        onClick={(event) => {
                          event.preventDefault();
                          // Found again by the heading it names, which is renumbered as headings are added above.
                          go(index, event.detail === 0, (to) =>
                            side.current!.querySelector<HTMLElement>(`a[href="#${CSS.escape(to.id)}"]`),
                          );
                        }}
                      >
                        <span className={styles.coordinate} aria-hidden="true">
                          {heading.coordinate ? `§${heading.coordinate}` : ''}
                        </span>
                        <bdi className={styles.words}>{heading.text}</bdi>
                      </a>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className={styles.empty}>{tocEmpty(editable)}</p>
              )}
            </div>
          </nav>
        ) : null}
      </div>
      {slot && room !== null && !shown && headings.length > 0
        ? createPortal(
            <nav
              ref={menu}
              className={styles.menu}
              aria-label={TOC_TITLE}
              onClickCapture={(event) => (byKey.current = event.detail === 0)}
            >
              <MenuButton
                variant="quiet"
                icon={ListTreeIcon}
                label={TOC_TITLE}
                items={headings.map((heading, index) => ({
                  choice: 'radio' as const,
                  checked: index === current,
                  label: (
                    <span className={styles.choice} style={levelled(heading.level)}>
                      {heading.coordinate ? `§${heading.coordinate} ` : ''}
                      <bdi>{heading.text}</bdi>
                    </span>
                  ),
                  // A writer goes back to the text; a reader, who has no cursor, to the menu's button.
                  onSelect: () =>
                    go(index, byKey.current, () =>
                      editor.isEditable ? null : (menu.current?.querySelector('button') ?? null),
                    ),
                }))}
              />
            </nav>,
            slot,
          )
        : null}
    </>
  );
}
