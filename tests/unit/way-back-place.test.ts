// The words that say where a person has landed, and the section a contents link leads to (FR-ED-05, FR-ED-06;
// register D662, D665; answers v4a7-way-back-words and v4a7-notice-leaves).
import { getSchema } from '@tiptap/core';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { closeSchema, extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { sectionAt } from '../../src/app/(app)/documents/[id]/place-gone-to.ts';
import {
  FOOTNOTE_GONE,
  GO_BACK,
  PLACE_GONE,
  WAY_BACK_KEY,
  youAreAt,
} from '../../src/app/(app)/documents/[id]/way-back-words.ts';

const schema: Schema = closeSchema(getSchema(extensions(new Y.Doc())));

type Json = Record<string, unknown>;
const heading = (text: string, level: number): Json => ({
  type: 'heading',
  attrs: { level },
  content: text ? [{ type: 'text', text }] : [],
});
const paragraph = (text: string): Json => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const open = (...content: Json[]) => schema.nodeFromJSON({ type: 'doc', content });

/** Where the node holding exactly these words starts, and where it ends. */
function span(doc: PMNode, words: string): { start: number; end: number } {
  let found: { start: number; end: number } | null = null;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === words) found = { start: pos, end: pos + node.nodeSize };
  });
  return found!;
}

describe('the words of the notice that says where the person has landed (D665)', () => {
  it('says the footnote by its number, the whole text', () => {
    expect(youAreAt({ footnote: { id: 'x', number: 2 } })).toBe('You are at footnote 2.');
    expect(youAreAt({ footnote: { id: 'x', number: 14 } })).toBe('You are at footnote 14.');
  });

  it('says the heading by its own words, between curly quotes, the whole text', () => {
    expect(youAreAt({ heading: { pos: 0, text: 'The inventory' } })).toBe(
      'You are at the heading “The inventory”.',
    );
  });

  it('does not cut a long heading, and says it as the contents list shows it', () => {
    const long = 'A very long heading, '.repeat(12).trim();
    expect(youAreAt({ heading: { pos: 0, text: `  ${long}\n` } })).toBe(`You are at the heading “${long}”.`);
    expect(youAreAt({ heading: { pos: 0, text: 'Two  words here' } })).toBe(
      'You are at the heading “Two words here”.',
    );
  });

  // Approved by the owner on 20 December 2026 (answer v4fn-wayback-deleted-words): no number, which another
  // footnote may now carry.
  it('says that the footnote gone to was deleted, once it is, the whole text', () => {
    expect(youAreAt({ footnote: { id: 'x', number: 2 } }, true)).toBe(
      'The footnote you went to was deleted.',
    );
    expect(youAreAt({ footnote: { id: 'x', number: 14 } }, true)).toBe(
      'The footnote you went to was deleted.',
    );
    expect(FOOTNOTE_GONE).toBe('The footnote you went to was deleted.');
    expect(youAreAt({ footnote: { id: 'x', number: 2 } }, false)).toBe('You are at footnote 2.');
  });

  it('keeps the three other texts as they were approved', () => {
    expect(WAY_BACK_KEY).toBe('Alt+F10 moves to Go back.');
    expect(GO_BACK).toBe('Go back');
    expect(PLACE_GONE).toBe('The place you left no longer exists.');
  });
});

describe('the section a contents link leads to (answer v4a7-notice-leaves)', () => {
  const doc = open(
    heading('Intro', 1),
    paragraph('one'),
    heading('Inventory', 2),
    paragraph('two'),
    heading('Detail', 3),
    paragraph('three'),
    heading('Next', 2),
    paragraph('four'),
    heading('Other', 1),
    paragraph('five'),
  );

  it('runs to the next heading of the same level, and holds the headings below it', () => {
    const { start } = span(doc, 'Inventory');
    expect(sectionAt(doc, start)).toEqual({ from: start, to: span(doc, 'Next').start });
  });

  it('runs to the next heading of a higher level too', () => {
    const { start } = span(doc, 'Detail');
    expect(sectionAt(doc, start)).toEqual({ from: start, to: span(doc, 'Next').start });
    const intro = span(doc, 'Intro').start;
    expect(sectionAt(doc, intro)).toEqual({ from: intro, to: span(doc, 'Other').start });
  });

  it('is not ended by a heading of a lower level than its own', () => {
    const { start } = span(doc, 'Next');
    expect(sectionAt(doc, start)!.to).toBe(span(doc, 'Other').start);
  });

  it('runs to the end of the document where no heading follows', () => {
    const { start } = span(doc, 'Other');
    expect(sectionAt(doc, start)).toEqual({ from: start, to: doc.content.size });
  });

  it('is ended by a heading that has no words yet', () => {
    const blank = open(heading('First', 2), paragraph('a'), heading('', 2), paragraph('b'));
    const { start } = span(blank, 'First');
    expect(sectionAt(blank, start)!.to).toBe(span(blank, '').start);
  });

  it('is ended by a heading that stands inside a quotation, which the contents list too lists', () => {
    const quoted = open(
      heading('First', 2),
      paragraph('a'),
      { type: 'blockquote', content: [heading('Inside', 2), paragraph('b')] },
      paragraph('c'),
    );
    const { start } = span(quoted, 'First');
    expect(sectionAt(quoted, start)!.to).toBe(span(quoted, 'Inside').start);
  });

  it('is ended by the list of footnotes, which is no part of the text', () => {
    const noted = open(heading('Last', 2), paragraph('words'), {
      type: 'footnotes',
      content: [
        { type: 'footnote', attrs: { id: 'a'.repeat(24) }, content: [{ type: 'text', text: 'Source' }] },
      ],
    });
    const { start } = span(noted, 'Last');
    expect(sectionAt(noted, start)).toEqual({ from: start, to: span(noted, 'words').end });
  });

  it('is none where no heading stands', () => {
    expect(sectionAt(doc, span(doc, 'one').start)).toBeNull();
    expect(sectionAt(doc, doc.content.size)).toBeNull();
  });
});
