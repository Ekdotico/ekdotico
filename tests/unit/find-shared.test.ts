// Replace all, written to the SHARED document (FR-ED-50; src/app/(app)/documents/[id]/find-plugin.ts, `writeShared`).
// Each client is the page's own schema, extensions and collaboration binding on its own Yjs document, with the find
// plugin, and updates pass between the documents in the order a test chooses (as in footnote-collab.test.ts). What is
// asked is what the other writers hold after the two meet: the binding of `@tiptap/y-tiptap` does not send the steps
// of a transaction but one change for each run of text, from its first changed character to its last, which undoes
// what another writer did between two matches unless the replacement is written to the shared document itself.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey, yUndoPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions, holdBinding } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { findKey, findPlugin, replaceAll } from '../../src/app/(app)/documents/[id]/find-plugin.ts';
import { NO_OPTIONS, type FindOptions } from '../../src/app/(app)/documents/[id]/find-text.ts';

type Json = JSONContent;
const t = (text: string, ...marks: string[]): Json => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: Json[]): Json => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const br: Json = { type: 'hardBreak' };

/** One client: an editor on its own document, bound to it as the page binds it, with the find plugin. */
function client(document: Y.Doc) {
  let refusing = false;
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    extensions: extensions(document),
  });
  // A plugin that refuses what the writer asks for, as a limit of the document does, and takes what the binding brings.
  const limit = new Plugin({
    filterTransaction: (tr) => !refusing || !tr.docChanged || tr.getMeta(ySyncPluginKey) !== undefined,
  });
  editor.view.updateState(
    editor.state.reconfigure({ plugins: [...editor.extensionManager.plugins, findPlugin(), limit] }),
  );
  const { binding } = ySyncPluginKey.getState(editor.state) as { binding: ProsemirrorBinding };
  const view = {
    get state() {
      return editor.state;
    },
    dispatch: (transaction: Transaction) => editor.view.dispatch(transaction),
    hasFocus: () => false,
    editable: true,
  };
  // What `replaceAll` asks of the view: a page has none here, so its text is not in sight and all of it is drawn.
  const standIn = {
    get state() {
      return editor.state;
    },
    dispatch: (transaction: Transaction) => editor.view.dispatch(transaction),
    editable: true,
    isDestroyed: false,
    dom: { getBoundingClientRect: () => ({ height: 0 }) },
  } as never;
  holdBinding(view as never, vi.fn(), vi.fn());
  binding.initView(view as never);
  binding._forceRerender();
  return {
    document,
    editor,
    /** A change of this writer's: applied in the editor, and written to the shared document. */
    write(make: (tr: Transaction) => Transaction) {
      editor.view.dispatch(make(editor.state.tr));
      binding.mux(() => binding._prosemirrorChanged(editor.state.doc));
    },
    get doc(): PMNode {
      return editor.state.doc;
    },
    look(query: string, more: Partial<FindOptions> = {}) {
      editor.view.dispatch(
        editor.state.tr.setMeta(findKey, {
          options: { ...NO_OPTIONS, query, ...more },
          window: [0, editor.state.doc.content.size],
        }),
      );
    },
    refuse: (on: boolean) => {
      refusing = on;
    },
    replaceAll: (replacement: string) => replaceAll(standIn, replacement),
    undo: () => editor.commands.undo(),
  };
}
type Client = ReturnType<typeof client>;

const undoManagerOf = (made: Client) =>
  (yUndoPluginKey.getState(made.editor.state) as { undoManager: Y.UndoManager }).undoManager;

function opened(content: Json[]): [Client, Client] {
  const first = new Y.Doc();
  const writer = client(first);
  writer.write((tr) =>
    tr.replaceWith(
      0,
      tr.doc.content.size,
      writer.editor.schema.nodeFromJSON({ type: 'doc', content }).content,
    ),
  );
  const second = new Y.Doc();
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
  const other = client(second);
  for (const each of [writer, other]) undoManagerOf(each).clear();
  return [writer, other];
}

function exchange(...clients: Client[]) {
  for (let round = 0; round < 3; round += 1) {
    for (const from of clients) {
      for (const to of clients) {
        if (from === to) continue;
        Y.applyUpdate(
          to.document,
          Y.encodeStateAsUpdate(from.document, Y.encodeStateVector(to.document)),
          'peer',
        );
      }
    }
  }
}

const same = (a: Client, b: Client) =>
  expect(JSON.stringify(a.doc.toJSON())).toBe(JSON.stringify(b.doc.toJSON()));
/** The paragraphs as `text` with a mark's words in `*`. */
const shown = (node: PMNode) =>
  node.children
    .map((block) =>
      block.children
        .map((c) => (c.isText ? (c.marks.some((m) => m.type.name === 'bold') ? `*${c.text}*` : c.text) : '/'))
        .join(''),
    )
    .join(' | ');

describe('Replace all, written to the shared document', () => {
  it('keeps what another writer did between two matches, if it has not yet reached this one', () => {
    const [mine, theirs] = opened([p(t('cat one two three cat four five cat'))]);
    // The other writer, offline: takes out "two", writes "NEW" there, and makes "five" bold.
    theirs.write((tr) => tr.replaceWith(9, 12, theirs.editor.schema.text('NEW')));
    theirs.write((tr) => tr.addMark(28, 32, theirs.editor.schema.marks.bold!.create()));
    expect(shown(theirs.doc)).toBe('cat one NEW three cat four *five* cat');
    mine.look('cat');
    expect(mine.replaceAll('dog')).toEqual({ done: 3 });
    expect(shown(mine.doc)).toBe('dog one two three dog four five dog');
    exchange(mine, theirs);
    expect(shown(mine.doc)).toBe('dog one NEW three dog four *five* dog');
    same(mine, theirs);
  });

  it('is one undo, which gives back everything of the person and nothing of another writer', () => {
    const [mine, theirs] = opened([p(t('cat one two three cat four five cat')), p(t('a cat'))]);
    mine.look('cat');
    expect(mine.replaceAll('dog')).toEqual({ done: 4 });
    theirs.write((tr) => tr.replaceWith(9, 12, theirs.editor.schema.text('NEW')));
    exchange(mine, theirs);
    expect(shown(mine.doc)).toBe('dog one NEW three dog four five dog | a dog');
    mine.undo();
    expect(shown(mine.doc)).toBe('cat one NEW three cat four five cat | a cat');
    exchange(mine, theirs);
    same(mine, theirs);
    expect(undoManagerOf(mine).undoStack).toHaveLength(0);
  });

  it('writes what the editor would: marks of the first character, a line break, adjacent matches, nothing', () => {
    const content = [
      p(t('x '), t('cat', 'bold'), t(' y cat'), br, t('cat cat'), t(' a'), t('c', 'italic'), t('at b')),
      p(t('catcatcat')),
      p(t('a cat')),
    ];
    const [mine, theirs] = opened(content);
    mine.look('cat');
    expect(mine.replaceAll('dog')).toEqual({ done: 9 });
    expect(shown(mine.doc)).toBe('x *dog* y dog/dog dog adog b | dogdogdog | a dog');
    exchange(mine, theirs);
    same(mine, theirs);
  });

  it('takes the marks of the first character of the match, and none where it is plain', () => {
    const [mine] = opened([p(t('x '), t('cat', 'bold'), t(' y'), t(' '), t('c'), t('at', 'italic'))]);
    mine.look('cat');
    mine.replaceAll('dog');
    const json = mine.doc.toJSON().content[0].content as { text: string; marks?: { type: string }[] }[];
    expect(json.map((c) => [c.text, (c.marks ?? []).map((m) => m.type)])).toEqual([
      ['x ', []],
      ['dog', ['bold']],
      [' y dog', []],
    ]);
  });

  it('writes nothing, and says why it did not, where a limit of the document refuses it', () => {
    const [mine, theirs] = opened([p(t('cat one cat'))]);
    mine.refuse(true);
    mine.look('cat');
    expect(mine.replaceAll('dog')).toEqual({ not: 'refused' });
    expect(shown(mine.doc)).toBe('cat one cat');
    exchange(mine, theirs);
    expect(shown(theirs.doc)).toBe('cat one cat');
  });

  it('writes 10,000 matches in two seconds, and sends little more than the matches', () => {
    const content = Array.from({ length: 200 }, () => p(t('cat and '.repeat(50))));
    const [mine, theirs] = opened(content);
    mine.look('cat');
    const sent = Y.encodeStateVector(theirs.document);
    const start = performance.now();
    const result = mine.replaceAll('bird');
    const took = performance.now() - start;
    expect(result).toEqual({ done: 10_000 });
    const update = Y.encodeStateAsUpdate(mine.document, sent);
    process.stdout.write(
      `find-shared: 10000 matches in ${Math.round(took)} ms; update ${update.length} bytes\n`,
    );
    expect(took).toBeLessThan(2000);
    Y.applyUpdate(theirs.document, update);
    same(mine, theirs);
  });
});

describe('Replace all in one part of the document (D1064)', () => {
  const content = [
    { type: 'heading', attrs: { level: 2 }, content: [t('cat heading')] },
    p(t('cat one cat')),
  ];

  it('writes only there, keeps what another writer types in the same paragraph, and is one undo', () => {
    const [mine, theirs] = opened(content);
    mine.look('cat', { scope: 'text' });
    // Not yet received here: a word between the two results, and one in the heading.
    theirs.write((tr) => tr.insertText('NEW ', 18));
    expect(shown(theirs.doc)).toBe('cat heading | cat NEW one cat');
    expect(mine.replaceAll('dog')).toEqual({ done: 2 });
    exchange(mine, theirs);
    expect(shown(mine.doc)).toBe('cat heading | dog NEW one dog');
    same(mine, theirs);
    mine.undo();
    expect(shown(mine.doc)).toBe('cat heading | cat NEW one cat');
    expect(undoManagerOf(mine).undoStack).toHaveLength(0);
  });

  it('counts again in that part alone after another writer has typed the word in and outside it', () => {
    const [mine, theirs] = opened(content);
    mine.look('cat', { scope: 'headings' });
    theirs.write((tr) => tr.insertText('cat ', 18));
    theirs.write((tr) => tr.insertText('cat ', 1));
    exchange(mine, theirs);
    expect(shown(mine.doc)).toBe('cat cat heading | cat cat one cat');
    // No page draws here, so nothing has counted again since: the first press does, and writes nothing.
    expect(mine.replaceAll('dog')).toEqual({ not: 'changed' });
    expect(mine.replaceAll('dog')).toEqual({ done: 2 });
    expect(shown(mine.doc)).toBe('dog dog heading | cat cat one cat');
  });
});
