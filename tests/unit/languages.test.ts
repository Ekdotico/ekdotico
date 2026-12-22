// The language of a block and of the document (slice A10, D658; Q106 answered on 4 December 2026): what
// "Automatic" finds, the command that sets or clears a block's language, what is drawn on the text and on its root,
// and the command with a second writer in the same paragraph. tests/e2e/languages.spec.ts presses the controls.
import { Editor, type JSONContent } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { DecorationSet } from '@tiptap/pm/view';
import { ySyncPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions, holdBinding } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { LANGUAGE_TEXT, automaticLabel } from '../../src/app/(app)/documents/[id]/inspector.tsx';
import {
  LANGUAGE_NAMES,
  LANGUAGE_TAGS,
  detectLanguage,
  languageDecorations,
  nextLanguages,
} from '../../src/app/(app)/documents/[id]/languages.ts';
import { READINGS, keptValue } from '../../src/app/(app)/documents/[id]/readings.ts';
import { languageTag } from '../../src/lib/documents/language-tags.ts';

type Json = JSONContent;
const text = (words: string): Json[] => (words ? [{ type: 'text', text: words }] : []);
const p = (words = '', attrs: Record<string, unknown> = {}): Json => ({
  type: 'paragraph',
  attrs,
  content: text(words),
});
const h = (words: string): Json => ({ type: 'heading', attrs: { level: 2 }, content: text(words) });
const code = (words: string): Json => ({ type: 'codeBlock', content: text(words) });
const table = (cell: string, caption: string): Json => ({
  type: 'tableBlock',
  content: [
    {
      type: 'table',
      content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(cell)] }] }],
    },
    { type: 'tableCaption', content: text(caption) },
  ],
});

/** A table of rows of cells, each holding one paragraph, with no caption. */
const grid = (rows: string[][]): Json => ({
  type: 'tableBlock',
  content: [
    {
      type: 'table',
      content: rows.map((row) => ({
        type: 'tableRow',
        content: row.map((cell) => ({ type: 'tableCell', content: [p(cell)] })),
      })),
    },
  ],
});

const GREEK = 'Η γλώσσα του κειμένου';
const POLYTONIC = 'Ἐν ἀρχῇ ἦν ὁ λόγος';
const FRENCH = 'La langue du texte, écrite à la main';

/** One client: the page's own extensions on its own Yjs document, bound as the page binds it. */
function client(document = new Y.Doc(), content?: Json[]) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content: content ?? [p()] },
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
  /** Written to the shared document as the view of the sync plugin writes it, inside the binding's lock. */
  const shared = () => binding.mux(() => binding._prosemirrorChanged(editor.state.doc));
  return {
    document,
    editor,
    write(make: (tr: Transaction) => Transaction) {
      editor.view.dispatch(make(editor.state.tr));
      shared();
    },
    /** A command of the editor's, as a control runs it, written to the shared document. */
    run(command: (editor: Editor) => boolean) {
      const done = command(editor);
      shared();
      return done;
    },
    /** The cursor into the text `words`, `offset` characters in. */
    put(words: string, offset = 1) {
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (at < 0 && node.isText && node.text?.includes(words)) at = pos + node.text.indexOf(words);
      });
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at + offset)));
    },
    get doc(): PMNode {
      return editor.state.doc;
    },
  };
}
type Client = ReturnType<typeof client>;

/** A client of a fresh document that holds `content`, made as a first writer makes it. */
function opened(...content: Json[]): Client {
  const made = client();
  made.write((tr) =>
    tr.replaceWith(0, tr.doc.content.size, made.editor.schema.nodeFromJSON({ type: 'doc', content }).content),
  );
  return made;
}

/** Every block that may hold a language: its type, its text and its `lang`. */
const blocks = (doc: PMNode) => {
  const found: [string, string, unknown][] = [];
  doc.descendants((node) => {
    if (['paragraph', 'heading', 'tableCaption'].includes(node.type.name))
      found.push([node.type.name, node.textContent, node.attrs.lang]);
    return true;
  });
  return found;
};

/** What detection draws: the text of each block it marks, with the `lang` it gives it. */
const drawn = (state: EditorState) =>
  ((languageDecorations(state) as DecorationSet | undefined)?.find() ?? [])
    .map((mark) => {
      const node = state.doc.nodeAt(mark.from)!;
      return `${node.textContent}: ${(mark as unknown as { type: { attrs: { lang: string } } }).type.attrs.lang}`;
    })
    .sort();

/** The attributes the editor's plugins write on the text's root, the first of each name as the view takes it. */
const rootOf = (editor: Editor) => {
  const found: Record<string, string> = {};
  for (const plugin of editor.state.plugins) {
    const attrs = plugin.props.attributes;
    const given = typeof attrs === 'function' ? attrs.call(plugin, editor.state) : attrs;
    for (const [name, value] of Object.entries(given ?? {})) if (!(name in found)) found[name] = value;
  }
  return found;
};

describe('what "Automatic" finds in a block (the answer to Q106)', () => {
  it.each([
    [GREEK, 'el'],
    [POLYTONIC, 'el'],
    ['α', 'el'],
    ['Σωκράτης said it in Athens', null],
    ['Ὁ Σωκράτης εἶπε, said Plato', 'el'],
    ['Ὁ Σωκράτης, said Plato', null],
    [FRENCH, null],
    ['English words', null],
    ['', null],
    ['1, 2, 3 ; ! ?', null],
  ])('finds %j to be %s', (words, found) => {
    expect(detectLanguage(words)).toBe(found);
  });

  it('never finds English, or any language of Latin letters: those read in the document’s language', () => {
    for (const words of ['The text', 'Der Text', 'Il testo', 'El texto', 'Le texte'])
      expect(detectLanguage(words)).toBeNull();
  });
});

describe('the list of languages', () => {
  it('is the six of D658, each with its name', () => {
    expect([...LANGUAGE_TAGS]).toEqual(['en', 'el', 'fr', 'de', 'it', 'es']);
    expect(LANGUAGE_NAMES).toEqual({
      en: 'English',
      el: 'Greek',
      fr: 'French',
      de: 'German',
      it: 'Italian',
      es: 'Spanish',
    });
  });

  it('takes a tag of the list and nothing else', () => {
    for (const tag of LANGUAGE_TAGS) expect(languageTag(tag)).toBe(tag);
    for (const other of ['EN', 'en-GB', 'gr', 'ell', '', ' el', null, undefined, 1, {}, ['el']])
      expect(languageTag(other)).toBeNull();
  });
});

describe('the command that sets a block’s language', () => {
  it('sets and clears the language of a paragraph, a heading and a caption, in one change each', () => {
    const t = opened(p('one'), h('two'), table('cell', 'three'));
    let changes = 0;
    t.editor.on('transaction', ({ transaction }) => (changes += transaction.docChanged ? 1 : 0));
    for (const [words, kind] of [
      ['one', 'paragraph'],
      ['two', 'heading'],
      ['three', 'tableCaption'],
      ['cell', 'paragraph'],
    ] as const) {
      t.put(words);
      expect(t.run((editor) => editor.commands.setBlockLanguage('fr'))).toBe(true);
      expect(blocks(t.doc).find(([, inside]) => inside === words)).toEqual([kind, words, 'fr']);
    }
    expect(changes).toBe(4);
    t.put('two');
    t.run((editor) => editor.commands.setBlockLanguage(null));
    expect(blocks(t.doc).find(([, inside]) => inside === 'two')?.[2]).toBeNull();
    expect(changes).toBe(5);
  });

  it('changes nothing where the block already holds that language, and nothing of a block that holds none', () => {
    const t = opened(p('one', { lang: 'de' }), code('let x = 1'));
    let changes = 0;
    t.editor.on('transaction', ({ transaction }) => (changes += transaction.docChanged ? 1 : 0));
    t.put('one');
    expect(t.run((editor) => editor.commands.setBlockLanguage('de'))).toBe(true);
    t.put('let x');
    expect(t.run((editor) => editor.commands.setBlockLanguage('de'))).toBe(false);
    expect(changes).toBe(0);
    expect(t.doc.child(1).attrs).not.toHaveProperty('lang');
  });

  it('sets every block of a selection that crosses blocks, and no value outside the list', () => {
    const t = opened(p('one'), p('two'), p('three'));
    let from = 0;
    let to = 0;
    t.doc.descendants((node, pos) => {
      if (node.text === 'one') from = pos + 1;
      if (node.text === 'three') to = pos + 2;
    });
    t.editor.view.dispatch(t.editor.state.tr.setSelection(TextSelection.create(t.doc, from, to)));
    t.run((editor) => editor.commands.setBlockLanguage('it'));
    expect(blocks(t.doc).map(([, , lang]) => lang)).toEqual(['it', 'it', 'it']);
    // A value outside the list is refused, and writes nothing: it is not "Automatic".
    expect(t.run((editor) => editor.commands.setBlockLanguage('xx' as never))).toBe(false);
    expect(blocks(t.doc).map(([, , lang]) => lang)).toEqual(['it', 'it', 'it']);
  });

  it.each([
    ['all four cells of a 2 by 2 table', 'a1', 'b2', { a1: 'el', b1: 'el', a2: 'el', b2: 'el' }],
    ['the cells of one column', 'b1', 'b2', { a1: null, b1: 'el', a2: null, b2: 'el' }],
  ])('sets every cell of a choice of cells: %s', (_name, from, to, expected) => {
    const t = opened(
      grid([
        ['a1', 'b1'],
        ['a2', 'b2'],
      ]),
    );
    const cellAt = (words: string) => {
      let at = -1;
      t.doc.descendants((node, pos) => {
        if (node.type.name === 'tableCell' && node.textContent === words) at = pos;
      });
      return at;
    };
    t.editor.view.dispatch(
      t.editor.state.tr.setSelection(CellSelection.create(t.doc, cellAt(from), cellAt(to))),
    );
    expect(t.run((editor) => editor.commands.setBlockLanguage('el'))).toBe(true);
    const held = Object.fromEntries(
      blocks(t.doc)
        .filter(([kind, words]) => kind === 'paragraph' && words)
        .map(([, words, lang]) => [words, lang]),
    );
    expect(held).toEqual(expected);
  });
});

describe('what is drawn', () => {
  it('draws Greek text left on Automatic as Greek, and nothing else, in a document with no language', () => {
    const t = opened(
      p(GREEK),
      p(FRENCH),
      p('English'),
      p(POLYTONIC, { lang: 'fr' }),
      table(GREEK.slice(0, 6), 'caption'),
      // A code block cannot hold a language, and its text is not read for one.
      code(GREEK),
    );
    expect(drawn(t.editor.state)).toEqual([`${GREEK}: el`, `${GREEK.slice(0, 6)}: el`].sort());
  });

  it('draws nothing for Greek text in a Greek document, where the root already says so', () => {
    const t = opened(p(GREEK), p(FRENCH));
    t.editor.commands.setDocumentLanguage({ language: 'el', spellcheck: true });
    expect(drawn(t.editor.state)).toEqual([]);
    t.editor.commands.setDocumentLanguage({ language: 'en', spellcheck: true });
    expect(drawn(t.editor.state)).toEqual([`${GREEK}: el`]);
  });

  it('draws a writer’s choice in place of what detection found, and detection again when it is cleared', () => {
    const t = opened(p(GREEK));
    t.put(GREEK);
    t.run((editor) => editor.commands.setBlockLanguage('fr'));
    expect(drawn(t.editor.state)).toEqual([]);
    t.run((editor) => editor.commands.setBlockLanguage(null));
    expect(drawn(t.editor.state)).toEqual([`${GREEK}: el`]);
  });

  it('matches a whole marking after each change', () => {
    const t = opened(p('start'), p(GREEK), p(FRENCH), h('heading'));
    const whole = (state: EditorState) => {
      const fresh = EditorState.create({ doc: state.doc, plugins: state.plugins });
      return drawn(fresh);
    };
    const steps: [string, (tr: Transaction) => Transaction][] = [
      ['Greek typed into a Latin block', (tr) => tr.insertText('ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦ', 2)],
      [
        'Latin typed into the Greek block',
        (tr) => tr.insertText('Latin words, very many of them indeed here', 30),
      ],
      ['a block split', (tr) => tr.split(4)],
      ['two blocks joined', (tr) => tr.join(tr.doc.child(0).nodeSize)],
      ['a block deleted', (tr) => tr.delete(0, tr.doc.child(0).nodeSize)],
      [
        'the whole document replaced, as another writer’s change comes',
        (tr) => tr.replaceWith(0, tr.doc.content.size, tr.doc.content),
      ],
    ];
    for (const [name, step] of steps) {
      t.write(step);
      expect(drawn(t.editor.state), name).toEqual(whole(t.editor.state));
    }
  });

  it('reads again only the block that changed when another writer’s change replaces the whole text', () => {
    const t = opened(p(GREEK), p('English'), p(POLYTONIC));
    const { state } = t.editor;
    // As the binding applies a remote change: one replace of everything, the unchanged blocks the same nodes.
    const changed = state.schema.nodeFromJSON(p(`${GREEK} και άλλα`));
    const content = Fragment.from([state.doc.child(0), changed, state.doc.child(2)]);
    const tr = state.tr.replaceWith(0, state.doc.content.size, content);
    // Nothing drawn before: whatever is drawn after was read again.
    const next = nextLanguages(tr, { language: null, decorations: DecorationSet.empty }, null);
    const read = next.decorations.find().map((mark) => tr.doc.nodeAt(mark.from)!.textContent);
    expect(read).toEqual([`${GREEK} και άλλα`]);
  });

  it('writes the document’s language on the root, or "" where it has none, and spellcheck only where it is asked for', () => {
    const t = opened(p('one'));
    expect(rootOf(t.editor)).toMatchObject({ lang: '' });
    expect(rootOf(t.editor)).not.toHaveProperty('spellcheck');
    t.editor.commands.setDocumentLanguage({ language: 'de', spellcheck: true });
    expect(rootOf(t.editor)).toMatchObject({ lang: 'de', spellcheck: 'true' });
    t.editor.commands.setDocumentLanguage({ language: null, spellcheck: false });
    expect(rootOf(t.editor)).toMatchObject({ lang: '', spellcheck: 'false' });
    t.editor.commands.setDocumentLanguage({ language: 'xx' as never, spellcheck: null });
    expect(rootOf(t.editor)).toMatchObject({ lang: '' });
    expect(rootOf(t.editor)).not.toHaveProperty('spellcheck');
    // The document's language is not the document's content: nothing of it is in the shared state.
    expect(JSON.stringify(t.doc.toJSON())).not.toMatch(/"de"/);
  });
});

describe('with a second writer in the same paragraph', () => {
  /** Two clients of one document, their identifiers chosen so that a race is asked in both orders. */
  function two(ids: [number, number]) {
    const first = opened(p('Words of the first writer'));
    first.document.clientID = ids[0];
    const document = new Y.Doc();
    document.clientID = ids[1];
    Y.applyUpdate(document, Y.encodeStateAsUpdate(first.document));
    return [first, client(document)] as const;
  }
  const exchange = (a: Client, b: Client) => {
    for (let round = 0; round < 3; round += 1) {
      Y.applyUpdate(b.document, Y.encodeStateAsUpdate(a.document, Y.encodeStateVector(b.document)), 'peer');
      Y.applyUpdate(a.document, Y.encodeStateAsUpdate(b.document, Y.encodeStateVector(a.document)), 'peer');
    }
  };

  it.each([
    [1, 2],
    [2, 1],
  ] as [number, number][])(
    'keeps the language one writer set and the words the other typed (ids %i and %i)',
    (...ids) => {
      const [a, b] = two(ids);
      a.put('first writer', 0);
      a.run((editor) => editor.commands.setBlockLanguage('el'));
      b.write((tr) => tr.insertText(' and the second', tr.doc.child(0).nodeSize - 1));
      exchange(a, b);
      for (const each of [a, b])
        expect(blocks(each.doc)).toEqual([['paragraph', 'Words of the first writer and the second', 'el']]);
      expect(Y.encodeStateAsUpdate(a.document)).toEqual(Y.encodeStateAsUpdate(b.document));
    },
  );

  it('settles on one language where both set one at once', () => {
    const [a, b] = two([1, 2]);
    a.put('first writer', 0);
    b.put('first writer', 0);
    a.run((editor) => editor.commands.setBlockLanguage('fr'));
    b.run((editor) => editor.commands.setBlockLanguage('de'));
    exchange(a, b);
    expect(blocks(a.doc)).toEqual(blocks(b.doc));
    expect(['fr', 'de']).toContain(blocks(a.doc)[0]![2]);
  });
});

describe('the words and the reading setting', () => {
  it('are the words given for approval', () => {
    expect(LANGUAGE_TEXT).toEqual({
      name: 'Language',
      document: 'Document language',
      notSet: 'Not set',
      block: { paragraph: 'This paragraph', heading: 'This heading', tableCaption: 'This caption' },
      automatic: 'Automatic',
      spelling: 'Check spelling',
    });
    expect(automaticLabel('el', null)).toBe('Automatic (Greek)');
    expect(automaticLabel('el', 'fr')).toBe('Automatic (Greek)');
    expect(automaticLabel(null, 'fr')).toBe('Automatic (French)');
    expect(automaticLabel(null, null)).toBe('Automatic');
  });

  it('checks spelling unless this browser was told not to', () => {
    expect(READINGS.spelling.initial).toBe('on');
    expect(keptValue('spelling', null)).toBe('on');
    expect(keptValue('spelling', 'off')).toBe('off');
    expect(keptValue('spelling', 'false')).toBe('on');
  });
});
