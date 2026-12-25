// The contents box (register D1062): what it lists, the number each entry has, which entry is the reader's, and its
// words, written out here as the prototype /4 writes them and not taken from the code under test.
import { getSchema } from '@tiptap/core';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  headingAtCursor,
  headingAtLine,
  keyKeeper,
  outlineOf,
} from '../../src/app/(app)/documents/[id]/contents-outline.ts';
import { CONTENTS_TEXT } from '../../src/app/(app)/documents/[id]/contents.tsx';
import {
  TOC_TITLE,
  closeSchema,
  extensions,
  tocEmpty,
} from '../../src/app/(app)/documents/[id]/extensions.tsx';

const schema: Schema = closeSchema(getSchema(extensions(new Y.Doc())));

type Json = Record<string, unknown>;
const heading = (text: string, level = 1): Json => ({
  type: 'heading',
  attrs: { level },
  content: text ? [{ type: 'text', text }] : [],
});
const paragraph = (text: string): Json => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: Json[]) => schema.nodeFromJSON({ type: 'doc', content });
const numbers = (...content: Json[]) =>
  outlineOf(doc(...content)).map((each) => [each.coordinate, each.text]);

describe('the number of an entry, as /4 counts it', () => {
  it('counts each level under the one above, and starts again below', () => {
    expect(
      numbers(
        heading('A'),
        heading('B', 2),
        heading('C', 3),
        heading('D', 3),
        heading('E', 2),
        heading('F', 3),
        heading('G'),
        heading('H', 2),
      ),
    ).toEqual([
      ['1', 'A'],
      ['1.1', 'B'],
      ['1.1.1', 'C'],
      ['1.1.2', 'D'],
      ['1.2', 'E'],
      ['1.2.1', 'F'],
      ['2', 'G'],
      ['2.1', 'H'],
    ]);
  });

  it('writes a level with nothing above it as 0', () => {
    expect(numbers(heading('A', 2), heading('B'))).toEqual([
      ['0.1', 'A'],
      ['1', 'B'],
    ]);
  });

  it('lists a heading inside a callout with no number, and does not count it', () => {
    const callout: Json = { type: 'callout', content: [heading('Aside', 2)] };
    expect(numbers(heading('A'), callout, heading('B', 2))).toEqual([
      ['1', 'A'],
      [null, 'Aside'],
      ['1.1', 'B'],
    ]);
  });

  it('leaves out a heading with no text, as the contents block does', () => {
    expect(numbers(heading('A'), heading(''), heading('  ', 2), heading('B'))).toEqual([
      ['1', 'A'],
      ['2', 'B'],
    ]);
  });

  it('is read once for one version of a document', () => {
    const one = doc(heading('A'), paragraph('x'));
    expect(outlineOf(one)).toBe(outlineOf(one));
  });
});

describe('the key of an entry, which stays with its heading', () => {
  const node = (name: string) => doc(heading(name)).firstChild!;
  const [a, b, c, added] = ['A', 'B', 'C', 'New'].map(node) as [PMNode, PMNode, PMNode, PMNode];

  it('is kept while headings are added above and removed', () => {
    const keys = keyKeeper();
    expect(keys([a, b, c])).toEqual([1, 2, 3]);
    expect(keys([added, a, b, c])).toEqual([4, 1, 2, 3]);
    expect(keys([added, b, c])).toEqual([4, 2, 3]);
    expect(keys([added, b])).toEqual([4, 2]);
  });

  it('is taken, by one not known, from the place after the last that is', () => {
    const keys = keyKeeper();
    keys([a, b, c]);
    const renamed = node('B, again');
    expect(keys([a, renamed, c])).toEqual([1, 2, 3]);
    expect(keys([node('A, again'), renamed, c])).toEqual([1, 2, 3]);
  });

  it('is one entry’s alone, where one node stands twice', () => {
    const keys = keyKeeper();
    keys([a]);
    expect(new Set(keys([a, a])).size).toBe(2);
  });
});

describe('the entry that is the reader’s', () => {
  const headings = [{ pos: 10 }, { pos: 20 }, { pos: 30 }];

  it('is the last heading that starts before the cursor, and none above the first', () => {
    for (const [head, index] of [
      [0, -1],
      [10, -1],
      [11, 0],
      [20, 0],
      [21, 1],
      [31, 2],
      [1000, 2],
    ]) {
      expect(headingAtCursor(headings, head!), String(head)).toBe(index);
    }
    expect(headingAtCursor([], 5)).toBe(-1);
  });

  it('by the page is the last heading that has passed the line, the first above it, none where there is none', () => {
    const at = (...tops: number[]) => headingAtLine(tops.length, (index) => tops[index]!, 300);
    expect(at(400, 900)).toBe(0);
    expect(at(-50, 300, 301)).toBe(1);
    expect(at(-500, -20, 100)).toBe(2);
    expect(at()).toBe(-1);
  });

  it('measures few of the headings of a long document', () => {
    let asked = 0;
    const found = headingAtLine(
      500,
      (index) => {
        asked += 1;
        return (index - 250) * 40;
      },
      300,
    );
    expect(found).toBe(257);
    expect(asked).toBeLessThanOrEqual(10);
  });
});

describe('the words of the box, /4’s own', () => {
  it('are the button’s two names, the heading and the empty states', () => {
    expect(CONTENTS_TEXT).toEqual({ show: 'Show table of contents', hide: 'Hide table of contents' });
    expect(TOC_TITLE).toBe('Table of contents');
    expect(tocEmpty(true)).toBe(
      'No headings yet. This list shows each heading of the document. Add a heading to the document to list it here.',
    );
    expect(tocEmpty(false)).toBe('No headings yet. This list shows each heading of the document.');
  });
});
