// The margin view (FR-ED-05; register D651): each footnote once more beside its marker, in the sheet's end
// margin, from 1100px. It is a second view and stores nothing: the entries at the foot of the document stay the
// one place that holds the footnotes. It is hidden from a screen reader and takes the pointer alone; the keyboard
// and a screen reader have the marker, which is a link, and the list at the foot.
//
// Switched off by `data-notes-hidden` on the root element (./margin.module.css), which the reading settings are to
// write. The notes go, and the text takes their margin only where the inspector stands beside the sheet; where its
// form over the margin is all that fits, the text keeps its width and the margin stays empty (./editor.module.css;
// the Open Questions answer of 22 December 2026).
'use client';

import type { Editor } from '@tiptap/react';
import type { Transaction } from '@tiptap/pm/state';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { followMarker, marginNotes, onlyTyping, type MarginNote } from './footnotes.ts';
import { leaderPath, stacked } from './margin-place.ts';
import styles from './margin.module.css';

/** The width from which there is a margin, as ./editor.module.css has it: 1100px at the default text size. */
const WIDE = 'screen and (min-width: 68.75em)';
/** The width of the column of sidenotes (10.25rem) at a scale of 1, by which the leader's lengths grow with it. */
const COLUMN_PX = 164;

function watchWidth(changed: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

export function MarginView({
  editor,
  surface,
}: {
  editor: Editor;
  surface: RefObject<HTMLDivElement | null>;
}) {
  const wide = useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
  // Below that width nothing of it is drawn, and nothing is measured.
  return wide ? <Sidenotes editor={editor} surface={surface} /> : null;
}

let canvas: HTMLCanvasElement | null = null;

/**
 * What typing in the text does not change, kept until the window, the text's width or the fonts change: a
 * line's ascent by its element, a sidenote's height by its own (until other words are drawn).
 */
interface Known {
  ascents: WeakMap<Element, number>;
  heights: WeakMap<Element, number>;
  /** How far down each sidenote was last put, so that it is written only when it moves. */
  tops: WeakMap<Element, number>;
}
const unknown = (): Known => ({ ascents: new WeakMap(), heights: new WeakMap(), tops: new WeakMap() });

/**
 * How far the baseline of an element's font stands under the top of its own box, in pixels. */
function ascentOf(element: Element, known: WeakMap<Element, number>): number {
  let ascent = known.get(element);
  if (ascent === undefined) {
    const style = getComputedStyle(element);
    canvas ??= document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ascent = context.measureText('x').fontBoundingBoxAscent;
    known.set(element, ascent);
  }
  return ascent;
}

/**
 * One measurement of the page: everything is read, then reckoned (./margin-place.ts), then written: each
 * sidenote's place, the leader of the one pointed at, and the room the last one needs under the text.
 */
function place(
  editor: Editor,
  surface: HTMLElement,
  column: HTMLElement,
  leader: SVGPathElement,
  pointed: string | null,
  { ascents, heights, tops: put }: Known,
) {
  const notes = [...column.querySelectorAll<HTMLElement>('[data-note]')];
  // A document with no footnote, or a margin that is switched off: nothing is read of the text.
  if (notes.length === 0 || getComputedStyle(column).display === 'none') {
    surface.style.removeProperty('--notes-end');
    leader.removeAttribute('d');
    return;
  }
  const origin = column.getBoundingClientRect();
  const markers = new Map<string, HTMLAnchorElement>();
  for (const link of editor.view.dom.querySelectorAll<HTMLAnchorElement>('a[role="doc-noteref"]')) {
    // The attribute, not `hash`, which reads the whole address anew for each.
    const href = link.getAttribute('href')!;
    if (!markers.has(href)) markers.set(href, link);
  }
  const gap = Number.parseFloat(getComputedStyle(notes[0]!).marginBlockEnd) || 0;
  // An empty box of no height stands on the baseline of a sidenote's first line, as far down in every one.
  const lift = notes[0]!.querySelector('i')!.offsetTop;
  const rows = notes.flatMap((element) => {
    const link = markers.get(`#footnote-${element.dataset.note}`);
    // The `sup` round the link stands on the line's baseline, in the line's own font; the link is raised.
    const line = link?.parentElement;
    if (!link || !line) return [];
    let height = heights.get(element);
    if (height === undefined) heights.set(element, (height = element.offsetHeight));
    return [
      {
        element,
        link,
        baseline: line.getBoundingClientRect().top - origin.top + ascentOf(line, ascents),
        lift,
        height,
      },
    ];
  });

  const tops = stacked(rows, gap);
  let end = 0;
  rows.forEach(({ element, height }, at) => {
    if (put.get(element) !== tops[at]) {
      element.style.transform = `translateY(${tops[at]}px)`;
      put.set(element, tops[at]!);
    }
    element.toggleAttribute('data-placed', true);
    element.toggleAttribute('data-pointed', element.dataset.note === pointed);
    end = Math.max(end, tops[at]! + height);
  });
  surface.style.setProperty('--notes-end', `${end}px`);
  const at = rows.findIndex((row) => row.element.dataset.note === pointed);
  if (at < 0) leader.removeAttribute('d');
  else {
    const { baseline, link } = rows[at]!;
    const from = link.getBoundingClientRect().right - origin.left;
    leader.setAttribute(
      'd',
      leaderPath({ end: from, baseline }, { top: tops[at]!, lift }, 0, origin.width / COLUMN_PX),
    );
  }
}

const same = (some: readonly MarginNote[], others: readonly MarginNote[]) =>
  some.length === others.length &&
  some.every((note, at) => {
    const other = others[at]!;
    return note.id === other.id && note.number === other.number && note.text === other.text;
  });

function Sidenotes({ editor, surface }: { editor: Editor; surface: RefObject<HTMLDivElement | null> }) {
  const [notes, setNotes] = useState<readonly MarginNote[]>([]);
  const column = useRef<HTMLDivElement>(null);
  const leader = useRef<SVGPathElement>(null);
  /** The footnote whose marker the pointer or the focus is on, or whose sidenote the pointer is on. */
  const pointed = useRef<string | null>(null);
  const measure = useRef<(drawn?: boolean) => void>(() => {});
  const schedule = useRef(() => {});

  useEffect(() => {
    let frame = 0;
    // The footnotes are to be read again: at first, and after a change that is more than typing.
    let stale = true;
    let last: readonly MarginNote[] = [];
    let known = unknown();
    let width = 0;
    measure.current = (drawn) => {
      // Other words are in the sidenotes: their heights are read again.
      if (drawn) known.heights = new WeakMap();
      if (surface.current && column.current && leader.current && !editor.isDestroyed) {
        place(editor, surface.current, column.current, leader.current, pointed.current, known);
      }
    };
    // One measurement a frame, however many changes asked for it.
    const draw = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      if (stale) {
        stale = false;
        const next = marginNotes(editor.state.doc);
        // Other words to draw: they are measured once they are drawn (below).
        if (!same(next, last)) {
          last = next;
          setNotes(next);
          return;
        }
      }
      measure.current();
    };
    schedule.current = () => {
      frame ||= requestAnimationFrame(draw);
    };
    const changed = () => schedule.current();
    // A transaction that moves the cursor alone moves no marker; where it changes the text's size (a block's
    // controls), the observer below says so.
    const written = (made: { transaction: Transaction; appendedTransactions: Transaction[] }) => {
      const changes = [made.transaction, ...made.appendedTransactions].filter((each) => each.docChanged);
      if (changes.length === 0) return;
      stale ||= !changes.every(onlyTyping);
      changed();
    };
    // The fonts, or their size, may be others now.
    const restyled = () => {
      known = unknown();
      changed();
    };

    const text = editor.view.dom;
    const markerAt = (target: EventTarget | null) =>
      target instanceof Element
        ? (target.closest<HTMLAnchorElement>('a[role="doc-noteref"]')?.hash.replace('#footnote-', '') ?? null)
        : null;
    const point = (id: string | null) => {
      if (pointed.current === id) return;
      pointed.current = id;
      changed();
    };
    const over = (event: Event) => point(markerAt(event.target));
    const out = () => point(null);
    text.addEventListener('mouseover', over);
    text.addEventListener('mouseleave', out);
    text.addEventListener('focusin', over);
    text.addEventListener('focusout', out);

    // Every change of the text, this writer's or another's; its size; the window's; and the fonts as they arrive.
    editor.on('transaction', written);
    const observer = new ResizeObserver(([entry]) => {
      // Typing changes the text's height; another text size changes its width.
      if (entry!.contentRect.width === width) return changed();
      width = entry!.contentRect.width;
      restyled();
    });
    observer.observe(text);
    window.addEventListener('resize', restyled);
    document.fonts.addEventListener('loadingdone', restyled);
    void document.fonts.ready.then(restyled);
    changed();
    const held = surface.current;
    return () => {
      cancelAnimationFrame(frame);
      schedule.current = () => {};
      measure.current = () => {};
      editor.off('transaction', written);
      observer.disconnect();
      window.removeEventListener('resize', restyled);
      document.fonts.removeEventListener('loadingdone', restyled);
      text.removeEventListener('mouseover', over);
      text.removeEventListener('mouseleave', out);
      text.removeEventListener('focusin', over);
      text.removeEventListener('focusout', out);
      held?.style.removeProperty('--notes-end');
    };
  }, [editor, surface]);

  // New words are placed before they are painted.
  useLayoutEffect(() => measure.current(true), [notes]);

  const point = (id: string | null) => {
    pointed.current = id;
    schedule.current();
  };

  return (
    <div ref={column} className={styles.margin} aria-hidden="true" data-margin="">
      <svg className={styles.leader}>
        <path ref={leader} />
      </svg>
      {notes.map(({ id, number, text }) => (
        <div
          key={id}
          className={styles.note}
          data-note={id}
          // A press leaves the cursor and the selection where they are, so that the way back returns them.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => followMarker(editor, id)}
          onPointerEnter={() => point(id)}
          onPointerLeave={() => point(null)}
        >
          <span className={styles.number}>
            <i className={styles.strut} />
            {number}
          </span>
          <span className={styles.words}>{text}</span>
        </div>
      ))}
    </div>
  );
}
