// The status line of a document (D646): the five counts, their words, and that a count after an edit reads
// only what the edit made.
import { readFileSync } from 'node:fs';
import { Schema, type Node } from '@tiptap/pm/model';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  keepClearOfBars,
  SCROLL_MARGIN,
  SCROLL_THRESHOLD,
} from '../../src/app/(app)/documents/[id]/status-room.ts';
import { countsOf, wordsIn } from '../../src/lib/editor/counts.ts';

const { CountList, countItems } = await import('../../src/app/(app)/documents/[id]/status-counts.tsx');

// The names of the application's own nodes, in as little schema as holds them.
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    tableBlock: { group: 'block', content: 'paragraph+' },
    image: { group: 'block' },
    footnoteReference: { group: 'inline', inline: true, atom: true },
    text: { group: 'inline' },
  },
  marks: { italic: {} },
});
const p = (...content: Node[]) => schema.node('paragraph', null, content);
const t = (words: string) => schema.text(words);

describe('the words', () => {
  it('are counted in Greek and in English, without their punctuation', () => {
    expect(wordsIn('Καλημέρα, κόσμε. Good morning — all!')).toBe(5);
    expect(wordsIn('  ')).toBe(0);
  });

  it('are counted by the block: a word split over marks is one', () => {
    const doc = schema.node('doc', null, [p(t('half'), schema.text('way', [schema.mark('italic')]))]);
    expect(countsOf(doc).words).toBe(1);
  });
});

describe('the counts of a document', () => {
  const doc = schema.node('doc', null, [
    p(t('one two'), schema.node('footnoteReference'), t('three')),
    schema.node('tableBlock', null, [p(t('four')), p(t('five'))]),
    schema.node('image'),
  ]);

  it('hold words, tables, images and footnotes', () => {
    expect(countsOf(doc)).toEqual({ words: 5, tables: 1, images: 1, footnotes: 1 });
  });

  it('read again only what an edit made', () => {
    countsOf(doc);
    const table = doc.child(1);
    const read = vi.spyOn(table.child(0), 'textBetween');
    const next = doc.copy(doc.content.replaceChild(0, p(t('changed'))));
    expect(countsOf(next)).toEqual({ words: 3, tables: 1, images: 1, footnotes: 0 });
    expect(read).not.toHaveBeenCalled();
  });
});

/**
 * A page with a top bar of 53px, a row under the title of 46px, set as given, and a status line of the given
 * height, as `keepClearOfBars` reads one.
 */
function page(lineHeight: number, rowPosition = 'static') {
  const element = (height: number) => ({
    offsetHeight: Math.round(height),
    getBoundingClientRect: () => ({ height }),
    style: { setProperty: vi.fn() } as Record<string, unknown>,
  });
  const [root, body, main, bar, line, room] = [0, 0, 0, 53, lineHeight, 0].map(element) as [
    ReturnType<typeof element>,
    ReturnType<typeof element>,
    ReturnType<typeof element>,
    ReturnType<typeof element>,
    ReturnType<typeof element>,
    ReturnType<typeof element>,
  ];
  const row = element(46);
  // The room's parent and its parent: a margin or padding written on either moves the text the way one on the main
  // element does, so each is an element of its own for the case below to see a write to.
  const parents = [element(0), element(0)];
  Object.assign(room, { parentElement: Object.assign(parents[0]!, { parentElement: parents[1] }) });
  const byId: Record<string, ReturnType<typeof element>> = {
    'status-line': line,
    'status-room': room,
    'main-content': main,
  };
  // Anything else the code looks up, the editor's root for one, is an element of its own, so a write to it is seen.
  const strays: ReturnType<typeof element>[] = [];
  const stray = () => {
    const each = element(0);
    strays.push(each);
    return each;
  };
  vi.stubGlobal('document', {
    documentElement: root,
    body,
    querySelector: (selector: string) =>
      selector === 'header[data-page-bar]' ? bar : selector === '[data-working-row]' ? row : stray(),
    querySelectorAll: () => [stray()],
    getElementById: (id: string) => byId[id] ?? stray(),
  });
  const observed: unknown[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(each: unknown) {
        observed.push(each);
      }
      disconnect() {}
    },
  );
  const win = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('window', win);
  let position = rowPosition;
  vi.stubGlobal('getComputedStyle', (each: unknown) => ({ position: each === row ? position : 'static' }));
  const stick = () => (position = 'sticky');
  return { root, body, main, bar, line, row, room, parents, strays, observed, win, stick };
}

describe('the line', () => {
  it('writes one and many, the thousands, and a minute at the least', () => {
    expect(countItems({ words: 1, tables: 1, images: 0, footnotes: 2 }).map(([words]) => words)).toEqual([
      '1 word',
      '1 min read',
      '1 table',
      '0 images',
      '2 footnotes',
    ]);
    expect(
      countItems({ words: 2300, tables: 0, images: 0, footnotes: 0 })
        .slice(0, 2)
        .map(([w]) => w),
    ).toEqual(['2,300 words', '10 min read']);
  });

  it('rounds the reading time to the nearest minute, and not up', () => {
    const minutes = (words: number) => countItems({ words, tables: 0, images: 0, footnotes: 0 })[1]?.[0];
    expect(minutes(344)).toBe('1 min read');
    expect(minutes(345)).toBe('2 min read');
  });

  it('is a list, adds nothing to the Tab order and announces nothing', () => {
    const markup = renderToStaticMarkup(
      createElement(CountList, { counts: { words: 4, tables: 0, images: 0, footnotes: 0 } }),
    );
    expect(markup.match(/<li/g)).toHaveLength(5);
    expect(markup).not.toMatch(/aria-live|role="status"|tabindex|<button/);
  });

  it('is drawn in the line fixed to the foot, which the package keeps its menus clear of', () => {
    const css = readFileSync('src/app/(app)/documents/[id]/status-line.module.css', 'utf8');
    const page = readFileSync('src/app/(app)/documents/[id]/page.tsx', 'utf8');
    expect(css).toMatch(/\.line \{\s*position: fixed;/);
    expect(page).toMatch(/<div id=\{STATUS_LINE\} className=\{line\.line\} data-page-bar="">/);
    expect(page.indexOf('id={COUNTS_SLOT}')).toBeLessThan(page.indexOf('id={STATUS_SLOT}'));
  });

  // The sentence on unsent changes and the counts do not share one row of the column, so the counts take two while
  // the sentence is there (a change that has stood unsent for a second, or a connection that is lost). Two rows of
  // 16px are the status's own 32px, so the line does not grow.
  it('holds its height at desktop widths when the counts take two rows', () => {
    const css = readFileSync('src/app/(app)/documents/[id]/status-line.module.css', 'utf8');
    expect(css).toMatch(/\.inner \{[^}]*min-block-size: var\(--sp-7\);/);
    // Of the text's own size, and not a fixed length: at 200% text the rows of a fixed 16px were drawn over each other.
    expect(css).toMatch(/@media \(min-width: 760px\) \{\s*\.list \{\s*line-height: calc\(16 \/ 13\);/);
  });

  // With no least width the counts' column was 0px beside a long sentence, and the counts were drawn over it.
  it('keeps the counts a share of the row beside a long sentence', () => {
    const css = readFileSync('src/app/(app)/documents/[id]/status-line.module.css', 'utf8');
    expect(css).toMatch(/\.inner \{[^}]*grid-template-columns: minmax\(30%, 1fr\) auto;/);
    // WCAG 1.4.10 (reflow): `white-space: nowrap` on a count would keep it whole when it is wider than its column,
    // and it would be drawn past the column, over the sentence or out sideways past the edge of the window, which
    // reflow forbids. Without it, such a count breaks inside its column and is not drawn past it. No width shows a
    // count that wide today (the case in editor.spec.ts measures 760px and 1440px, at 100% and 200% text), so this
    // pin is a safety net.
    expect(css).not.toContain('nowrap');
  });

  // Two faults pin this. A page opened at a heading's address lost it where the margin or padding of anything around
  // the text changed as the contents list above was drawn (FR-ED-06). And a custom property written on the root is
  // inherited by every element: in a table of 10,000 cells each write restyled them all, twice at every key. So the
  // things written are the root's scroll padding and the height of one empty box after the document.
  it('makes its room by the height of one empty box after the document, and styles nothing around the text', () => {
    const { root, body, main, bar, line, row, room, parents, strays } = page(33);
    const done = keepClearOfBars();
    expect(room.style.blockSize).toBe('33px');
    expect(Object.keys(root.style)).toEqual([
      'setProperty',
      'scrollPaddingBlockStart',
      'scrollPaddingBlockEnd',
    ]);
    // The row is not stuck here: the package's own room for the top bar stands.
    expect(root.style.scrollPaddingBlockStart).toBe('');
    // Nor the room's parents: a padding on the parent of the room is as much a change around the text.
    const others = [body, main, bar, line, row, ...parents, ...strays];
    for (const each of others) expect(Object.keys(each.style)).toEqual(['setProperty']);
    for (const each of [root, room, ...others]) expect(each.style.setProperty).not.toHaveBeenCalled();
    done();
    expect(room.style.blockSize).toBe('');
    vi.unstubAllGlobals();
    expect(readFileSync('src/app/(app)/documents/[id]/page.tsx', 'utf8')).toMatch(
      /<\/div>\s*(\{\/\*(?:(?!\*\/)[\s\S])*\*\/\}\s*)?<div id=\{STATUS_ROOM\} className=\{line\.room\} aria-hidden="true" \/>\s*<\/>/,
    );
  });

  it('leaves neither the line nor its room on paper', () => {
    expect(readFileSync('src/app/(app)/documents/[id]/status-line.module.css', 'utf8')).toMatch(
      /@media print \{\s*\.line,\s*\.room \{\s*display: none;/,
    );
  });

  // A line of 78.25px read as 78 puts the colouring's point at the foot on the line itself (./code-colours.ts).
  it('keeps the whole of a height that is not a whole number of pixels', () => {
    const { root, room } = page(78.25);
    const done = keepClearOfBars();
    expect(SCROLL_THRESHOLD).toMatchObject({ top: 53, bottom: 79 });
    expect(SCROLL_MARGIN).toMatchObject({ top: 58, bottom: 84 });
    expect(root.style.scrollPaddingBlockEnd).toBe('79px');
    expect(room.style.blockSize).toBe('79px');
    done();
    vi.unstubAllGlobals();
  });

  // WCAG 2.4.11: what is scrolled to, or focused, lands under neither the bar nor the row stuck beneath it.
  it('keeps the room of the row too, while it is stuck under the top bar', () => {
    const { root } = page(33, 'sticky');
    const done = keepClearOfBars();
    expect(SCROLL_THRESHOLD).toMatchObject({ top: 99, bottom: 33 });
    expect(SCROLL_MARGIN).toMatchObject({ top: 104 });
    expect(root.style.scrollPaddingBlockStart).toBe('99px');
    done();
    expect(root.style.scrollPaddingBlockStart).toBe('');
    vi.unstubAllGlobals();
  });

  // A window made taller or shorter sticks the row or lets it go with no change to the row's size, which the
  // observer does not hear of: the caret was left 40px under the row (WCAG 2.4.11).
  it('measures again when the window is resized, and watches the size of the row', () => {
    const { row, observed, win, stick } = page(33);
    const done = keepClearOfBars();
    expect(observed).toContain(row);
    expect(SCROLL_THRESHOLD.top).toBe(53);
    const measure = win.addEventListener.mock.calls.find(([type]) => type === 'resize')?.[1] as () => void;
    stick();
    measure();
    expect(SCROLL_THRESHOLD.top).toBe(99);
    done();
    expect(win.removeEventListener).toHaveBeenCalledWith('resize', measure);
    vi.unstubAllGlobals();
  });

  it('is kept clear of by the editor’s scrolling and the formatting toolbar', () => {
    const editor = readFileSync('src/app/(app)/documents/[id]/editor.tsx', 'utf8');
    const toolbar = readFileSync('src/app/(app)/documents/[id]/selection-toolbar.tsx', 'utf8');
    expect(editor).toContain('scrollThreshold: SCROLL_THRESHOLD');
    expect(editor).toContain('scrollMargin: SCROLL_MARGIN');
    expect(toolbar).toContain('Math.max(box.top, SCROLL_THRESHOLD.top)');
  });
});
