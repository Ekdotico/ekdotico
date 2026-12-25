// What find and replace does to the text (FR-ED-50; src/app/(app)/documents/[id]/find-plugin.ts), and the keys that
// open it (shortcuts.ts). The state is the document's own schema with the plugin and no page: a replacement is asked
// of a stand-in for the view that applies what it is given, which is all `replaceOne` and `replaceAll` ask of it.
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  findKey,
  findPlugin,
  replaceAll,
  replaceOne,
} from '../../src/app/(app)/documents/[id]/find-plugin.ts';
import { NO_OPTIONS, type FindOptions } from '../../src/app/(app)/documents/[id]/find-text.ts';
import { findKeyOf } from '../../src/app/(app)/documents/[id]/shortcuts.ts';

const schema = getSchema(extensions(new Y.Doc()));
type Json = {
  type: string;
  attrs?: Record<string, number>;
  content?: Json[];
  text?: string;
  marks?: { type: string }[];
};
const t = (text: string, ...marks: string[]): Json => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: Json[]): Json => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const doc = (...content: Json[]): PMNode => schema.nodeFromJSON({ type: 'doc', content });

/** A view that applies each transaction it is given, and nothing of a page. */
function stand(node: PMNode, more: Plugin[] = [], editable = true) {
  const view = {
    state: EditorState.create({ doc: node, plugins: [findPlugin(), ...more] }),
    editable,
    dom: { getBoundingClientRect: () => ({ height: 0 }) },
    isDestroyed: false,
    dispatch(tr: Parameters<EditorState['apply']>[0]) {
      this.state = this.state.apply(tr);
    },
  };
  return view as typeof view & EditorView;
}

const look = (view: ReturnType<typeof stand>, query: string, more: Partial<FindOptions> = {}) =>
  view.dispatch(
    view.state.tr.setMeta(findKey, {
      options: { ...NO_OPTIONS, query, ...more },
      window: [0, view.state.doc.content.size],
    }),
  );
const held = (view: ReturnType<typeof stand>) => findKey.getState(view.state)!;
const text = (view: ReturnType<typeof stand>) => view.state.doc.textContent;

describe('the matches', () => {
  it('are decorations: the text is not written', () => {
    const view = stand(doc(p(t('one cat, two cats'))));
    const before = view.state.doc;
    look(view, 'cat');
    expect(held(view).found.matches).toHaveLength(2);
    expect(view.state.doc).toBe(before);
  });

  it('tell the current one from the rest, as an attribute and not a colour alone', () => {
    const view = stand(doc(p(t('cat cat cat'))));
    look(view, 'cat');
    const drawn = held(view)
      .decorations.find()
      .map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-find']);
    expect(drawn.sort()).toEqual(['current', 'match', 'match']);
  });

  it('move with the text of another writer, and are dropped where their text is taken out', () => {
    const view = stand(doc(p(t('cat and cat and cat'))));
    look(view, 'cat');
    expect(held(view).found.matches).toHaveLength(3);
    // The second is deleted by someone else, and a word is put before the first.
    const [, second] = held(view).found.matches;
    view.dispatch(view.state.tr.delete(second!.from, second!.to).insertText('the ', 1));
    const now = held(view);
    expect(now.stale).toBe(true);
    expect(now.found.matches.map((m) => view.state.doc.textBetween(m.from, m.to))).toEqual(['cat', 'cat']);
  });

  // `@tiptap/y-tiptap` applies each change of another writer as ONE replace of the whole text, which a step map reads
  // as every place deleted (the end-to-end test of find has the real binding; this is its shape).
  const whole = (view: ReturnType<typeof stand>, next: PMNode, undo = false) =>
    view.dispatch(
      view.state.tr
        .replaceWith(0, view.state.doc.content.size, next.content)
        .setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: undo }),
    );
  const recount = (view: ReturnType<typeof stand>) =>
    view.dispatch(view.state.tr.setMeta(findKey, { recount: {}, window: [0, 999] }));
  const places = (view: ReturnType<typeof stand>) => held(view).found.matches.map((m) => m.from);
  const porches = () => [p(t('porch one')), p(t('porch two')), p(t('porch three')), p(t('far away'))];

  describe('never keep the result the person is at on a paragraph that is not the one they were in', () => {
    it('when another writer takes out a paragraph whose neighbour begins with the same words', () => {
      for (const [one, two, query] of [
        ['The end came.', 'The dog ran.', 'The'],
        ['cat one', 'cat two', 'cat'],
      ] as const) {
        const view = stand(doc(p(t(one)), p(t(two))));
        look(view, query);
        expect(held(view).current).toBe(0);
        whole(view, doc(p(t(two))));
        // The result in the paragraph that is gone is lost and said; the neighbour's own stays, in its new place.
        expect(held(view)).toMatchObject({ current: -1, lost: true });
        expect(places(view)).toEqual([1]);
        expect(replaceOne(view, 'DOG')).toEqual({ not: 'lost' });
        expect(text(view)).toBe(two);
      }
    });

    it('when a paragraph goes from the front and another is added at the back', () => {
      const [a, b, c] = [p(t('The end came.')), p(t('The dog ran.')), p(t('The cat sat.'))];
      const view = stand(doc(a, b, c));
      look(view, 'The');
      whole(view, doc(b, c, p(t('The fox hid.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      // The two paragraphs that stood are paired with themselves, and the new one is not counted until the recount.
      expect(places(view)).toEqual([1, 15]);
      // And where the person was in the paragraph that is now the first, they still are.
      const second = stand(doc(a, b, c));
      look(second, 'The');
      second.dispatch(second.state.tr.setMeta(findKey, { current: 1 }));
      whole(second, doc(b, c, p(t('The fox hid.'))));
      expect(held(second)).toMatchObject({ current: 0, lost: false });
    });

    it('when one paragraph is taken out and the next is changed in the same change', () => {
      const view = stand(doc(p(t('The end came.')), p(t('The dog ran.'))));
      look(view, 'The');
      whole(view, doc(p(t('The dog sat.')), p(t('The fox hid.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(places(view)).toEqual([]);
    });

    it('when a paragraph is written over by another that shares its first words', () => {
      const view = stand(doc(p(t('The end came.'))));
      look(view, 'The');
      whole(view, doc(p(t('The dog ran home.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
    });

    it('but a letter typed in one paragraph moves nothing in it, and a paragraph put between is not an edit of any', () => {
      const view = stand(doc(p(t('The end came.')), p(t('The dog ran.'))));
      look(view, 'The');
      whole(view, doc(p(t('The end came!')), p(t('The dog ran.'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(places(view)).toEqual([1, 16]);
      whole(view, doc(p(t('The end came!')), p(t('Between.')), p(t('The dog ran.'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(places(view)).toEqual([1, 26]);
    });
  });

  // The server sends as one change what it reads in one turn: two writers' keys, or one writer's in two blocks.
  describe('neighbouring blocks changed in one change keep the results that were not touched', () => {
    const heading = (words: string): Json => ({ type: 'heading', attrs: { level: 2 }, content: [t(words)] });
    const item = (words: string): Json => ({ type: 'listItem', content: [p(t(words))] });
    const list = (...items: Json[]): Json => ({ type: 'bulletList', content: items });
    const atNow = (view: ReturnType<typeof stand>) =>
      held(view).found.matches.map((m) => view.state.doc.textBetween(m.from, m.to));

    it('keeps the current result under a heading typed in by the same change, and counts the part again', () => {
      const view = stand(doc(heading('cat heading'), p(t('cat body cat'))));
      look(view, 'cat', { scope: 'text' });
      expect(held(view).current).toBe(0);
      whole(view, doc(heading('cat cat heading'), p(t('cat cat body cat'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      recount(view);
      expect(held(view)).toMatchObject({ current: 0, lost: false, stale: false });
      expect(held(view).found.matches).toHaveLength(3);
      // The heading is one place further on than it was, and the result the person is at has moved with its block.
      expect(places(view)[0]).toBe(1 + 'cat cat heading'.length + 2);
    });

    it('keeps the current result in the second of two list items typed in by the same change', () => {
      const view = stand(doc(list(item('one cat sat'), item('two cat ran'))));
      look(view, 'cat');
      view.dispatch(view.state.tr.setMeta(findKey, { current: 1 }));
      whole(view, doc(list(item('one cat sat.'), item('so two cat ran'))));
      expect(held(view)).toMatchObject({ current: 1, lost: false });
      expect(atNow(view)).toEqual(['cat', 'cat']);
    });

    it('keeps the current result where the neighbouring block was written over by the same change', () => {
      const view = stand(doc(heading('cat heading'), p(t('the cat body is long'))));
      look(view, 'cat');
      view.dispatch(view.state.tr.setMeta(findKey, { current: 1 }));
      whole(view, doc(heading('Methods'), p(t('the cat body is long!'))));
      // The heading's own result is gone with its words; the one the person is at is untouched.
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(atNow(view)).toEqual(['cat']);
    });

    it('loses the current result, and says so, where its own word was changed or removed', () => {
      for (const body of ['cXat body and more', ' body and more']) {
        const view = stand(doc(heading('cat heading'), p(t('cat body and more'))));
        look(view, 'cat');
        view.dispatch(view.state.tr.setMeta(findKey, { current: 1 }));
        whole(view, doc(heading('cat heading.'), p(t(body))));
        expect(held(view)).toMatchObject({ current: -1, lost: true });
        // The heading's result, which nobody touched, stays.
        expect(atNow(view)).toEqual(['cat']);
        expect(replaceOne(view, 'dog')).toEqual({ not: 'lost' });
      }
    });

    const part = (n: string) => `The cat plan, part ${n}, is ready.`;

    // The first is gone, the second has a letter more, and a third stands after it: as many blocks as before, and the
    // first looks like an edit of what stands where it did. The third is unlike the two, or like them.
    const takenOut = ['Far away.', part('3')];

    it('carries no result to a neighbour where one paragraph is taken out and another put in after the next', () => {
      for (const third of takenOut) {
        const view = stand(doc(p(t(part('1'))), p(t(part('2')))));
        look(view, 'cat');
        expect(held(view).current).toBe(0);
        whole(view, doc(p(t(part('2a'))), p(t(third))));
        expect(held(view), third).toMatchObject({ current: -1, lost: true });
        expect(places(view)).toEqual([]);
      }
    });

    it('carries no result to a neighbouring list item where one is taken out and another put in', () => {
      for (const third of takenOut) {
        const view = stand(doc(list(item(part('1')), item(part('2')))));
        look(view, 'cat');
        expect(held(view).current).toBe(0);
        whole(view, doc(list(item(part('2a')), item(third))));
        expect(held(view), third).toMatchObject({ current: -1, lost: true });
        expect(places(view)).toEqual([]);
      }
    });

    it('looks inside a list item: one that was written over within leaves no item of its list paired', () => {
      const view = stand(doc(list(item(part('1')), item('Dogs bark at night.'))));
      look(view, 'cat');
      // The first is taken out, the second is written into something like it, and an unlike one is put in after.
      whole(view, doc(list(item(part('2')), item('Far away.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(places(view)).toEqual([]);
    });

    const titled = (n: string) => heading(`The cat plan, part ${n}`);
    const under = (n: string) => p(t(`The cat plan, part ${n}`));
    const quote = (...content: Json[]): Json => ({ type: 'blockquote', content });

    // The person's words are still there, in a block of another kind, and a block like the old one stands in its
    // place: the order alone would leave the result on that one.
    it.each([
      {
        name: 'a heading turned into a paragraph',
        from: [titled('1'), under('2')],
        to: [titled('3'), under('1')],
        current: 0,
      },
      {
        name: 'the second of two like headings, where unchanged blocks cross',
        from: [titled('1'), titled('1'), under('2'), p(t('sat dog'))],
        to: [titled('1, again'), titled('1'), titled('2'), p(t('sat')), p(t('dog'))],
        current: 1,
      },
      {
        name: 'a heading turned into a list item',
        from: [titled('1'), p(t('Dogs bark.'))],
        to: [titled('3'), list(item('The cat plan, part 1'))],
        current: 0,
      },
      {
        name: 'a quotation taken out of its marks',
        from: [quote(under('1')), p(t('Dogs bark.'))],
        to: [quote(under('3')), under('1')],
        current: 0,
      },
      {
        name: 'a heading turned into a paragraph inside a quotation',
        from: [quote(titled('1')), quote(under('2'))],
        to: [quote(titled('3')), quote(under('1'))],
        current: 0,
      },
      {
        name: 'a heading turned into a paragraph in bold',
        from: [titled('1'), p(t('Dogs bark.'))],
        to: [titled('3'), p(t('The cat plan, part 1', 'bold'))],
        current: 0,
      },
      {
        name: 'a heading turned into a paragraph that is a link',
        from: [titled('1'), p(t('Dogs bark.'))],
        to: [titled('3'), p(t('The cat plan, part 1', 'link'))],
        current: 0,
      },
      {
        name: 'a heading turned into a paragraph with a line break at each end',
        from: [titled('1'), p(t('Dogs bark.'))],
        to: [titled('3'), p({ type: 'hardBreak' }, t('The cat plan, part 1'), { type: 'hardBreak' })],
        current: 0,
      },
      {
        // The breaks are most of the block: its words changed by more than a quarter, the block by less.
        name: 'a block of line breaks that reads much as it did',
        from: [
          {
            type: 'heading',
            attrs: { level: 2 },
            content: [t('the cat'), ...Array<Json>(6).fill({ type: 'hardBreak' })],
          },
          p(t('Dogs bark.')),
        ],
        to: [
          {
            type: 'heading',
            attrs: { level: 2 },
            content: [t('the cat!'), ...Array<Json>(6).fill({ type: 'hardBreak' })],
          },
          p(t('the cow'), ...Array<Json>(6).fill({ type: 'hardBreak' })),
        ],
        current: 0,
      },
    ])('carries no result past $name', ({ from, to, current }) => {
      const view = stand(doc(p(t('Alpha.')), ...from, p(t('Omega.'))));
      look(view, 'cat');
      view.dispatch(view.state.tr.setMeta(findKey, { current }));
      whole(view, doc(p(t('Alpha.')), ...to, p(t('Omega.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(replaceOne(view, 'DOG')).toEqual({ not: 'lost' });
    });

    it('keeps the results of two table rows typed in by the same change, though one cell of theirs is alike', () => {
      const row = (...words: string[]): Json => ({
        type: 'tableRow',
        content: words.map((w) => ({ type: 'tableCell', content: [p(t(w))] })),
      });
      const grid = (...rows: Json[]): Json => ({
        type: 'tableBlock',
        content: [{ type: 'table', content: rows }, { type: 'tableCaption' }],
      });
      const view = stand(doc(grid(row('one cat sat', 'yes'), row('two cat ran', 'yes'))));
      look(view, 'cat');
      whole(view, doc(grid(row('one cat sat.', 'yes'), row('so two cat ran', 'yes'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(places(view)).toHaveLength(2);
    });

    it('keeps the result beside an empty paragraph typed into by the same change', () => {
      // An empty block would pass as any other, and has no result of its own to carry anywhere.
      const view = stand(doc(p(), p(t('the cat sat'))));
      look(view, 'cat');
      whole(view, doc(p(t('Now.')), p(t('the cat sat!'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
    });

    // A quotation of `size` paragraphs, the first of them the one that is typed in.
    const long = (first: string, size: number, other: string) =>
      quote(p(t(first)), ...Array.from({ length: size - 1 }, (_, k) => p(t(`${other} ${k}`))));
    // Two quotations changed together: each paragraph of one is compared with each of the other, both ways.
    const both = (size: number) => {
      const view = stand(doc(long('the cat sat', 250, 'first'), long('a cat ran', size, 'second')));
      look(view, 'cat');
      whole(view, doc(long('the cat sat.', 250, 'first'), long('a cat ran.', size, 'second')));
      return view;
    };

    it('keeps the results of a stretch that takes no more comparisons than one change is given', () => {
      // 2 × 250 × 300 = 150,000.
      const view = both(300);
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(places(view)).toHaveLength(2);
    });

    it('drops the results of a stretch that would take more, and says so', () => {
      // 2 × 250 × 301 = 150,500.
      const view = both(301);
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(places(view)).toEqual([]);
    });

    it('weighs a long block for its length, which a comparison may have to read through', () => {
      // 200 paragraphs of 600 characters a side: 80,000 comparisons, and ten times that for their length.
      const tail = (letter: string) => `${letter.repeat(600)}`;
      const side = (first: string, letter: string) =>
        quote(
          p(t(`${first} ${tail(letter)}`)),
          ...Array.from({ length: 199 }, (_, k) => p(t(`${k} ${tail(letter)}`))),
        );
      const view = stand(doc(side('the cat sat', 'a'), side('a cat ran', 'b')));
      look(view, 'cat');
      whole(view, doc(side('the cat sat.', 'a'), side('a cat ran.', 'b')));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
    });

    it('counts the comparisons, not the size: one large block beside a short one is still paired', () => {
      const view = stand(doc(long('the cat sat', 600, 'first'), p(t('a cat ran'))));
      look(view, 'cat');
      whole(view, doc(long('the cat sat.', 600, 'first'), p(t('a cat ran.'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(places(view)).toHaveLength(2);
    });

    it('gives no new block to two stretches, where unchanged blocks changed places', () => {
      const [a, b] = [p(t('Alpha.')), p(t('Beta.'))];
      // Two changed blocks either side of the two that changed places.
      const view = stand(doc(p(t(part('1'))), p(t(part('2'))), a, b, p(t(part('3'))), p(t(part('4')))));
      look(view, 'cat');
      whole(view, doc(b, p(t(part('5'))), p(t(part('6'))), a));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(places(view)).toEqual([]);
    });

    it('gives no new block to two stretches of one block each', () => {
      const [a, b] = [p(t('Alpha.')), p(t('Beta.'))];
      const view = stand(doc(p(t(part('1'))), a, b, p(t(part('2')))));
      look(view, 'cat');
      whole(view, doc(b, p(t(part('3'))), a));
      // One new block with the word: one result, and not two on the same letters.
      expect(places(view)).toHaveLength(1);
    });

    it('keeps nothing where both blocks are written over by others', () => {
      const view = stand(doc(p(t('The end came.')), p(t('The dog ran.')), p(t('Far.'))));
      look(view, 'The');
      whole(view, doc(p(t('The fox hid away.')), p(t('The owl flew off.')), p(t('Far.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(places(view)).toEqual([]);
    });
  });

  describe('by the identity of the blocks, at every depth', () => {
    const a = () => p(t('The end came.'));
    const b = () => p(t('The dog ran.'));
    const c = () => p(t('The cat sat.'));
    const d = () => p(t('Far away.'));

    it('keeps the result in a paragraph that another writer moved, above and below', () => {
      for (const next of [
        () => [b(), c(), a(), d()], // the person's paragraph (b) now first-but-one above
        () => [c(), b(), a(), d()],
        () => [a(), c(), d(), b()],
      ]) {
        const view = stand(doc(a(), b(), c(), d()));
        look(view, 'The');
        view.dispatch(view.state.tr.setMeta(findKey, { current: 1 }));
        whole(view, doc(...next()));
        const kept = held(view);
        expect(kept.lost).toBe(false);
        expect(kept.current).toBeGreaterThanOrEqual(0);
        const m = kept.found.matches[kept.current]!;
        expect(view.state.doc.textBetween(m.from, m.from + 12)).toBe('The dog ran.');
      }
    });

    it('loses the result of a paragraph that became two, as it cannot be told which of the two it is', () => {
      const view = stand(doc(p(t('Far.')), p(t('The dog ran far away today.')), p(t('Far too.'))));
      look(view, 'The');
      view.dispatch(view.state.tr.setMeta(findKey, { current: 0 }));
      whole(
        view,
        doc(
          p(t('Far.')),
          p(t('The dog ran far away today?')),
          p(t('The dog ran far away today!')),
          p(t('Far too.')),
        ),
      );
      expect(held(view)).toMatchObject({ current: -1, lost: true });
    });

    it('loses the result of a paragraph taken out where another is put in elsewhere in the same change', () => {
      const view = stand(doc(a(), b(), c(), d()));
      look(view, 'The');
      // The first is taken out and one is added at the end: the count of blocks is the same, every block shifted.
      whole(view, doc(b(), c(), d(), p(t('The fox hid.'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(places(view)).toHaveLength(2);
    });

    const cell = (...words: string[]): Json => ({
      type: 'tableRow',
      content: words.map((w) => ({ type: 'tableCell', content: [p(t(w))] })),
    });
    const grid = (...rows: Json[]): Json => ({
      type: 'tableBlock',
      content: [{ type: 'table', content: rows }, { type: 'tableCaption' }],
    });

    it('loses the result in a table row that another writer took out, though the next row begins with the same word', () => {
      const view = stand(doc(grid(cell('cat one', 'x'), cell('cat two', 'y'), cell('far', 'z'))));
      look(view, 'cat');
      expect(held(view).current).toBe(0);
      whole(view, doc(grid(cell('cat two', 'y'), cell('far', 'z'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
      expect(held(view).found.matches).toHaveLength(1);
    });

    it('loses the result in a list item that another writer took out, though the next begins with the same word', () => {
      const item = (words: string): Json => ({ type: 'listItem', content: [p(t(words))] });
      const list = (...items: Json[]): Json => ({ type: 'bulletList', content: items });
      const view = stand(doc(list(item('cat one'), item('cat two'), item('far'))));
      look(view, 'cat');
      whole(view, doc(list(item('cat two'), item('far'))));
      expect(held(view)).toMatchObject({ current: -1, lost: true });
    });

    it('keeps the result in a table where another writer typed in another cell', () => {
      const view = stand(doc(grid(cell('cat one', 'x'), cell('cat two', 'y'))));
      look(view, 'cat');
      view.dispatch(view.state.tr.setMeta(findKey, { current: 1 }));
      whole(view, doc(grid(cell('cat one', 'x'), cell('cat two', 'yy'))));
      expect(held(view)).toMatchObject({ current: 1, lost: false });
      expect(places(view)).toHaveLength(2);
    });

    // Where the kept match stands in the new text, and what stands there.
    const atNow = (view: ReturnType<typeof stand>) =>
      held(view).found.matches.map((m) => view.state.doc.textBetween(m.from, m.to));

    it('moves a kept match by the length of what another writer put before it in its own paragraph', () => {
      const view = stand(doc(p(t('aa cat')), p(t('far'))));
      look(view, 'cat');
      whole(view, doc(p(t('bbbbbbbb aa cat')), p(t('far'))));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(places(view)).toEqual([13]);
      expect(atNow(view)).toEqual(['cat']);
      // And shortened by a letter before it: the place moves back by that.
      whole(view, doc(p(t('bbbbbbbb a cat')), p(t('far'))));
      expect(places(view)).toEqual([12]);
      expect(atNow(view)).toEqual(['cat']);
    });

    it('keeps the matches either side of more than three hundred changed blocks, and drops those in them', () => {
      const lines = (change: (n: number) => string) => Array.from({ length: 400 }, (_, n) => p(t(change(n))));
      const view = stand(doc(...lines((n) => `line ${n} cat`)));
      look(view, 'cat');
      view.dispatch(view.state.tr.setMeta(findKey, { current: 399 }));
      whole(view, doc(...lines((n) => (n >= 20 && n < 320 ? `line ${n} cat, and more` : `line ${n} cat`))));
      // The first twenty and the last eighty blocks did not change: their results stay, the current one with them.
      expect(held(view)).toMatchObject({ current: 99, lost: false });
      const kept = held(view).found.matches;
      expect(kept).toHaveLength(100);
      expect(atNow(view).every((word) => word === 'cat')).toBe(true);
      const now = kept[99]!;
      expect(view.state.doc.textBetween(now.from - 9, now.to)).toBe('line 399 cat');
    });

    it('moves a match with the text where another writer moved a block past it', () => {
      const view = stand(doc(a(), b(), c(), d()));
      look(view, 'cat');
      expect(places(view)).toHaveLength(1);
      // The first paragraph moves to after the one with the match.
      whole(view, doc(b(), c(), a(), d()));
      expect(held(view)).toMatchObject({ current: 0, lost: false });
      expect(atNow(view)).toEqual(['cat']);
      expect(view.state.doc.textBetween(places(view)[0]! - 4, places(view)[0]!)).toBe('The ');
    });
  });

  it('drops the result the person is at where a letter is put after it in whole words, and moves to no other', () => {
    const view = stand(doc(p(t('a cat b cat c'))));
    look(view, 'cat', { wholeWord: true });
    expect(held(view)).toMatchObject({ current: 0 });
    whole(view, doc(p(t('a cats b cat c'))));
    recount(view);
    expect(held(view).found.matches).toHaveLength(1);
    expect(held(view)).toMatchObject({ current: -1, lost: true });
  });

  it('maps by the ends where the same letter stands either side of what was taken out', () => {
    const tail = ' ' + 'b'.repeat(40);
    const view = stand(doc(p(t('aaa' + tail))));
    look(view, 'a');
    whole(view, doc(p(t('aa' + tail))));
    expect(places(view)).toEqual([1, 2]);
    expect(held(view)).toMatchObject({ current: 0, lost: false });
  });

  it('stay, in their places, when another writer’s change comes as a replace of the whole text', () => {
    const view = stand(doc(...porches()));
    look(view, 'porch');
    const [first, second, third] = places(view);
    // A word is put before the first: each place moves by its length, and the one the person is at stays current.
    whole(view, doc(p(t('Ah porch one')), ...porches().slice(1)));
    expect(held(view).stale).toBe(true);
    expect(places(view)).toEqual([first! + 3, second! + 3, third! + 3]);
    expect(held(view).current).toBe(0);
    // And after the last match, nothing moves.
    whole(view, doc(p(t('Ah porch one')), ...porches().slice(1, 3), p(t('far away!'))));
    expect(places(view)).toEqual([first! + 3, second! + 3, third! + 3]);
    expect(held(view)).toMatchObject({ current: 0, lost: false });
  });

  it('with a change under the current result: none is current, the count says so, and nothing is replaced until the person steps', () => {
    const view = stand(doc(...porches()));
    look(view, 'porch');
    whole(view, doc(p(t('pXorch one')), ...porches().slice(1)));
    expect(held(view)).toMatchObject({ current: -1, lost: true });
    expect(held(view).found.matches).toHaveLength(2);
    // Counted again: the result nearest the caret does not become current, which would be one the person never saw.
    view.dispatch(view.state.tr.setMeta(findKey, { recount: {}, window: [0, 99] }));
    expect(held(view)).toMatchObject({ current: -1, lost: true, stale: false });
    expect(held(view).found.matches).toHaveLength(2);
    const before = view.state.doc;
    expect(replaceOne(view, 'dog')).toEqual({ not: 'lost' });
    expect(view.state.doc).toBe(before);
    // Stepping to one is choosing it.
    view.dispatch(view.state.tr.setMeta(findKey, { current: 0 }));
    expect(held(view).lost).toBe(false);
    expect(replaceOne(view, 'dog')).toEqual({ done: 1 });
    expect(text(view)).toBe('pXorch one' + 'dog two' + 'porch three' + 'far away');
  });

  it('is said when Replace is pressed while the change has not been counted again, and is replaced where the result is the same', () => {
    const view = stand(doc(...porches()));
    look(view, 'porch');
    // Far away: the same result, in the same words, so Replace writes it, though nothing had counted again.
    whole(view, doc(...porches().slice(0, 3), p(t('far away!'))));
    expect(held(view).stale).toBe(true);
    expect(replaceOne(view, 'dog')).toEqual({ done: 1 });
    expect(view.state.doc.child(0).textContent).toBe('dog one');
    // Under the current one: said, and nothing written.
    const view2 = stand(doc(...porches()));
    look(view2, 'porch');
    whole(view2, doc(p(t('pXorch one')), ...porches().slice(1)));
    const before = view2.state.doc;
    expect(replaceOne(view2, 'dog')).toEqual({ not: 'lost' });
    expect(view2.state.doc).toBe(before);
    // Replace all, where another writer has added a result since the person looked: said, and nothing written.
    const view3 = stand(doc(...porches()));
    look(view3, 'porch');
    whole(view3, doc(...porches(), p(t('one more porch'))));
    const before3 = view3.state.doc;
    expect(replaceAll(view3, 'dog')).toEqual({ not: 'changed' });
    expect(view3.state.doc).toBe(before3);
    expect(held(view3).found.matches).toHaveLength(4);
  });

  it('keep the place of the person: "12 of 30" stays "12 of 30" after another writer types far away and the count is made again', () => {
    const lines = Array.from({ length: 30 }, (_, i) => p(t(`porch ${i}`)));
    const view = stand(doc(...lines, p(t('far away'))));
    look(view, 'porch');
    view.dispatch(view.state.tr.setMeta(findKey, { current: 11 }));
    const at = held(view).found.matches[11]!;
    whole(view, doc(...lines, p(t('far away, and more'))));
    expect(held(view).current).toBe(11);
    view.dispatch(view.state.tr.setMeta(findKey, { recount: {}, window: [0, 999] }));
    expect(held(view)).toMatchObject({ current: 11, lost: false, stale: false });
    expect(held(view).found.matches).toHaveLength(30);
    expect(held(view).found.matches[11]).toEqual(at);
  });

  it('does not make a result current that appears where there was none, and does not say that anyone took it', () => {
    const view = stand(doc(p(t('far away'))));
    look(view, 'porch');
    whole(view, doc(p(t('far away')), p(t('a porch'))));
    recount(view);
    expect(held(view)).toMatchObject({ current: -1, lost: false });
    expect(held(view).found.matches).toHaveLength(1);
    // Nothing was current and nothing was taken: the press shows the one result, and writes nothing.
    expect(replaceOne(view, 'dog')).toEqual({ moved: 0 });
    expect(text(view)).toBe('far awaya porch');
    expect(held(view).current).toBe(0);
  });

  describe('the person’s own typing is never blamed on another writer', () => {
    it('in the result they are at: it is dropped quietly, and the count is of what stands', () => {
      const view = stand(doc(...porches()));
      look(view, 'porch');
      const m = held(view).found.matches[0]!;
      view.dispatch(view.state.tr.insertText('X', m.from + 2));
      expect(held(view).lost).toBe(false);
      recount(view);
      expect(held(view)).toMatchObject({ current: -1, lost: false, stale: false });
      expect(held(view).found.matches).toHaveLength(2);
      // The same when the letter is taken out again: the result is back, and nothing is current.
      view.dispatch(view.state.tr.delete(m.from + 2, m.from + 3));
      recount(view);
      expect(held(view)).toMatchObject({ current: -1, lost: false });
      expect(held(view).found.matches).toHaveLength(3);
      expect(replaceOne(view, 'dog')).toEqual({ moved: 0 });
      expect(held(view).current).toBe(0);
      // Stepping goes on from where the result stood.
      expect(held(view).lostAt).toBe(m.from);
    });

    // Replace with none current goes to the result NEAREST the caret, by distance, and not to the next one in the text.
    const caretAt = (view: ReturnType<typeof stand>, at: number) =>
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));

    it('Replace with none current goes to the result the caret is in after it is mended, not the next', () => {
      const view = stand(doc(...porches()));
      look(view, 'porch');
      const m = held(view).found.matches[0]!;
      view.dispatch(view.state.tr.insertText('X', m.from + 2));
      recount(view);
      view.dispatch(view.state.tr.delete(m.from + 2, m.from + 3));
      recount(view);
      expect(held(view).current).toBe(-1);
      // The caret is inside the first result, two letters in: the first starts before it, the second after it.
      caretAt(view, m.from + 2);
      expect(replaceOne(view, 'dog')).toEqual({ moved: 0 });
      expect(held(view).current).toBe(0);
      expect(text(view)).toBe('porch oneporch twoporch threefar away');
    });

    it('and to the one that ends at the caret, where it has just been typed, not to one far away', () => {
      const view = stand(doc(p(t('far away')), p(t('quartz one')), p(t('and quartz'))));
      look(view, 'quartz');
      // A letter of the person's own in the result they are at drops it; then they type the word where there was none.
      const m = held(view).found.matches[0]!;
      view.dispatch(view.state.tr.insertText('X', m.from + 2));
      recount(view);
      view.dispatch(view.state.tr.insertText(' quartz', 9));
      recount(view);
      expect(held(view)).toMatchObject({ current: -1, lost: false });
      expect(held(view).found.matches).toHaveLength(2);
      // The caret is after the word just typed in the first paragraph: it is the one by distance, and not the one
      // that comes next in the text.
      caretAt(view, 16);
      const typed = held(view).found.matches.findIndex((x) => x.to === 16);
      expect(typed).toBe(0);
      expect(replaceOne(view, 'dog')).toEqual({ moved: typed });
      expect(held(view).current).toBe(typed);
    });

    it('and to the nearer by distance of two, the one before the caret as well as the one after', () => {
      const view = stand(doc(p(t('cat 0123456789 cat 012 cat'))));
      look(view, 'cat');
      // The person's own letter in the first result drops it; the two that are left are five characters apart.
      view.dispatch(view.state.tr.insertText('Z', 2));
      recount(view);
      expect(held(view)).toMatchObject({ current: -1 });
      const [one, two] = held(view).found.matches;
      expect(two!.from - one!.to).toBe(5);
      // One character after the end of the first: the first, though the second is the first to start after the caret.
      caretAt(view, one!.to + 1);
      expect(replaceOne(view, 'dog')).toEqual({ moved: 0 });
      // One character before the start of the second: the second.
      view.dispatch(view.state.tr.setMeta(findKey, { current: -1 }));
      caretAt(view, two!.from - 1);
      expect(replaceOne(view, 'dog')).toEqual({ moved: 1 });
    });

    it('where the word is typed into the text, a result appears and none is current', () => {
      const view = stand(doc(p(t('far away'))));
      look(view, 'porch');
      view.dispatch(view.state.tr.insertText('porch', 1));
      recount(view);
      expect(held(view)).toMatchObject({ current: -1, lost: false });
      expect(held(view).found.matches).toHaveLength(1);
    });

    it('and neither is an undo of theirs, which the binding brings as a change of the whole text', () => {
      const view = stand(doc(...porches()));
      look(view, 'porch');
      whole(view, doc(p(t('pXorch one')), ...porches().slice(1)), true);
      recount(view);
      expect(held(view)).toMatchObject({ current: -1, lost: false });
    });
  });

  it('keep the result the person is at, and the others, where another writer edits twice far apart and not near them', () => {
    const lines = ['porch one', 'porch two', 'porch three', 'porch four', 'porch five'];
    const view = stand(doc(...lines.map((l) => p(t(l)))));
    look(view, 'porch');
    view.dispatch(view.state.tr.setMeta(findKey, { current: 2 }));
    // The first paragraph is made longer and the last is changed: one change of the whole text, with three untouched
    // paragraphs between the two edits.
    whole(
      view,
      doc(p(t('A longer first line')), ...lines.slice(1, 4).map((l) => p(t(l))), p(t('last: porch 5'))),
    );
    expect(held(view)).toMatchObject({ current: 1, lost: false, stale: true });
    expect(held(view).found.matches.map((m) => view.state.doc.textBetween(m.from, m.to))).toEqual([
      'porch',
      'porch',
      'porch',
    ]);
    recount(view);
    expect(held(view)).toMatchObject({ lost: false, stale: false });
    expect(held(view).found.matches).toHaveLength(4);
    // The result is the same paragraph's, one place earlier in the list than it was.
    expect(
      view.state.doc.textBetween(
        held(view).found.matches[held(view).current]!.from,
        held(view).found.matches[held(view).current]!.from + 11,
      ),
    ).toBe('porch three');
  });

  it('say so where another writer’s two edits take the result the person is at, and no other', () => {
    const lines = ['porch one', 'porch two', 'porch three', 'porch four', 'porch five'];
    const view = stand(doc(...lines.map((l) => p(t(l)))));
    look(view, 'porch');
    view.dispatch(view.state.tr.setMeta(findKey, { current: 4 }));
    whole(view, doc(p(t('porch 1!')), ...lines.slice(1, 4).map((l) => p(t(l))), p(t('pXorch five'))));
    expect(held(view)).toMatchObject({ current: -1, lost: true });
    recount(view);
    expect(held(view)).toMatchObject({ current: -1, lost: true });
    expect(held(view).found.matches).toHaveLength(4);
  });

  it('are counted again when asked, and the count is then no longer stale', () => {
    const view = stand(doc(p(t('cat'))));
    look(view, 'cat');
    view.dispatch(view.state.tr.insertText(' cat', view.state.doc.content.size - 1));
    expect(held(view).stale).toBe(true);
    view.dispatch(view.state.tr.setMeta(findKey, { recount: {}, window: [0, 99] }));
    expect(held(view).stale).toBe(false);
    expect(held(view).found.matches).toHaveLength(2);
  });
});

describe('replace', () => {
  it('one: replaces the current match and no other, as one transaction that one undo takes back', () => {
    const view = stand(doc(p(t('cat cat'))));
    look(view, 'cat');
    let dispatched = 0;
    const apply = view.dispatch.bind(view);
    view.dispatch = (tr) => {
      dispatched += 1;
      apply(tr);
    };
    expect(replaceOne(view, 'dog')).toEqual({ done: 1 });
    expect(dispatched).toBe(1);
    expect(text(view)).toBe('dog cat');
  });

  it('all: replaces every match in one transaction', () => {
    const view = stand(doc(p(t('cat cat')), p(t('a cat'))));
    look(view, 'cat');
    let dispatched = 0;
    const apply = view.dispatch.bind(view);
    view.dispatch = (tr) => {
      dispatched += 1;
      apply(tr);
    };
    expect(replaceAll(view, 'dog')).toEqual({ done: 3 });
    expect(dispatched).toBe(1);
    expect(text(view)).toBe('dog doga dog');
    // The matches are counted again from what is written.
    expect(held(view).found.matches).toHaveLength(0);
  });

  /** The steps of the transactions that a view is given. */
  const steps = (view: ReturnType<typeof stand>) => {
    const seen: number[] = [];
    const apply = view.dispatch.bind(view);
    view.dispatch = (tr) => {
      seen.push(tr.steps.length);
      apply(tr);
    };
    return seen;
  };

  it('all: writes one step for each block that holds a match, however many matches there are', () => {
    // The editor's own handling of a transaction takes time with the square of its steps (Tiptap's getChangedRanges).
    const view = stand(doc(p(t('cat '.repeat(500))), p(t('no')), p(t('cat '.repeat(500)))));
    look(view, 'cat');
    const seen = steps(view);
    expect(replaceAll(view, 'dog')).toEqual({ done: 1000 });
    expect(seen).toEqual([2]);
    expect(view.state.doc.child(0).textContent).toBe('dog '.repeat(500));
  });

  it('writes a replacement of another length where it stood, from the end and from the start of the block', () => {
    const view = stand(doc(p(t('cat cat cat')), p(t('a cat b'))));
    look(view, 'cat');
    expect(replaceAll(view, 'bird')).toEqual({ done: 4 });
    expect(view.state.doc.child(0).textContent).toBe('bird bird bird');
    expect(view.state.doc.child(1).textContent).toBe('a bird b');
    const view2 = stand(doc(p(t('cat cat cat'))));
    look(view2, 'cat');
    expect(replaceAll(view2, 'x')).toEqual({ done: 3 });
    expect(text(view2)).toBe('x x x');
  });

  it('writes what lies between the matches of a block as it was: marks, a line break, and each match’s first mark', () => {
    const view = stand(
      doc(p(t('cat', 'bold'), t(' and '), { type: 'hardBreak' }, t('cat and ', 'italic'), t('cat'))),
    );
    look(view, 'cat');
    expect(replaceAll(view, 'dog')).toEqual({ done: 3 });
    const shape = view.state.doc.firstChild!.children.map((n) => [
      n.type.name === 'text' ? n.text : n.type.name,
      n.marks.map((m) => m.type.name),
    ]);
    expect(shape).toEqual([
      ['dog', ['bold']],
      [' and ', []],
      ['hardBreak', []],
      ['dog and ', ['italic']],
      ['dog', []],
    ]);
  });

  it('with nothing, in a block of several matches, takes each out and keeps what is between', () => {
    const view = stand(doc(p(t('a cat b cat c'))));
    look(view, 'cat');
    expect(replaceAll(view, '')).toEqual({ done: 2 });
    expect(text(view)).toBe('a  b  c');
  });

  it('keeps the marks of the text it replaces', () => {
    const view = stand(doc(p(t('a '), t('cat', 'bold'), t(' b'))));
    look(view, 'cat');
    replaceAll(view, 'dog');
    const bold = view.state.doc.firstChild!.child(1);
    expect([bold.text, bold.marks.map((m) => m.type.name)]).toEqual(['dog', ['bold']]);
  });

  it('with nothing writes nothing but takes the text out, and leaves the paragraph that held only it', () => {
    const view = stand(doc(p(t('cat')), p(t('two'))));
    look(view, 'cat');
    expect(replaceAll(view, '')).toEqual({ done: 1 });
    expect(view.state.doc.childCount).toBe(2);
    expect(view.state.doc.child(0).textContent).toBe('');
  });

  it('writes the sign $ as typed in plain text', () => {
    const view = stand(doc(p(t('cat'))));
    look(view, 'cat');
    replaceAll(view, '$&$1');
    expect(text(view)).toBe('$&$1');
  });

  it('never writes over text that changed since it was found', () => {
    const view = stand(doc(p(t('cat and cat'))));
    look(view, 'cat');
    // Another writer's change in the second match, which the plugin moved but has not counted again.
    const [, second] = held(view).found.matches;
    view.dispatch(view.state.tr.insertText('d', second!.from + 1, second!.from + 2));
    const before = view.state.doc;
    expect(replaceAll(view, 'dog')).toEqual({ not: 'changed' });
    expect(view.state.doc).toBe(before);
    // Counted again at once: the next press works on what is there.
    expect(held(view).stale).toBe(false);
    expect(replaceAll(view, 'dog')).toEqual({ done: 1 });
    expect(text(view)).toBe('dog and cdt');
  });

  it('never writes over text that changed under the current match', () => {
    const view = stand(doc(p(t('cat'))));
    look(view, 'cat');
    const m = held(view).found.matches[0]!;
    // A letter inside the match: the match moves to the same places, and the text under it is another.
    view.dispatch(view.state.tr.insertText('o', m.from + 1, m.to - 1));
    expect(replaceOne(view, 'dog')).toEqual({ not: 'changed' });
    expect(text(view)).toBe('cot');
  });

  it('is refused for a document that cannot be edited', () => {
    const view = stand(doc(p(t('cat'))), [], false);
    look(view, 'cat');
    expect(replaceAll(view, 'dog')).toEqual({ not: 'unavailable' });
    expect(replaceOne(view, 'dog')).toEqual({ not: 'unavailable' });
    expect(text(view)).toBe('cat');
  });

  it('says so when the editor refuses the change, as it does at a limit of the document', () => {
    const closed = new Plugin({ filterTransaction: (tr) => !tr.docChanged });
    const view = stand(doc(p(t('cat'))), [closed]);
    look(view, 'cat');
    expect(replaceAll(view, 'dog')).toEqual({ not: 'refused' });
    expect(text(view)).toBe('cat');
  });

  it('with nothing found does nothing', () => {
    const view = stand(doc(p(t('cat'))));
    look(view, 'bird');
    expect(replaceAll(view, 'dog')).toEqual({ not: 'nothing' });
    expect(replaceOne(view, 'dog')).toEqual({ not: 'nothing' });
  });

  it('with a pattern: the groups are those of the text as written', () => {
    const view = stand(doc(p(t('Ab-cd'))));
    look(view, '(\\w+)-(\\w+)', { regex: true });
    replaceAll(view, '$2-$1');
    expect(text(view)).toBe('cd-Ab');
  });

  it('keeps the selection of the person where it was, as a plain move of the caret', () => {
    const view = stand(doc(p(t('abc cat'))));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    look(view, 'cat');
    expect(view.state.selection.from).toBe(2);
  });
});

describe('the keys that open it (FR-ED-13)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const key = (init: Partial<KeyboardEvent>) =>
    ({
      key: '',
      code: '',
      altKey: false,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      ...init,
    }) as KeyboardEvent;

  it('on an Apple platform: Cmd and F is find, Cmd, Alt and F is replace, and Ctrl and H is the Mac’s own', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    expect(findKeyOf(key({ key: 'f', code: 'KeyF', metaKey: true }))).toBe('find');
    // Alt changes the letter an Apple keyboard types: the physical key is what is read.
    expect(findKeyOf(key({ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }))).toBe('replace');
    expect(findKeyOf(key({ key: 'h', code: 'KeyH', ctrlKey: true }))).toBeNull();
    expect(findKeyOf(key({ key: 'f', code: 'KeyF', ctrlKey: true }))).toBeNull();
  });

  it('elsewhere: Ctrl and F is find, Ctrl and H is replace, and Alt is not asked for', () => {
    vi.stubGlobal('navigator', { platform: 'Win32' });
    expect(findKeyOf(key({ key: 'f', code: 'KeyF', ctrlKey: true }))).toBe('find');
    expect(findKeyOf(key({ key: 'h', code: 'KeyH', ctrlKey: true }))).toBe('replace');
    expect(findKeyOf(key({ key: 'f', code: 'KeyF', ctrlKey: true, altKey: true }))).toBeNull();
    expect(findKeyOf(key({ key: 'f', code: 'KeyF', ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('on a Greek layout: the physical key stands in for the letter', () => {
    vi.stubGlobal('navigator', { platform: 'Win32' });
    expect(findKeyOf(key({ key: 'φ', code: 'KeyF', ctrlKey: true }))).toBe('find');
  });

  it('does not take a letter alone', () => {
    vi.stubGlobal('navigator', { platform: 'Win32' });
    expect(findKeyOf(key({ key: 'f', code: 'KeyF' }))).toBeNull();
  });
});
