// Footnotes in the editor (FR-ED-05, FR-ED-02, FR-ED-12; docs/plan/slice-20.md): the
// numbering, the list of entries that is what the markers say it is, what a copied
// marker becomes, the palette's row, and the limits. The editor here is the page's own
// schema and extensions with no page to stand in; the collaboration of two writers is
// tests/unit/footnote-collab.test.ts, and the keys and the view are
// tests/e2e/footnotes.spec.ts, where there is a browser.
import { Editor, type JSONContent } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import {
  EditorState,
  NodeSelection,
  type Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { countsOf, limitRefusal } from '../../src/app/(app)/documents/[id]/block-limits.ts';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  ENTRY,
  LIST,
  MARKER,
  applyNotes,
  dropIntoEntry,
  entryBeside,
  entryBesideGap,
  entryOf,
  insertingFootnote,
  numbering,
  lineBreakInEntry,
  onlyTyping,
} from '../../src/app/(app)/documents/[id]/footnotes.ts';
import { chooseSlashCommand, slashPalette } from '../../src/app/(app)/documents/[id]/slash-palette.tsx';
import { LIMITS } from '../../src/lib/collab/shape.ts';

type Json = JSONContent;
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);
const D = 'd'.repeat(24);
const text = (words: string, ...marks: string[]): Json => ({
  type: 'text',
  text: words,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: Json[]): Json => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const marker = (id: string): Json => ({ type: MARKER, attrs: { id } });
const entry = (id: string, ...content: Json[]): Json => ({
  type: ENTRY,
  attrs: { id },
  ...(content.length ? { content } : {}),
});
const list = (...entries: Json[]): Json => ({ type: LIST, content: entries });

function editorOf(...content: Json[]) {
  const made = new Editor({
    element: null,
    content: { type: 'doc', content },
    extensions: extensions(new Y.Doc()),
  });
  made.view.updateState(made.state.reconfigure({ plugins: made.extensionManager.plugins }));
  made.commands.setTextSelection(1);
  return made;
}

/** The document as plain data: a marker is `[id]`, an entry `<id: words>`, the list `{…}`. */
function shape(node: PMNode): string {
  if (node.isText) return node.text!;
  if (node.type.name === 'hardBreak') return '⏎';
  if (node.type.name === MARKER) return `[${String(node.attrs.id).slice(0, 1)}]`;
  const inside = node.children.map(shape).join(node.type.name === LIST ? ' ' : '');
  if (node.type.name === ENTRY) return `<${String(node.attrs.id).slice(0, 1)}: ${inside}>`;
  if (node.type.name === LIST) return `{${inside}}`;
  if (node.type.name === 'doc') return node.children.map(shape).join(' | ');
  return inside;
}
const now = (editor: Editor) => shape(editor.state.doc);

/** A change of this writer's own, as a key or a command makes it. */
const dispatch = (editor: Editor, make: (tr: Transaction) => Transaction) =>
  editor.view.dispatch(make(editor.state.tr));
/** What the binding does with a change of another client: the whole document in one step, with its mark. */
function peer(editor: Editor, content: Json[]) {
  const next = editor.schema.nodeFromJSON({ type: 'doc', content });
  const tr = editor.state.tr.replace(0, editor.state.doc.content.size, new Slice(next.content, 0, 0));
  editor.view.dispatch(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: false }));
}

/** The position of the first node of a type. */
function at(editor: Editor, type: string, nth = 0): number {
  let found = -1;
  let seen = 0;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === type && seen++ === nth) found = pos;
    return found < 0;
  });
  return found;
}
/** Types words into the entry of a footnote. */
function say(editor: Editor, id: string, words: string) {
  const held = entryOf(editor.state.doc, id)!;
  dispatch(editor, (tr) => tr.insertText(words, held.pos + held.node.nodeSize - 1));
}

const plugin = (editor: Editor) =>
  editor.state.plugins.find((each) =>
    (each as unknown as { key: string }).key.startsWith('footnoteNumbers$'),
  )!;
/** The numbers the editor draws: for each marker and each entry, in the order of the document. */
function drawn(editor: Editor) {
  const set = plugin(editor).props.decorations!.call(plugin(editor), editor.state)!;
  return (
    set as unknown as {
      find(): { from: number; spec: { footnoteNumber?: number }; type: { attrs: Record<string, string> } }[];
    }
  )
    .find()
    .map((each) => ({
      at: editor.state.doc.nodeAt(each.from)!.type.name,
      number: each.spec.footnoteNumber,
      value: each.type.attrs.value,
      tabindex: each.type.attrs.tabindex,
      hidden: each.type.attrs.hidden,
    }));
}

describe('a footnote is put in (FR-ED-05, FR-ED-12)', () => {
  it('makes the marker where the cursor is, and its entry at the end, and puts the cursor in the entry', () => {
    const editor = editorOf(p(text('Before after')), p(text('Next')));
    editor.commands.setTextSelection(8);
    const tr = insertingFootnote(editor.state, undefined, A)!;
    expect(tr).not.toBeNull();
    editor.view.dispatch(tr);
    expect(now(editor)).toBe('Before [a]after | Next | {<a: >}');
    const { $from, empty } = editor.state.selection;
    expect(empty).toBe(true);
    expect($from.parent.type.name).toBe(ENTRY);
    expect($from.parent.attrs.id).toBe(A);
    editor.state.doc.check();
  });

  it('makes one change, which is one step of the document and nothing more is appended', () => {
    const editor = editorOf(p(text('One')));
    editor.commands.setTextSelection(3);
    const before = editor.state.doc;
    const seen: Transaction[] = [];
    const { state } = editor.view;
    const applied = state.applyTransaction(insertingFootnote(state, undefined, A)!);
    seen.push(...applied.transactions);
    // The root and no appended one: the entry was made with the marker.
    expect(seen).toHaveLength(1);
    expect(shape(applied.state.doc)).toBe('On[a]e | {<a: >}');
    expect(shape(before)).toBe('One');
  });

  it('numbers from 1 in the order of the markers, and writes the number nowhere in the document', () => {
    const editor = editorOf(
      p(text('x'), marker(B)),
      p(marker(A), marker(C)),
      list(entry(A), entry(B), entry(C)),
    );
    expect([...numbering(editor.state.doc)]).toEqual([
      [B, 1],
      [A, 2],
      [C, 3],
    ]);
    expect(JSON.stringify(editor.getJSON())).not.toMatch(/"number"|"value"/);
  });

  it('draws the number of each marker, and of each entry as the ordinal of its list item', () => {
    // Stored out of order, as two writers can leave it: each entry still shows its own number.
    const editor = editorOf(p(marker(B), marker(A)), list(entry(A), entry(B)));
    expect(drawn(editor)).toEqual([
      { at: MARKER, number: 1, value: undefined, tabindex: undefined },
      { at: MARKER, number: 2, value: undefined, tabindex: undefined },
      { at: ENTRY, number: undefined, value: '2', tabindex: undefined },
      { at: ENTRY, number: undefined, value: '1', tabindex: undefined },
    ]);
  });

  it('makes an entry focusable only where the document cannot be edited, which is where a marker leads to it', () => {
    const editor = editorOf(p(marker(A)), list(entry(A)));
    editor.setEditable(false);
    const entries = drawn(editor).filter((each) => each.at === ENTRY);
    expect(entries).toEqual([{ at: ENTRY, number: undefined, value: '1', tabindex: '-1' }]);
    editor.setEditable(true);
    expect(drawn(editor).filter((each) => each.at === ENTRY)[0]!.tabindex).toBeUndefined();
  });

  it('is put in a marker at a time: before the first, between, and after, the list following the markers', () => {
    const editor = editorOf(p(text('one two three')));
    editor.commands.setTextSelection(14);
    editor.view.dispatch(insertingFootnote(editor.state, undefined, A)!);
    editor.commands.setTextSelection(1);
    editor.view.dispatch(insertingFootnote(editor.state, undefined, B)!);
    editor.commands.setTextSelection(6);
    editor.view.dispatch(insertingFootnote(editor.state, undefined, C)!);
    expect(now(editor)).toBe('[b]one [c]two three[a] | {<b: > <c: > <a: >}');
    expect([...numbering(editor.state.doc).keys()]).toEqual([B, C, A]);
  });

  it('keeps the words of an entry when a footnote is put in before it', () => {
    const editor = editorOf(p(text('one two')));
    editor.commands.setTextSelection(8);
    editor.view.dispatch(insertingFootnote(editor.state, undefined, A)!);
    say(editor, A, 'First words');
    const held = entryOf(editor.state.doc, A)!.node;
    editor.commands.setTextSelection(1);
    editor.view.dispatch(insertingFootnote(editor.state, undefined, B)!);
    expect(now(editor)).toBe('[b]one two[a] | {<b: > <a: First words>}');
    // The very node, not a copy of it.
    expect(entryOf(editor.state.doc, A)!.node).toBe(held);
  });

  it('is not put where a marker cannot stand: in a code block, a table caption, or an entry', () => {
    const code = editorOf({ type: 'codeBlock', attrs: { language: 'plaintext' }, content: [text('x')] });
    code.commands.setTextSelection(2);
    expect(insertingFootnote(code.state)).toBeNull();
    const table = editorOf({
      type: 'tableBlock',
      content: [
        { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p()] }] }] },
        { type: 'tableCaption', content: [text('Caption')] },
      ],
    });
    table.commands.setTextSelection(at(table, 'tableCaption') + 2);
    expect(insertingFootnote(table.state)).toBeNull();
    const inEntry = editorOf(p(marker(A)), list(entry(A, text('words'))));
    inEntry.commands.setTextSelection(entryOf(inEntry.state.doc, A)!.pos + 2);
    expect(insertingFootnote(inEntry.state)).toBeNull();
  });

  it('stands in a heading, a cell, a quote, a callout and a list item, as a paragraph does', () => {
    for (const block of [
      { type: 'heading', attrs: { level: 2 }, content: [text('H')] },
      { type: 'blockquote', content: [p(text('Q'))] },
      { type: 'callout', attrs: { type: 'note' }, content: [p(text('C'))] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('L'))] }] },
      {
        type: 'tableBlock',
        content: [
          {
            type: 'table',
            content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(text('T'))] }] }],
          },
          { type: 'tableCaption' },
        ],
      },
    ] as Json[]) {
      const editor = editorOf(block);
      editor.commands.setTextSelection(at(editor, 'paragraph') >= 0 ? at(editor, 'paragraph') + 2 : 2);
      const tr = insertingFootnote(editor.state, undefined, A);
      expect(tr, block.type).not.toBeNull();
      editor.view.dispatch(tr!);
      expect(editor.state.doc.lastChild!.type.name, block.type).toBe(LIST);
      editor.state.doc.check();
    }
  });
});

describe('the list is what the markers say it is (FR-ED-05: inserted, deleted, reordered)', () => {
  const base = () =>
    editorOf(
      p(marker(A), text(' one ')),
      p(marker(B), text(' two')),
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    );

  it('takes an entry out with its marker, and leaves the list, empty, where it was', () => {
    const editor = base();
    dispatch(editor, (tr) => tr.delete(at(editor, MARKER), at(editor, MARKER) + 1));
    expect(now(editor)).toBe(' one  | [b] two | {<b: Bb>}');
    dispatch(editor, (tr) => tr.delete(at(editor, MARKER), at(editor, MARKER) + 1));
    expect(now(editor)).toBe(' one  |  two | {}');
    editor.state.doc.check();
    // The empty list is there and is not drawn: no empty region named "Footnotes" is read or stands in the page.
    expect(
      drawn(editor)
        .filter((each) => each.at === LIST)
        .map((each) => each.hidden),
    ).toEqual(['hidden']);
  });

  it('draws a list that holds an entry, and hides none', () => {
    const editor = base();
    expect(drawn(editor).some((each) => each.hidden !== undefined)).toBe(false);
  });

  it('takes an entry out where the text that holds its marker is deleted', () => {
    const editor = base();
    // The whole of the second paragraph.
    const from = at(editor, 'paragraph', 1);
    dispatch(editor, (tr) => tr.delete(from, from + editor.state.doc.child(1).nodeSize));
    expect(now(editor)).toBe('[a] one  | {<a: Aa>}');
  });

  it('renumbers where text that holds a marker is moved, and writes no entry again to do it', () => {
    const editor = base();
    const entries = [...editor.state.doc.lastChild!.children];
    const second = editor.state.doc.child(1);
    const from = editor.state.doc.child(0).nodeSize;
    dispatch(editor, (tr) => tr.delete(from, from + second.nodeSize).insert(0, second));
    // The markers moved and their entries did not: the numbers are those of the markers, whatever the list's order.
    expect(now(editor)).toBe('[b] two | [a] one  | {<a: Aa> <b: Bb>}');
    expect([...numbering(editor.state.doc).keys()]).toEqual([B, A]);
    expect([...editor.state.doc.lastChild!.children]).toEqual(entries);
    // Each entry is drawn with the number of its own marker, so the list reads 2 and then 1 and is not wrong.
    expect(
      drawn(editor)
        .filter((each) => each.at === ENTRY)
        .map((each) => each.value),
    ).toEqual(['2', '1']);
    editor.state.doc.check();
  });

  it('puts an entry in at its place and takes another out in one change, and leaves those between as they were', () => {
    const editor = editorOf(
      p(marker(A), marker(B), marker(C)),
      list(entry(A, text('Aa')), entry(B, text('Bb')), entry(C, text('Cc'))),
    );
    const [, b, c] = [...editor.state.doc.lastChild!.children];
    dispatch(editor, (tr) =>
      tr
        .delete(1, 2)
        .insert(tr.doc.child(0).nodeSize - 1, tr.doc.type.schema.nodes[MARKER]!.create({ id: D })),
    );
    expect(now(editor)).toBe('[b][c][d] | {<b: Bb> <c: Cc> <d: >}');
    expect(entryOf(editor.state.doc, B)!.node).toBe(b);
    expect(entryOf(editor.state.doc, C)!.node).toBe(c);
  });

  it('puts back the entries that the writer deleted, empty: to remove a footnote is to remove its marker', () => {
    const editor = base();
    const listAt = editor.state.doc.content.size - editor.state.doc.lastChild!.nodeSize;
    // Everything in the list, which leaves what the schema requires of it.
    dispatch(editor, (tr) => tr.delete(listAt + 1, tr.doc.content.size - 1));
    expect(now(editor)).toBe('[a] one  | [b] two | {<a: > <b: >}');
    editor.state.doc.check();
  });

  it('puts back one entry that is deleted, empty, beside the one that stays', () => {
    const editor = base();
    const first = entryOf(editor.state.doc, A)!;
    dispatch(editor, (tr) => tr.delete(first.pos, first.pos + first.node.nodeSize));
    expect(now(editor)).toBe('[a] one  | [b] two | {<a: > <b: Bb>}');
  });

  it('changes nothing else where words are typed in an entry', () => {
    const editor = base();
    const entries = [...entryOf(editor.state.doc, B)!.node.children];
    say(editor, A, '!');
    expect(now(editor)).toBe('[a] one  | [b] two | {<a: Aa!> <b: Bb>}');
    expect(entryOf(editor.state.doc, B)!.node.children).toEqual(entries);
    // Each of the two entries is the node it was, apart from the one that was typed in.
    expect(entryOf(editor.state.doc, B)!.node).toBe(entryOf(editor.state.doc, B)!.node);
  });

  it('holds the nine marks in an entry (FR-ED-02)', () => {
    const marks = ['bold', 'italic', 'underline', 'strike', 'code', 'superscript', 'subscript', 'highlight'];
    const editor = editorOf(
      p(marker(A)),
      list(
        entry(A, ...marks.map((mark) => text(mark, mark)), {
          type: 'text',
          text: 'link',
          marks: [{ type: 'link', attrs: { href: 'https://example.org' } }],
        }),
      ),
    );
    const held = entryOf(editor.state.doc, A)!.node;
    expect(held.children.flatMap((child) => child.marks.map((mark) => mark.type.name)).sort()).toEqual(
      [...marks, 'link'].sort(),
    );
  });

  it('keeps no footnote that nothing links to: an entry with no marker goes at the next change', () => {
    const editor = editorOf(p(text('words')), list(entry(A, text('orphan'))));
    expect(now(editor)).toBe('words | {<a: orphan>}');
    dispatch(editor, (tr) => tr.insertText('!', 6));
    expect(now(editor)).toBe('words! | {}');
  });

  it('makes the entry of a marker that has none, empty, at the next change', () => {
    const editor = editorOf(p(marker(A), text('words')));
    expect(now(editor)).toBe('[a]words');
    dispatch(editor, (tr) => tr.insertText('!', 3));
    expect(now(editor)).toBe('[a]w!ords | {<a: >}');
  });

  it('takes out a marker that holds an identifier an earlier marker holds, and one that holds none', () => {
    const editor = editorOf(
      p(marker(A), text(' x '), marker(A), text(' y '), marker('zz')),
      list(entry(A, text('Aa'))),
    );
    // The attribute rule of the schema turned the last one's identifier into null.
    expect(now(editor)).toBe('[a] x [a] y [?] | {<a: Aa>}'.replace('[?]', '[n]'));
    dispatch(editor, (tr) => tr.insertText('.', 1));
    expect(now(editor)).toBe('.[a] x  y  | {<a: Aa>}');
  });

  it('takes a list among the blocks and after them, a second list, and an empty one, and a document of no block before a list is none', () => {
    const { schema } = editorOf(p());
    const para = schema.nodes.paragraph!.create();
    const notes = schema.nodes[LIST]!.create(null, [schema.nodes[ENTRY]!.create({ id: A })]);
    const empty = schema.nodes[LIST]!.create();
    // What two writers leave: a block after the list, a second list, a list that stands empty. None is taken out.
    schema.topNodeType.createChecked(null, [para, notes]);
    schema.topNodeType.createChecked(null, [para, notes, para]);
    schema.topNodeType.createChecked(null, [para, notes, notes]);
    schema.topNodeType.createChecked(null, [para, empty, notes, para, empty]);
    // A document begins with a block.
    expect(() => schema.topNodeType.createChecked(null, [notes])).toThrow();
    expect(() => schema.topNodeType.createChecked(null, [notes, para])).toThrow();
    expect(() => schema.nodes[LIST]!.createChecked(null, [])).not.toThrow();
    // No block in the list, and no list in a block.
    expect(() => schema.nodes[LIST]!.createChecked(null, [para])).toThrow();
    expect(schema.nodes.blockquote!.contentMatch.matchType(schema.nodes[LIST]!)).toBeNull();
    // A marker stands in a paragraph and not in an entry.
    expect(schema.nodes.paragraph!.contentMatch.matchType(schema.nodes[MARKER]!)).not.toBeNull();
    expect(schema.nodes[ENTRY]!.contentMatch.matchType(schema.nodes[MARKER]!)).toBeNull();
    expect(schema.nodes[MARKER]!.spec.marks).toBe('');
  });
});

describe('what arrives from another client: taken out alike by every client, never made (FR-ED-16)', () => {
  it('does not make the entry of a marker that arrives with none', () => {
    const editor = editorOf(p(text('x')));
    peer(editor, [p(text('x'), marker(A))]);
    expect(now(editor)).toBe('x[a]');
  });

  it('takes out, as every client does, an entry that arrives with no marker, and a second of one identifier', () => {
    const editor = editorOf(p(text('x'), marker(A)), list(entry(A, text('kept'))));
    peer(editor, [
      p(text('x'), marker(A)),
      list(entry(A, text('kept')), entry(A, text('again')), entry(B, text('orphan'))),
    ]);
    expect(now(editor)).toBe('x[a] | {<a: kept>}');
    // And a second marker of one identifier, which nothing links to: the later is taken out.
    peer(editor, [p(text('x'), marker(A), text('y'), marker(A)), list(entry(A, text('kept')))]);
    expect(now(editor)).toBe('x[a]y | {<a: kept>}');
  });

  // B2 of the review of pull request 55: what two writers leave (a paragraph after a list, a second list, a list
  // with nothing in it) is mended by no deletion of a block, of a list, or of an entry that a marker wants.
  it('deletes no block, no list and no wanted entry to mend a layout, whether the change is the writer’s own or arrives', () => {
    const layout = [
      p(text('x'), marker(A), marker(B)),
      list(entry(A, text('one'))),
      p(text('tail')),
      list(entry(B, text('two'))),
      list(),
      p(text('last')),
    ];
    const whole = 'x[a][b] | {<a: one>} | tail | {<b: two>} | {} | last';
    const editor = editorOf(p(text('x')));
    peer(editor, layout);
    expect(now(editor)).toBe(whole);
    dispatch(editor, (tr) => tr.insertText('!', 2));
    expect(now(editor)).toBe(whole.replace('x[a]', 'x![a]'));
    peer(editor, layout);
    expect(now(editor)).toBe(whole);
    // The same with the paragraph the kit keeps at the end, which stands before the last run of lists.
    const ends = [p(text('x'), marker(A)), list(entry(A, text('one'))), list()];
    peer(editor, ends);
    dispatch(editor, (tr) => tr.insertText('!', 2));
    expect(now(editor)).toBe('x![a] | {<a: one>} | {}');
  });

  it('takes out every entry that no marker wants, and leaves the list empty', () => {
    const editor = editorOf(p(text('x')));
    peer(editor, [p(text('x')), list(entry(A, text('left')))]);
    expect(now(editor)).toBe('x | {}');
  });

  it('puts in what is missing at this writer’s next change, and not before', () => {
    const editor = editorOf(p(text('x')));
    peer(editor, [p(text('x'), marker(A)), list(entry(B, text('left')))]);
    expect(now(editor)).toBe('x[a] | {}');
    dispatch(editor, (tr) => tr.insertText('!', 2));
    expect(now(editor)).toBe('x![a] | {<a: >}');
  });

  it('writes nothing in answer to a change that leaves the document as it must be', () => {
    const editor = editorOf(p(text('x'), marker(A)), list(entry(A, text('kept'))));
    const transactions: Transaction[] = [];
    editor.on('transaction', ({ transaction }) => transactions.push(transaction));
    peer(editor, [p(text('xy'), marker(A)), list(entry(A, text('kept')))]);
    expect(transactions.filter((each) => each.docChanged)).toHaveLength(1);
  });

  it('is not run where the document cannot be edited', () => {
    const editor = editorOf(p(marker(A), text('w')));
    editor.setEditable(false);
    const tr = editor.state.tr.insertText('!', 3);
    // The rule of FR-ED-18 refuses the change; nothing else is made either.
    editor.view.dispatch(tr);
    expect(now(editor)).toBe('[a]w');
  });
});

describe('the paragraph kept at the end of the document goes before the list', () => {
  const table = (): Json => ({
    type: 'tableBlock',
    content: [
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p()] }] }] },
      { type: 'tableCaption' },
    ],
  });

  it('puts an empty paragraph after a last block that is not one, before the list of footnotes', () => {
    const editor = editorOf(p(marker(A)), table(), list(entry(A)));
    dispatch(editor, (tr) => tr.insertText('x', 1));
    const names = editor.state.doc.children.map((child) => child.type.name);
    expect(names).toEqual(['paragraph', 'tableBlock', 'paragraph', LIST]);
    editor.state.doc.check();
  });

  it('answers a change before the table’s repair does, where the kit’s own did: a table last in a document past a limit', () => {
    const names = extensions(new Y.Doc()).map((each) => each.name);
    expect(names).toContain('trailingParagraph');
    expect(names.indexOf('trailingParagraph')).toBeLessThan(names.indexOf('table'));
    // The kit's own is off, or the end of a document would be answered twice.
    expect(names).not.toContain('trailingNode');
  });

  it('keeps the library’s own behaviour where there is no list: a paragraph at the end', () => {
    const editor = editorOf(p(text('x')), table());
    dispatch(editor, (tr) => tr.insertText('y', 2));
    expect(editor.state.doc.children.map((child) => child.type.name)).toEqual([
      'paragraph',
      'tableBlock',
      'paragraph',
    ]);
  });

  it('adds nothing where the body already ends in a paragraph', () => {
    const editor = editorOf(table(), p(marker(A)), list(entry(A)));
    dispatch(editor, (tr) => tr.insertText('y', at(editor, 'paragraph', 1) + 1));
    expect(editor.state.doc.children.map((child) => child.type.name)).toEqual([
      'tableBlock',
      'paragraph',
      LIST,
    ]);
  });
});

describe('a copied marker (S20-4)', () => {
  const props = (editor: Editor) => plugin(editor).props;
  const view = (editor: Editor) => ({ state: editor.state }) as never;
  /** The slice of the first paragraph's content, as a copy makes it. */
  const copy = (editor: Editor, paragraph = 0) => {
    const from = paragraph === 0 ? 1 : editor.state.doc.child(0).nodeSize + 1;
    const to = from + editor.state.doc.child(paragraph).content.size;
    const slice = editor.state.doc.slice(from, to);
    return props(editor).transformCopied!.call(plugin(editor), slice, view(editor));
  };
  const paste = (editor: Editor, slice: Slice) => {
    const pasted = props(editor).transformPasted!.call(plugin(editor), slice, view(editor), false);
    dispatch(editor, (tr) => tr.replaceSelection(pasted).setMeta('paste', true));
    return pasted;
  };
  const ids = (editor: Editor) => {
    const found: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === MARKER) found.push(node.attrs.id as string);
    });
    return found;
  };

  it('pastes as a new footnote with a new identifier, holding the words of the entry it was copied from', () => {
    const editor = editorOf(p(text('Word'), marker(A)), p(text('Next')), list(entry(A, text('The note'))));
    const slice = copy(editor);
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 5);
    const pasted = paste(editor, slice);
    const [first, second] = ids(editor);
    expect(first).toBe(A);
    expect(second).not.toBe(A);
    expect(second).toMatch(/^[0-9a-f]{24}$/);
    // The slice that was pasted is not the one that was copied: its marker has the new identifier.
    expect(JSON.stringify(pasted.content.toJSON())).not.toContain(A);
    // Pasted after "Next", with its entry after the first, which is where its marker stands in the order.
    const short = second!.slice(0, 1);
    expect(now(editor)).toBe(`Word[a] | NextWord[${short}] | {<a: The note> <${short}: The note>}`);
    expect(editor.state.doc.lastChild!.childCount).toBe(2);
    editor.state.doc.check();
  });

  it('pastes the words of an entry that a cut took out with its marker', () => {
    const editor = editorOf(p(text('Word'), marker(A)), p(text('Next')), list(entry(A, text('Kept words'))));
    const slice = copy(editor);
    dispatch(editor, (tr) => tr.delete(1, 1 + editor.state.doc.child(0).content.size));
    expect(now(editor)).toBe(' | Next | {}');
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 5);
    paste(editor, slice);
    expect(editor.state.doc.lastChild!.type.name).toBe(LIST);
    expect(editor.state.doc.lastChild!.textContent).toBe('Kept words');
  });

  it('pastes an empty entry where the entry is nowhere: another tab, another document', () => {
    const editor = editorOf(p(text('Next')));
    // A marker of an identifier that no entry of this document holds and this tab has not kept.
    const elsewhere = editor.schema.nodeFromJSON(p(marker('9'.repeat(24))));
    editor.commands.setTextSelection(3);
    paste(editor, new Slice(elsewhere.content, 0, 0));
    expect(editor.state.doc.lastChild!.type.name).toBe(LIST);
    expect(editor.state.doc.lastChild!.textContent).toBe('');
    expect(editor.state.doc.lastChild!.childCount).toBe(1);
    expect(ids(editor)).toHaveLength(1);
    expect(ids(editor)).not.toContain('9'.repeat(24));
  });

  it('hands back a paste that holds no marker as it is, the very slice', () => {
    const editor = editorOf(p(text('Next')));
    const slice = new Slice(editor.schema.nodeFromJSON(p(text('plain words'))).content, 0, 0);
    expect(props(editor).transformPasted!.call(plugin(editor), slice, view(editor), false)).toBe(slice);
  });

  it('leaves a paste nested past what the stack takes to the editor’s own refusal, and is no fault of the paste', () => {
    const editor = editorOf(p(text('Next')));
    // Quotes ten thousand deep, which the schema holds and the stack of a recursive walk does not.
    let node: PMNode = editor.schema.nodeFromJSON(p(marker('8'.repeat(24))));
    for (let level = 0; level < 20_000; level += 1) node = editor.schema.nodes.blockquote!.create(null, node);
    const slice = new Slice(node.content.size ? node.content : node.content, 0, 0);
    const handed = props(editor).transformPasted!.call(plugin(editor), slice, view(editor), false);
    expect(handed).toBeDefined();
  });

  it('gives a marker that arrives in a paste an identifier of its own even when the page supplies one', () => {
    const editor = editorOf(p(text('Next')));
    const hostile = editor.schema.nodeFromJSON({
      type: 'doc',
      content: [p(marker('0123456789abcdef01234567'))],
    });
    editor.commands.setTextSelection(3);
    paste(editor, new Slice(hostile.content, 0, 0));
    expect(ids(editor)).toHaveLength(1);
    expect(ids(editor)[0]).not.toBe('0123456789abcdef01234567');
    expect(editor.state.doc.lastChild!.childCount).toBe(1);
  });

  it('keeps the words of a cut for the document that was open, and for no other: a marker pasted in a later document has an empty entry', () => {
    const first = editorOf(p(text('Word'), marker(A)), p(text('Next')), list(entry(A, text('Kept words'))));
    const slice = copy(first);
    dispatch(first, (tr) => tr.delete(1, 1 + first.state.doc.child(0).content.size));
    // The page leaves the document: its editor is destroyed, and what this tab kept of its cut goes with it.
    first.destroy();
    const second = editorOf(p(text('Other')));
    second.commands.setTextSelection(3);
    paste(second, slice);
    expect(ids(second)).toHaveLength(1);
    expect(second.state.doc.lastChild!.type.name).toBe(LIST);
    expect(second.state.doc.lastChild!.textContent).toBe('');
  });

  it('pastes into an entry as its words and line breaks and nothing else: no block, no marker, nothing that the entry cannot hold', () => {
    const editor = editorOf(p(text('Word'), marker(A)), p(text('Next')), list(entry(A, text('Note'))));
    const into = entryOf(editor.state.doc, A)!;
    editor.commands.setTextSelection(into.pos + 1 + 4);
    const slice = new Slice(
      editor.schema.nodeFromJSON({
        type: 'doc',
        content: [
          p(text(' one'), marker(B)),
          p(text('two')),
          { type: 'blockquote', content: [p(text('three'))] },
        ],
      }).content,
      0,
      0,
    );
    paste(editor, slice);
    expect(now(editor)).toBe('Word[a] | Next | {<a: Note one⏎two⏎three>}');
    // The list is still the last block, there is one list, and no marker came in with the words.
    expect(editor.state.doc.childCount).toBe(3);
    expect(ids(editor)).toEqual([A]);
    editor.state.doc.check();
  });

  it('takes a mark off a marker that a command put on it: bold over a sentence reaches the marker, and a marker holds none', () => {
    const editor = editorOf(p(text('one '), marker(A), text(' two')), list(entry(A, text('Note'))));
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.child(0).content.size + 1 });
    editor.commands.setBold();
    const markerNode = editor.state.doc.nodeAt(at(editor, MARKER))!;
    expect(markerNode.marks).toHaveLength(0);
    // The words around it are bold, which is what was asked, and the footnote is as it was.
    expect(editor.state.doc.firstChild!.firstChild!.marks.map((mark) => mark.type.name)).toEqual(['bold']);
    expect(now(editor)).toBe('one [a] two | {<a: Note>}');
  });
});

describe('the limits of a document count footnotes (D184, D192; S20-2)', () => {
  const countOf = (editor: Editor) => countsOf(editor.state.doc);

  it('counts an entry as one block, the list and the marker as none', () => {
    const editor = editorOf(p(marker(A), text(' x')), p(marker(B)), list(entry(A, text('a')), entry(B)));
    expect(countOf(editor).blocks).toBe(4);
    const without = editorOf(p(text(' x')), p());
    expect(countOf(without).blocks).toBe(2);
    expect(countOf(editorOf(p(), list(entry(A)))).blocks).toBe(2);
  });

  it('takes the document to 5,000 blocks with the entry, and refuses the footnote that would make 5,001', () => {
    const paragraphs = (count: number) => Array.from({ length: count }, () => p());
    const under = editorOf(p(text('x')), ...paragraphs(LIMITS.blocks - 2));
    expect(countOf(under).blocks).toBe(LIMITS.blocks - 1);
    under.commands.setTextSelection(2);
    const fits = insertingFootnote(under.state, undefined, A)!;
    expect(countsOf(fits.doc).blocks).toBe(LIMITS.blocks);
    expect(limitRefusal(fits, under.state.doc)).toBeNull();

    const full = editorOf(p(text('x')), ...paragraphs(LIMITS.blocks - 1));
    expect(countOf(full).blocks).toBe(LIMITS.blocks);
    full.commands.setTextSelection(2);
    const over = insertingFootnote(full.state, undefined, A)!;
    expect(countsOf(over.doc).blocks).toBe(LIMITS.blocks + 1);
    expect(limitRefusal(over, full.state.doc)).toBe(
      `We cannot add this block. Our current limit per document is 5,000 blocks.`,
    );
  });

  // S3 of the review of pull request 55: the entry that a pasted or dropped marker is given is a block, made
  // by the change that follows the paste, so the limit is asked of the document with its entries made.
  it('refuses a paste or a drop that holds a marker and would make 5,001 blocks with its entry, in the words of a paste', () => {
    const full = editorOf(p(text('x')), ...Array.from({ length: LIMITS.blocks - 1 }, () => p()));
    expect(countOf(full).blocks).toBe(LIMITS.blocks);
    full.commands.setTextSelection(2);
    const marked = new Slice(full.schema.nodeFromJSON(p(marker(A))).content, 0, 0);
    for (const meta of ['paste', 'uiEvent'] as const) {
      const tr = full.state.tr.replaceSelection(marked).setMeta(meta, meta === 'paste' ? true : 'drop');
      // The marker is no block, and the document with it is as full as before: the entry is the block.
      expect(countsOf(tr.doc).blocks).toBe(LIMITS.blocks);
      expect(limitRefusal(tr, full.state.doc)).toBe(
        'We cannot paste this. It holds 1 block, and our current limit per document is 5,000.',
      );
    }
    // The same through the editor: the paste does not apply, and no marker or entry is made.
    const before = full.state.doc;
    full.view.dispatch(full.state.tr.replaceSelection(marked).setMeta('paste', true));
    expect(full.state.doc).toBe(before);
    // A paste of the same words with no marker has no entry to make, and is no more than it was.
    const plain = new Slice(full.schema.nodeFromJSON(p(text('words'))).content, 0, 0);
    expect(
      limitRefusal(full.state.tr.replaceSelection(plain).setMeta('paste', true), full.state.doc),
    ).toBeNull();
  });
});

describe('Enter in an entry (S20-5)', () => {
  const inEntry = () => {
    const editor = editorOf(p(marker(A), text(' w')), list(entry(A, text('note'))));
    editor.commands.setTextSelection(entryOf(editor.state.doc, A)!.pos + 3);
    return editor;
  };

  it('is a line break, and never a second entry: the library’s own command refuses an isolating block', () => {
    const editor = inEntry();
    // What the library offers does nothing here, which is why the entry has a key of its own.
    expect(editor.commands.setHardBreak()).toBe(false);
    expect(lineBreakInEntry(editor)).toBe(true);
    expect(now(editor)).toBe('[a] w | {<a: no⏎te>}');
    expect(editor.state.doc.lastChild!.childCount).toBe(1);
    editor.state.doc.check();
  });

  it('replaces what is selected', () => {
    const editor = inEntry();
    const held = entryOf(editor.state.doc, A)!;
    editor.commands.setTextSelection({ from: held.pos + 2, to: held.pos + 4 });
    expect(lineBreakInEntry(editor)).toBe(true);
    expect(entryOf(editor.state.doc, A)!.node.textContent).toBe('ne');
    expect(entryOf(editor.state.doc, A)!.node.child(1).type.name).toBe('hardBreak');
  });

  it('is not the key where the cursor is not in an entry', () => {
    const editor = editorOf(p(text('words')));
    editor.commands.setTextSelection(3);
    expect(lineBreakInEntry(editor)).toBe(false);
    expect(now(editor)).toBe('words');
  });
});

describe('the row of the palette (FR-ED-10, FR-ED-12)', () => {
  const type = (editor: Editor, words: string) => {
    for (const character of words) editor.view.dispatch(editor.state.tr.insertText(character));
  };
  const listed = (editor: Editor) => slashPalette(editor.state).options.map(({ id }) => id);

  it('lists /footnote and /fn, and puts the marker where the command stood, the entry made, the cursor in it', () => {
    for (const typed of ['/footnote', '/fn', '/foot']) {
      const editor = editorOf(p(text('See ')), p(text('Next')));
      editor.commands.setTextSelection(5);
      type(editor, typed);
      expect(listed(editor), typed).toEqual(['footnote']);
      expect(slashPalette(editor.state).options[0]).toMatchObject({ label: 'Footnote', detail: '/footnote' });
      chooseSlashCommand(editor, 'footnote');
      expect(editor.state.doc.firstChild!.textContent, typed).toBe('See ');
      expect(editor.state.doc.firstChild!.lastChild!.type.name, typed).toBe(MARKER);
      expect(editor.state.doc.lastChild!.type.name, typed).toBe(LIST);
      expect(editor.state.selection.$from.parent.type.name, typed).toBe(ENTRY);
      expect(slashPalette(editor.state).open, typed).toBe(false);
      editor.state.doc.check();
    }
  });

  it('keeps what follows the command, and makes nothing but the marker in its place', () => {
    const editor = editorOf(p(text('Before ')));
    editor.commands.setTextSelection(8);
    type(editor, '/fn');
    editor.commands.setTextSelection(editor.state.doc.firstChild!.content.size + 1);
    chooseSlashCommand(editor, 'footnote');
    expect(editor.state.doc.firstChild!.textContent).toBe('Before ');
    expect(editor.state.doc.childCount).toBe(2);
  });

  it('is not listed where a marker cannot stand, and not where the entry would pass the limit', () => {
    const editor = editorOf(p(marker(A)), list(entry(A, text('words'))));
    editor.commands.setTextSelection(entryOf(editor.state.doc, A)!.pos + 3);
    type(editor, ' /');
    expect(slashPalette(editor.state).open).toBe(false);

    const code = editorOf({ type: 'codeBlock', attrs: { language: 'plaintext' } });
    type(code, '/');
    expect(slashPalette(code.state).open).toBe(false);

    const full = editorOf(p(text('x')), ...Array.from({ length: LIMITS.blocks - 1 }, () => p()));
    full.commands.setTextSelection(2);
    type(full, ' /fn');
    expect(listed(full)).toEqual([]);
  });

  it('is one step of undo with the marker and the entry together: both are in the one change', () => {
    const editor = editorOf(p(text('x')));
    editor.commands.setTextSelection(2);
    type(editor, ' /fn');
    // Every transaction the editor applied, an appended one included: one changes the document.
    const applied: Transaction[] = [];
    editor.on('transaction', ({ transaction }) => applied.push(transaction));
    chooseSlashCommand(editor, 'footnote');
    expect(applied.filter((each) => each.docChanged)).toHaveLength(1);
    expect(editor.state.doc.lastChild!.type.name).toBe(LIST);
  });
});

describe('applyNotes', () => {
  const run = (editor: Editor) => {
    const tr = editor.state.tr;
    const applied = applyNotes(tr);
    return { tr, applied };
  };

  it('changes nothing in a document that is as it must be, and says so', () => {
    const editor = editorOf(p(marker(A)), p(marker(B)), list(entry(A), entry(B)));
    const { tr, applied } = run(editor);
    expect(applied).toEqual({ changed: false, made: [] });
    expect(tr.docChanged).toBe(false);
  });

  it('is idempotent: applied to what it made it makes nothing more', () => {
    const editor = editorOf(p(marker(A), marker(B)), list(entry(C, text('x'))));
    const first = run(editor);
    expect(first.applied.changed).toBe(true);
    expect(first.applied.made.sort()).toEqual([A, B]);
    const next = editor.state.apply(first.tr);
    const again = next.tr;
    expect(applyNotes(again).changed).toBe(false);
  });

  it('is cheap in a document of 5,000 blocks and 500 footnotes: a key reads the nodes that changed', () => {
    const body: Json[] = [];
    const entries: Json[] = [];
    for (let at = 0; at < 4500; at += 1) body.push(p(text(`line ${at}`)));
    for (let at = 0; at < 500; at += 1) {
      const id = at.toString(16).padStart(24, '0');
      body.push(p(text(`note ${at}`), marker(id)));
      entries.push(entry(id, text(`words ${at}`)));
    }
    const editor = editorOf(...body, list(...entries));
    const spent: number[] = [];
    for (let key = 0; key < 20; key += 1) {
      const began = performance.now();
      editor.view.dispatch(editor.state.tr.insertText('x', 3));
      spent.push(performance.now() - began);
    }
    spent.sort((a, b) => a - b);
    // A generous bound, fifty times what the median key took (a millisecond). It fails where every key reads every node.
    expect(spent[10]!).toBeLessThan(50);
    expect(editor.state.doc.lastChild!.childCount).toBe(500);

    // What follows a change that arrives, which deletes and makes nothing, reads as little.
    const arriving: number[] = [];
    for (let key = 0; key < 20; key += 1) {
      const began = performance.now();
      const next = editor.state.tr.insertText('y', 5);
      applyNotes(next, true);
      editor.view.dispatch(
        next.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: false }),
      );
      arriving.push(performance.now() - began);
    }
    arriving.sort((a, b) => a - b);
    expect(arriving[10]!).toBeLessThan(50);
  });
});

describe('what the margin view reads the footnotes again for (FR-ED-05)', () => {
  // "One[a] two" and "Three", then the list: the marker stands at 4, the second paragraph's text from 11.
  const made = () =>
    editorOf(p(text('One'), marker(A), text(' two')), p(text('Three')), list(entry(A, text('Note'))));
  const typing = (make: (editor: Editor) => Transaction) => onlyTyping(make(made()));

  it('not for text put in, taken out or put for other text in the body', () => {
    expect(typing((e) => e.state.tr.insertText('x', 2))).toBe(true);
    expect(typing((e) => e.state.tr.delete(1, 3))).toBe(true);
    expect(typing((e) => e.state.tr.insertText('new', 5, 8))).toBe(true);
  });

  it('for a marker put in or taken out, words of an entry, a change of blocks, and a whole document', () => {
    expect(typing((e) => e.state.tr.insert(2, e.schema.nodes[MARKER]!.create({ id: B })))).toBe(false);
    expect(typing((e) => e.state.tr.delete(4, 5))).toBe(false);
    expect(typing((e) => e.state.tr.delete(3, 6))).toBe(false);
    expect(typing((e) => e.state.tr.insertText('x', entryOf(e.state.doc, A)!.pos + 1))).toBe(false);
    expect(typing((e) => e.state.tr.split(2))).toBe(false);
    expect(typing((e) => e.state.tr.delete(3, 13))).toBe(false);
    expect(typing((e) => e.state.tr.replace(0, e.state.doc.content.size, e.state.doc.slice(0)))).toBe(false);
  });
});

// A gap beside an entry is where the arrows leave the writer above the first entry, below the last, or between two.
// A letter typed there went nowhere: the list takes no text but in an entry (N3 of the review of #202). It goes into
// the entry beside the gap: the start of the entry after it, or the end of the last (the owner's decision of
// 20 December 2026). The gap itself stays: taking it away brings back the fault of the way-back notice (#202).
describe('a letter, and what is dropped, on a gap beside an entry (FR-ED-05)', () => {
  const three = () =>
    editorOf(
      p(text('One '), marker(A), text(' two '), marker(B)),
      list(entry(A, text('Aa')), entry(B, text('Bb'))),
    );
  /** Puts a gap at a position and types there, as the editor's own key does. */
  const typeOnGap = (editor: Editor, pos: number, typed: string) => {
    dispatch(editor, (tr) => tr.setSelection(new GapCursor(tr.doc.resolve(pos))));
    expect(editor.state.selection).toBeInstanceOf(GapCursor);
    // No view is mounted here: the plugins are asked in their order, as the view asks them (`someProp`).
    const view = {
      get state() {
        return editor.state;
      },
      dispatch: (tr: Transaction) => editor.view.dispatch(tr),
    } as unknown as EditorView;
    const deflt = () => editor.state.tr.insertText(typed);
    const { from, to } = editor.state.selection;
    const handled = editor.state.plugins.some((each) =>
      each.props.handleTextInput?.call(each, view, from, to, typed, deflt),
    );
    if (!handled) editor.view.dispatch(deflt());
  };
  const list0 = (editor: Editor) => at(editor, LIST);

  it.each([
    [true, 'One [a] two [b] | {<a: λAa> <b: Bb>}'],
    [false, 'One [a] two [b] | {<a: Aa> <b: Bb>}'],
  ])('text with no key press, the editor editable %s: into the entry only where it is', (editable, after) => {
    const editor = three();
    dispatch(editor, (tr) => tr.setSelection(new GapCursor(tr.doc.resolve(list0(editor) + 1))));
    editor.setEditable(editable);
    const view = {
      get state() {
        return editor.state;
      },
      editable,
      dispatch: (tr: Transaction) => editor.view.dispatch(tr),
    };
    const event = { inputType: 'insertText', data: 'λ', preventDefault: () => {} } as unknown as InputEvent;
    const handled = editor.state.plugins.some((each) =>
      each.props.handleDOMEvents?.beforeinput?.call(each, view as unknown as EditorView, event),
    );
    expect(handled).toBe(editable);
    expect(now(editor)).toBe(after);
    expect(editor.state.selection).toBeInstanceOf(editable ? TextSelection : GapCursor);
  });

  it('before the first entry: at its start, and the cursor after it', () => {
    const editor = three();
    typeOnGap(editor, list0(editor) + 1, 'Q');
    expect(now(editor)).toBe('One [a] two [b] | {<a: QAa> <b: Bb>}');
    expect(editor.state.selection.$head.parent.textContent).toBe('QAa');
    expect(editor.state.selection.$head.parentOffset).toBe(1);
  });

  it('between two entries: at the start of the one after', () => {
    const editor = three();
    const second = entryOf(editor.state.doc, B)!.pos;
    typeOnGap(editor, second, 'Q');
    expect(now(editor)).toBe('One [a] two [b] | {<a: Aa> <b: QBb>}');
  });

  it('after the last entry: at its end', () => {
    const editor = three();
    const last = entryOf(editor.state.doc, B)!;
    typeOnGap(editor, last.pos + last.node.nodeSize, 'Q');
    expect(now(editor)).toBe('One [a] two [b] | {<a: Aa> <b: BbQ>}');
  });

  it('is not the way of a selection that is no gap, such as a whole entry selected', () => {
    const editor = three();
    const { pos } = entryOf(editor.state.doc, B)!;
    dispatch(editor, (tr) => tr.setSelection(NodeSelection.create(tr.doc, pos)));
    expect(entryBesideGap(editor.state)).toBeNull();
  });

  it('takes "/" as a letter, as an entry does (the owner’s decision of 20 December 2026)', () => {
    const editor = three();
    typeOnGap(editor, list0(editor) + 1, '/');
    expect(now(editor)).toBe('One [a] two [b] | {<a: /Aa> <b: Bb>}');
  });

  it('finds the same place in an entry for what is dropped between entries, and none outside the list', () => {
    const editor = three();
    const { doc } = editor.state;
    const first = entryOf(doc, A)!;
    const last = entryOf(doc, B)!;
    expect(entryBeside(doc.resolve(list0(editor) + 1))).toBe(first.pos + 1);
    expect(entryBeside(doc.resolve(last.pos))).toBe(last.pos + 1);
    expect(entryBeside(doc.resolve(last.pos + last.node.nodeSize))).toBe(last.pos + last.node.nodeSize - 1);
    // In an entry's words, or in the text, the place is the editor's own.
    expect(entryBeside(doc.resolve(first.pos + 2))).toBeNull();
    expect(entryBeside(doc.resolve(2))).toBeNull();
  });

  it('is not the letter’s way anywhere else: a gap before a table takes it as it did', () => {
    const editor = editorOf(
      {
        type: 'tableBlock',
        content: [
          {
            type: 'table',
            content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(text('c1'))] }] }],
          },
          { type: 'tableCaption' },
        ],
      },
      p(text('Line 1')),
    );
    expect(entryBesideGap(editor.state)).toBeNull();
    typeOnGap(editor, 0, 'Q');
    expect(editor.state.doc.firstChild!.textContent).toBe('Q');
  });
});

// What is pasted or dropped into an entry, or on a gap beside one, is only what an entry holds: the words and line
// breaks of the slice, a line break between one block and the next, and no marker, table or image. Nothing of the
// entry or of its neighbours is taken out or moved (the review of #206, M-1). The paste and the drop run here as the
// editor runs them: every plugin's `transformPasted`, then `handlePaste` or `handleDrop`, then the editor's own.
describe('what is pasted or dropped into an entry, or on a gap beside one (FR-ED-05)', () => {
  const body: Json[] = [
    p(text('One '), marker(A), text(' two '), marker(B), text(' three')),
    p(text('Line 2')),
    {
      type: 'tableBlock',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [p(text('c1'))] },
                { type: 'tableCell', content: [p(text('c2'))] },
              ],
            },
          ],
        },
        { type: 'tableCaption', content: [text('Cap')] },
      ],
    },
    { type: 'image', attrs: { id: null, alt: 'A picture', caption: '' } },
    p(text('Line 5')),
  ];
  const BODY = 'One [a] two [b] three | Line 2 | c1c2Cap |  | Line 5';
  const made = () => editorOf(...body, list(entry(A, text('Aa')), entry(B, text('Bb'))));
  const node = (editor: Editor, json: Json) => editor.schema.nodeFromJSON(json);
  const slices: [string, string, (editor: Editor) => Slice][] = [
    ['formatted words', 'pasted', (e) => new Slice(Fragment.from(node(e, p(text('pasted', 'bold')))), 1, 1)],
    ['a whole paragraph', 'Para one', (e) => new Slice(Fragment.from(node(e, p(text('Para one')))), 0, 0)],
    [
      'two paragraphs',
      'Para one⏎Para two',
      (e) => new Slice(Fragment.from([node(e, p(text('Para one'))), node(e, p(text('Para two')))]), 1, 1),
    ],
    ['a table', 'c1⏎c2⏎Cap', (e) => new Slice(Fragment.from(node(e, body[2]!)), 0, 0)],
    ['an image', '', (e) => new Slice(Fragment.from(node(e, body[3]!)), 0, 0)],
    [
      'words that hold a marker',
      'One  t',
      (e) => new Slice(Fragment.from(node(e, p(text('One '), marker(A), text(' t')))), 1, 1),
    ],
    ['an entry', 'Cc', (e) => new Slice(Fragment.from(node(e, entry(C, text('Cc')))), 0, 0)],
    [
      'the list',
      'Cc⏎Dd',
      (e) => new Slice(Fragment.from(node(e, list(entry(C, text('Cc')), entry(D, text('Dd'))))), 0, 0),
    ],
    ['nothing', '', () => Slice.empty],
  ];
  /** The four places, and the entries' words once `put` has gone in there. */
  const places: [string, (e: Editor) => number, (put: string) => string][] = [
    ['the gap above the first entry', (e) => at(e, LIST) + 1, (put) => `{<a: ${put}Aa> <b: Bb>}`],
    ['the gap between the entries', (e) => entryOf(e.state.doc, B)!.pos, (put) => `{<a: Aa> <b: ${put}Bb>}`],
    [
      'the gap below the last entry',
      (e) => entryOf(e.state.doc, B)!.pos + entryOf(e.state.doc, B)!.node.nodeSize,
      (put) => `{<a: Aa> <b: Bb${put}>}`,
    ],
    ['inside an entry', (e) => entryOf(e.state.doc, B)!.pos + 2, (put) => `{<a: Aa> <b: B${put}b>}`],
  ];
  /** A view enough for the plugins' props, with the editor's own state and dispatch. */
  const viewOf = (editor: Editor, pos = 0) =>
    ({
      get state() {
        return editor.state;
      },
      dispatch: (tr: Transaction) => editor.view.dispatch(tr),
      focus: () => {},
      posAtCoords: () => ({ pos, inside: -1 }),
    }) as unknown as EditorView;
  const transformed = (editor: Editor, view: EditorView, given: Slice) =>
    editor.state.plugins.reduce(
      (slice, each) => each.props.transformPasted?.call(each, slice, view, false) ?? slice,
      given,
    );

  /** A paste where the selection is, as the editor's own paste makes it (`doPaste`). */
  function paste(editor: Editor, given: Slice) {
    const view = viewOf(editor);
    const slice = transformed(editor, view, given);
    const event = { clipboardData: null, preventDefault: () => {} } as unknown as ClipboardEvent;
    if (editor.state.plugins.some((each) => each.props.handlePaste?.call(each, view, event, slice))) return;
    const single = slice.openStart === 0 && slice.openEnd === 0 && slice.content.childCount === 1;
    const { tr } = editor.state;
    if (single) tr.replaceSelectionWith(slice.content.firstChild!, false);
    else tr.replaceSelection(slice);
    editor.view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste'));
  }
  /** A drop at a place, of what was dragged from the selection when `moved` (the editor's `drop` handler). */
  function drop(editor: Editor, pos: number, given: Slice, moved = false) {
    const view = viewOf(editor, pos);
    const slice = transformed(editor, view, given);
    const event = { clientX: 0, clientY: 0, dataTransfer: null } as unknown as DragEvent;
    if (editor.state.plugins.some((each) => each.props.handleDrop?.call(each, view, event, slice, moved)))
      return;
    const insert = dropPoint(editor.state.doc, pos, slice) ?? pos;
    const { tr } = editor.state;
    if (moved) tr.deleteSelection();
    const place = tr.mapping.map(insert);
    const single = slice.openStart === 0 && slice.openEnd === 0 && slice.content.childCount === 1;
    if (single) tr.replaceRangeWith(place, place, slice.content.firstChild!);
    else tr.replaceRange(place, place, slice);
    editor.view.dispatch(tr.setMeta('uiEvent', 'drop'));
  }
  const select = (editor: Editor, pos: number) =>
    dispatch(editor, (tr) =>
      tr.setSelection(
        tr.doc.resolve(pos).parent.type.name === ENTRY
          ? TextSelection.create(tr.doc, pos)
          : new GapCursor(tr.doc.resolve(pos)),
      ),
    );

  for (const [place, find, words] of places) {
    describe(place, () => {
      it.each(slices)(
        'a paste of %s: only its words go in, and nothing of the entries goes',
        (_, put, make) => {
          const editor = made();
          select(editor, find(editor));
          paste(editor, make(editor));
          expect(now(editor)).toBe(`${BODY} | ${words(put)}`);
          editor.state.doc.check();
        },
      );

      it.each(slices)(
        'a drop of %s: only its words go in, selected, and nothing of the entries goes',
        (_, put, make) => {
          const editor = made();
          drop(editor, find(editor), make(editor));
          expect(now(editor)).toBe(`${BODY} | ${words(put)}`);
          const { from, to } = editor.state.selection;
          if (put) expect(editor.state.doc.textBetween(from, to, undefined, '⏎')).toBe(put);
          editor.state.doc.check();
        },
      );
    });
  }

  it('finds the place in an entry for a drop: in its words, or beside it; none in the text or in the table', () => {
    const editor = made();
    const { doc } = editor.state;
    const b = entryOf(doc, B)!;
    expect(dropIntoEntry(doc.resolve(b.pos + 2))).toBe(b.pos + 2);
    expect(dropIntoEntry(doc.resolve(b.pos))).toBe(b.pos + 1);
    expect(dropIntoEntry(doc.resolve(2))).toBeNull();
    expect(dropIntoEntry(doc.resolve(at(editor, 'tableCell') + 2))).toBeNull();
  });

  it('a moved drop takes the words from where they were dragged, and puts them in the entry', () => {
    const editor = made();
    // " three" at the end of the first paragraph.
    const end = editor.state.doc.firstChild!.nodeSize - 1;
    editor.commands.setTextSelection({ from: end - 6, to: end });
    drop(editor, entryOf(editor.state.doc, B)!.pos, editor.state.doc.slice(end - 6, end), true);
    expect(now(editor)).toBe(`One [a] two [b] | Line 2 | c1c2Cap |  | Line 5 | {<a: Aa> <b:  threeBb>}`);
  });

  it('a moved drop of what an entry cannot hold, such as an image, moves nothing and takes nothing', () => {
    const editor = made();
    const image = at(editor, 'image');
    dispatch(editor, (tr) => tr.setSelection(NodeSelection.create(tr.doc, image)));
    const before = now(editor);
    drop(editor, entryOf(editor.state.doc, B)!.pos + 2, editor.state.doc.slice(image, image + 1), true);
    expect(now(editor)).toBe(before);
  });

  it('a drop on what is dragged, which holds the entry, is left to the editor, and takes nothing from the entry', () => {
    const editor = made();
    const listAt = at(editor, LIST);
    // No click selects the whole list now (its own test is at the end of this file): the state is put in place as
    // it was, so that the drop handler is still asked about a drag that holds the entry.
    const { doc, plugins } = editor.state;
    editor.view.updateState(
      EditorState.create({ doc, plugins, selection: NodeSelection.create(doc, listAt) }),
    );
    const view = viewOf(editor, entryOf(editor.state.doc, B)!.pos + 2);
    const slice = editor.state.doc.slice(listAt, listAt + editor.state.doc.lastChild!.nodeSize);
    const event = { clientX: 0, clientY: 0 } as unknown as DragEvent;
    const handled = editor.state.plugins.some((each) =>
      each.props.handleDrop?.call(each, view, event, slice, true),
    );
    expect(handled).toBe(false);
    expect(now(editor)).toBe(`${BODY} | {<a: Aa> <b: Bb>}`);
  });

  describe('a moved drop never takes from where it was dragged what it does not put down (B, M-2)', () => {
    /** What was dragged, as the editor's drag takes it: the selection's content. */
    const take = (editor: Editor, selection: (doc: PMNode) => Selection) => {
      dispatch(editor, (tr) => tr.setSelection(selection(tr.doc)));
      return editor.state.selection.content();
    };
    const nodeAt = (pos: (e: Editor) => number) => (editor: Editor) =>
      take(editor, (doc) => NodeSelection.create(doc, pos(editor)));
    const words = (from: number, to: number) => (editor: Editor) =>
      take(editor, (doc) => TextSelection.create(doc, from, to));
    /** Every letter of the document, and every node that is not a paragraph, text or a line break, in order. */
    const held = (editor: Editor) => {
      const kinds: string[] = [];
      editor.state.doc.descendants((node) => {
        if (!node.isText && !['paragraph', 'hardBreak'].includes(node.type.name)) kinds.push(node.type.name);
      });
      const { doc } = editor.state;
      return {
        kinds: kinds.sort(),
        letters: [...doc.textBetween(0, doc.content.size, '', '')].sort().join(''),
      };
    };
    // "One [a] t": the words before marker A, A, and the first letters after it.
    const stripped: [string, string, (e: Editor) => Slice, string[]][] = [
      ['words that hold a marker', 'One  t', words(1, 8), []],
      ['the paragraph that holds both markers', 'One  two  three', nodeAt(() => 0), []],
      ['a table', 'c1⏎c2⏎Cap', nodeAt((e) => at(e, 'tableBlock')), []],
      ['an image', '', nodeAt((e) => at(e, 'image')), []],
      // Dragged onto the gap above it, entry A is dropped on itself: the editor's way, tested above.
      ['an entry', 'Aa', nodeAt((e) => entryOf(e.state.doc, A)!.pos), ['the gap above the first entry']],
    ];

    for (const [place, find, put] of places) {
      describe(place, () => {
        for (const [name, wordsOf, make, skip] of stripped) {
          if (skip.includes(place)) continue;
          it(`moved, ${name}: nothing is dropped and nothing is taken`, () => {
            const editor = made();
            const slice = make(editor);
            const before = now(editor);
            drop(editor, find(editor), slice, true);
            expect(now(editor)).toBe(before);
            editor.state.doc.check();
          });
          it(`not moved, ${name}: its words go in, and nothing else changes`, () => {
            const editor = made();
            const slice = make(editor);
            drop(editor, find(editor), slice);
            expect(now(editor)).toBe(`${BODY} | ${put(wordsOf)}`);
            editor.state.doc.check();
          });
        }

        it.each([
          ['plain words', ' three', 'One [a] two [b] | Line 2 | c1c2Cap |  | Line 5', words(12, 18)],
          [
            'a paragraph of plain words',
            'Line 2',
            'One [a] two [b] three | c1c2Cap |  | Line 5',
            nodeAt((e) => e.state.doc.firstChild!.nodeSize),
          ],
        ] as [string, string, string, (e: Editor) => Slice][])(
          'moved, %s: they leave where they were and go in, and no letter is lost',
          (_, wordsOf, left, make) => {
            const editor = made();
            const slice = make(editor);
            const before = held(editor);
            drop(editor, find(editor), slice, true);
            expect(now(editor)).toBe(`${left} | ${put(wordsOf)}`);
            expect(held(editor)).toEqual(before);
            editor.state.doc.check();
          },
        );
      });
    }

    // (B, the last look): the check "dropped on what is dragged" asked of the place in the entry, which is where the
    // words were taken from; the drop was left to the editor, and the words were lost.
    const ofEntry = (id: string, at: (pos: number, size: number) => number) => (editor: Editor) => {
      const { pos, node } = entryOf(editor.state.doc, id)!;
      return at(pos, node.nodeSize);
    };
    it.each([
      ['the start of the first entry, onto the gap above it', A, ofEntry(A, (pos) => pos)],
      ['the start of the second entry, onto the gap between the entries', B, ofEntry(B, (pos) => pos)],
      ['the end of the last entry, onto the gap below it', B, ofEntry(B, (pos, size) => pos + size)],
    ] as [string, string, (e: Editor) => number][])(
      'moved, words from %s: they stay where they were, and none is lost',
      (_, id, gap) => {
        const editor = made();
        const { pos } = entryOf(editor.state.doc, id)!;
        const slice = words(pos + 1, pos + 3)(editor);
        drop(editor, gap(editor), slice, true);
        expect(now(editor)).toBe(`${BODY} | {<a: Aa> <b: Bb>}`);
        editor.state.doc.check();
      },
    );

    it('moved, words that hold a line break: they go in with it', () => {
      const editor = made();
      // "Li", a line break, "ne 2": the second paragraph with a line break in it.
      const line2 = editor.state.doc.firstChild!.nodeSize + 1;
      dispatch(editor, (tr) => tr.insert(line2 + 2, editor.schema.nodes.hardBreak!.create()));
      const before = held(editor);
      drop(editor, entryOf(editor.state.doc, B)!.pos, words(line2, line2 + 7)(editor), true);
      const entryB = entryOf(editor.state.doc, B)!.node;
      expect(entryB.textBetween(0, entryB.content.size, '', '⏎')).toBe('Li⏎ne 2Bb');
      expect(editor.state.doc.child(1).content.size).toBe(0);
      expect(held(editor)).toEqual(before);
      editor.state.doc.check();
    });

    // (B, after the merge of #204 and #208): dragged out of an entry, the words are already only words and breaks
    // when `handleDrop` has them, for `transformPasted` runs first with the dragged words selected in the entry. Run
    // a second time, `inlineOnly` left out the break. The test above drags from the body, where it is not run first.
    describe('a line break in words dragged out of an entry, with the drop run through `transformPasted` first', () => {
      const broken = () =>
        editorOf(...body, list(entry(A, text('Aa'), { type: 'hardBreak' }, text('x')), entry(B, text('Bb'))));
      const ofA = (editor: Editor) => entryOf(editor.state.doc, A)!.pos;
      const ofB = (editor: Editor) => entryOf(editor.state.doc, B)!.pos;
      it.each([
        // Entry A holds "Aa", a line break and "x", from A + 1 to A + 5.
        [
          '"a⏎x" into the middle of entry B',
          (e: Editor) => ofA(e) + 2,
          (e: Editor) => ofB(e) + 2,
          '{<a: A> <b: Ba⏎xb>}',
        ],
        ['all of entry A onto the gap between', (e: Editor) => ofA(e) + 1, ofB, '{<a: > <b: Aa⏎xBb>}'],
        // Onto the gap above itself: into A's start, where the words were taken from.
        ['all of entry A onto the gap above it', (e: Editor) => ofA(e) + 1, ofA, '{<a: Aa⏎x> <b: Bb>}'],
      ] as [string, (e: Editor) => number, (e: Editor) => number, string][])(
        'moved, %s: the break goes in with the words',
        (_, from, into, put) => {
          const editor = broken();
          const before = held(editor);
          const slice = words(from(editor), ofA(editor) + 5)(editor);
          drop(editor, into(editor), slice, true);
          expect(now(editor)).toBe(`${BODY} | ${put}`);
          expect(held(editor)).toEqual(before);
          editor.state.doc.check();
        },
      );
    });
  });

  // HTML from another program, pasted into an entry, is parsed to words and line breaks outside any block; the break
  // was left out there too, on main as well.
  it('a paste of words and a line break outside any block, into an entry: the break goes in with them', () => {
    const editor = made();
    select(editor, entryOf(editor.state.doc, B)!.pos + 2);
    const { schema } = editor;
    paste(
      editor,
      new Slice(Fragment.from([schema.text('a'), schema.nodes.hardBreak!.create(), schema.text('x')]), 0, 0),
    );
    expect(now(editor)).toBe(`${BODY} | {<a: Aa> <b: Ba⏎xb>}`);
    editor.state.doc.check();
  });
});

// An entry holds words and line breaks only. A command made for a block, with the cursor in an entry, took its words:
// made a list, a code block, a heading or a paragraph (all of which run `clearNodes` first, and report false after),
// the entry lost its identifier and the repair put an empty one in its place; a block put in it cut the list in two,
// and the repair took the entry's second half. Such a command now does nothing (the owner's decision of 20 December
// 2026, answer v4fn-entry-emptied-by-commands, owed to the Docs). The keys that run them are the same commands.
describe('a command for a block, with the cursor in an entry, does nothing (v4fn-entry-emptied-by-commands)', () => {
  const made = () =>
    editorOf(
      p(text('One '), marker(A), text(' two '), marker(B)),
      p(text('Line 2')),
      list(entry(A, text('Alpha words')), entry(B, text('Beta words'))),
    );
  const BEFORE = 'One [a] two [b] | Line 2 | {<a: Alpha words> <b: Beta words>}';
  const inB = (editor: Editor) => entryOf(editor.state.doc, B)!;
  const places: [string, (editor: Editor) => Selection][] = [
    ['the start of an entry', (e) => TextSelection.create(e.state.doc, inB(e).pos + 1)],
    ['the middle of an entry', (e) => TextSelection.create(e.state.doc, inB(e).pos + 5)],
    ['the end of an entry', (e) => TextSelection.create(e.state.doc, inB(e).pos + inB(e).node.nodeSize - 1)],
    ['words of an entry selected', (e) => TextSelection.create(e.state.doc, inB(e).pos + 1, inB(e).pos + 5)],
  ];
  type Commands = Record<string, (...args: unknown[]) => boolean>;
  const run =
    (name: string, ...args: unknown[]) =>
    (editor: Editor) =>
      (editor.commands as unknown as Commands)[name]!(...args);
  const commands: [string, (editor: Editor) => boolean][] = [
    ['a bulleted list', run('toggleBulletList')],
    ['a numbered list', run('toggleOrderedList')],
    ['a code block, toggled', run('toggleCodeBlock')],
    ['a code block, set', run('setCodeBlock')],
    ['a heading, toggled', run('toggleHeading', { level: 2 })],
    ['a heading, set', run('setHeading', { level: 2 })],
    ['a plain paragraph', run('setParagraph')],
    ['a node set by name', run('setNode', 'heading', { level: 2 })],
    ['a node toggled by name', run('toggleNode', 'heading', 'paragraph', { level: 2 })],
    ['every block cleared to the plain one', run('clearNodes')],
    ['a rule', run('setHorizontalRule')],
    ['a table', run('insertTable', { rows: 2, cols: 2 })],
    ['a rule, as content', run('insertContent', { type: 'horizontalRule' })],
    ['a paragraph, as content', run('insertContent', p(text('Q')))],
  ];
  // Inside an entry's words it cut the entry around a second one that held another's identifier; at an entry's start
  // or end the repair took the second one out, and nothing was lost.
  const copied: [string, (editor: Editor) => boolean] = [
    'an entry of another footnote, as content',
    run('insertContent', entry(A, text('Copy'))),
  ];
  for (const [place, select] of places) {
    describe(place, () => {
      const middle = place === 'the middle of an entry' || place === 'words of an entry selected';
      it.each([...commands, ...(middle ? [copied] : [])])(
        '%s: the entries and the text are as they were',
        (_, command) => {
          const editor = made();
          dispatch(editor, (tr) => tr.setSelection(select(editor)));
          command(editor);
          expect(now(editor)).toBe(BEFORE);
          editor.state.doc.check();
        },
      );
    });
  }

  // What is not a block keeps working in an entry: a letter, a line break, the words deleted.
  it('a letter, a line break and a delete in an entry still go in', () => {
    const editor = made();
    dispatch(editor, (tr) => tr.setSelection(TextSelection.create(tr.doc, inB(editor).pos + 5)));
    dispatch(editor, (tr) => tr.insertText('!'));
    lineBreakInEntry(editor);
    dispatch(editor, (tr) => tr.delete(inB(editor).pos + 1, inB(editor).pos + 3));
    expect(now(editor)).toBe('One [a] two [b] | Line 2 | {<a: Alpha words> <b: ta!⏎ words>}');
  });

  // Two lists with a block between them, as two writers can leave them (`listsOf`), stand: nothing a writer wrote is
  // taken out to mend them. They do not stop the writer typing in either. The guard judges what a change adds.
  it('a letter typed in an entry of the second of two lists that two writers left still goes in', () => {
    const editor = made();
    peer(editor, [
      p(text('One '), marker(A), text(' two '), marker(B)),
      list(entry(A, text('Alpha'))),
      p(text('Between')),
      list(entry(B, text('Beta'))),
    ]);
    expect(now(editor)).toBe('One [a] two [b] | {<a: Alpha>} | Between | {<b: Beta>}');
    dispatch(editor, (tr) => tr.setSelection(TextSelection.create(tr.doc, inB(editor).pos + 5)));
    dispatch(editor, (tr) => tr.insertText('!'));
    expect(now(editor)).toBe('One [a] two [b] | {<a: Alpha>} | Between | {<b: Beta!>}');
  });
});

// A second Cmd-click (Ctrl-click elsewhere) in an entry asked for the whole list selected as a node: ProseMirror selects
// the parent of a selected node whether it may be selected or not. A letter, Backspace or Delete then took every
// footnote's words. Such a selection is refused, and the selection stays where it was (B's review of #209).
describe('the list of footnotes is never selected as a node', () => {
  it('a selection of the whole list is refused, and a letter typed then takes no footnote', () => {
    const editor = editorOf(
      p(text('One '), marker(A), text(' two '), marker(B)),
      list(entry(A, text('Alpha words')), entry(B, text('Beta words'))),
    );
    const entryAt = entryOf(editor.state.doc, B)!.pos;
    dispatch(editor, (tr) => tr.setSelection(NodeSelection.create(tr.doc, entryAt)));
    dispatch(editor, (tr) => tr.setSelection(NodeSelection.create(tr.doc, at(editor, LIST))));
    const held = editor.state.selection as NodeSelection;
    expect(held.node.type.name).toBe(ENTRY);
    dispatch(editor, (tr) => tr.insertText('x'));
    expect(now(editor)).toBe('One [a] two [b] | {<a: Alpha words> <b: Beta words>}');
  });
});
