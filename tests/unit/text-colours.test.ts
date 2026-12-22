// The text colour and the highlight (slice B2 of the /4 adoption; row v4-text-colours-highlights, FR-ED-51): the two
// commands and the reading of a selection, on the page's own extensions. The second half has two writers on two
// Yjs documents, as table-collab.test.ts does, because a mark that is right for one writer can still be wrong for
// the pair.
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
  afterPress,
  setHighlightTone,
  setTextTone,
  textColoursAt,
  type HighlightTone,
  type TextTone,
} from '../../src/app/(app)/documents/[id]/text-colours.ts';
import { HIGHLIGHT_TONES, TEXT_TONES } from '../../src/app/(app)/documents/[id]/text-style.ts';

type Json = JSONContent;
const run = (text: string, marks?: Json['marks']): Json => ({
  type: 'text',
  text,
  ...(marks ? { marks } : {}),
});
const p = (...content: Json[]): Json => ({ type: 'paragraph', content });
const cell = (words: string): Json => ({ type: 'tableCell', content: [p(run(words))] });
const grid: Json = {
  type: 'tableBlock',
  content: [
    { type: 'table', content: [{ type: 'tableRow', content: [cell('left'), cell('right')] }] },
    { type: 'tableCaption', content: [run('Results')] },
  ],
};
const content: Json = {
  type: 'doc',
  content: [
    p(run('first block')),
    p(
      run('second '),
      run('bold', [{ type: 'bold' }]),
      run(' and '),
      run('link', [{ type: 'link', attrs: { href: 'https://example.org' } }]),
    ),
    p(run('code', [{ type: 'code' }]), run(' then words')),
    grid,
  ],
};

function made(given: Json = content) {
  return new Editor({ element: null, content: given, extensions: extensions(new Y.Doc()) });
}

/** The first position of `words` in the document. */
function at(doc: PMNode, words: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(words)) found = pos + node.text!.indexOf(words);
  });
  if (found < 0) throw new Error(`no "${words}" in the document`);
  return found;
}
function select(editor: Editor, from: string, to = from, long = to.length) {
  const start = at(editor.state.doc, from);
  const end = at(editor.state.doc, to) + long;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start, end)));
}

/** Each run of text with the tone and the wash it has, in order. */
function runs(doc: PMNode) {
  const out: { text: string; tone: unknown; wash: unknown; marks: string[] }[] = [];
  doc.descendants((node) => {
    if (!node.isText) return;
    const tone = node.marks.find((mark) => mark.type.name === 'textTone');
    const wash = node.marks.find((mark) => mark.type.name === 'highlight');
    out.push({
      text: node.text!,
      tone: tone ? tone.attrs.tone : 'none',
      wash: wash ? wash.attrs.tone : 'none',
      marks: node.marks.map((mark) => mark.type.name).sort(),
    });
  });
  return out;
}

describe('the text colour', () => {
  it('sets each of the six on a selection, and reads it back by name', () => {
    for (const tone of TEXT_TONES) {
      const editor = made();
      select(editor, 'first');
      expect(setTextTone(editor, tone)).toBe(true);
      expect(runs(editor.state.doc)[0]).toMatchObject({ text: 'first', tone });
      expect(textColoursAt(editor).tone).toBe(tone);
      editor.destroy();
    }
  });

  it('gives the words their own colour back with none, and takes the mark out of the document', () => {
    const editor = made();
    select(editor, 'first');
    setTextTone(editor, 'red');
    expect(setTextTone(editor, null)).toBe(true);
    expect(runs(editor.state.doc).every((each) => each.tone === 'none')).toBe(true);
    expect(textColoursAt(editor).tone).toBeNull();
    editor.destroy();
  });

  it('colours a selection across several blocks, and leaves the rest of the document as it was', () => {
    const editor = made();
    select(editor, 'block', 'then', 4);
    setTextTone(editor, 'blue');
    const toned = runs(editor.state.doc).filter((each) => each.tone === 'blue');
    // The inline code is left out: no mark may stand with it.
    expect(toned.map((each) => each.text).join('|')).toBe('block|second |bold| and |link| then');
    expect(runs(editor.state.doc).find((each) => each.text === 'code')!.tone).toBe('none');
    expect(runs(editor.state.doc)[0]).toMatchObject({ text: 'first ', tone: 'none' });
    editor.destroy();
  });

  it('joins the marks the words have, and does not put one on inline code', () => {
    const editor = made();
    select(editor, 'second', 'then', 4);
    setTextTone(editor, 'green');
    const all = runs(editor.state.doc);
    expect(all.find((each) => each.text === 'bold')!.marks).toEqual(['bold', 'textTone']);
    expect(all.find((each) => each.text === 'link')!.marks).toEqual(['link', 'textTone']);
    // No mark may stand with the code: it stays plain, whatever the selection took in with it.
    expect(all.find((each) => each.text === 'code')!.marks).toEqual(['code']);
    editor.destroy();
  });

  it('colours the text of a cell, and of a choice of cells', () => {
    const editor = made();
    select(editor, 'left');
    setTextTone(editor, 'purple');
    expect(runs(editor.state.doc).find((each) => each.text === 'left')!.tone).toBe('purple');

    const cells: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell') cells.push(pos);
    });
    editor.view.dispatch(
      editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cells[0]!, cells[1])),
    );
    setTextTone(editor, 'orange');
    const row = runs(editor.state.doc).filter((each) => ['left', 'right'].includes(each.text));
    expect(row.map((each) => each.tone)).toEqual(['orange', 'orange']);
    expect(textColoursAt(editor).tone).toBe('orange');
    editor.destroy();
  });

  it('reads none, one, or mixed from what the selection holds', () => {
    const editor = made();
    select(editor, 'first');
    expect(textColoursAt(editor).tone).toBeNull();
    setTextTone(editor, 'red');
    select(editor, 'first', 'second', 6);
    expect(textColoursAt(editor).tone).toBe(MIXED);
    select(editor, 'second', 'bold');
    setTextTone(editor, 'red');
    setTextTone(editor, 'grey');
    expect(textColoursAt(editor).tone).toBe('grey');
    select(editor, 'first', 'bold', 4);
    expect(textColoursAt(editor).tone).toBe(MIXED);
    editor.destroy();
  });

  it('does not count inline code as plain text, so code beside coloured words is not a mix', () => {
    const editor = made();
    select(editor, 'code', 'then', 4);
    setTextTone(editor, 'red');
    expect(textColoursAt(editor).tone).toBe('red');
    select(editor, 'code');
    expect(textColoursAt(editor)).toEqual({ tone: null, highlight: null });
    editor.destroy();
  });

  it('reads the cursor by the marks the next typed word would have', () => {
    const editor = made();
    select(editor, 'first');
    setTextTone(editor, 'blue');
    const end = at(editor.state.doc, 'first') + 5;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)));
    expect(textColoursAt(editor).tone).toBe('blue');
    editor.destroy();
  });

  it('refuses a name that is not in the list, and does nothing to a document that is only read', () => {
    const editor = made();
    select(editor, 'first');
    expect(setTextTone(editor, 'magenta' as TextTone)).toBe(false);
    expect(setHighlightTone(editor, 'red' as HighlightTone)).toBe(false);
    expect(runs(editor.state.doc).every((each) => each.tone === 'none' && each.wash === 'none')).toBe(true);
    editor.setEditable(false);
    expect(setTextTone(editor, 'red')).toBe(false);
    expect(setHighlightTone(editor, 'green')).toBe(false);
    expect(runs(editor.state.doc).every((each) => each.tone === 'none' && each.wash === 'none')).toBe(true);
    editor.destroy();
  });

  it('writes the name and nothing else into the document', () => {
    const editor = made();
    select(editor, 'first');
    setTextTone(editor, 'red');
    expect(editor.getJSON().content![0]!.content![0]).toEqual({
      type: 'text',
      text: 'first',
      marks: [{ type: 'textTone', attrs: { tone: 'red' } }],
    });
    editor.destroy();
  });
});

describe('the highlight', () => {
  it('stores yellow as none and the other four by name, and reads each back', () => {
    for (const tone of HIGHLIGHT_TONES) {
      const editor = made();
      select(editor, 'first');
      expect(setHighlightTone(editor, tone)).toBe(true);
      expect(runs(editor.state.doc)[0]!.wash).toBe(tone === 'yellow' ? null : tone);
      expect(textColoursAt(editor).highlight).toBe(tone);
      editor.destroy();
    }
  });

  it('takes the highlight away with none', () => {
    const editor = made();
    select(editor, 'first');
    setHighlightTone(editor, 'pink');
    expect(setHighlightTone(editor, null)).toBe(true);
    expect(runs(editor.state.doc).every((each) => each.wash === 'none')).toBe(true);
    expect(textColoursAt(editor).highlight).toBeNull();
    editor.destroy();
  });

  it('replaces the wash the words had, leaving one highlight, and gives yellow over a green with no tone left', () => {
    const editor = made();
    select(editor, 'first');
    setHighlightTone(editor, 'green');
    setHighlightTone(editor, 'blue');
    expect(
      editor.state.doc.firstChild!.firstChild!.marks.filter((m) => m.type.name === 'highlight'),
    ).toHaveLength(1);
    expect(runs(editor.state.doc)[0]!.wash).toBe('blue');
    setHighlightTone(editor, 'yellow');
    expect(runs(editor.state.doc)[0]!.wash).toBeNull();
    editor.destroy();
  });

  it('washes a selection across blocks, with the other marks, in a cell, and reads a mixed one', () => {
    const editor = made();
    select(editor, 'second', 'then', 4);
    setHighlightTone(editor, 'orange');
    const all = runs(editor.state.doc);
    expect(all.find((each) => each.text === 'bold')!.marks).toEqual(['bold', 'highlight']);
    expect(all.find((each) => each.text === 'link')!.marks).toEqual(['highlight', 'link']);
    // Code takes none: no mark may stand with it.
    expect(all.find((each) => each.text === 'code')!.marks).toEqual(['code']);
    select(editor, 'right');
    setHighlightTone(editor, 'pink');
    expect(runs(editor.state.doc).find((each) => each.text === 'right')!.wash).toBe('pink');
    select(editor, 'second', 'then', 4);
    expect(textColoursAt(editor).highlight).toBe('orange');
    select(editor, 'first', 'bold', 4);
    expect(textColoursAt(editor).highlight).toBe(MIXED);
    editor.destroy();
  });

  it('keeps the colour of the text and the wash apart', () => {
    const editor = made();
    select(editor, 'first');
    setTextTone(editor, 'red');
    setHighlightTone(editor, 'green');
    setHighlightTone(editor, null);
    expect(textColoursAt(editor)).toEqual({ tone: 'red', highlight: null });
    setTextTone(editor, null);
    setHighlightTone(editor, 'blue');
    expect(textColoursAt(editor)).toEqual({ tone: null, highlight: 'blue' });
    editor.destroy();
  });
});

// ── A press on a swatch, and the steps a command writes ────────────────

/** The steps of the transactions that `act` dispatches. */
function stepsOf(editor: Editor, act: () => void) {
  let steps = 0;
  const count = ({ transaction }: { transaction: Transaction }) => {
    steps += transaction.steps.length;
  };
  editor.on('transaction', count);
  act();
  editor.off('transaction', count);
  return steps;
}

describe('a press on a swatch', () => {
  it('on the chosen colour clears it, in one step, so that the toggle toggles', () => {
    const editor = made();
    select(editor, 'first');
    expect(stepsOf(editor, () => setTextTone(editor, afterPress(textColoursAt(editor).tone, 'red')))).toBe(1);
    expect(textColoursAt(editor).tone).toBe('red');
    expect(stepsOf(editor, () => setTextTone(editor, afterPress(textColoursAt(editor).tone, 'red')))).toBe(1);
    expect(textColoursAt(editor).tone).toBeNull();
    expect(runs(editor.state.doc).every((each) => each.tone === 'none')).toBe(true);
    editor.destroy();
  });

  it('on the chosen highlight, yellow included, takes it away in one step', () => {
    for (const tone of HIGHLIGHT_TONES) {
      const editor = made();
      select(editor, 'first');
      setHighlightTone(editor, tone);
      const steps = stepsOf(editor, () =>
        setHighlightTone(editor, afterPress(textColoursAt(editor).highlight, tone)),
      );
      expect(steps, tone).toBe(1);
      expect(textColoursAt(editor).highlight, tone).toBeNull();
      expect(
        runs(editor.state.doc).every((each) => each.wash === 'none'),
        tone,
      ).toBe(true);
      editor.destroy();
    }
  });

  it('on another colour writes that colour, and on any colour of a mix writes its own', () => {
    expect(afterPress('red', 'blue')).toBe('blue');
    expect(afterPress(MIXED, 'red')).toBe('red');
    expect(afterPress(null, 'red')).toBe('red');
    expect(afterPress('red', 'red')).toBeNull();
  });

  it('on the way back, where nothing is set, changes nothing and writes no step', () => {
    const editor = made();
    select(editor, 'first');
    expect(stepsOf(editor, () => setTextTone(editor, null))).toBe(0);
    expect(stepsOf(editor, () => setHighlightTone(editor, null))).toBe(0);
    expect(runs(editor.state.doc)[0]).toMatchObject({ tone: 'none', wash: 'none' });
    editor.destroy();
  });

  it('over text that is all inline code writes no step: no mark may stand with it', () => {
    const editor = made();
    select(editor, 'code');
    expect(stepsOf(editor, () => setTextTone(editor, 'red'))).toBe(0);
    expect(stepsOf(editor, () => setHighlightTone(editor, 'green'))).toBe(0);
    expect(stepsOf(editor, () => setTextTone(editor, null))).toBe(0);
    expect(runs(editor.state.doc).find((each) => each.text === 'code')!.marks).toEqual(['code']);
    editor.destroy();
  });

  it('over code and words colours the words only, and a caret in code takes nothing for the next word', () => {
    const editor = made();
    select(editor, 'code', 'then', 4);
    setTextTone(editor, 'green');
    expect(runs(editor.state.doc).find((each) => each.text === 'code')!.marks).toEqual(['code']);
    expect(runs(editor.state.doc).find((each) => each.text === ' then')!.tone).toBe('green');
    select(editor, 'cod', 'cod', 2);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(editor.state.doc, 'code') + 2)),
    );
    expect(stepsOf(editor, () => setTextTone(editor, 'red'))).toBe(0);
    expect(editor.state.storedMarks?.some((mark) => mark.type.name === 'textTone') ?? false).toBe(false);
    editor.destroy();
  });
});

// ── Two writers ─────────────────────────────────────────────────────────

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
    write(make: (tr: Transaction) => Transaction) {
      editor.view.dispatch(make(editor.state.tr));
      sync();
    },
    /** A command of this writer's on the words from `from` to the end of `to`. */
    command(from: string, to: string, change: (editor: Editor) => boolean) {
      select(editor, from, to);
      expect(change(editor)).toBe(true);
      sync();
    },
    get doc(): PMNode {
      return editor.state.doc;
    },
  };
}
type Client = ReturnType<typeof client>;

function opened(words: string): [Client, Client] {
  const first = new Y.Doc();
  const writer = client(first);
  writer.write((tr) =>
    tr.replaceWith(
      0,
      tr.doc.content.size,
      writer.editor.schema.nodeFromJSON({ type: 'doc', content: [p(run(words))] }).content,
    ),
  );
  const second = new Y.Doc();
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
  return [writer, client(second)];
}

function exchange(...clients: Client[]) {
  for (let round = 0; round < 3; round += 1)
    for (const from of clients)
      for (const to of clients)
        if (from !== to)
          Y.applyUpdate(
            to.document,
            Y.encodeStateAsUpdate(from.document, Y.encodeStateVector(to.document)),
            'peer',
          );
}

/** The paragraph as a list of its letters, each with the names of the marks it has. */
const letters = (made: Client) =>
  runs(made.doc).flatMap((each) =>
    [...each.text].map((letter) => ({ letter, tone: each.tone, wash: each.wash, marks: each.marks })),
  );

describe('two writers in the same paragraph', () => {
  it('keep each their own mark: one colours, the other makes bold, and the words are the same on both', () => {
    const [one, two] = opened('alpha beta gamma');
    one.command('alpha', 'beta', (editor) => setTextTone(editor, 'red'));
    two.command('beta', 'gamma', (editor) => editor.chain().toggleBold().run());
    exchange(one, two);
    expect(letters(one)).toEqual(letters(two));
    const read = (word: string) => {
      const start = at(one.doc, word);
      return letters(one).slice(start - 1, start - 1 + word.length);
    };
    expect(read('alpha').every((each) => each.tone === 'red' && !each.marks.includes('bold'))).toBe(true);
    expect(read('gamma').every((each) => each.tone === 'none' && each.marks.includes('bold'))).toBe(true);
    // The word they both reached has both.
    expect(read('beta').every((each) => each.tone === 'red' && each.marks.includes('bold'))).toBe(true);
    one.editor.destroy();
    two.editor.destroy();
  });

  it('are not unmade by the other typing inside the coloured words, and the typing takes the colour', () => {
    const [one, two] = opened('alpha beta');
    one.command('alpha', 'beta', (editor) => setHighlightTone(editor, 'green'));
    const inside = at(two.doc, 'ha') + 1;
    two.write((tr) => tr.insertText('X', inside));
    exchange(one, two);
    expect(letters(one)).toEqual(letters(two));
    expect(one.doc.textContent).toBe('alphXa beta');
    expect(
      letters(one)
        .filter((each) => each.letter !== ' ')
        .every((each) => each.wash === 'green'),
    ).toBe(true);
    one.editor.destroy();
    two.editor.destroy();
  });

  it('settle on one tone for each letter when both colour the same words', () => {
    const [one, two] = opened('alpha beta');
    one.command('alpha', 'alpha', (editor) => setTextTone(editor, 'red'));
    two.command('alpha', 'alpha', (editor) => setTextTone(editor, 'blue'));
    exchange(one, two);
    expect(letters(one)).toEqual(letters(two));
    const tones = new Set(
      letters(one)
        .slice(0, 5)
        .map((each) => each.tone),
    );
    expect(tones.size).toBe(1);
    expect(['red', 'blue']).toContain([...tones][0]);
    one.editor.destroy();
    two.editor.destroy();
  });

  it('keep a clear of one writer from taking away the other’s wash on other words', () => {
    const [one, two] = opened('alpha beta gamma');
    one.command('alpha', 'gamma', (editor) => setHighlightTone(editor, 'pink'));
    exchange(one, two);
    two.command('beta', 'beta', (editor) => setHighlightTone(editor, null));
    one.command('gamma', 'gamma', (editor) => setTextTone(editor, 'green'));
    exchange(one, two);
    expect(letters(one)).toEqual(letters(two));
    const washes = (word: string) => {
      const start = at(one.doc, word);
      return letters(one)
        .slice(start - 1, start - 1 + word.length)
        .map((each) => each.wash);
    };
    expect(new Set(washes('alpha'))).toEqual(new Set(['pink']));
    expect(new Set(washes('beta'))).toEqual(new Set(['none']));
    expect(new Set(washes('gamma'))).toEqual(new Set(['pink']));
    expect(
      letters(one)
        .slice(-5)
        .every((each) => each.tone === 'green'),
    ).toBe(true);
    one.editor.destroy();
    two.editor.destroy();
  });
});
