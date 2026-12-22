// The commands and the reading of the layout menus (slice B1 of the /4 adoption; row v4-text-layout): alignment, line
// spacing, space after, indent and first-line indent on a paragraph or a heading, and font and size on a run of text.
// Each is run on a selection across several blocks, in a table's cell and in a heading, cleared back to none, and with
// a second writer in the same paragraph. The client is the page's own extensions and collaboration binding on its own
// Yjs document, as in table-collab.test.ts. The menus themselves are pressed in tests/e2e/text-menus.spec.ts.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { ySyncPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions, holdBinding } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  MIXED,
  firstLineAfterPress,
  firstLinePressed,
  textLayoutAt,
} from '../../src/app/(app)/documents/[id]/text-layout.ts';

type Json = JSONContent;
const p = (words: string, attrs: Record<string, unknown> = {}): Json => ({
  type: 'paragraph',
  ...(Object.keys(attrs).length ? { attrs } : {}),
  content: [{ type: 'text', text: words }],
});
const heading: Json = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] };
const cell = (words: string): Json => ({ type: 'tableCell', content: [p(words)] });
const grid: Json = {
  type: 'tableBlock',
  content: [
    { type: 'table', content: [{ type: 'tableRow', content: [cell('inside'), cell('beside')] }] },
    { type: 'tableCaption', content: [{ type: 'text', text: 'Results' }] },
  ],
};
const code: Json = { type: 'codeBlock', content: [{ type: 'text', text: 'let x' }] };

function client(document: Y.Doc, content: Json[] = [{ type: 'paragraph' }]) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content },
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
  const where = (words: string, offset = 0) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text?.includes(words)) at = pos + node.text.indexOf(words) + offset;
    });
    expect(at, `"${words}" is in the document`).toBeGreaterThanOrEqual(0);
    return at;
  };
  return {
    document,
    editor,
    where,
    /** Chooses from `from` (a place in the text, by its words) to `to`. */
    choose(from: [string, number?], to: [string, number?] = from) {
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, where(...from), where(...to))),
      );
    },
    /** A command of this writer's, written to the shared document as the sync plugin's view writes it. */
    run(command: (editor: Editor) => boolean) {
      expect(command(editor)).toBe(true);
      sync();
    },
    /** Typed by this writer. */
    type(words: string, at: number) {
      editor.view.dispatch(editor.state.tr.insertText(words, at));
      sync();
    },
    get doc(): PMNode {
      return editor.state.doc;
    },
  };
}
type Client = ReturnType<typeof client>;

/** A client holding `content`, as the first writer made it. */
function opened(content: Json[]): Client {
  const writer = client(new Y.Doc());
  writer.editor.view.dispatch(
    writer.editor.state.tr.replaceWith(
      0,
      writer.doc.content.size,
      writer.editor.schema.nodeFromJSON({ type: 'doc', content }).content,
    ),
  );
  return writer;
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

/** The attributes of the blocks that hold a layout, in order. */
function layouts(doc: PMNode) {
  const found: Record<string, unknown>[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      const { textAlign, lineSpacing, spaceAfter, indent, firstLine } = node.attrs;
      found.push({ words: node.textContent, textAlign, lineSpacing, spaceAfter, indent, firstLine });
    }
  });
  return found;
}

/** What the text with these words carries of a mark, as [text, value] for each run that carries it. */
function marked(doc: PMNode, mark: string, key: string) {
  const found: [string, unknown][] = [];
  doc.descendants((node) => {
    if (node.isText)
      found.push([node.text!, node.marks.find((each) => each.type.name === mark)?.attrs[key] ?? null]);
  });
  return found;
}

const three = [p('first'), p('second'), p('third')];

describe('a paragraph’s layout, on a selection', () => {
  it('sets every block the selection touches, and none it does not', () => {
    const a = opened([...three, p('fourth')]);
    a.choose(['first', 2], ['third', 2]);
    a.run((editor) => editor.commands.setTextAlign('center'));
    expect(layouts(a.doc).map((each) => each.textAlign)).toEqual(['center', 'center', 'center', null]);
    a.doc.check();
  });

  it('sets a heading, and a paragraph in a table’s cell on its own', () => {
    const a = opened([heading, p('words'), grid]);
    a.choose(['Title', 1]);
    a.run((editor) => editor.commands.setTextAlign('right'));
    a.choose(['inside', 1]);
    a.run((editor) => editor.commands.setLineSpacing('double'));
    // The editor ends the document with an empty paragraph of its own.
    expect(layouts(a.doc).filter((each) => each.words !== '')).toMatchObject([
      { words: 'Title', textAlign: 'right', lineSpacing: null },
      { words: 'words', textAlign: null },
      { words: 'inside', textAlign: null, lineSpacing: 'double' },
      { words: 'beside', lineSpacing: null },
    ]);
  });

  it('stores left, the default, as none, and clears each setting back to none', () => {
    const a = opened(three);
    a.choose(['first'], ['third', 5]);
    a.run((editor) =>
      editor
        .chain()
        .setTextAlign('justify')
        .setLineSpacing('oneHalf')
        .setSpaceAfter('extra')
        .setFirstLine(true)
        .stepIndent(1)
        .run(),
    );
    for (const each of layouts(a.doc))
      expect(each).toMatchObject({
        textAlign: 'justify',
        lineSpacing: 'oneHalf',
        spaceAfter: 'extra',
        firstLine: 'indent',
        indent: '1',
      });
    a.run((editor) =>
      editor
        .chain()
        .setTextAlign('left')
        .setLineSpacing(null)
        .setSpaceAfter(null)
        .setFirstLine(false)
        .stepIndent(-1)
        .run(),
    );
    for (const each of layouts(a.doc))
      expect(each).toMatchObject({
        textAlign: null,
        lineSpacing: null,
        spaceAfter: null,
        firstLine: null,
        indent: null,
      });
  });

  it('steps each block’s own indent, from none to four steps and no further', () => {
    const a = opened([p('first', { indent: '1' }), p('second', { indent: '4' }), p('third')]);
    a.choose(['first'], ['third', 5]);
    a.run((editor) => editor.commands.stepIndent(1));
    expect(layouts(a.doc).map((each) => each.indent)).toEqual(['2', '4', '1']);
    a.run((editor) => editor.commands.stepIndent(-1));
    a.run((editor) => editor.commands.stepIndent(-1));
    expect(layouts(a.doc).map((each) => each.indent)).toEqual([null, '2', null]);
    for (let press = 0; press < 6; press += 1) a.run((editor) => editor.commands.stepIndent(1));
    expect(layouts(a.doc).map((each) => each.indent)).toEqual(['4', '4', '4']);
  });

  it('sets the cells a choice of cells holds, each on its own, and not the cells between them', () => {
    const row = (...words: string[]): Json => ({
      type: 'tableRow',
      content: words.map((each) => cell(each)),
    });
    const table: Json = {
      type: 'tableBlock',
      content: [
        { type: 'table', content: [row('a1', 'b1'), row('a2', 'b2')] },
        { type: 'tableCaption', content: [{ type: 'text', text: 'Results' }] },
      ],
    };
    const a = opened([table]);
    const cellAt = (words: string) => {
      const $text = a.doc.resolve(a.where(words));
      return $text.before($text.depth - 1);
    };
    const choose = (from: string, to: string) =>
      a.editor.view.dispatch(
        a.editor.state.tr.setSelection(CellSelection.create(a.doc, cellAt(from), cellAt(to))),
      );
    const centred = () =>
      layouts(a.doc)
        .filter((each) => each.words !== '' && each.words !== 'Results')
        .map((each) => `${each.words}:${each.textAlign ?? '-'}`);

    // The first column: a1 and a2 are chosen, b1 stands between them in the document and is not.
    choose('a1', 'a2');
    a.run((editor) => editor.commands.setTextAlign('center'));
    expect(centred()).toEqual(['a1:center', 'b1:-', 'a2:center', 'b2:-']);
    // All four, the last of them as well as the ones before it.
    choose('a1', 'b2');
    a.run((editor) => editor.commands.setTextAlign('right'));
    expect(centred()).toEqual(['a1:right', 'b1:right', 'a2:right', 'b2:right']);
    a.doc.check();
  });

  it('changes nothing, and writes no step, where the value is already there', () => {
    const a = opened([p('first', { textAlign: 'center' })]);
    a.choose(['first']);
    let changes = 0;
    a.editor.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) changes += 1;
    });
    a.run((editor) => editor.commands.setTextAlign('center'));
    a.run((editor) => editor.commands.stepIndent(-1));
    expect(changes).toBe(0);
  });

  it('refuses a value outside its list, and writes nothing', () => {
    const a = opened(three);
    a.choose(['first'], ['third', 5]);
    const before = JSON.stringify(a.doc.toJSON());
    for (const run of [
      (editor: Editor) => editor.commands.setTextAlign('start' as never),
      (editor: Editor) => editor.commands.setLineSpacing('triple' as never),
      (editor: Editor) => editor.commands.setSpaceAfter('lots' as never),
      (editor: Editor) => editor.commands.stepIndent(2 as never),
      (editor: Editor) => editor.commands.setTextFont('serif' as never),
      (editor: Editor) => editor.commands.setTextSize('huge' as never),
    ])
      expect(run(a.editor)).toBe(false);
    expect(JSON.stringify(a.doc.toJSON())).toBe(before);
  });
});

describe('the font and the size of a run of text', () => {
  it('are written over the selected text only, across blocks, and cleared back to none', () => {
    const a = opened([...three, heading]);
    a.choose(['first', 2], ['Title', 3]);
    a.run((editor) => editor.chain().setTextFont('mono').setTextSize('larger').run());
    expect(marked(a.doc, 'textFont', 'font')).toEqual([
      ['fi', null],
      ['rst', 'mono'],
      ['second', 'mono'],
      ['third', 'mono'],
      ['Tit', 'mono'],
      ['le', null],
    ]);
    expect(marked(a.doc, 'textSize', 'size').map(([, value]) => value)).toEqual([
      null,
      'larger',
      'larger',
      'larger',
      'larger',
      null,
    ]);
    a.run((editor) => editor.chain().setTextFont(null).setTextSize(null).run());
    expect(marked(a.doc, 'textFont', 'font').every(([, value]) => value === null)).toBe(true);
    expect(marked(a.doc, 'textSize', 'size').every(([, value]) => value === null)).toBe(true);
    a.doc.check();
  });

  it('replace a font the text already has, and stand beside bold', () => {
    const a = opened([p('words here')]);
    a.choose(['words'], ['words', 5]);
    a.run((editor) => editor.chain().setTextFont('sans').toggleBold().run());
    a.run((editor) => editor.commands.setTextFont('mono'));
    const run = a.doc.firstChild!.firstChild!;
    expect(run.marks.map((mark) => mark.type.name).sort()).toEqual(['bold', 'textFont']);
    expect(marked(a.doc, 'textFont', 'font')[0]).toEqual(['words', 'mono']);
  });

  it('leave inline code alone, and write no step where all the text is code', () => {
    const run = (words: string, marks?: { type: string }[]): Json => ({ type: 'text', text: words, marks });
    const a = opened([
      { type: 'paragraph', content: [run('all code', [{ type: 'code' }])] },
      { type: 'paragraph', content: [run('plain '), run('code', [{ type: 'code' }]), run(' plain')] },
    ]);
    let steps = 0;
    a.editor.on('transaction', ({ transaction }) => {
      steps += transaction.steps.length;
    });
    a.choose(['all code'], ['all code', 8]);
    a.run((editor) => editor.commands.setTextFont('sans'));
    expect(steps).toBe(0);
    a.choose(['plain '], [' plain', 6]);
    a.run((editor) => editor.commands.setTextFont('mono'));
    expect(marked(a.doc, 'textFont', 'font').slice(0, 5)).toEqual([
      ['all code', null],
      ['plain ', 'mono'],
      ['code', null],
      [' plain', 'mono'],
    ]);
    a.doc.check();
  });

  it('leave a code block’s text alone, and are set in a table’s cell', () => {
    const a = opened([p('words'), code, grid]);
    a.choose(['words'], ['let', 3]);
    a.run((editor) => editor.commands.setTextSize('small'));
    expect(marked(a.doc, 'textSize', 'size').slice(0, 2)).toEqual([
      ['words', 'small'],
      ['let x', null],
    ]);
    a.choose(['inside'], ['inside', 6]);
    a.run((editor) => editor.commands.setTextFont('sans'));
    expect(marked(a.doc, 'textFont', 'font').find(([text]) => text === 'inside')).toEqual(['inside', 'sans']);
  });
});

describe('what the selection holds', () => {
  it('is none for a paragraph with nothing set, and the value where every block holds it', () => {
    const a = opened(three);
    a.choose(['first'], ['third', 5]);
    expect(textLayoutAt(a.editor.state)).toEqual({
      align: null,
      lineSpacing: null,
      spaceAfter: null,
      indent: null,
      firstLine: null,
      font: null,
      size: null,
    });
    a.run((editor) => editor.chain().setTextAlign('center').setTextFont('sans').run());
    expect(textLayoutAt(a.editor.state)).toMatchObject({ align: 'center', font: 'sans' });
  });

  it('is mixed where the blocks or the runs differ, and reads only the blocks it touches', () => {
    const a = opened([p('first', { textAlign: 'right' }), p('second'), p('third', { textAlign: 'right' })]);
    a.choose(['first'], ['first', 5]);
    expect(textLayoutAt(a.editor.state).align).toBe('right');
    a.choose(['first'], ['second', 3]);
    expect(textLayoutAt(a.editor.state).align).toBe(MIXED);
    // The positions are found before the text is split into runs.
    const [start, inner, end] = [a.where('second'), a.where('second', 1), a.where('second', 6)];
    const select = (from: number, to: number) =>
      a.editor.view.dispatch(a.editor.state.tr.setSelection(TextSelection.create(a.doc, from, to)));
    select(inner, inner + 3);
    a.run((editor) => editor.commands.setTextSize('large'));
    select(start, end);
    expect(textLayoutAt(a.editor.state).size).toBe(MIXED);
    select(inner, inner + 3);
    expect(textLayoutAt(a.editor.state).size).toBe('large');
  });

  it('tells the first-line button on, off or mixed, and a press on a mixed selection sets it on all of it', () => {
    const a = opened([p('first', { firstLine: 'indent' }), p('second'), p('third', { firstLine: 'indent' })]);
    // Every paragraph has it: on. None has it: off.
    a.choose(['first'], ['first', 5]);
    expect(firstLinePressed(textLayoutAt(a.editor.state).firstLine)).toBe(true);
    a.choose(['second'], ['second', 6]);
    expect(firstLinePressed(textLayoutAt(a.editor.state).firstLine)).toBe(false);
    // Some have it: mixed, which a screen reader is told as `aria-pressed="mixed"` and not as off.
    a.choose(['first'], ['third', 5]);
    const mixed = textLayoutAt(a.editor.state).firstLine;
    expect(mixed).toBe(MIXED);
    expect(firstLinePressed(mixed)).toBe('mixed');
    // A press sets it on every paragraph chosen, the one that had it and the one that had not.
    expect(firstLineAfterPress(mixed)).toBe(true);
    a.run((editor) => editor.commands.setFirstLine(firstLineAfterPress(mixed)));
    expect(layouts(a.doc).map((each) => each.firstLine)).toEqual(['indent', 'indent', 'indent']);
    const all = textLayoutAt(a.editor.state).firstLine;
    expect(firstLinePressed(all)).toBe(true);
    // The next press clears all of it.
    expect(firstLineAfterPress(all)).toBe(false);
    a.run((editor) => editor.commands.setFirstLine(firstLineAfterPress(all)));
    expect(layouts(a.doc).map((each) => each.firstLine)).toEqual([null, null, null]);
    expect(firstLinePressed(textLayoutAt(a.editor.state).firstLine)).toBe(false);
  });

  it('is mixed for the first-line button where a second writer indents one of the paragraphs chosen', () => {
    const a = opened([p('first'), p('second')]);
    const second = new Y.Doc();
    a.run(() => true);
    Y.applyUpdate(second, Y.encodeStateAsUpdate(a.document));
    const b = client(second);
    exchange(a, b);
    a.choose(['first'], ['second', 6]);
    expect(firstLinePressed(textLayoutAt(a.editor.state).firstLine)).toBe(false);
    b.choose(['second'], ['second', 6]);
    b.run((editor) => editor.commands.setFirstLine(true));
    exchange(a, b);
    // The first writer's own selection is unchanged, and now holds one paragraph with it and one without.
    expect(firstLinePressed(textLayoutAt(a.editor.state).firstLine)).toBe('mixed');
    // Their press, from the state they read, sets both: the paragraph the other writer indented stays so.
    a.run((editor) =>
      editor.commands.setFirstLine(firstLineAfterPress(textLayoutAt(a.editor.state).firstLine)),
    );
    exchange(a, b);
    expect(layouts(a.doc).map((each) => each.firstLine)).toEqual(['indent', 'indent']);
    expect(layouts(b.doc).map((each) => each.firstLine)).toEqual(['indent', 'indent']);
  });

  it('does not count a code block’s text as text without a font', () => {
    const a = opened([p('words'), code]);
    a.choose(['words'], ['let', 3]);
    a.run((editor) => editor.commands.setTextFont('mono'));
    expect(textLayoutAt(a.editor.state).font).toBe('mono');
  });

  it('is what the next typed character takes, at a caret', () => {
    const a = opened([p('words')]);
    a.choose(['words', 2]);
    a.run((editor) => editor.commands.setTextFont('mono'));
    expect(textLayoutAt(a.editor.state).font).toBe('mono');
    a.run((editor) => editor.commands.setTextFont(null));
    expect(textLayoutAt(a.editor.state).font).toBeNull();
  });
});

describe('with a second writer in the same paragraph', () => {
  const pair = (): [Client, Client] => {
    const a = opened([p('shared words here')]);
    const second = new Y.Doc();
    a.run(() => true);
    Y.applyUpdate(second, Y.encodeStateAsUpdate(a.document));
    return [a, client(second)];
  };

  it('keeps the other’s typing when a paragraph is aligned, and the alignment when the other types', () => {
    const [a, b] = pair();
    exchange(a, b);
    a.choose(['shared', 2]);
    b.type('XY', b.where('words'));
    a.run((editor) => editor.chain().setTextAlign('center').setSpaceAfter('extra').run());
    exchange(a, b);
    for (const each of [a, b]) {
      each.doc.check();
      expect(each.doc.firstChild!.textContent).toBe('shared XYwords here');
      expect(layouts(each.doc)[0]).toMatchObject({ textAlign: 'center', spaceAfter: 'extra' });
    }
    expect(JSON.stringify(a.doc.toJSON())).toBe(JSON.stringify(b.doc.toJSON()));
  });

  it('keeps both writers’ settings of one paragraph, each its own attribute', () => {
    const [a, b] = pair();
    exchange(a, b);
    a.choose(['shared', 2]);
    b.choose(['words', 2]);
    a.run((editor) => editor.commands.setTextAlign('right'));
    b.run((editor) => editor.commands.stepIndent(1));
    exchange(a, b);
    for (const each of [a, b])
      expect(layouts(each.doc)[0]).toMatchObject({ textAlign: 'right', indent: '1' });
  });

  it('writes a font over a run, and the other’s typing inside the run is not lost', () => {
    const [a, b] = pair();
    exchange(a, b);
    a.choose(['shared'], ['words', 5]);
    b.type('!', b.where('words', 2));
    a.run((editor) => editor.commands.setTextFont('mono'));
    exchange(a, b);
    for (const each of [a, b]) {
      each.doc.check();
      expect(each.doc.firstChild!.textContent).toBe('shared wo!rds here');
    }
    expect(JSON.stringify(a.doc.toJSON())).toBe(JSON.stringify(b.doc.toJSON()));
    expect(marked(a.doc, 'textFont', 'font').some(([, font]) => font === 'mono')).toBe(true);
  });
});
