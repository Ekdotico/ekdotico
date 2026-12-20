// What find and replace does to the text (FR-ED-50; src/app/(app)/documents/[id]/find-plugin.ts), and the keys that
// open it (shortcuts.ts). The state is the document's own schema with the plugin and no page: a replacement is asked
// of a stand-in for the view that applies what it is given, which is all `replaceOne` and `replaceAll` ask of it.
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
type Json = { type: string; content?: Json[]; text?: string; marks?: { type: string }[] };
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
  const whole = (view: ReturnType<typeof stand>, next: PMNode) =>
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, next.content));
  const places = (view: ReturnType<typeof stand>) => held(view).found.matches.map((m) => m.from);
  const porches = () => [p(t('porch one')), p(t('porch two')), p(t('porch three')), p(t('far away'))];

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

  it('does not make a result current that appears where there was none', () => {
    const view = stand(doc(p(t('far away'))));
    look(view, 'porch');
    whole(view, doc(p(t('far away')), p(t('a porch'))));
    view.dispatch(view.state.tr.setMeta(findKey, { recount: {}, window: [0, 99] }));
    expect(held(view)).toMatchObject({ current: -1, lost: true });
    expect(held(view).found.matches).toHaveLength(1);
    expect(replaceOne(view, 'dog')).toEqual({ not: 'lost' });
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
