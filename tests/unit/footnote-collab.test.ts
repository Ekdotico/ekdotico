// Footnotes written by several clients at once (FR-ED-05, FR-ED-16; docs/plan/slice-20.md,
// section 3): each client is the page's own schema, extensions and collaboration binding on its
// own Yjs document, and updates pass between the documents in the order a test chooses. What is
// asked after they have passed is that every client holds the same document (the same text, the
// same Yjs state), and that it is a document where each marker has exactly one entry and each
// entry one marker, in the order of the markers.
import { Editor, type JSONContent } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import { ySyncPluginKey, yUndoPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions, holdBinding } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  ENTRY,
  LIST,
  MARKER,
  entryOf,
  insertingFootnote,
  numbering,
} from '../../src/app/(app)/documents/[id]/footnotes.ts';
import { KEPT_CURSOR } from '../../src/app/(app)/documents/[id]/kept-cursor.ts';
import { shapeOf } from '../../src/lib/collab/shape.ts';

type Json = JSONContent;
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);
const D = 'd'.repeat(24);
const text = (words: string): Json => ({ type: 'text', text: words });
const p = (...content: Json[]): Json => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const marker = (id: string): Json => ({ type: MARKER, attrs: { id } });
const entry = (id: string, ...content: Json[]): Json => ({
  type: ENTRY,
  attrs: { id },
  ...(content.length ? { content } : {}),
});
const list = (...entries: Json[]): Json => ({ type: LIST, content: entries });

/** One client: an editor on its own document, bound to it as the page binds it. */
function client(document: Y.Doc) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    extensions: extensions(document),
  });
  // The library adds the plugins of the extensions when it makes a view, which there is none of here.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  const { binding } = ySyncPluginKey.getState(editor.state) as { binding: ProsemirrorBinding };
  const view = {
    get state() {
      return editor.state;
    },
    dispatch: (transaction: Transaction) => editor.view.dispatch(transaction),
    hasFocus: () => false,
    editable: true,
  };
  holdBinding(view as never, vi.fn(), vi.fn());
  binding.initView(view as never);
  binding._forceRerender();
  const made = {
    document,
    editor,
    /** A change of this writer's: applied in the editor, as its keys do, and written to the shared document. */
    write(make: (tr: Transaction) => Transaction) {
      editor.view.dispatch(make(editor.state.tr));
      // Inside the binding's lock, as the view of the sync plugin writes it: else the binding takes the change
      // for one that arrived, and makes the document again from the shared one.
      binding.mux(() => binding._prosemirrorChanged(editor.state.doc));
    },
    get doc(): PMNode {
      return editor.state.doc;
    },
    /** What the client holds, as one string: `[a]` a marker, `<a: words>` an entry. */
    get shown() {
      return shape(editor.state.doc);
    },
    undo: () => editor.commands.undo(),
  };
  return made;
}
type Client = ReturnType<typeof client>;

function shape(node: PMNode): string {
  if (node.isText) return node.text!;
  if (node.type.name === MARKER) return `[${String(node.attrs.id).slice(0, 1)}]`;
  const inside = node.children.map(shape).join(node.type.name === LIST ? ' ' : '');
  if (node.type.name === ENTRY) return `<${String(node.attrs.id).slice(0, 1)}: ${inside}>`;
  if (node.type.name === LIST) return `{${inside}}`;
  if (node.type.name === 'doc') return node.children.map(shape).join(' | ');
  return inside;
}

const undoManagerOf = (made: Client) =>
  (yUndoPluginKey.getState(made.editor.state) as { undoManager: Y.UndoManager }).undoManager;

/** The document with some content, as a first client made it, and the clients that open it. */
function opened(content: Json[], count = 2, ids: readonly number[] = []): Client[] {
  const first = new Y.Doc();
  const writer = client(first);
  writer.write((tr) =>
    tr.replaceWith(
      0,
      tr.doc.content.size,
      writer.editor.schema.nodeFromJSON({ type: 'doc', content }).content,
    ),
  );
  const clients = [writer];
  for (let at = 1; at < count; at += 1) {
    const document = new Y.Doc();
    Y.applyUpdate(document, Y.encodeStateAsUpdate(first));
    clients.push(client(document));
  }
  // Yjs orders two changes made at one place by the identifiers of the clients that made them, so a test that
  // asks about a race asks it in both orders by choosing them. The setup above is no change of any writer's.
  clients.forEach((each, at) => {
    if (ids[at] !== undefined) each.document.clientID = ids[at]!;
  });
  // What was written to set the document up is no step of any writer's undo.
  for (const each of clients) undoManagerOf(each).clear();
  return clients;
}

/** Every client's changes reach every other, until none has more to send. */
function exchange(...clients: Client[]) {
  for (let round = 0; round < 6; round += 1) {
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

/** Same text, same Yjs state. */
function converged(...clients: Client[]) {
  const [first, ...rest] = clients;
  for (const other of rest) {
    expect(other.shown).toBe(first!.shown);
    expect(JSON.stringify(other.doc.toJSON())).toBe(JSON.stringify(first!.doc.toJSON()));
    expect(Y.encodeStateVector(other.document)).toEqual(Y.encodeStateVector(first!.document));
    expect(other.document.getXmlFragment('default').toString()).toBe(
      first!.document.getXmlFragment('default').toString(),
    );
  }
}

/**
 * A document where each marker has one entry and each entry one marker. The order of the entries is not
 * asked: it is the order their markers had when they were made, which two writers at one place can leave
 * the other way (S20-11), and each entry is drawn with the number of its own marker whatever its place.
 */
function whole(client: Client) {
  const markers: string[] = [];
  client.doc.descendants((node) => {
    if (node.type.name === MARKER) markers.push(node.attrs.id as string);
  });
  // Entries are found wherever they stand, in any list: two writers who each made the first list leave two.
  const entries: string[] = [];
  client.doc.forEach((child) => {
    if (child.type.name === LIST) child.forEach((each) => entries.push(each.attrs.id as string));
  });
  expect([...entries].sort()).toEqual([...markers].sort());
  expect(new Set(markers).size).toBe(markers.length);
  client.doc.check();
}

/** The two orders in which Yjs can put two writers' changes made at one place, and three for three writers. */
const ORDERS = [
  [1, 2],
  [2, 1],
] as const;
const ORDERS_OF_THREE = [
  [1, 2, 3],
  [3, 2, 1],
  [2, 3, 1],
] as const;
const lists = (client: Client) => client.doc.children.filter((each) => each.type.name === LIST).length;
/** The body: the text of each block that is no list, in order. */
const bodyOf = (client: Client) =>
  client.doc.children.filter((each) => each.type.name !== LIST).map((each) => each.textContent);

/** A marker at a place in the first paragraph, as the palette puts it. */
function footnote(client: Client, id: string, at: number) {
  client.editor.commands.setTextSelection(at);
  client.write(() => insertingFootnote(client.editor.state, undefined, id)!);
}
/** A change that any writer makes next, which is what puts a list right. */
function key(client: Client, at = 1) {
  client.write((tr) => tr.insertText('.', at));
}

describe('two writers add footnotes at once (FR-ED-05, FR-ED-16)', () => {
  // Two writers who put an inline node into one run of text at once write the tail of the run twice: the
  // binding writes the node by cutting the run and writing the tail again (the same of a line break), and
  // the footnote is not the cause (S20-10). The tests that share a paragraph ask for what is the footnote's.
  const body = () => [p(text('one two three four')), p(text('five six seven eight'))];

  it('at two places: each marker has its entry, and both writers hold the same document', () => {
    const [a, b] = opened([...body(), p(marker(D)), list(entry(D, text('Dd')))]);
    exchange(a!, b!);
    footnote(a!, A, 5);
    footnote(b!, B, a!.doc.child(0).nodeSize + 6);
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    // The list is in the order Yjs gave the two entries, which are put in at one place; the text is as it was written.
    expect(a!.shown.split(' | {')[0]).toBe('one [a]two three four | five s[b]ix seven eight | [d]');
    expect([...numbering(a!.doc).keys()]).toEqual([A, B, D]);
  });

  it.each(ORDERS)(
    'at one place (clients %j): both markers stand, in the order Yjs gives them, each with its own entry',
    (...ids) => {
      const [a, b] = opened([...body(), p(marker(D)), list(entry(D, text('Dd')))], 2, ids);
      footnote(a!, A, 5);
      footnote(b!, B, 5);
      exchange(a!, b!);
      converged(a!, b!);
      // The entries may stand in the other order than their markers (S20-11): nothing reorders them, which would
      // write one in the place of another, and each is drawn with the number of its own marker.
      key(a!, 2);
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      whole(b!);
      expect(numbering(a!.doc).size).toBe(3);
    },
  );

  it.each(ORDERS)(
    'as the first footnote of the document, both at once (clients %j): two lists stand, no entry goes, and no list is deleted',
    (...ids) => {
      const [a, b] = opened(body(), 2, ids);
      footnote(a!, A, 5);
      footnote(b!, B, 15);
      exchange(a!, b!);
      converged(a!, b!);
      // Both made a list: the schema takes two, each with its entry, and nothing was written to mend it.
      expect(lists(a!)).toBe(2);
      whole(a!);
      expect(numbering(a!.doc).size).toBe(2);
      key(a!, 2);
      key(b!, 2);
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      whole(b!);
      expect(lists(a!)).toBe(2);
    },
  );

  it('with the words of the first typed in the entry of the other: they are kept where the entry stays', () => {
    const [a, b] = opened([...body(), p(marker(D)), list(entry(D, text('Dd')))]);
    footnote(a!, A, 5);
    exchange(a!, b!);
    const held = entryOf(a!.doc, A)!;
    a!.write((tr) => tr.insertText('words', held.pos + 1));
    footnote(b!, B, 15);
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(entryOf(b!.doc, A)!.node.textContent).toBe('words');
  });
});

/** A client like `client`, without the kept cursor: what the binding alone answers. */
function bare(document: Y.Doc) {
  const made = client(document);
  made.editor.view.updateState(
    made.editor.state.reconfigure({
      plugins: made.editor.state.plugins.filter(
        (each) =>
          (each as unknown as { key: string }).key !== (KEPT_CURSOR as unknown as { key: string }).key,
      ),
    }),
  );
  return made;
}
/** Two clients on one document; the second is `bare` if asked. */
function pair(content: Json[], ids: readonly number[] = [], second = client) {
  const [top] = opened(content, 1, ids);
  const document = new Y.Doc();
  Y.applyUpdate(document, Y.encodeStateAsUpdate(top!.document));
  const bottom = second(document);
  if (ids[1] !== undefined) bottom.document.clientID = ids[1]!;
  undoManagerOf(bottom).clear();
  return [top!, bottom] as const;
}
/** Each end of a client's selection: the block's place among the children of the document, its words, and the offset. */
const where = (made: Client) => {
  const { $anchor, $head } = made.editor.state.selection;
  return {
    kind: made.editor.state.selection.constructor.name,
    anchor: [$anchor.index(0), $anchor.parent.textContent, $anchor.parentOffset],
    head: [$head.index(0), $head.parent.textContent, $head.parentOffset],
  };
};
const item = (...content: Json[]): Json => ({ type: 'listItem', content: [p(...content)] });
const h = (level: number, words: string): Json => ({
  type: 'heading',
  attrs: { level },
  content: [text(words)],
});
/** The whole document written again by the other writer in one change, as `order`. */
const swapped = (content: Json[], select: (made: Client) => void, order: Json[]) => {
  const [top, bottom] = opened(content);
  select(bottom!);
  top!.write((tr) =>
    tr.replaceWith(
      0,
      tr.doc.content.size,
      top!.editor.schema.nodeFromJSON({ type: 'doc', content: order }).content,
    ),
  );
  exchange(top!, bottom!);
  return [top!, bottom!] as const;
};
/** The same change on a client with the kept cursor and on one without: both selections must agree. */
const sameAsBare = (content: Json[], select: (made: Client) => void, change: (top: Client) => void) => {
  const seen = [client, bare].map((second) => {
    const [top, bottom] = pair(content, [], second);
    select(bottom);
    change(top);
    exchange(top, bottom);
    return where(bottom);
  });
  expect(seen[0]).toEqual(seen[1]);
  return seen[0]!;
};

// The end-to-end case of footnotes.spec.ts, "two writers add footnotes at once", failed once (run 48911425396) with
// the words of one writer at the start of the entry of another. A writer's cursor in the empty entry it has just
// made, when another's new entry arrives before it in the list, stays in its own entry for as long as it waits.
describe('a writer’s cursor at the start of a new block while another adds one above it (FR-ED-05, FR-ED-16)', () => {
  /** The place at the end of a block of the body. */
  const endOf = (made: Client, index: number) => {
    let pos = 0;
    for (let at = 0; at < index; at += 1) pos += made.doc.child(at).nodeSize;
    return pos + made.doc.child(index).nodeSize - 1;
  };
  const cursorIn = (made: Client) => made.editor.state.selection.$from.parent.attrs.id as unknown;

  it.each(ORDERS)(
    'stays in its own entry, and what the writer types next goes there (clients %j)',
    (...ids) => {
      const [top, bottom] = opened(
        [
          p(text('Top paragraph')),
          p(text('Middle paragraph '), marker(C)),
          p(text('Bottom paragraph ')),
          list(entry(C, text('Middle note'))),
        ],
        2,
        ids,
      );
      footnote(bottom!, B, endOf(bottom!, 2));
      exchange(top!, bottom!);
      expect(cursorIn(bottom!)).toBe(B);
      // The other writer adds one above, whose entry goes before the others: the writer has typed nothing yet.
      footnote(top!, A, endOf(top!, 0));
      exchange(top!, bottom!);
      expect(cursorIn(bottom!)).toBe(B);
      bottom!.write((tr) => tr.insertText('Bottom note'));
      top!.write((tr) => tr.insertText('Top note'));
      exchange(top!, bottom!);
      converged(top!, bottom!);
      expect(entryOf(top!.doc, A)!.node.textContent).toBe('Top note');
      expect(entryOf(top!.doc, C)!.node.textContent).toBe('Middle note');
      expect(entryOf(top!.doc, B)!.node.textContent).toBe('Bottom note');
    },
  );

  // The binding's, and not the footnotes': the same in any block that holds blocks, here a list, and in the body.
  it.each(ORDERS)('in a list (clients %j)', (...ids) => {
    const [top, bottom] = opened(
      [{ type: 'bulletList', content: [item(text('one')), item(text('two')), item()] }, p(text('after'))],
      2,
      ids,
    );
    bottom!.editor.commands.setTextSelection(bottom!.doc.child(0).nodeSize - 3);
    top!.write((tr) =>
      tr.insert(top!.doc.child(0).child(0).nodeSize + 1, top!.editor.schema.nodeFromJSON(item())),
    );
    exchange(top!, bottom!);
    bottom!.write((tr) => tr.insertText('three'));
    exchange(top!, bottom!);
    converged(top!, bottom!);
    expect(top!.doc.child(0).children.map((each) => each.textContent)).toEqual(['one', '', 'two', 'three']);
  });
  it.each(ORDERS)('in the body (clients %j)', (...ids) => {
    const [top, bottom] = opened([p(text('one')), p(text('two')), p()], 2, ids);
    bottom!.editor.commands.setTextSelection(bottom!.doc.content.size - 1);
    top!.write((tr) => tr.insert(top!.doc.child(0).nodeSize, top!.editor.schema.nodeFromJSON(p())));
    exchange(top!, bottom!);
    bottom!.write((tr) => tr.insertText('three'));
    exchange(top!, bottom!);
    converged(top!, bottom!);
    expect(top!.doc.children.map((each) => each.textContent)).toEqual(['one', '', 'two', 'three']);
  });

  it('a selection over a whole block, when another adds a block of the same words above: typing replaces only the selection', () => {
    const [top, bottom] = opened([p(text('a')), p(text('x'))]);
    bottom!.editor.commands.setTextSelection({ from: 4, to: 5 });
    top!.write((tr) => tr.insert(3, top!.editor.schema.nodeFromJSON(p(text('x')))));
    exchange(top!, bottom!);
    expect(where(bottom!)).toEqual({ kind: 'TextSelection', anchor: [2, 'x', 0], head: [2, 'x', 1] });
    bottom!.write((tr) => tr.insertText('y'));
    exchange(top!, bottom!);
    converged(top!, bottom!);
    expect(top!.doc.children.map((each) => each.textContent)).toEqual(['a', 'x', 'y']);
  });

  it('a selection made backwards keeps its direction', () => {
    const [top, bottom] = opened([p(text('a')), p(text('xy'))]);
    bottom!.editor.commands.setTextSelection({ from: 6, to: 4 });
    expect(bottom!.editor.state.selection.anchor).toBe(6);
    top!.write((tr) => tr.insert(3, top!.editor.schema.nodeFromJSON(p(text('xy')))));
    exchange(top!, bottom!);
    expect(where(bottom!)).toEqual({ kind: 'TextSelection', anchor: [2, 'xy', 2], head: [2, 'xy', 0] });
  });

  // Where the binding's undo puts the cursor (reviewer A's M11b): an upgrade that changes the way an undo's cursor
  // comes back fails here, and does not move it silently.
  it('an undo of a new empty paragraph, after another added an empty one above it: back at the end of the block before', () => {
    const [top, bottom] = opened([p(text('Alpha one')), p(text('Beta two'))]);
    bottom!.editor.commands.setTextSelection(bottom!.doc.content.size - 1);
    bottom!.write((tr) => tr.split(bottom!.editor.state.selection.from));
    exchange(top!, bottom!);
    top!.write((tr) => tr.insert(top!.doc.child(0).nodeSize, top!.editor.schema.nodeFromJSON(p())));
    exchange(top!, bottom!);
    expect(where(bottom!).head).toEqual([3, '', 0]);
    bottom!.undo();
    expect(where(bottom!).head).toEqual([2, 'Beta two', 8]);
    expect(bottom!.doc.children.map((each) => each.textContent)).toEqual(['Alpha one', '', 'Beta two']);
  });
});

// A block that another writer's binding writes again in place keeps the element, with the words of another block:
// the shared document's position then names the other writer's block, and the binding's guess, which is right
// there, is left to answer (`like` of kept-cursor.ts). A reorder of two children of one parent in one change does
// it, and so do the same blocks pasted back in another order.
describe('two blocks reordered in place by another writer: the writer’s cursor stays in its own block (FR-ED-16)', () => {
  const words = (made: Client) => made.doc.children.map((each) => each.textContent);

  it('the cursor inside the second stays in it, and the next key goes there', () => {
    const [top, bottom] = swapped(
      [p(text('Alpha one')), p(text('Beta two'))],
      (made) => made.editor.commands.setTextSelection(12 + 5),
      [p(text('Beta two')), p(text('Alpha one'))],
    );
    expect(where(bottom).head).toEqual([0, 'Beta two', 5]);
    bottom.write((tr) => tr.insertText('X'));
    exchange(top, bottom);
    converged(top, bottom);
    expect(top.doc.children.map((each) => each.textContent)).toEqual(['Beta Xtwo', 'Alpha one']);
  });
  it('the cursor at the start of the second stays in it', () => {
    const [, bottom] = swapped(
      [p(text('Alpha one')), p(text('Beta two'))],
      (made) => made.editor.commands.setTextSelection(12),
      [p(text('Beta two')), p(text('Alpha one'))],
    );
    expect(where(bottom).head).toEqual([0, 'Beta two', 0]);
  });
  it('two headings of the same words and different levels swapped: the cursor stays in its own', () => {
    const [, bottom] = swapped(
      [h(2, 'Same'), h(3, 'Same')],
      (made) => made.editor.commands.setTextSelection(7 + 3),
      [h(3, 'Same'), h(2, 'Same')],
    );
    expect(bottom.editor.state.selection.$head.parent.attrs.level).toBe(3);
  });
  it('a selection across blocks whose anchor is at the start of an empty block, an empty block added above it', () => {
    const [top, bottom] = opened([p(text('one')), p(), p(text('two'))]);
    bottom!.editor.commands.setTextSelection({ from: 6, to: 10 });
    expect(where(bottom!)).toEqual({ kind: 'TextSelection', anchor: [1, '', 0], head: [2, 'two', 2] });
    top!.write((tr) => tr.insert(5, top!.editor.schema.nodeFromJSON(p())));
    exchange(top!, bottom!);
    expect(where(bottom!)).toEqual({ kind: 'TextSelection', anchor: [2, '', 0], head: [3, 'two', 2] });
  });

  it('two paragraphs swapped by another, the cursor in the one that did not move: what the writer types goes there', () => {
    const [top, bottom] = opened([p(text('Alpha one')), p(text('Beta two'))]);
    bottom!.editor.commands.setTextSelection(17); // "Beta |two"
    top!.write((tr) => {
      const first = tr.doc.child(0);
      tr.delete(0, first.nodeSize);
      return tr.insert(tr.doc.content.size, first);
    });
    exchange(top!, bottom!);
    bottom!.write((tr) => tr.insertText('X'));
    exchange(top!, bottom!);
    converged(top!, bottom!);
    expect(words(top!)).toEqual(['Beta Xtwo', 'Alpha one']);
  });

  it('the same, the two sharing their last words', () => {
    const [top, bottom] = opened([p(text('Alpha one')), p(text('Beta one'))]);
    bottom!.editor.commands.setTextSelection(18); // "Beta o|ne"
    top!.write((tr) => {
      const first = tr.doc.child(0);
      tr.delete(0, first.nodeSize);
      return tr.insert(tr.doc.content.size, first);
    });
    exchange(top!, bottom!);
    bottom!.write((tr) => tr.insertText('X'));
    exchange(top!, bottom!);
    converged(top!, bottom!);
    expect(words(top!)).toEqual(['Beta oXne', 'Alpha one']);
  });

  it('both paragraphs selected by another and the same two pasted over them the other way round', () => {
    const [top, bottom] = opened([p(text('Alpha one')), p(text('Beta two'))]);
    bottom!.editor.commands.setTextSelection(17);
    top!.write((tr) =>
      tr.replaceWith(0, tr.doc.content.size, [
        top!.editor.schema.nodeFromJSON(p(text('Beta two'))),
        top!.editor.schema.nodeFromJSON(p(text('Alpha one'))),
      ]),
    );
    exchange(top!, bottom!);
    bottom!.write((tr) => tr.insertText('X'));
    exchange(top!, bottom!);
    converged(top!, bottom!);
    expect(words(top!)).toEqual(['Beta Xtwo', 'Alpha one']);
  });
});

// Where the shared document's positions name what was deleted, or a block no longer like the one the cursor stood
// in, the binding's answer stands: the same as a client without the kept cursor.
describe('where the kept cursor leaves the binding’s answer (FR-ED-16)', () => {
  it('the writer’s block is moved by another (deleted and written again elsewhere): the cursor follows it', () => {
    const got = sameAsBare(
      [p(text('one')), p(text('two')), p(text('three'))],
      (made) => made.editor.commands.setTextSelection(13),
      (top) =>
        top.write((tr) => tr.delete(10, 17).insert(0, top.editor.schema.nodeFromJSON(p(text('three'))))),
    );
    expect(got.head).toEqual([0, 'three', 2]);
  });
  it('the writer’s block moved, the cursor at its start', () => {
    const got = sameAsBare(
      [p(text('one')), p(text('two')), p(text('three'))],
      (made) => made.editor.commands.setTextSelection(11),
      (top) =>
        top.write((tr) => tr.delete(10, 17).insert(0, top.editor.schema.nodeFromJSON(p(text('three'))))),
    );
    expect(got.head).toEqual([0, 'three', 0]);
  });
  // The head's block alone is no longer like it was: the other writer added an empty block above it and typed into
  // it, in one change. Comparing the anchor's block alone would let the head go where the shared document says.
  it('a selection whose head’s block was also changed by the arriving change', () => {
    sameAsBare(
      [p(text('one')), p(text('two')), p()],
      (made) => made.editor.commands.setTextSelection({ from: 2, to: made.doc.content.size - 1 }),
      (top) =>
        top.write((tr) =>
          tr
            .insertText('Z', tr.doc.content.size - 1)
            .insert(top.doc.child(0).nodeSize, top.editor.schema.nodeFromJSON(p())),
        ),
    );
  });
  // The anchor's block alone changed by the arriving change (an empty block added above it and a word typed into it),
  // the head's block not: comparing the head's block alone would let the anchor go where the shared document says.
  it('a selection whose anchor’s block was also changed by the arriving change', () => {
    sameAsBare(
      [p(text('one')), p(text('two')), p()],
      (made) => made.editor.commands.setTextSelection({ from: made.doc.content.size - 1, to: 2 }),
      (top) =>
        top.write((tr) =>
          tr
            .insertText('Z', tr.doc.content.size - 1)
            .insert(top.doc.child(0).nodeSize, top.editor.schema.nodeFromJSON(p())),
        ),
    );
  });
  it('a selection whose head’s block is deleted by another, and whose anchor’s stands', () => {
    sameAsBare(
      [p(text('one')), p(text('two')), p(text('three'))],
      (made) => made.editor.commands.setTextSelection({ from: 13, to: 7 }),
      (top) => top.write((tr) => tr.delete(5, 10)),
    );
  });
});

// A gap cursor (before a table or an image that opens the document, or beside an entry of the footnotes) is no
// text selection. The binding puts it back after another writer's change as one, in the next text, where the
// writer's next key then goes: into a table's first cell, in place of a new paragraph before the table.
describe('a writer on a gap cursor while another writer changes the document (FR-ED-16)', () => {
  const cells = (...words: string[]): Json => ({
    type: 'tableBlock',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: words.map((each) => ({ type: 'tableCell', content: [p(text(each))] })),
          },
        ],
      },
      { type: 'tableCaption' },
    ],
  });
  const table = cells('c1', 'c2');
  const image = (alt = 'A picture'): Json => ({ type: 'image', attrs: { id: null, alt, caption: '' } });
  const lines = [p(text('Line 4')), p(text('Line 5'))];
  /** The words of each entry, in the order of the lists. */
  const entriesOf = (made: Client) =>
    made.doc.children
      .filter((each) => each.type.name === LIST)
      .flatMap((each) => each.children.map((one) => one.textContent));
  /** The start of the list of footnotes, inside it. */
  const listStart = (made: Client) => {
    let at = -1;
    made.doc.forEach((node, offset) => {
      if (node.type.name === LIST) at = offset + 1;
    });
    return at;
  };
  /** The end of the list of footnotes, inside it. */
  const listEnd = (made: Client) => {
    let at = -1;
    made.doc.forEach((node, offset) => {
      if (node.type.name === LIST) at = offset + node.nodeSize - 1;
    });
    return at;
  };
  /** A gap cursor at a place where the editor allows one (a gap cursor mapped asks whether its place is one). */
  const gapAt = (made: Client, pos: number) => {
    const gap = new GapCursor(made.doc.resolve(pos)).map(made.doc, new Mapping());
    expect(gap).toBeInstanceOf(GapCursor);
    made.editor.view.dispatch(made.editor.state.tr.setSelection(gap));
  };
  /** A block by its kind and its words, or an image by its alternative text. */
  const named = (node: PMNode | null) =>
    node ? `${node.type.name}: ${node.type.name === 'image' ? node.attrs.alt : node.textContent}` : null;
  /** The selection, and what stands either side of it. */
  const gapOf = (made: Client) => {
    const { selection } = made.editor.state;
    const { $head } = selection;
    return {
      kind: selection.constructor.name,
      in: $head.parent.type.name,
      before: named($head.nodeBefore),
      after: named($head.nodeAfter),
    };
  };
  /** The writer's next key: what a key does where the selection is not in text (`insertText`). */
  const typed = (made: Client) => made.write((tr) => tr.insertText('Q'));
  /** Every block of text that holds the letter, with what holds it. */
  const landed = (made: Client) => {
    const out: string[] = [];
    made.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent.includes('Q'))
        out.push(`${made.doc.resolve(pos).parent.type.name} > ${node.type.name}: ${node.textContent}`);
    });
    return out;
  };
  /** Where the same key puts the letter, from the same gap, with no other writer. */
  const alone = (content: Json[], place: (made: Client) => number) => {
    const [only] = opened(content, 1);
    gapAt(only!, place(only!));
    typed(only!);
    return landed(only!);
  };
  const typesAtEnd = (top: Client, words: string) =>
    top.write((tr) => {
      let end = -1;
      tr.doc.descendants((node, pos) => {
        if (node.isTextblock && node.textContent === words) end = pos + node.nodeSize - 1;
      });
      return tr.insertText(' zz', end);
    });

  const firsts: [string, Json[], (made: Client) => number, string][] = [
    ['before a table that opens the document', [table, ...lines], () => 0, 'tableBlock: c1c2'],
    ['before an image that opens the document', [image(), ...lines], () => 0, 'image: A picture'],
    [
      'between a table and its caption',
      [p(text('Line 1')), table, ...lines],
      (made) => made.doc.child(0).nodeSize + 1 + made.doc.child(1).firstChild!.nodeSize,
      'tableCaption: ',
    ],
    [
      'before the one-line entry of a footnote',
      [p(text('One '), marker(A)), ...lines, list(entry(A, text('Aa')))],
      listStart,
      `${ENTRY}: Aa`,
    ],
  ];
  it.each(firsts)(
    '%s: the gap stays, and the next key goes where it goes with no other writer',
    (_, content, place, after) => {
      const [top, bottom] = opened(content);
      gapAt(bottom!, place(bottom!));
      typesAtEnd(top!, 'Line 5');
      exchange(top!, bottom!);
      expect(bottom!.doc.textContent).toContain('Line 5 zz');
      expect(gapOf(bottom!)).toMatchObject({ kind: 'GapCursor', after });
      typed(bottom!);
      expect(landed(bottom!)).toEqual(alone(content, place));
    },
  );

  it('at the end of the list of footnotes: the gap stays, and the next key goes where it goes with no other writer', () => {
    const content = [p(text('One '), marker(A)), ...lines, list(entry(A, text('Aa')))];
    const [top, bottom] = opened(content);
    gapAt(bottom!, listEnd(bottom!));
    typesAtEnd(top!, 'Line 5');
    exchange(top!, bottom!);
    expect(gapOf(bottom!)).toEqual({ kind: 'GapCursor', in: LIST, before: `${ENTRY}: Aa`, after: null });
    typed(bottom!);
    expect(landed(bottom!)).toEqual(alone(content, listEnd));
  });

  /** A change of the other writer's made in the shared document itself, with none of the editor's repairs. */
  const fragmentOf = (made: Client) =>
    (ySyncPluginKey.getState(made.editor.state) as { binding: ProsemirrorBinding }).binding.type;
  const shared = (top: Client, change: (fragment: Y.XmlFragment) => void) =>
    top.document.transact(() => change(fragmentOf(top)));
  /** The same change on a client with the kept cursor and on one without: both selections agree. */
  const asBare = (content: Json[], place: (made: Client) => number, change: (top: Client) => void) => {
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(content, [], second);
      gapAt(bottom, place(bottom));
      change(top);
      exchange(top, bottom);
      return gapOf(bottom);
    });
    expect(seen[0]).toEqual(seen[1]);
    return seen[0]!;
  };

  // Where the shared document holds no text, the binding's answer is no text cursor but the image itself
  // (`TextSelection.between` falls back on `Selection.near`), which the next key would replace. No client of this
  // application writes such a document (its last paragraph is put back after every change, `TrailingParagraph`),
  // so the change is made in the shared document itself.
  it('before the one image of a shared document with no text: the gap stays, and the image is not selected', () => {
    const [top, bottom] = opened([image()]);
    expect(bottom!.doc.children.map((each) => each.type.name)).toEqual(['image', 'paragraph']);
    gapAt(bottom!, 0);
    shared(top!, (fragment) => fragment.delete(1, 1));
    exchange(top!, bottom!);
    expect(gapOf(bottom!)).toMatchObject({ kind: 'GapCursor', before: null, after: 'image: A picture' });
    typed(bottom!);
    expect(bottom!.doc.children.map((each) => each.type.name)).toEqual(['paragraph', 'image', 'paragraph']);
  });
  // Where neither end of the selection can be read in the shared document, the binding sets none, and the old
  // gap cursor is moved through the whole text made again: no gap of the writer's is left, and the binding answers.
  it('the list of footnotes that holds the gap deleted from the shared document: the binding answers', () => {
    asBare([p(text('One '), marker(A)), ...lines, list(entry(A, text('Aa')))], listStart, (top) =>
      shared(top, (fragment) => fragment.delete(fragment.length - 1, 1)),
    );
  });
  // Two lists stand where two writers made the first footnote at once (`applyNotes`). The place of a deleted
  // list is no place of the writer's, though it may be read as a gap beside the block after it: where the list
  // is kept (by the undo manager, or until it is collected) its position still resolves, to where it stood, which
  // in this schema is never a gap.
  it.each([
    ['the start', 'the other list', list(entry(B, text('Bb')))],
    ['the start', 'an image', image('After')],
    ['the end', 'the other list', list(entry(B, text('Bb')))],
    ['the end', 'an image', image('After')],
  ])(
    'a list that holds the gap at %s deleted, %s after it: the gap does not go there, and the binding answers',
    (at, _, after) => {
      const content = [
        p(text('One '), marker(A), text(' two '), marker(B)),
        list(entry(A, text('Aa'))),
        after,
        ...lines,
      ];
      const seen = asBare(
        content,
        (made) => made.doc.child(0).nodeSize + (at === 'the end' ? made.doc.child(1).nodeSize - 1 : 1),
        (top) => shared(top, (fragment) => fragment.delete(1, 1)),
      );
      expect(seen.kind).not.toBe('GapCursor');
    },
  );

  describe('where the other writer changes the place of the gap', () => {
    it('a paragraph put at the gap, before the table: no gap is left there, and the binding answers', () => {
      asBare(
        [table, ...lines],
        () => 0,
        (top) => top.write((tr) => tr.insert(0, top.editor.schema.nodeFromJSON(p(text('New'))))),
      );
    });
    // The binding reads the start of the document as the start of the shared document, and any other gap as the
    // place before the block after it (`absolutePositionToRelativePosition`): a gap at the start stays at the
    // start, before what another writer puts there, and one between two blocks goes with the block after it.
    it.each([
      ['an image', image('New'), 'image: New'],
      ['a table', cells('x1', 'x2'), 'tableBlock: x1x2'],
    ])(
      '%s put at the gap at the start of the document: the gap stays at the start, before it',
      (_, put, after) => {
        const [top, bottom] = opened([table, ...lines]);
        gapAt(bottom!, 0);
        top!.write((tr) => tr.insert(0, top!.editor.schema.nodeFromJSON(put)));
        exchange(top!, bottom!);
        expect(gapOf(bottom!)).toEqual({ kind: 'GapCursor', in: 'doc', before: null, after });
      },
    );
    // Between two entries of the footnotes (the body has no gap but at its start: not between two images, and
    // not after a table, whose caption is text).
    const two = [
      p(text('One '), marker(A), text(' two '), marker(B)),
      ...lines,
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    ];
    const betweenEntries = (made: Client) => listStart(made) + made.doc.lastChild!.firstChild!.nodeSize;
    it('a gap between two entries, a footnote added before both: the gap goes with them', () => {
      const [top, bottom] = opened(two);
      gapAt(bottom!, betweenEntries(bottom!));
      footnote(top!, C, 1);
      exchange(top!, bottom!);
      expect(entriesOf(bottom!)).toEqual(['', 'Aa', 'Bb']);
      expect(gapOf(bottom!)).toEqual({
        kind: 'GapCursor',
        in: LIST,
        before: `${ENTRY}: Aa`,
        after: `${ENTRY}: Bb`,
      });
    });
    it('a gap between two entries, a footnote put between them: the gap stays before the entry after it', () => {
      const [top, bottom] = opened(two);
      gapAt(bottom!, betweenEntries(bottom!));
      footnote(top!, C, 8);
      exchange(top!, bottom!);
      expect(entriesOf(bottom!)).toEqual(['Aa', '', 'Bb']);
      expect(gapOf(bottom!)).toEqual({
        kind: 'GapCursor',
        in: LIST,
        before: `${ENTRY}: `,
        after: `${ENTRY}: Bb`,
      });
    });
    it('the table after the gap deleted, a paragraph after it: no gap is left there, and the binding answers', () => {
      asBare(
        [table, ...lines],
        () => 0,
        (top) => top.write((tr) => tr.delete(0, tr.doc.child(0).nodeSize)),
      );
    });
    it('the image after the gap deleted, a table after it: the gap stays at the start, before the table', () => {
      const [top, bottom] = opened([image(), table, ...lines]);
      gapAt(bottom!, 0);
      top!.write((tr) => tr.delete(0, tr.doc.child(0).nodeSize));
      exchange(top!, bottom!);
      expect(gapOf(bottom!)).toEqual({
        kind: 'GapCursor',
        in: 'doc',
        before: null,
        after: 'tableBlock: c1c2',
      });
    });
    it('the table after the gap moved below a paragraph: no gap is left there, and the binding answers', () => {
      asBare(
        [table, ...lines],
        () => 0,
        (top) =>
          top.write((tr) => {
            const moved = tr.doc.child(0);
            tr.delete(0, moved.nodeSize);
            return tr.insert(tr.doc.child(0).nodeSize, moved);
          }),
      );
    });
  });

  describe('undo and redo', () => {
    // The undo plugin keeps the selection to put back with each step of undo from its view, which a page has and
    // these clients have not: it is started here as the page starts it.
    const undoing = (made: Client) => {
      const plugin = made.editor.state.plugins.find((each) => each.spec.key === yUndoPluginKey)!;
      plugin.spec.view!({
        get state() {
          return made.editor.state;
        },
      } as never);
    };
    it('this writer’s undo of a change elsewhere, made while on the gap: the gap stays', () => {
      const [top, bottom] = opened([table, ...lines]);
      undoing(bottom!);
      typesAtEnd(bottom!, 'Line 4');
      exchange(top!, bottom!);
      gapAt(bottom!, 0);
      bottom!.undo();
      expect(bottom!.doc.textContent).not.toContain('zz');
      expect(gapOf(bottom!)).toEqual({
        kind: 'GapCursor',
        in: 'doc',
        before: null,
        after: 'tableBlock: c1c2',
      });
    });
    // The undo puts the cursor back from the selection the writer holds as it comes, which is in the letter the
    // undo takes out; the selection the undo saved, the gap, is read only by the change after it (`stack-item-popped`
    // comes after the undo's change). The plugin leaves both to the binding: not fixed here, and as on main.
    it('this writer’s undo of a letter typed at the gap, and a change that arrives just after it: as with no kept cursor', () => {
      const seen = [client, bare].map((second) => {
        const [top, bottom] = pair([table, ...lines], [], second);
        undoing(bottom);
        gapAt(bottom, 0);
        typed(bottom);
        exchange(top, bottom);
        bottom.undo();
        const undone = gapOf(bottom);
        typesAtEnd(top, 'Line 5');
        exchange(top, bottom);
        return [bottom.doc.child(0).type.name, undone, gapOf(bottom)];
      });
      expect(seen[0]).toEqual(seen[1]);
      expect(seen[0]![0]).toBe('tableBlock');
    });
    // An undo of a change made from the gap saves the gap, and the binding reads it with the next change that
    // arrives, wherever the writer has gone since. That is the binding's, and the plugin leaves it to the binding.
    it.each([
      ['into text', (made: Client) => made.editor.commands.setTextSelection(made.doc.content.size - 1)],
      [
        'to the gap between the table and its caption',
        (made: Client) => gapAt(made, 1 + made.doc.child(0).firstChild!.nodeSize),
      ],
    ])(
      'this writer’s undo of a change made from the gap, a move %s, then a change that arrives: as with no kept cursor',
      (_, move) => {
        const seen = [client, bare].map((second) => {
          const [top, bottom] = pair([table, ...lines], [], second);
          undoing(bottom);
          gapAt(bottom, 0);
          typesAtEnd(bottom, 'Line 4');
          expect(bottom.editor.state.selection).toBeInstanceOf(GapCursor);
          exchange(top, bottom);
          bottom.undo();
          if (second === client) expect(gapOf(bottom)).toMatchObject({ kind: 'GapCursor', before: null });
          move(bottom);
          const moved = gapOf(bottom);
          top.write((tr) => tr.insertText('Z', 1 + tr.doc.child(0).nodeSize + 1));
          exchange(top, bottom);
          return [moved, gapOf(bottom)];
        });
        expect(seen[0]).toEqual(seen[1]);
      },
    );
    it('this writer’s redo after it: the letter back, and the cursor after it, as with no kept cursor', () => {
      const seen = [client, bare].map((second) => {
        const [top, bottom] = pair([table, ...lines], [], second);
        undoing(bottom);
        gapAt(bottom, 0);
        typed(bottom);
        bottom.undo();
        bottom.editor.commands.redo();
        exchange(top, bottom);
        return [landed(bottom), where(bottom)];
      });
      expect(seen[0]).toEqual(seen[1]);
      expect(seen[0]![0]).toEqual(['doc > paragraph: Q']);
    });
    it('the other writer’s undo, arriving: the gap stays', () => {
      const [top, bottom] = opened([table, ...lines]);
      gapAt(bottom!, 0);
      typesAtEnd(top!, 'Line 5');
      exchange(top!, bottom!);
      top!.undo();
      exchange(top!, bottom!);
      expect(bottom!.doc.textContent).not.toContain('zz');
      expect(gapOf(bottom!)).toMatchObject({ kind: 'GapCursor', before: null, after: 'tableBlock: c1c2' });
    });
  });

  /** The other writer's change as it reaches the shared document with no repair of its own: marker A gone. */
  const markerGone = (top: Client) =>
    shared(top, (fragment) => {
      const paragraph = fragment.get(0) as Y.XmlElement;
      const at = paragraph
        .toArray()
        .findIndex((each) => each instanceof Y.XmlElement && each.nodeName === MARKER);
      expect(at).toBeGreaterThanOrEqual(0);
      paragraph.delete(at, 1);
    });

  // The list that a marker's deletion empties stays in the document, empty and not drawn (`applyNotes`). A gap
  // there shows nothing, and takes no letter: the binding's answer stands, as with no kept cursor. Two routes:
  // the change that arrives takes the entry out itself (the other writer's own repair), or it takes the marker
  // alone and this writer's repair takes the entry out, after the binding's change and the gap put back.
  describe('the only entry beside the gap taken out', () => {
    const one = [p(text('One '), marker(A)), ...lines, list(entry(A, text('Aa')))];
    const two = [
      p(text('One '), marker(A), text(' two '), marker(B)),
      list(entry(A, text('Aa'))),
      list(entry(B, text('Bb'))),
      ...lines,
    ];
    const first = (made: Client) => made.doc.child(0).nodeSize;
    const routes: [string, (top: Client) => void][] = [
      // Marker A, after "One ": the other writer's own repair takes its entry out in the same change.
      ['with its marker, by the other writer', (top) => top.write((tr) => tr.delete(5, 6))],
      ['by this writer’s repair, its marker gone', markerGone],
    ];
    const places: [string, Json[], (made: Client) => number][] = [
      ['the start of the one list', one, listStart],
      ['the end of the one list', one, listEnd],
      ['the start of the first of two lists', two, (made) => first(made) + 1],
      ['the end of the first of two lists', two, (made) => first(made) + made.doc.child(1).nodeSize - 1],
    ];
    it.each(
      routes.flatMap(([how, change]) =>
        places.map(([where, content, place]) => [where, how, content, place, change] as const),
      ),
    )(
      'at %s, %s: no gap is left in the empty list, and the letter goes where it goes with no kept cursor',
      (_, __, content, place, change) => {
        const seen = [client, bare].map((second) => {
          const [top, bottom] = pair(content, [], second);
          gapAt(bottom, place(bottom));
          change(top);
          exchange(top, bottom);
          const at = gapOf(bottom);
          const entries = entriesOf(bottom);
          typed(bottom);
          return { at, entries, landed: landed(bottom) };
        });
        expect(seen[0]).toEqual(seen[1]);
        expect(seen[0]!.entries).not.toContain('Aa');
        expect(seen[0]!.at.in).not.toBe(LIST);
        // With one list, the binding's answer is the end of the last line, as on main.
        if (content === one) expect(seen[0]!.landed).toEqual(['doc > paragraph: Line 5Q']);
      },
    );

    // Two entries, one taken out by either route: the list still holds one, and the gap stays beside it.
    it.each(routes)(
      'two entries, one taken out %s: the gap stays in the list, beside the one left',
      (_, change) => {
        const content = [
          p(text('One '), marker(A), text(' two '), marker(B)),
          ...lines,
          list(entry(A, text('Aa')), entry(B, text('Bb'))),
        ];
        for (const [place, gap] of [
          [listStart, { kind: 'GapCursor', in: LIST, before: null, after: `${ENTRY}: Bb` }],
          [listEnd, { kind: 'GapCursor', in: LIST, before: `${ENTRY}: Bb`, after: null }],
        ] as const) {
          const [top, bottom] = opened(content);
          gapAt(bottom!, place(bottom!));
          change(top!);
          exchange(top!, bottom!);
          expect(entriesOf(bottom!)).toEqual(['Bb']);
          expect(gapOf(bottom!)).toEqual(gap);
        }
      },
    );
  });

  // An entry whose marker is gone is deleted by the repair of the list (`applyNotes`), which this client appends
  // after the binding's change where the change that arrives left one. The gap is moved through that deletion.
  describe('the repair of the list of footnotes, appended after the binding’s change', () => {
    const notes = [
      p(text('One '), marker(A), text(' two '), marker(B)),
      ...lines,
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    ];
    it('at the end of the list: the gap stays at its end, after the entry that is left', () => {
      const [top, bottom] = opened(notes);
      gapAt(bottom!, listEnd(bottom!));
      markerGone(top!);
      exchange(top!, bottom!);
      expect(entriesOf(bottom!)).toEqual(['Bb']);
      expect(gapOf(bottom!)).toEqual({ kind: 'GapCursor', in: LIST, before: `${ENTRY}: Bb`, after: null });
    });
    it('at the start of the list, before the entry deleted: the gap stays at its start, before the one left', () => {
      const [top, bottom] = opened(notes);
      gapAt(bottom!, listStart(bottom!));
      markerGone(top!);
      exchange(top!, bottom!);
      expect(entriesOf(bottom!)).toEqual(['Bb']);
      expect(gapOf(bottom!)).toEqual({ kind: 'GapCursor', in: LIST, before: null, after: `${ENTRY}: Bb` });
    });
  });
});

describe('two writers remove footnotes at once', () => {
  const three = () => [
    p(marker(A), text(' one '), marker(B), text(' two '), marker(C)),
    list(entry(A, text('Aa')), entry(B, text('Bb')), entry(C, text('Cc'))),
  ];

  it('the same marker: the entry goes once, and the others are as they were', () => {
    // Markers side by side: two writers who delete an inline node between two runs of text each join the
    // runs and write the second again, which is how the binding writes any such deletion and is not the
    // footnote's.
    const [a, b] = opened([
      p(text('words '), marker(A), marker(B), marker(C)),
      list(entry(A, text('Aa')), entry(B, text('Bb')), entry(C, text('Cc'))),
    ]);
    const entries = [...a!.doc.lastChild!.children];
    for (const writer of [a!, b!]) {
      writer.write((tr) => {
        let at = -1;
        writer.doc.descendants((node, pos) => {
          if (at < 0 && node.type.name === MARKER && node.attrs.id === B) at = pos;
        });
        return tr.delete(at, at + 1);
      });
    }
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(a!.shown).toBe('words [a][c] | {<a: Aa> <c: Cc>}');
    expect(entryOf(a!.doc, A)!.node.textContent).toBe('Aa');
    expect(entries).toHaveLength(3);
  });

  it('two markers, one each: both entries go', () => {
    const [a, b] = opened(three());
    const delete_ = (writer: Client, id: string) =>
      writer.write((tr) => {
        let at = -1;
        writer.doc.descendants((node, pos) => {
          if (at < 0 && node.type.name === MARKER && node.attrs.id === id) at = pos;
        });
        return tr.delete(at, at + 1);
      });
    delete_(a!, A);
    delete_(b!, C);
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(a!.shown).toBe(' one [b] two  | {<b: Bb>}');
  });

  it('a marker while the other writes in its entry: the footnote goes, with the words, and both hold the same', () => {
    const [a, b] = opened(three());
    const held = entryOf(b!.doc, B)!;
    b!.write((tr) => tr.insertText('typing', held.pos + 1));
    let at = -1;
    a!.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === MARKER && node.attrs.id === B) at = pos;
    });
    a!.write((tr) => tr.delete(at, at + 1));
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(a!.shown).toBe('[a] one  two [c] | {<a: Aa> <c: Cc>}');
  });

  // S1 of the review of pull request 55: the writer who takes out the last marker leaves its list, empty, in
  // the document (no list is deleted), so the footnote that another writer adds and types in meanwhile has a
  // list to stand in whichever change Yjs orders first, and what was typed there is kept.
  it.each(ORDERS)(
    'the last marker, while the other adds one and types in its entry (clients %j): the new footnote keeps its words',
    (...ids) => {
      const [a, b] = opened([p(text('words '), marker(A)), list(entry(A, text('Aa')))], 2, ids);
      let at = -1;
      a!.doc.descendants((node, pos) => {
        if (at < 0 && node.type.name === MARKER) at = pos;
      });
      a!.write((tr) => tr.delete(at, at + 1));
      expect(a!.shown).toBe('words  | {}');
      footnote(b!, B, 2);
      b!.write((tr) => tr.insertText('typed', entryOf(b!.doc, B)!.pos + 1));
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      whole(b!);
      expect(numbering(a!.doc).size).toBe(1);
      expect(entryOf(a!.doc, B)!.node.textContent).toBe('typed');
      expect(entryOf(a!.doc, A)).toBeNull();
      // And a change of either afterwards takes nothing out.
      key(a!, 1);
      key(b!, 1);
      exchange(a!, b!);
      converged(a!, b!);
      expect(entryOf(a!.doc, B)!.node.textContent).toBe('typed');
    },
  );
});

// B2 of the review of pull request 55: a writer who makes the first list, at the end of the document, and a
// writer who adds a block after the last one, both at once. The schema takes the block after the list, the
// writers add no repair that deletes it, and so no block of anyone's and no saved entry is ever taken out.
describe('the first footnote and a block added at the end, at once (B2)', () => {
  const body = () => [p(text('one two three four')), p(text('five six seven eight'))];
  // A paragraph after the last block of the document, as a writer who has no list yet adds one, from the text: a
  // block put after the list from inside an entry is refused (`keepsEntries`).
  const added = (client: Client, words: string) => {
    client.write((tr) => tr.setSelection(TextSelection.atStart(tr.doc)));
    client.write((tr) =>
      tr.insert(
        tr.doc.content.size,
        client.editor.schema.nodes.paragraph!.create(null, client.editor.schema.text(words)),
      ),
    );
  };

  it.each(ORDERS)(
    'one writer adds a footnote, the other a paragraph (clients %j): both stay, in either order',
    (...ids) => {
      const [a, b] = opened(body(), 2, ids);
      footnote(a!, A, 5);
      added(b!, 'added at the end');
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      expect(bodyOf(a!)).toEqual(
        expect.arrayContaining(['one two three four', 'five six seven eight', 'added at the end']),
      );
      expect(entryOf(a!.doc, A)).not.toBeNull();
      // A change of either afterwards, which is what repairs anything, takes nothing of anyone's out.
      key(a!, 1);
      key(b!, 1);
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      expect(bodyOf(a!).join('|')).toContain('added at the end');
      expect(entryOf(a!.doc, A)).not.toBeNull();
      // Where the paragraph stands, before or after the list, is the order of the identifiers: both are documents.
      expect(a!.shown).toBe(
        ids[0] === 1
          ? '..one [a]two three four | five six seven eight | {<a: >} | added at the end'
          : '..one [a]two three four | five six seven eight | added at the end | {<a: >}',
      );
    },
  );

  it.each(ORDERS)(
    'one writer adds a footnote and types in its entry, the other adds a paragraph and types in it (clients %j)',
    (...ids) => {
      const [a, b] = opened(body(), 2, ids);
      footnote(a!, A, 5);
      a!.write((tr) => tr.insertText('note words', entryOf(a!.doc, A)!.pos + 1));
      added(b!, 'new');
      b!.write((tr) => tr.insertText(' and more', b!.doc.content.size - 1));
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      expect(entryOf(a!.doc, A)!.node.textContent).toBe('note words');
      expect(bodyOf(a!).some((each) => each.startsWith('new'))).toBe(true);
      expect(bodyOf(a!).join('|')).toContain('and more');
    },
  );

  it.each(ORDERS_OF_THREE)(
    'a tab that was offline writes at the end and comes back after the footnote was saved (clients %j)',
    (...ids) => {
      const [a, b, late] = opened(body(), 3, ids);
      // The late tab makes its changes while it cannot reach the others.
      added(late!, 'written offline');
      late!.write((tr) => tr.insertText('!', late!.doc.content.size - 1));
      footnote(a!, A, 5);
      a!.write((tr) => tr.insertText('saved words', entryOf(a!.doc, A)!.pos + 1));
      exchange(a!, b!);
      key(b!, 1);
      exchange(a!, b!);
      // It comes back: every update of its is a change of an old state that holds no list.
      exchange(a!, b!, late!);
      converged(a!, b!, late!);
      whole(late!);
      expect(bodyOf(late!).join('|')).toContain('written offline!');
      expect(entryOf(late!.doc, A)!.node.textContent).toBe('saved words');
      // The change of any writer afterwards takes nothing out.
      key(late!, 1);
      key(a!, 1);
      exchange(a!, b!, late!);
      converged(a!, b!, late!);
      whole(a!);
      expect(bodyOf(a!).join('|')).toContain('written offline!');
      expect(entryOf(a!.doc, A)!.node.textContent).toBe('saved words');
    },
  );

  it.each(ORDERS)(
    'both make the first footnote and type in it, and one adds a paragraph (clients %j): every word stays',
    (...ids) => {
      const [a, b] = opened(body(), 2, ids);
      footnote(a!, A, 5);
      a!.write((tr) => tr.insertText('alpha', entryOf(a!.doc, A)!.pos + 1));
      footnote(b!, B, 15);
      b!.write((tr) => tr.insertText('beta', entryOf(b!.doc, B)!.pos + 1));
      added(b!, 'tail');
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      expect(entryOf(a!.doc, A)!.node.textContent).toBe('alpha');
      expect(entryOf(a!.doc, B)!.node.textContent).toBe('beta');
      expect(bodyOf(a!).some((each) => each.startsWith('tail'))).toBe(true);
      key(a!, 1);
      key(b!, 1);
      exchange(a!, b!);
      converged(a!, b!);
      expect(entryOf(a!.doc, A)!.node.textContent).toBe('alpha');
      expect(entryOf(a!.doc, B)!.node.textContent).toBe('beta');
    },
  );
});

// S2 of the review of pull request 55: a marker deleted by one writer while another types in its entry, and
// what undo does with it (register row S20-12).
describe('a marker deleted while a collaborator types in its entry, and undo (S2)', () => {
  const three = () => [
    p(marker(A), text(' one '), marker(B), text(' two '), marker(C)),
    list(entry(A, text('Aa')), entry(B, text('Bb')), entry(C, text('Cc'))),
  ];
  const markerAt = (client: Client, id: string) => {
    let at = -1;
    client.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === MARKER && node.attrs.id === id) at = pos;
    });
    return at;
  };

  it.each(ORDERS)(
    'the deletion arrives, then the undo (clients %j): the marker returns with an entry, whole and the same for both',
    (...ids) => {
      const [a, b] = opened(three(), 2, ids);
      const at = markerAt(a!, B);
      a!.write((tr) => tr.delete(at, at + 1));
      b!.write((tr) => tr.insertText('typing', entryOf(b!.doc, B)!.pos + 1));
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      expect(entryOf(a!.doc, B)).toBeNull();
      a!.undo();
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      whole(b!);
      expect(markerAt(a!, B)).toBeGreaterThan(-1);
      // The marker is back with an entry; the words typed meanwhile went with the entry that was deleted.
      expect(entryOf(a!.doc, B)!.node.textContent).toBe('Bb');
    },
  );

  it.each(ORDERS)(
    'the undo is made before the typing arrives (clients %j): the same for both, and whole',
    (...ids) => {
      const [a, b] = opened(three(), 2, ids);
      const at = markerAt(a!, B);
      a!.write((tr) => tr.delete(at, at + 1));
      a!.undo();
      b!.write((tr) => tr.insertText('typing', entryOf(b!.doc, B)!.pos + 1));
      exchange(a!, b!);
      converged(a!, b!);
      whole(a!);
      whole(b!);
      expect(markerAt(a!, B)).toBeGreaterThan(-1);
      expect(entryOf(a!.doc, B)).not.toBeNull();
    },
  );

  it('a repair after a change that arrived joins the next step of the writer’s undo, and undoing it leaves a whole document', () => {
    const [a, b] = opened(three(), 2, [1, 2]);
    const at = markerAt(b!, C);
    b!.write((tr) => tr.delete(at, at + 1));
    exchange(a!, b!);
    // `a` made no change of its own: what it deleted for the arrival is no step of its undo.
    expect(undoManagerOf(a!).undoStack.length).toBe(0);
    key(a!, 1);
    expect(undoManagerOf(a!).undoStack.length).toBe(1);
    a!.undo();
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
  });
});

describe('a list that two writers left wrong is put right by the next change, by any of them', () => {
  it('an entry twice, written straight to the shared document: the later is deleted by each client, with no change of anyone’s', () => {
    const [a, b] = opened([p(marker(A)), list(entry(A, text('first')))]);
    // What no editor of this page writes: a second entry of one identifier, put in at the end of the list.
    const fragment = a!.document.getXmlFragment('default');
    const notes = fragment.get(fragment.length - 1) as Y.XmlElement;
    const second = new Y.XmlElement('footnote');
    second.setAttribute('id', A);
    const words = new Y.XmlText();
    words.insert(0, 'second');
    second.insert(0, [words]);
    a!.document.transact(() => notes.insert(notes.length, [second]), 'peer');
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(a!.shown).toBe('[a] | {<a: first>}');
  });

  it('an entry twice that two writers made, each for the marker that had none: the later is deleted by each', () => {
    const [a, b] = opened([p(text('words')), p(marker(A))]);
    key(a!, 1);
    key(b!, 1);
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(a!.doc.lastChild!.childCount).toBe(1);
  });

  it('an entry whose marker is gone, and a marker with no entry: put right by deletion and by one insertion', () => {
    const [a, b] = opened([p(marker(A), text('w')), list(entry(B, text('left over')))]);
    exchange(a!, b!);
    key(a!, 1);
    key(b!, 1);
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect(a!.shown.replace(/\./g, '')).toBe('[a]w | {<a: >}');
  });

  it('five writers keying at once on a wrong list: they converge on one list that is right', () => {
    const clients = opened(
      [
        p(marker(A), marker(B), marker(C), text('w')),
        list(entry(D, text('x')), entry(C, text('Cc')), entry(C, text('dup'))),
      ],
      5,
    );
    exchange(...clients);
    clients.forEach((writer, at) => key(writer, 1 + at));
    exchange(...clients);
    converged(...clients);
    // One more round: where the list is right, a change of anyone's adds no entry and takes none out.
    const entries = clients[0]!.doc.children.flatMap((each) =>
      each.type.name === LIST ? each.children.map((entry_) => entry_.attrs.id as string) : [],
    );
    expect(entries).toHaveLength(3);
    clients.forEach((writer) => key(writer, 1));
    exchange(...clients);
    converged(...clients);
    whole(clients[0]!);
    expect(
      clients[0]!.doc.children.flatMap((each) =>
        each.type.name === LIST ? each.children.map((entry_) => entry_.attrs.id as string) : [],
      ),
    ).toEqual(entries);
  });
});

describe('text moved by one writer while another types in an entry (reordered, FR-ED-05)', () => {
  it('renumbers by the markers, writes no entry again, and keeps the words typed meanwhile in the entry they were typed in', () => {
    const [a, b] = opened([
      p(marker(A), text(' one')),
      p(marker(B), text(' two')),
      p(text('end')),
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    ]);
    // A moves the second paragraph before the first.
    const second = a!.doc.child(1);
    const from = a!.doc.child(0).nodeSize;
    a!.write((tr) => tr.delete(from, from + second.nodeSize).insert(0, second));
    const held = entryOf(b!.doc, A)!;
    b!.write((tr) => tr.insertText('!', held.pos + 3));
    exchange(a!, b!);
    converged(a!, b!);
    key(a!, 1);
    exchange(a!, b!);
    converged(a!, b!);
    whole(a!);
    expect([...numbering(a!.doc).keys()]).toEqual([B, A]);
    // The entries stand where they did: no entry was written in the place of another, so the words typed
    // in the entry of A, while the other writer moved its marker, are in the entry of A (S20-11).
    expect(entryOf(a!.doc, A)!.node.textContent).toBe('Aa!');
    expect(entryOf(a!.doc, B)!.node.textContent).toBe('Bb');
  });
});

// A writer types in a footnote's entry, and another writer deletes that footnote. The binding cannot put the
// cursor back in an entry that is gone, and its guess takes it to the end of the next entry, where the writer's
// next letter goes into a footnote that is not theirs. The cursor goes where the footnote's marker stood in the
// text instead (the owner's decision of 20 December 2026).
describe('a writer in an entry whose footnote another writer deletes (FR-ED-05, FR-ED-16)', () => {
  const only = [p(text('One '), marker(A), text(' two')), p(text('Line 4')), list(entry(A, text('Aa')))];
  const three = [
    p(text('One '), marker(A), text(' two '), marker(B), text(' three '), marker(C), text(' four')),
    p(text('Line 4')),
    list(entry(A, text('Aa')), entry(B, text('Bb')), entry(C, text('Cc'))),
  ];
  const markerAt = (made: Client, id: string) => {
    let at = -1;
    made.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === MARKER && node.attrs.id === id) at = pos;
    });
    return at;
  };
  /** The other writer deletes the marker; their own repair takes the entry out in the same change. */
  const deleted = (id: string) => (top: Client) => {
    const at = markerAt(top, id);
    top.write((tr) => tr.delete(at, at + 1));
  };
  /** The marker alone reaches the shared document, and this writer's repair takes the entry out. */
  const markerOnly = (id: string) => (top: Client) =>
    Y.transact(top.document, () => {
      const paragraph = top.document.getXmlFragment('default').get(0) as Y.XmlElement;
      const at = paragraph
        .toArray()
        .findIndex((each) => each instanceof Y.XmlElement && each.getAttribute('id') === id);
      expect(at).toBeGreaterThanOrEqual(0);
      paragraph.delete(at, 1);
    });
  const landed = (made: Client) => {
    const out: string[] = [];
    made.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent.includes('Q'))
        out.push(`${made.doc.resolve(pos).parent.type.name} > ${node.type.name}: ${node.textContent}`);
    });
    return out;
  };
  const run = (
    content: Json[],
    id: string,
    select: (made: Client) => void,
    change: (top: Client) => void,
    second = client,
  ) => {
    const [top, bottom] = pair(content, [], second);
    select(bottom);
    change(top);
    exchange(top, bottom);
    const at = where(bottom);
    expect(entryOf(bottom.doc, id)).toBeNull();
    bottom.write((tr) => tr.insertText('Q'));
    exchange(top, bottom);
    converged(top, bottom);
    return {
      kind: at.kind,
      collapsed: JSON.stringify(at.anchor) === JSON.stringify(at.head),
      landed: landed(bottom),
    };
  };
  const atEnd = (id: string) => (made: Client) => {
    const { pos, node } = entryOf(made.doc, id)!;
    made.editor.commands.setTextSelection(pos + 1 + node.content.size);
  };
  const across = (id: string) => (made: Client) => {
    const { pos, node } = entryOf(made.doc, id)!;
    made.editor.commands.setTextSelection({ from: pos + 1, to: pos + 1 + node.content.size });
  };
  const routes = [
    ['the other writer’s own repair takes the entry out', deleted],
    ['this writer’s repair takes the entry out, after the binding’s change', markerOnly],
  ] as const;
  const paragraph = (words: string) => [`doc > paragraph: ${words}`];
  const notes = (words: string) => [`footnotes > footnote: ${words}`];

  // Each row: the footnote, where the letter lands with the kept cursor, and where it lands without it (main),
  // by the first route and by the second.
  const rows = [
    ['the only footnote', only, A, paragraph('One Q two'), [paragraph('Line 4Q'), paragraph('Line 4Q')]],
    ['the first of three', three, A, paragraph('One Q two  three  four'), [notes('CcQ'), notes('QBb')]],
    ['the middle one', three, B, paragraph('One  two Q three  four'), [notes('QCc'), notes('QCc')]],
    ['the last', three, C, paragraph('One  two  three Q four'), [notes('BbQ'), notes('BbQ')]],
  ] as const;
  it.each(
    rows.flatMap(([name, ...row]) =>
      routes.map(([how, change], by) => [name, how, ...row, change, by] as const),
    ),
  )(
    '%s, the writer at the end of its entry, %s: the cursor goes where the marker stood',
    (_, __, content, id, kept, main, change, by) => {
      expect(run(content, id, atEnd(id), change(id))).toEqual({
        kind: 'TextSelection',
        collapsed: true,
        landed: kept,
      });
      expect(run(content, id, atEnd(id), change(id), bare).landed).toEqual(main[by]);
    },
  );

  it.each(routes)('a selection across the entry, %s: a cursor where the marker stood', (_, change) => {
    expect(run(three, B, across(B), change(B))).toEqual({
      kind: 'TextSelection',
      collapsed: true,
      landed: paragraph('One  two Q three  four'),
    });
    expect(run(three, B, across(B), change(B), bare).landed).toEqual(notes('QCc'));
  });

  it('a marker inside a list item: the cursor goes back into that item', () => {
    const nested = [
      p(text('One '), marker(A), text(' two')),
      {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [p(text('Item '), marker(B), text(' end'))] }],
      },
      p(text('Line 4')),
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    ];
    expect(run(nested, B, atEnd(B), deleted(B)).landed).toEqual(['listItem > paragraph: Item Q end']);
    expect(run(nested, B, atEnd(B), deleted(B), bare).landed).toEqual(notes('AaQ'));
  });

  // The same change deletes words beside the marker: the cursor goes after the words that were before it, where
  // they still are; else before the words that were after it; else as far in as before, or at the end.
  it.each([
    ['the words before it', 2, 1, paragraph('OnQ two')],
    ['words on both sides of it', 3, 4, paragraph('OoQ')],
    ['the words after it', 0, 4, paragraph('One Qo')],
  ] as const)('the marker deleted with %s: the cursor stays in its paragraph', (_, left, right, kept) => {
    const change = (top: Client) => {
      const at = markerAt(top, A);
      top.write((tr) => tr.delete(at - left, at + right));
    };
    expect(run(only, A, atEnd(A), change).landed).toEqual(kept);
  });

  // The other writer moves the marker in one change: its old element is deleted and a new one stands, and the
  // entry stays. The writer's place is still in it, as on main.
  it('the other writer moves the marker within its paragraph: the writer stays in the entry, as on main', () => {
    const moved = (top: Client) => {
      const at = markerAt(top, B);
      const node = top.doc.nodeAt(at)!;
      top.write((tr) => tr.delete(at, at + 1).insert(at + 3, node));
    };
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(three, [], second);
      atEnd(B)(bottom);
      moved(top);
      exchange(top, bottom);
      expect(entryOf(bottom.doc, B)).not.toBeNull();
      bottom.write((tr) => tr.insertText('Q'));
      exchange(top, bottom);
      converged(top, bottom);
      return [landed(bottom), bottom.shown];
    });
    expect(seen[0]).toEqual([
      notes('BbQ'),
      'One [a] two  th[b]ree [c] four | Line 4 | {<a: Aa> <b: BbQ> <c: Cc>}',
    ]);
    expect(seen[1]).toEqual(seen[0]);
  });

  // The same, where only the marker's new element reaches this writer, with a last paragraph made a code block: this
  // writer's trailing paragraph follows it in a later round of the same change, with the entry still standing.
  it('the marker moved, and a later round of this writer’s own: the writer stays in the entry, as on main', () => {
    const movedOnly = (top: Client) =>
      Y.transact(top.document, () => {
        const paragraph = top.document.getXmlFragment('default').get(0) as Y.XmlElement;
        const at = paragraph
          .toArray()
          .findIndex((each) => each instanceof Y.XmlElement && each.getAttribute('id') === B);
        paragraph.delete(at, 1);
        const made = new Y.XmlElement(MARKER);
        made.setAttribute('id', B);
        paragraph.insert(at, [made]);
        const body = top.document.getXmlFragment('default');
        body.delete(1, 1);
        const code = new Y.XmlElement('codeBlock');
        code.insert(0, [new Y.XmlText('x')]);
        body.insert(1, [code]);
      });
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(three, [], second);
      atEnd(B)(bottom);
      movedOnly(top);
      exchange(top, bottom);
      bottom.write((tr) => tr.insertText('Q'));
      exchange(top, bottom);
      converged(top, bottom);
      return [landed(bottom), bottom.shown];
    });
    expect(seen[0]).toEqual([
      notes('BbQ'),
      'One [a] two [b] three [c] four | x |  | {<a: Aa> <b: BbQ> <c: Cc>}',
    ]);
    expect(seen[1]).toEqual(seen[0]);
  });

  // A selection with one end in each of two entries, one of them deleted, is no writer's place in one footnote:
  // the binding answers, as on main.
  it('a selection across two entries, one of them deleted: the binding answers, as on main', () => {
    const twoEntries = (made: Client) => {
      const first = entryOf(made.doc, A)!;
      const second = entryOf(made.doc, B)!;
      made.editor.commands.setTextSelection({ from: first.pos + 2, to: second.pos + 2 });
    };
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(three, [], second);
      twoEntries(bottom);
      deleted(B)(top);
      exchange(top, bottom);
      return where(bottom);
    });
    expect(seen[0]).toEqual(seen[1]);
  });

  // The other writer undoes the deletion: the marker and its entry come back. This writer was taken out of the
  // entry, where they could see it, and may have moved or typed since: the undo of another does not take them
  // back. Their cursor stays where it stands, before the marker that comes back, as the binding puts it.
  it('the other writer’s undo of the deletion: the footnote comes back, and the cursor stays before its marker', () => {
    const [top, bottom] = pair(three);
    atEnd(B)(bottom);
    deleted(B)(top);
    exchange(top, bottom);
    top.undo();
    exchange(top, bottom);
    expect(entryOf(bottom.doc, B)!.node.textContent).toBe('Bb');
    bottom.write((tr) => tr.insertText('Q'));
    exchange(top, bottom);
    converged(top, bottom);
    expect(bottom.shown).toBe('One [a] two Q[b] three [c] four | Line 4 | {<a: Aa> <b: Bb> <c: Cc>}');
  });

  // This writer's own undo of a footnote they added and typed in: the cursor goes where the marker stood, which
  // is where they were when they added it. Without the kept cursor it goes to the end of the document's text.
  it('this writer’s undo of a footnote they added and typed in: the cursor goes where they added it', () => {
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair([p(text('One two')), p(text('Line 4'))], [], second);
      const plugin = bottom.editor.state.plugins.find((each) => each.spec.key === yUndoPluginKey)!;
      plugin.spec.view!({
        get state() {
          return bottom.editor.state;
        },
      } as never);
      footnote(bottom, D, 4);
      bottom.write((tr) => tr.insertText('Dd'));
      exchange(top, bottom);
      bottom.undo();
      expect(bottom.shown).toBe('One two | Line 4');
      bottom.write((tr) => tr.insertText('Q'));
      return landed(bottom);
    });
    expect(seen).toEqual([paragraph('OneQ two'), paragraph('Line 4Q')]);
  });

  // The review of #204 (B, K2): words typed where the marker stood, by the change that deleted it. The cursor goes
  // after the words that were before the marker, which are still there, and before the words typed.
  it('the marker deleted and words typed where it stood: the cursor goes after the words before it', () => {
    const change = (top: Client) => {
      const at = markerAt(top, A);
      top.write((tr) => tr.delete(at, at + 1).insertText('XY', at));
    };
    expect(run(only, A, atEnd(A), change).landed).toEqual(paragraph('One QXY two'));
  });

  // (B, K4): neither the words before the marker nor those after it are still there, and the paragraph comes back
  // longer: the cursor goes as far in as the marker stood, and not to the end.
  it('the marker deleted with the words on both sides changed: the cursor goes as far in as it stood', () => {
    const change = (top: Client) => {
      const size = top.doc.firstChild!.content.size;
      top.write((tr) => tr.replaceWith(1, 1 + size, top.editor.schema.text('Xne  twX and more')));
    };
    expect(run(only, A, atEnd(A), change).landed).toEqual(paragraph('Xne Q twX and more'));
  });

  // (B, K8): a list of footnotes above the marker's paragraph, whose entry this writer's repair takes out in a
  // later round: the place where the marker stood moves up with it.
  it('a list above the marker’s paragraph, its entry taken out by this writer’s repair: the cursor goes where the marker stood', () => {
    const above = [p(text('Line 0')), list(entry(B, text('Bb'))), p(text('One '), marker(B), text(' two'))];
    const markerOnlyIn = (top: Client) =>
      Y.transact(top.document, () => {
        const paragraph = top.document.getXmlFragment('default').get(2) as Y.XmlElement;
        const at = paragraph
          .toArray()
          .findIndex((each) => each instanceof Y.XmlElement && each.getAttribute('id') === B);
        expect(at).toBeGreaterThanOrEqual(0);
        paragraph.delete(at, 1);
      });
    expect(run(above, B, atEnd(B), markerOnlyIn).landed).toEqual(paragraph('One Q two'));
  });

  // (B, K10): a selection from the text into the entry is no writer's place in one footnote: the binding answers.
  it('a selection from the text into the entry, its footnote deleted: the binding answers, as on main', () => {
    const fromText = (made: Client) => {
      const held = entryOf(made.doc, B)!;
      made.editor.commands.setTextSelection({ from: 3, to: held.pos + 2 });
    };
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(three, [], second);
      fromText(bottom);
      deleted(B)(top);
      exchange(top, bottom);
      return where(bottom);
    });
    expect(seen[0]).toEqual(seen[1]);
  });

  /** This writer moves a footnote's marker to the end of "Line 4" in one change of their own: the old one is kept. */
  const movedByThisWriter = (made: Client, id: string) => {
    const at = markerAt(made, id);
    const node = made.doc.nodeAt(at)!;
    let end = -1;
    made.doc.forEach((block, pos) => {
      if (block.textContent === 'Line 4') end = pos + block.nodeSize - 1;
    });
    made.write((tr) => tr.insert(end, node).delete(at, at + 1));
  };

  // (B, S-1): this writer's own undo keeps the marker they moved, deleted where it stood before. When the other writer
  // deletes the footnote, the cursor goes where the marker last stood, not where it stood before it was moved.
  it('a marker this writer moved earlier, then deleted by the other: the cursor goes where it last stood', () => {
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(three, [], second);
      movedByThisWriter(bottom, A);
      exchange(top, bottom);
      atEnd(A)(bottom);
      deleted(A)(top);
      exchange(top, bottom);
      bottom.write((tr) => tr.insertText('Q'));
      exchange(top, bottom);
      converged(top, bottom);
      return landed(bottom);
    });
    expect(seen[0]).toEqual(paragraph('Line 4Q'));
    expect(seen[1]).not.toEqual(seen[0]);
  });

  // (B, S-1): the marker moved by this writer to a paragraph that begins with the same words as the one it left, so
  // that both deleted markers' paragraphs say it stood there. Which is not known: the binding answers, as on main.
  it('a marker moved earlier to a paragraph of the same first words, then deleted by the other: the binding answers', () => {
    const alike = [
      p(text('One '), marker(A), text(' two '), marker(B), text(' three')),
      p(text('One more')),
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    ];
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(alike, [], second);
      const at = markerAt(bottom, A);
      const node = bottom.doc.nodeAt(at)!;
      const into = bottom.doc.child(0).nodeSize + 1 + 'One '.length;
      bottom.write((tr) => tr.insert(into, node).delete(at, at + 1));
      exchange(top, bottom);
      atEnd(A)(bottom);
      deleted(A)(top);
      exchange(top, bottom);
      return where(bottom);
    });
    expect(seen[0]).toEqual(seen[1]);
  });

  // (B, M2 of the confirmation): of several deleted markers, words before that are not there say nothing. The marker
  // moved earlier to the start of its own paragraph, then deleted by the other with "XY" typed where it stood: both
  // deleted markers say, by the words after, that it stood after "XY", and not before it.
  it('a marker moved earlier to the start of its paragraph, then deleted with words typed there: after the words', () => {
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(only, [], second);
      const at = markerAt(bottom, A);
      const node = bottom.doc.nodeAt(at)!;
      bottom.write((tr) => tr.insert(1, node).delete(at + 1, at + 2));
      exchange(top, bottom);
      atEnd(A)(bottom);
      top.write((tr) => tr.delete(1, 2).insertText('XY', 1));
      exchange(top, bottom);
      bottom.write((tr) => tr.insertText('Q'));
      exchange(top, bottom);
      converged(top, bottom);
      return landed(bottom);
    });
    expect(seen[0]).toEqual(paragraph('XYQOne  two'));
    expect(seen[1]).not.toEqual(seen[0]);
  });

  // (B, S-1, case 5): the same earlier move, then the other writer deletes only the entry, raw in the shared
  // document, and the marker still stands in "Line 4". The marker was not deleted: the binding answers, as on main,
  // and the cursor does not go to where the marker stood before it was moved.
  it('a marker this writer moved earlier, its entry alone deleted by the other: the binding answers, as on main', () => {
    const entryOnly = (top: Client) =>
      Y.transact(top.document, () => {
        const body = top.document.getXmlFragment('default');
        const notes = body.get(body.length - 1) as Y.XmlElement;
        const at = notes.toArray().findIndex((each) => (each as Y.XmlElement).getAttribute('id') === A);
        notes.delete(at, 1);
      });
    const seen = [client, bare].map((second) => {
      const [top, bottom] = pair(three, [], second);
      movedByThisWriter(bottom, A);
      exchange(top, bottom);
      atEnd(A)(bottom);
      entryOnly(top);
      exchange(top, bottom);
      return where(bottom);
    });
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0]!.head[1]).not.toMatch(/^One /);
  });
});

describe('undo (FR-ED-16)', () => {
  it('takes a footnote away with its marker and its entry in one step, and brings both back', () => {
    const [a] = opened([p(text('one two'))], 1);
    footnote(a!, A, 4);
    expect(a!.shown).toBe('one[a] two | {<a: >}');
    a!.undo();
    expect(a!.shown).toBe('one two');
    a!.editor.commands.redo();
    expect(a!.shown).toBe('one[a] two | {<a: >}');
    whole(a!);
  });
});

describe('what a writer keeps in the shared document is what the server takes (shapeOf)', () => {
  it('every change a writer makes that puts a footnote in, and takes one out, passes the server’s rules', () => {
    const [a] = opened([p(text('one two three'))], 1);
    const seen: Uint8Array[] = [];
    a!.document.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'peer') seen.push(update);
    });
    // The server holds a copy of the document as it was before each update.
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(a!.document));
    seen.length = 0;
    footnote(a!, A, 4);
    footnote(a!, B, 1);
    footnote(a!, C, 12);
    a!.write((tr) => tr.insertText('words', entryOf(a!.doc, A)!.pos + 1));
    let at = -1;
    a!.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === MARKER && node.attrs.id === B) at = pos;
    });
    a!.write((tr) => tr.delete(at, at + 1));
    expect(seen.length).toBeGreaterThan(0);
    for (const update of seen) {
      expect(shapeOf(server, update)).toBeNull();
      Y.applyUpdate(server, update);
    }
    expect(server.getXmlFragment('default').toString()).toBe(
      a!.document.getXmlFragment('default').toString(),
    );
  });
});
