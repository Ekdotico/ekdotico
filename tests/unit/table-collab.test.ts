// The settings of a table written by two writers at once (slice A4; FR-ED-09, register D647). Each client is the
// page's own extensions and collaboration binding on its own Yjs document, as in footnote-collab.test.ts; updates
// pass between the documents when a test says. Asked: each command is one change, both writers' settings survive
// in the same table, and undo gives back exactly what this writer changed.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey, yUndoPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions, holdBinding } from '../../src/app/(app)/documents/[id]/extensions.tsx';

type Json = JSONContent;
const p = (words = ''): Json => ({
  type: 'paragraph',
  ...(words ? { content: [{ type: 'text', text: words }] } : {}),
});
const td = (words: string): Json => ({ type: 'tableCell', content: [p(words)] });
const grid: Json = {
  type: 'tableBlock',
  content: [
    {
      type: 'table',
      content: [1, 2].map((row) => ({ type: 'tableRow', content: [td(`a${row}`), td(`b${row}`)] })),
    },
    { type: 'tableCaption', content: [{ type: 'text', text: 'Results' }] },
  ],
};

function client(document: Y.Doc) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    extensions: extensions(document),
  });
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
  const sync = () => binding.mux(() => binding._prosemirrorChanged(editor.state.doc));
  return {
    document,
    editor,
    /** A change of this writer's, written to the shared document as the sync plugin's view writes it. */
    write(make: (tr: Transaction) => Transaction) {
      editor.view.dispatch(make(editor.state.tr));
      sync();
    },
    /** A command of this writer's, from the cursor in the cell that holds `words`. */
    run(words: string, command: (editor: Editor) => boolean) {
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (at < 0 && node.isText && node.text === words) at = pos;
      });
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
      let changes = 0;
      const count = ({ transaction }: { transaction: Transaction }) => {
        if (transaction.docChanged) changes += 1;
      };
      editor.on('transaction', count);
      expect(command(editor)).toBe(true);
      editor.off('transaction', count);
      sync();
      // A person's next command comes later than the undo's capture time: each is its own step.
      (yUndoPluginKey.getState(editor.state) as { undoManager: Y.UndoManager }).undoManager.stopCapturing();
      return changes;
    },
    undo() {
      editor.commands.undo();
    },
    get doc(): PMNode {
      return editor.state.doc;
    },
  };
}
type Client = ReturnType<typeof client>;
const undoManagerOf = (made: Client) =>
  (yUndoPluginKey.getState(made.editor.state) as { undoManager: Y.UndoManager }).undoManager;

function opened(): [Client, Client] {
  const first = new Y.Doc();
  const writer = client(first);
  writer.write((tr) =>
    tr.replaceWith(
      0,
      tr.doc.content.size,
      writer.editor.schema.nodeFromJSON({ type: 'doc', content: [p('before'), grid] }).content,
    ),
  );
  const second = new Y.Doc();
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
  const other = client(second);
  for (const each of [writer, other]) undoManagerOf(each).clear();
  return [writer, other];
}

function exchange(...clients: Client[]) {
  for (let round = 0; round < 4; round += 1) {
    for (const from of clients) {
      for (const to of clients) {
        if (from !== to)
          Y.applyUpdate(
            to.document,
            Y.encodeStateAsUpdate(from.document, Y.encodeStateVector(to.document)),
            'peer',
          );
      }
    }
  }
}

/** The settings of the table, as one plain object, to compare clients by. */
function settings(doc: PMNode) {
  const found: Record<string, unknown> = {};
  doc.descendants((node) => {
    if (node.type.name === 'tableBlock')
      Object.assign(found, { frame: node.attrs.frame, lineStyle: node.attrs.lineStyle });
    if (node.type.name === 'tableRow') found[`row ${node.textContent}`] = node.attrs.height;
    if (node.type.name === 'tableCell') found[node.textContent] = [node.attrs.borders, node.attrs.colwidth];
  });
  return found;
}

describe('two writers set the same table at once', () => {
  it('keep both writers’ settings, each written as one change', () => {
    const [a, b] = opened();
    expect(
      a.run('a1', (editor) => editor.commands.setTableLines({ frame: 'top', lineStyle: 'dashed' })),
    ).toBe(1);
    expect(
      b.run('b2', (editor) =>
        editor.chain().setCellBorders('all').setRowHeight(64).setColumnWidth(120).run(),
      ),
    ).toBe(1);
    exchange(a, b);
    for (const each of [a, b]) {
      each.doc.check();
      expect(settings(each.doc)).toEqual({
        frame: 'top',
        lineStyle: 'dashed',
        'row a1b1': null,
        a1: [null, null],
        b1: [null, [120]],
        'row a2b2': 64,
        a2: [null, null],
        b2: ['trbl', [120]],
      });
    }
  });

  it('keep a column’s width when the other writer adds a row', () => {
    const [a, b] = opened();
    a.run('a1', (editor) => editor.commands.setColumnWidth(200));
    b.run('a2', (editor) => editor.commands.addRowAfter());
    exchange(a, b);
    expect(JSON.stringify(a.doc.toJSON())).toBe(JSON.stringify(b.doc.toJSON()));
    a.doc.check();
    const rows: PMNode[] = [];
    a.doc.descendants((node) => {
      if (node.type.name === 'tableRow') rows.push(node);
    });
    expect(rows).toHaveLength(3);
    expect(rows.slice(0, 2).map((row) => row.firstChild!.attrs.colwidth)).toEqual([[200], [200]]);
  });

  it('undo gives back this writer’s setting alone, and leaves the other’s', () => {
    const [a, b] = opened();
    a.run('a1', (editor) => editor.commands.setTableLines({ lineStyle: 'double' }));
    b.run('b1', (editor) => editor.commands.setTableLines({ frame: 'none' }));
    b.run('b1', (editor) => editor.commands.setCellBorders('outside'));
    exchange(a, b);
    a.undo();
    exchange(a, b);
    for (const each of [a, b]) {
      expect(settings(each.doc)).toMatchObject({ frame: 'none', lineStyle: null, b1: ['trbl', null] });
    }
    b.undo();
    exchange(a, b);
    for (const each of [a, b]) expect(settings(each.doc)).toMatchObject({ frame: 'none', b1: [null, null] });
  });
});
