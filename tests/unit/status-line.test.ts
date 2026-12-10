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

/** A page with a top bar of 53px and a status line of the given height, as `keepClearOfBars` reads one. */
function page(lineHeight: number) {
  const element = (height: number) => ({
    offsetHeight: Math.round(height),
    getBoundingClientRect: () => ({ height }),
    style: { setProperty: vi.fn(), removeProperty: vi.fn() } as Record<string, unknown>,
  });
  const [root, bar, line, main] = [element(0), element(53), element(lineHeight), element(0)];
  vi.stubGlobal('document', {
    documentElement: root,
    querySelector: () => bar,
    getElementById: (id: string) => (id === 'status-line' ? line : main),
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  return { root, main };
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

  // FR-ED-06: a document opened at a heading's address is scrolled there before the contents list above is drawn,
  // and the browser holds the place as the list grows. It does not where the margin or padding of anything around
  // the text changes in the same frame, so the line's room is made beside the text.
  it('makes its room at the page’s foot without a change to anything around the text', () => {
    const { root, main } = page(33);
    const done = keepClearOfBars();
    expect(root.style.setProperty).toHaveBeenCalledWith('--status-room', '33px');
    done();
    expect(root.style.removeProperty).toHaveBeenCalledWith('--status-room');
    expect(Object.keys(main.style)).toEqual(['setProperty', 'removeProperty']);
    expect(main.style.setProperty).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    expect(readFileSync('src/app/pages.module.css', 'utf8')).toMatch(
      /\.page::after \{[^}]*block-size: var\(--status-room, var\(--sp-0\)\);/,
    );
  });

  // A line of 78.25px read as 78 puts the colouring's point at the foot on the line itself (./code-colours.ts).
  it('keeps the whole of a height that is not a whole number of pixels', () => {
    const { root } = page(78.25);
    const done = keepClearOfBars();
    expect(SCROLL_THRESHOLD).toMatchObject({ top: 53, bottom: 79 });
    expect(SCROLL_MARGIN).toMatchObject({ top: 58, bottom: 84 });
    expect(root.style.scrollPaddingBlockEnd).toBe('79px');
    expect(root.style.setProperty).toHaveBeenCalledWith('--status-room', '79px');
    done();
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
