// The settings of a table (slice A4 of the /4 adoption; FR-ED-09, register D647): the commands that write the frame,
// the line style, the borders of the chosen cells, a row's height and a column's width, and the words of the table's
// toolbar. tests/e2e/tables.spec.ts presses the controls, drags the borders, and writes with two writers.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Plugin, type Transaction } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import type { DecorationSet } from '@tiptap/pm/view';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  BORDER_ACTIONS,
  RESIZE_HINTS,
  TABLE_ACTIONS,
  columnDragged,
  extensions,
  resizeHintOf,
  rowDragged,
  tableActionsAllowed,
  tableBlockAround,
  tableStates,
} from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  FRAME_OPTIONS,
  LINE_STYLE_OPTIONS,
  TABLE_TOOLBAR_TEXT,
} from '../../src/app/(app)/documents/[id]/table-toolbar.tsx';

type Json = JSONContent;
const p = (words = ''): Json => ({
  type: 'paragraph',
  ...(words ? { content: [{ type: 'text', text: words }] } : {}),
});
const td = (words: string, attrs: Record<string, unknown> = {}): Json => ({
  type: 'tableCell',
  attrs,
  content: [p(words)],
});
const tr = (...cells: Json[]): Json => ({ type: 'tableRow', content: cells });
const block = (rows: Json[], caption = '', attrs: Record<string, unknown> = {}): Json => ({
  type: 'tableBlock',
  attrs,
  content: [
    { type: 'table', content: rows },
    { type: 'tableCaption', ...(caption ? { content: [{ type: 'text', text: caption }] } : {}) },
  ],
});
/** A table of three rows and three columns, its cells named by their place: a1 b1 c1, a2 b2 c2, a3 b3 c3. */
const grid = (caption = '') =>
  block(
    [1, 2, 3].map((row) => tr(...['a', 'b', 'c'].map((column) => td(`${column}${row}`)))),
    caption,
  );

function made(...blocks: Json[]) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content: [p('before'), ...blocks, p('after')] },
    extensions: extensions(new Y.Doc()),
  });
  let transactions = 0;
  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) transactions += 1;
  });
  return {
    editor,
    get transactions() {
      return transactions;
    },
    /** Where the text `words` starts. */
    at(words: string, nth = 0) {
      const found: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === words) found.push(pos);
      });
      return found[nth]!;
    },
    /** The cell that holds the text `words`: its position, for a cell selection. */
    cellAt(words: string, nth = 0) {
      const $text = editor.state.doc.resolve(this.at(words, nth));
      return $text.before($text.depth - 1);
    },
    put(words: string, nth = 0) {
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, this.at(words, nth))),
      );
    },
    choose(from: string, to: string) {
      editor.view.dispatch(
        editor.state.tr.setSelection(
          CellSelection.create(editor.state.doc, this.cellAt(from), this.cellAt(to)),
        ),
      );
    },
  };
}

const nodes = (doc: PMNode, name: string) => {
  const found: PMNode[] = [];
  doc.descendants((node) => {
    if (node.type.name === name) found.push(node);
  });
  return found;
};
const cell = (doc: PMNode, words: string) =>
  nodes(doc, 'tableCell').find((node) => node.textContent === words)!;

describe('the frame and the line style', () => {
  it('are written on the table round the cursor, the defaults as none, in one transaction each', () => {
    const t = made(grid());
    t.put('b2');
    expect(t.editor.commands.setTableLines({ frame: 'top' })).toBe(true);
    expect(nodes(t.editor.state.doc, 'tableBlock')[0]!.attrs).toEqual({ frame: 'top', lineStyle: null });
    t.editor.commands.setTableLines({ lineStyle: 'double' });
    expect(nodes(t.editor.state.doc, 'tableBlock')[0]!.attrs).toEqual({ frame: 'top', lineStyle: 'double' });
    t.editor.commands.setTableLines({ frame: 'both', lineStyle: 'solid' });
    expect(nodes(t.editor.state.doc, 'tableBlock')[0]!.attrs).toEqual({ frame: null, lineStyle: null });
    expect(t.transactions).toBe(3);
    // The same value again changes nothing, and writes nothing.
    t.editor.commands.setTableLines({ frame: 'both' });
    expect(t.transactions).toBe(3);
  });

  it('are written from the caption, which counts as inside its table', () => {
    const t = made(grid('Results'));
    t.put('Results');
    expect(t.editor.commands.setTableLines({ frame: 'none' })).toBe(true);
    expect(nodes(t.editor.state.doc, 'tableBlock')[0]!.attrs.frame).toBe('none');
  });

  it('reach the inner table alone from a cell of a table in a cell', () => {
    const inner = block([tr(td('inner'))], 'Inner');
    const outer = block([tr({ type: 'tableCell', content: [inner] }, td('outer'))], 'Outer');
    const t = made(outer);
    t.put('inner');
    t.editor.commands.setTableLines({ lineStyle: 'dotted' });
    const [first, second] = nodes(t.editor.state.doc, 'tableBlock');
    expect([first!.attrs.lineStyle, second!.attrs.lineStyle]).toEqual([null, 'dotted']);
  });

  it('are refused outside a table, and a value outside the lists is refused, a frame already set kept', () => {
    const t = made(grid());
    t.put('before');
    expect(t.editor.commands.setTableLines({ frame: 'top' })).toBe(false);
    t.put('a1');
    t.editor.commands.setTableLines({ frame: 'top', lineStyle: 'dashed' });
    expect(t.editor.commands.setTableLines({ frame: 'sideways' as never })).toBe(false);
    expect(t.editor.commands.setTableLines({ lineStyle: 'wavy' as never })).toBe(false);
    expect(nodes(t.editor.state.doc, 'tableBlock')[0]!.attrs).toEqual({ frame: 'top', lineStyle: 'dashed' });
    expect(t.transactions).toBe(1);
  });
});

describe('the borders of the chosen cells', () => {
  it('give the cursor’s cell all four sides, none, and the table’s own again', () => {
    const t = made(grid());
    t.put('b2');
    t.editor.commands.setCellBorders('all');
    expect(cell(t.editor.state.doc, 'b2').attrs.borders).toBe('trbl');
    t.editor.commands.setCellBorders('none');
    expect(cell(t.editor.state.doc, 'b2').attrs.borders).toBe('');
    t.editor.commands.setCellBorders('default');
    expect(cell(t.editor.state.doc, 'b2').attrs.borders).toBeNull();
    // No other cell was touched.
    expect(nodes(t.editor.state.doc, 'tableCell').filter((each) => each.attrs.borders !== null)).toEqual([]);
  });

  it('draw the outline of a choice of cells, added to each cell’s own sides, in one transaction', () => {
    const t = made(grid());
    t.choose('a1', 'b2');
    t.editor.commands.setCellBorders('outside');
    const sides = (words: string) => cell(t.editor.state.doc, words).attrs.borders;
    expect(['a1', 'b1', 'a2', 'b2'].map(sides)).toEqual(['tl', 'tr', 'bl', 'rb']);
    expect(['c1', 'c2', 'a3', 'b3', 'c3'].map(sides)).toEqual([null, null, null, null, null]);
    expect(t.transactions).toBe(1);
    t.editor.commands.setCellBorders('all');
    expect(['a1', 'b1', 'a2', 'b2'].map(sides)).toEqual(['trbl', 'trbl', 'trbl', 'trbl']);
  });

  it('keep each cell’s own sides under an outline, written in the order the rules keep (top, right, bottom, left)', () => {
    // a1 has the two sides inside the choice, b2 its left: the outline adds the sides that face out.
    const t = made(
      block([tr(td('a1', { borders: 'rb' }), td('b1')), tr(td('a2'), td('b2', { borders: 'l' }))]),
    );
    t.choose('a1', 'b2');
    t.editor.commands.setCellBorders('outside');
    const sides = (words: string) => cell(t.editor.state.doc, words).attrs.borders;
    expect(['a1', 'b1', 'a2', 'b2'].map(sides)).toEqual(['trbl', 'tr', 'bl', 'rbl']);
  });

  it('are refused where the cursor is in no cell, and for an action not in the list', () => {
    const t = made(grid('Results'));
    t.put('Results');
    expect(t.editor.commands.setCellBorders('all')).toBe(false);
    t.put('b2');
    expect(t.editor.commands.setCellBorders('sideways' as never)).toBe(false);
    expect(cell(t.editor.state.doc, 'b2').attrs.borders).toBeNull();
    expect(t.transactions).toBe(0);
  });
});

describe('the height of a row and the width of a column', () => {
  it('set the height of the cursor’s row, or of every row of a choice, and clear it', () => {
    const t = made(grid());
    t.put('b2');
    expect(t.editor.commands.setRowHeight(40)).toBe(true);
    expect(nodes(t.editor.state.doc, 'tableRow').map((row) => row.attrs.height)).toEqual([null, 40, null]);
    t.choose('a1', 'c3');
    t.editor.commands.setRowHeight(64);
    expect(nodes(t.editor.state.doc, 'tableRow').map((row) => row.attrs.height)).toEqual([64, 64, 64]);
    t.editor.commands.setRowHeight(null);
    expect(nodes(t.editor.state.doc, 'tableRow').map((row) => row.attrs.height)).toEqual([null, null, null]);
  });

  it.each([19, 2001, 40.5, 0, -1, Number.NaN])('refuse a height of %s, and change nothing', (height) => {
    const t = made(grid());
    t.put('b2');
    expect(t.editor.commands.setRowHeight(height)).toBe(false);
    expect(t.transactions).toBe(0);
  });

  it('set the width of the cursor’s column in every row, and clear it', () => {
    const t = made(grid());
    t.put('b1');
    expect(t.editor.commands.setColumnWidth(120)).toBe(true);
    const widths = () => nodes(t.editor.state.doc, 'tableCell').map((each) => each.attrs.colwidth);
    expect(widths()).toEqual([null, [120], null, null, [120], null, null, [120], null]);
    expect(t.transactions).toBe(1);
    t.editor.commands.setColumnWidth(null);
    expect(widths()).toEqual(Array(9).fill(null));
  });

  it('set the one column of a cell that spans two, and keep the other', () => {
    const t = made(block([tr(td('wide', { colspan: 2 })), tr(td('left'), td('right'))]));
    t.put('right');
    t.editor.commands.setColumnWidth(200);
    expect(cell(t.editor.state.doc, 'wide').attrs.colwidth).toEqual([0, 200]);
    expect(cell(t.editor.state.doc, 'right').attrs.colwidth).toEqual([200]);
    expect(cell(t.editor.state.doc, 'left').attrs.colwidth).toBeNull();
  });

  it.each([47, 2001, 100.5])('refuse a width of %s', (width) => {
    const t = made(grid());
    t.put('b2');
    expect(t.editor.commands.setColumnWidth(width)).toBe(false);
    expect(t.transactions).toBe(0);
  });

  it('write a height and a width together as one transaction, one step to undo', () => {
    const t = made(grid());
    t.put('b2');
    expect(t.editor.chain().setRowHeight(48).setColumnWidth(96).run()).toBe(true);
    expect(t.transactions).toBe(1);
    expect(cell(t.editor.state.doc, 'b2').attrs.colwidth).toEqual([96]);
    expect(nodes(t.editor.state.doc, 'tableRow')[1]!.attrs.height).toBe(48);
  });
});

describe('the end of a drag of an edge', () => {
  /** Ends a drag, as the drag does, and gives back the document after it and the number of changes. */
  const end = (t: ReturnType<typeof made>, written: (tr: Transaction) => Transaction) => {
    const tr = written(t.editor.state.tr);
    if (tr.docChanged) t.editor.view.dispatch(tr);
    return t.editor.state.doc;
  };
  const rowPos = (t: ReturnType<typeof made>, words: string) => {
    const $text = t.editor.state.doc.resolve(t.at(words));
    return $text.before($text.depth - 2);
  };

  it('of a row writes the height reached, in whole pixels and within the bounds, on that row', () => {
    const t = made(grid());
    const heights = () => nodes(t.editor.state.doc, 'tableRow').map((row) => row.attrs.height);
    end(t, (tr) => rowDragged(tr, rowPos(t, 'b2'), 40, 70.6));
    expect(heights()).toEqual([null, 71, null]);
    end(t, (tr) => rowDragged(tr, rowPos(t, 'b2'), 71, 2500));
    expect(heights()).toEqual([null, 2000, null]);
    end(t, (tr) => rowDragged(tr, rowPos(t, 'b2'), 2000, 3));
    expect(heights()).toEqual([null, 20, null]);
    expect(t.transactions).toBe(3);
  });

  it('of a row writes nothing where it ends where it began, the row drawn but no height of its own', () => {
    const t = made(grid());
    end(t, (tr) => rowDragged(tr, rowPos(t, 'b2'), 40, 40.4));
    expect(nodes(t.editor.state.doc, 'tableRow').map((row) => row.attrs.height)).toEqual([null, null, null]);
    expect(t.transactions).toBe(0);
  });

  it.each([
    ['past the most', 2500, [2000]],
    ['at a fraction of a pixel', 150.5, [151]],
    ['below the least', 10, [48]],
  ])('of a column writes a width the rules keep, %s', (_case, reached, written) => {
    const t = made(grid());
    end(t, (tr) => columnDragged(tr, t.cellAt('b1'), 120, reached));
    const widths = nodes(t.editor.state.doc, 'tableCell').map((each) => each.attrs.colwidth);
    expect(widths).toEqual([null, written, null, null, written, null, null, written, null]);
  });

  it('of a column keeps a width already set where it ends at a fraction, and writes a new one', () => {
    const t = made(grid());
    t.put('b1');
    t.editor.commands.setColumnWidth(300);
    end(t, (tr) => columnDragged(tr, t.cellAt('b2'), 300, 150.5));
    expect(['b1', 'b2', 'b3'].map((words) => cell(t.editor.state.doc, words).attrs.colwidth)).toEqual([
      [151],
      [151],
      [151],
    ]);
  });

  it('of a column at a cell that spans two, with no widths and an odd width drawn, sets its last column alone', () => {
    const t = made(block([tr(td('wide', { colspan: 2 }), td('c1')), tr(td('a2'), td('b2'), td('c2'))]));
    // Drawn 201 pixels wide: the library takes half of it, 100.5, for the column at the edge.
    end(t, (tr) => columnDragged(tr, t.cellAt('wide'), 100.5, 160.5));
    expect(cell(t.editor.state.doc, 'wide').attrs.colwidth).toEqual([0, 161]);
    expect(cell(t.editor.state.doc, 'b2').attrs.colwidth).toEqual([161]);
    expect(cell(t.editor.state.doc, 'a2').attrs.colwidth).toBeNull();
    expect(cell(t.editor.state.doc, 'c1').attrs.colwidth).toBeNull();
  });

  it('of a column writes nothing where it ends where it began, or at a place that is no cell', () => {
    const t = made(grid());
    end(t, (tr) => columnDragged(tr, t.cellAt('b1'), 100.5, 100.7));
    end(t, (tr) => columnDragged(tr, t.at('b1'), 100, 200));
    expect(nodes(t.editor.state.doc, 'tableCell').every((each) => each.attrs.colwidth === null)).toBe(true);
    expect(t.transactions).toBe(0);
  });

  it('is the app’s own: its plugin stands before prosemirror-tables’ column drag, which never gets the press', () => {
    // prosemirror-tables writes a width only at the end of its own drag, which starts only from its `mousedown`;
    // ProseMirror offers a press to each plugin in turn and stops at the first that takes it, and the app's drag
    // takes every press on a column's border (extensions.tsx, `bordersDragged`).
    const t = made(grid());
    const keys = t.editor.extensionManager.plugins.map(
      (plugin) => (plugin as unknown as { key: string }).key,
    );
    expect(keys).toContain('tableColumnResizing$');
    expect(keys.indexOf('rowResizing$')).toBeGreaterThan(-1);
    expect(keys.indexOf('rowResizing$')).toBeLessThan(keys.indexOf('tableColumnResizing$'));
  });
});

describe('which table the controls act on', () => {
  it('is the table block round the cursor, the caption counted as inside it', () => {
    const t = made(grid('Results'));
    t.put('Results');
    expect(tableBlockAround(t.editor.state)?.node.type.name).toBe('tableBlock');
    t.put('before');
    expect(tableBlockAround(t.editor.state)).toBeNull();
  });

  it('offers the nine actions from a cell, and none of them from the caption', () => {
    const t = made(grid('Results'));
    const pos = tableBlockAround((t.put('a1'), t.editor.state))!.pos;
    expect(tableActionsAllowed(t.editor, pos)).toHaveLength(TABLE_ACTIONS.length);
    t.put('Results');
    expect(tableActionsAllowed(t.editor, pos)).toBeNull();
  });
});

// The states Domico draws (the current table, an empty caption, a scroller that is read) are kept with the document,
// changed by a change only where it touched (a key in a table of 10,000 cells walks none of them): after every kind
// of change they are what marking the whole document anew gives.
describe('the states of a table, kept with the document', () => {
  const drawn = (state: EditorState, plugin: Plugin) =>
    (plugin.props.decorations!.call(plugin, state) as DecorationSet)
      .find()
      .map(
        (mark) =>
          `${mark.from}-${mark.to} ${JSON.stringify((mark as unknown as { type: { attrs: object } }).type.attrs)}`,
      )
      .sort();
  const settled = (state: EditorState, writing: boolean) => {
    const plugin = tableStates(() => writing);
    const fresh = EditorState.create({ doc: state.doc, selection: state.selection, plugins: [plugin] });
    return drawn(fresh.apply(fresh.tr), plugin);
  };

  it.each([true, false])('match a whole marking after each change (written in: %s)', (writing) => {
    const t = made(grid(), grid('Named'), block([tr(td('outer'), td(''))]));
    const plugin = tableStates(() => writing);
    let state = EditorState.create({ doc: t.editor.state.doc, plugins: [plugin] });
    state = state.apply(state.tr);
    const find = (words: string) => {
      let at = -1;
      state.doc.descendants((node, pos) => {
        if (at < 0 && node.isText && node.text === words) at = pos;
      });
      return at;
    };
    const captionOf = (nth: number) => {
      const found: number[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'tableCaption') found.push(pos);
      });
      return found[nth]!;
    };
    const steps: [string, () => Transaction][] = [
      [
        'the cursor into a cell',
        () => state.tr.setSelection(TextSelection.create(state.doc, find('a1') + 1)),
      ],
      ['a key in the cell', () => state.tr.insertText('x')],
      ['words in an empty caption', () => state.tr.insertText('Now named', captionOf(0) + 1)],
      ['the caption emptied', () => state.tr.delete(captionOf(0) + 1, captionOf(0) + 1 + 'Now named'.length)],
      [
        'the cursor into another table',
        () => state.tr.setSelection(TextSelection.create(state.doc, find('Named') + 1)),
      ],
      ['a named caption emptied', () => state.tr.delete(captionOf(1) + 1, captionOf(1) + 1 + 'Named'.length)],
      [
        'the cursor out of every table',
        () => state.tr.setSelection(TextSelection.create(state.doc, find('before') + 1)),
      ],
      [
        'a table put in a cell',
        () =>
          state.tr.insert(
            find('outer') - 1 + 'outer'.length + 2,
            state.schema.nodeFromJSON(block([tr(td('inner'))])),
          ),
      ],
      [
        'the cursor into the inner table',
        () => state.tr.setSelection(TextSelection.create(state.doc, find('inner') + 1)),
      ],
      [
        'the first table deleted',
        () => {
          const $caption = state.doc.resolve(captionOf(0));
          return state.tr.delete($caption.before(), $caption.after());
        },
      ],
      [
        'the whole document replaced, as another writer’s change comes',
        () => state.tr.replaceWith(0, state.doc.content.size, state.doc.content),
      ],
    ];
    for (const [name, step] of steps) {
      state = state.apply(step());
      expect(drawn(state, plugin), name).toEqual(settled(state, writing));
    }
    // Something was marked at each kind: an empty caption, the current table (when written in), the scrollers (when read).
    expect(drawn(state, plugin).length).toBeGreaterThan(0);
  });
});

// New words, pinned whole until the owner approves or changes them in the pull request.
describe('the words', () => {
  it('of the toolbar, its groups, its two lists and its field', () => {
    expect(TABLE_TOOLBAR_TEXT).toEqual({
      rowsAndColumns: 'Rows and columns',
      cells: 'Cells',
      borders: 'Borders',
      headerRow: 'Header row',
      frame: 'Top and bottom rules',
      lineStyle: 'Line style',
      size: 'Size',
      sizeTitle: 'Row height and column width',
      rowHeight: 'Row height',
      rowHint: 'In pixels, from 20 to 2000. Leave it empty for the height its text needs.',
      rowRule: 'Enter a whole number from 20 to 2000, or leave the field empty.',
      columnWidth: 'Column width',
      columnHint: 'In pixels, from 48 to 2000. Leave it empty to share the table’s width.',
      columnRule: 'Enter a whole number from 48 to 2000, or leave the field empty.',
      sizeFault: 'The size was not set. Each value must be a whole number in its range, or empty.',
      save: 'Save',
      cancel: 'Cancel',
    });
    expect(FRAME_OPTIONS.map((option) => option.label)).toEqual(['Both', 'Top', 'Bottom', 'None']);
    expect(LINE_STYLE_OPTIONS.map((option) => option.label)).toEqual(['Solid', 'Dashed', 'Dotted', 'Double']);
  });

  it('of the borders, in the menu and the toolbar', () => {
    expect(BORDER_ACTIONS.map(([, label]) => label)).toEqual([
      'All borders',
      'Outside borders',
      'No borders',
      'Table’s own borders',
    ]);
  });

  it('beside the pointer over a border that can be dragged', () => {
    expect(RESIZE_HINTS).toEqual({ row: 'Drag to resize row', column: 'Drag to resize column' });
    expect(resizeHintOf(64)).toBe('64 px');
  });
});
