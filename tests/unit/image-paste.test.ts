// A paste of files goes the way of the picker and of a drop (FR-ED-08, NFR-SE-18): through `take`, with the same
// limit, refusals and words, at the cursor; and a paste that holds text is the editor's own, so nothing is inserted
// twice and HTML that refers to an image at another address is inserted without it (NFR-SE-06). Security-sensitive:
// each case fails when its rule is broken.
import { Editor } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { Slice, type Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { IMAGE_TEXT, insertImageBlock, pastedFiles } from '../../src/app/(app)/documents/[id]/images.tsx';
import { IMAGE_MESSAGES } from '../../src/lib/images/answers.ts';
import { IMAGE_MOST_BYTES } from '../../src/lib/images/node.ts';

const ID = 'cabcdefghijklmnopqrstuvwx';

function clipboard(files: File[], text: Record<string, string> = {}) {
  return {
    items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
    getData: (type: string) => text[type] ?? '',
  } as unknown as DataTransfer;
}

function setup(options: { editable?: boolean; documentId?: string | null; content?: object[] } = {}) {
  const said: (string | null)[] = [];
  const announced: string[] = [];
  const editor = new Editor({
    element: null,
    editable: options.editable ?? true,
    content: { type: 'doc', content: options.content ?? [{ type: 'paragraph' }] },
    extensions: extensions(new Y.Doc(), undefined, undefined, undefined, false, null, {
      documentId: (options.documentId === undefined ? 'd' : options.documentId) as string,
      unreferencedDays: 30,
      report: (words: string | null) => said.push(words),
      announce: (words: string) => announced.push(words),
    }),
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  editor.commands.setTextSelection(1);
  // With no element the view has no document view, which the editor reads as destroyed; `take` stops there.
  Object.defineProperty(editor, 'isDestroyed', { get: () => false });
  const paste = (data: DataTransfer | null) => {
    const event = { clipboardData: data, preventDefault: vi.fn() } as unknown as ClipboardEvent;
    const handled = editor.state.plugins.some(
      (plugin) => plugin.props.handlePaste?.call(plugin, editor.view, event, null as never) === true,
    );
    return { handled, prevented: (event.preventDefault as ReturnType<typeof vi.fn>).mock.calls.length > 0 };
  };
  const ids = () => {
    const found: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') found.push(String(node.attrs.id));
    });
    return found;
  };
  return { editor, paste, ids, said, announced };
}

const png = (name = 'a.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

afterEach(() => vi.unstubAllGlobals());

describe('pastedFiles', () => {
  it('takes file items, and only where the clipboard holds no text', () => {
    const file = png();
    expect(pastedFiles(clipboard([file]))).toEqual([file]);
    expect(
      pastedFiles(
        clipboard([file], { 'text/html': '<meta charset=\'utf-8\'><img src="https://example.com/x.png">' }),
      ),
    ).toEqual([file]);
    expect(pastedFiles(clipboard([file], { 'text/plain': 'words' }))).toEqual([]);
    expect(
      pastedFiles(clipboard([file], { 'text/html': '<p>words</p><img src="https://example.com/x.png">' })),
    ).toEqual([]);
  });

  it('takes a lone picture from an office application: a style block and comments are not words', () => {
    const file = png();
    const html =
      '<html><head><style>p { margin: 0 }</style></head><body><!--[if mso]><p>x</p><![endif]--><script>1</script><img src="file:///x.png"></body></html>';
    expect(pastedFiles(clipboard([file], { 'text/html': html }))).toEqual([file]);
  });

  it('skips a string item and a file item that gives no file, and throws nothing', () => {
    const file = png();
    const data = {
      items: [
        { kind: 'string', type: 'text/plain', getAsFile: () => null },
        { kind: 'file', type: 'image/png', getAsFile: () => null },
        { kind: 'file', type: 'image/png', getAsFile: () => file },
      ],
      getData: () => '',
    } as unknown as DataTransfer;
    expect(pastedFiles(data)).toEqual([file]);
    expect(
      pastedFiles({
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => null }],
        getData: () => '',
      } as unknown as DataTransfer),
    ).toEqual([]);
  });

  it('takes nothing from a clipboard with no file item, or none at all', () => {
    expect(pastedFiles(clipboard([], { 'text/plain': 'words' }))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
  });
});

describe('a paste of a picture', () => {
  it('uploads once, with the picker’s route and type, and puts the block at the cursor with the same words', async () => {
    const fetched = vi.fn(async () => new Response(JSON.stringify({ id: ID }), { status: 201 }));
    vi.stubGlobal('fetch', fetched);
    const { paste, ids, announced } = setup();
    const result = paste(clipboard([png()]));
    expect(result).toEqual({ handled: true, prevented: true });
    await settle();
    expect(fetched).toHaveBeenCalledTimes(1);
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/documents/d/images');
    expect((init.headers as Record<string, string>)['content-type']).toBe('image/png');
    expect(ids()).toEqual([ID]);
    expect(announced).toEqual([IMAGE_TEXT.uploading, IMAGE_TEXT.added]);
  });

  it('sends the file itself as the body, with its own type, and only its image lands, none from an address', async () => {
    const fetched = vi.fn(async () => new Response(JSON.stringify({ id: ID }), { status: 201 }));
    vi.stubGlobal('fetch', fetched);
    const { paste, ids } = setup();
    const file = png();
    const html = '<meta charset="utf-8"><img src="https://example.com/pixel.png">';
    expect(paste(clipboard([file], { 'text/html': html })).handled).toBe(true);
    await settle();
    const [, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBe(file);
    expect((init.body as File).size).toBe(3);
    expect((init.headers as Record<string, string>)['content-type']).toBe(file.type);
    expect(ids()).toEqual([ID]);
  });

  it('uploads one for each file, in turn', async () => {
    const fetched = vi.fn(async () => new Response(JSON.stringify({ id: ID }), { status: 201 }));
    vi.stubGlobal('fetch', fetched);
    const { paste } = setup();
    paste(clipboard([png('a.png'), png('b.png')]));
    await settle();
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('sends a file over 20 MB nowhere and says the limit in the same words', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { paste, said, ids } = setup();
    const big = new File([], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: IMAGE_MOST_BYTES + 1 });
    paste(clipboard([big]));
    await settle();
    expect(fetched).not.toHaveBeenCalled();
    expect(said).toEqual([null, IMAGE_MESSAGES.tooLarge]);
    expect(ids()).toEqual([]);
  });

  it('refuses a file of another type, a GIF among them, with the route’s words and inserts nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ error: { message: IMAGE_MESSAGES.gif } }), { status: 415 }),
      ),
    );
    const { paste, said, ids } = setup();
    expect(paste(clipboard([new File([new Uint8Array([1])], 'a.gif', { type: 'image/gif' })])).handled).toBe(
      true,
    );
    await settle();
    expect(said).toEqual([null, IMAGE_MESSAGES.gif]);
    expect(ids()).toEqual([]);
  });

  it('says the upload failed in the usual words where the connection fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    const { paste, said } = setup();
    paste(clipboard([png()]));
    await settle();
    expect(said).toEqual([null, IMAGE_TEXT.notUploaded]);
  });
});

describe('a paste that is not for the upload', () => {
  it('leaves a paste of text to the editor and uploads nothing', () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { paste } = setup();
    expect(paste(clipboard([], { 'text/plain': 'words' }))).toEqual({ handled: false, prevented: false });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('leaves HTML with words and a picture to the editor: no double insert, no image from the address', () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { paste, ids } = setup();
    const html = '<p>words</p><img src="https://example.com/pixel.png">';
    expect(paste(clipboard([png()], { 'text/html': html }))).toEqual({ handled: false, prevented: false });
    expect(fetched).not.toHaveBeenCalled();
    expect(ids()).toEqual([]);
  });

  it('is not active where the document cannot be edited', () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { paste } = setup({ editable: false });
    expect(paste(clipboard([png()]))).toEqual({ handled: false, prevented: false });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('is not active where the page has no document', () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { paste } = setup({ documentId: null });
    expect(paste(clipboard([png()]))).toEqual({ handled: false, prevented: false });
    expect(fetched).not.toHaveBeenCalled();
  });
});

// An image asked for while the cursor is in a footnote's entry, or on a gap beside one, or dropped on either, goes in
// the text after the block that holds the entry's marker, with "Image added". An entry holds words only: on main the
// image was put after the list of footnotes; with the entries' guard alone it was refused, and the file the person
// chose was thrown away.
describe('an image asked for from a footnote', () => {
  const [A, B] = ['a'.repeat(24), 'b'.repeat(24)];
  const t = (words: string) => ({ type: 'text', text: words });
  const p = (...content: object[]) => ({ type: 'paragraph', content });
  const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
  const notes = (...ids: string[]) => ({
    type: 'footnotes',
    content: ids.map((id) => ({ type: 'footnote', attrs: { id }, content: [t(`${id.slice(0, 1)} words`)] })),
  });
  /** The blocks of the document and what they hold, one level down where a block holds blocks. */
  const shape = (doc: PMNode) =>
    doc.children
      .map((block) => {
        if (block.type.name === 'image') return 'IMAGE';
        if (block.type.name === 'footnotes')
          return `{${block.children.map((e) => e.textContent).join(', ')}}`;
        if (block.isTextblock) return block.textContent;
        const inner: string[] = [];
        block.descendants((node) => {
          if (node.type.name === 'image') inner.push('IMAGE');
          else if (node.isTextblock) inner.push(node.textContent);
          return !node.isTextblock;
        });
        return `${block.type.name}(${inner.join(', ')})`;
      })
      .join(' | ');
  const entryAt = (doc: PMNode, id: string) => {
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'footnote' && node.attrs.id === id) at = pos;
    });
    return at;
  };
  const uploaded = () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ id: ID }), { status: 201 })),
    );
  };
  const BODY = [p(t('One '), marker(A), t(' two '), marker(B), t(' three')), p(t('Line 2')), notes(A, B)];

  it('by the button, the cursor in an entry: after the block of its marker, with "Image added"', async () => {
    uploaded();
    const { editor, announced } = setup({ content: BODY });
    editor.commands.setTextSelection(entryAt(editor.state.doc, B) + 3);
    // The picker: an input that answers its click with the file chosen.
    let chosen = () => {};
    const input = {
      type: '',
      accept: '',
      multiple: false,
      files: [png()],
      addEventListener: (_: string, done: () => void) => (chosen = done),
      click: () => chosen(),
    };
    vi.stubGlobal('document', { createElement: () => input });
    expect(editor.commands.chooseImage()).toBe(true);
    await settle();
    expect(shape(editor.state.doc)).toBe('One  two  three | IMAGE | Line 2 | {a words, b words}');
    expect(announced.at(-1)).toBe(IMAGE_TEXT.added);
    // The cursor where the image's own flow puts it: after it, in the text.
    expect(editor.state.selection.$from.parent.textContent).toBe('Line 2');
  });

  it('by a paste, the cursor in an entry or on a gap beside one: after the block of its marker', async () => {
    for (const select of [
      (doc: PMNode) => TextSelection.create(doc, entryAt(doc, A) + 2),
      (doc: PMNode) => new GapCursor(doc.resolve(entryAt(doc, B))),
    ]) {
      uploaded();
      const { editor, paste, announced } = setup({ content: BODY });
      editor.view.dispatch(editor.state.tr.setSelection(select(editor.state.doc)));
      expect(paste(clipboard([png()])).handled).toBe(true);
      await settle();
      expect(shape(editor.state.doc)).toBe('One  two  three | IMAGE | Line 2 | {a words, b words}');
      expect(announced.at(-1)).toBe(IMAGE_TEXT.added);
    }
  });

  // In two parts: the files reach the upload (the footnotes' own drop took them and dropped nothing), and the place
  // of the drop puts the image after the marker's block. Between the two the upload holds the place as a position of
  // the shared document, which this editor, with no binding to a server, does not keep (images.spec.ts covers it).
  it('by a drop on an entry or on a gap beside one, wherever the cursor is: after the block of its marker', async () => {
    for (const place of [(doc: PMNode) => entryAt(doc, B) + 4, (doc: PMNode) => entryAt(doc, B)]) {
      const fetched = vi.fn(async () => new Response(JSON.stringify({ id: ID }), { status: 201 }));
      vi.stubGlobal('fetch', fetched);
      const { editor } = setup({ content: BODY });
      const at = place(editor.state.doc);
      const view = { state: editor.state, posAtCoords: () => ({ pos: at, inside: -1 }) };
      const event = { dataTransfer: { files: [png()] }, preventDefault: vi.fn(), clientX: 0, clientY: 0 };
      const taken = editor.state.plugins.find((plugin) =>
        plugin.props.handleDrop?.call(plugin, view as never, event as never, Slice.empty, false),
      );
      expect(taken).toBeDefined();
      await settle();
      expect(fetched).toHaveBeenCalledTimes(1);
      const after = setup({ content: BODY });
      expect(insertImageBlock(after.editor, ID, place(after.editor.state.doc))).toBe(true);
      expect(shape(after.editor.state.doc)).toBe('One  two  three | IMAGE | Line 2 | {a words, b words}');
    }
  });

  // The nearest place after the marker where an image may stand: in the cell, the item or the quote that holds it;
  // after the table where it is in the caption, which holds text only; and in the text, never among the footnotes,
  // where the marker's block is the last before them. An entry with no marker (the repair's to take out) puts it
  // before the list.
  it.each([
    [
      'a table cell',
      [
        {
          type: 'tableBlock',
          content: [
            {
              type: 'table',
              content: [
                { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('Cell '), marker(B))] }] },
              ],
            },
            { type: 'tableCaption' },
          ],
        },
      ],
      'tableBlock(Cell , IMAGE, , ) |  | {b words}',
    ],
    [
      'a table caption',
      [
        {
          type: 'tableBlock',
          content: [
            {
              type: 'table',
              content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('Cell'))] }] }],
            },
            { type: 'tableCaption', content: [t('Cap '), marker(B)] },
          ],
        },
      ],
      'tableBlock(Cell, Cap ) | IMAGE |  | {b words}',
    ],
    [
      'a list item',
      [{ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('Item '), marker(B))] }] }],
      'bulletList(Item , IMAGE, ) |  | {b words}',
    ],
    [
      'a quote',
      [{ type: 'blockquote', content: [p(t('Quoted '), marker(B))] }],
      'blockquote(Quoted , IMAGE, ) |  | {b words}',
    ],
    ['the last paragraph before the footnotes', [p(t('Last '), marker(B))], 'Last  | IMAGE |  | {b words}'],
    [
      'no paragraph: the entry has no marker (taken out by the repair)',
      [p(t('Text'))],
      'Text | IMAGE |  | {}',
    ],
  ])('the marker in %s', async (_, body, wanted) => {
    uploaded();
    const { editor, paste, announced } = setup({ content: [...body, notes(B)] });
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, entryAt(editor.state.doc, B) + 2)),
    );
    expect(paste(clipboard([png()])).handled).toBe(true);
    await settle();
    expect(shape(editor.state.doc)).toBe(wanted);
    expect(announced.at(-1)).toBe(IMAGE_TEXT.added);
    // The cursor stays in the text, and the list of footnotes is last.
    expect(editor.state.selection.$from.node(1).type.name).not.toBe('footnotes');
    expect(editor.state.doc.lastChild!.type.name).toBe('footnotes');
  });

  it("goes after the block of that entry's own marker, where it is not the first marker of the text", () => {
    const { editor } = setup({
      content: [p(t('One '), marker(A)), p(t('Two '), marker(B)), p(t('Three')), notes(A, B)],
    });
    expect(insertImageBlock(editor, ID, entryAt(editor.state.doc, B) + 2)).toBe(true);
    expect(shape(editor.state.doc)).toBe('One  | Two  | IMAGE | Three | {a words, b words}');
  });

  it('asked for twice from one entry, the two images stand in the order asked', () => {
    const SECOND = 'czyxwvutsrqponmlkjihgfedc';
    const { editor } = setup({ content: BODY });
    expect(insertImageBlock(editor, ID, entryAt(editor.state.doc, A) + 2)).toBe(true);
    expect(insertImageBlock(editor, SECOND, entryAt(editor.state.doc, A) + 2)).toBe(true);
    const ids: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') ids.push(String(node.attrs.id));
    });
    expect(ids).toEqual([ID, SECOND]);
    expect(shape(editor.state.doc)).toBe('One  two  three | IMAGE | IMAGE | Line 2 | {a words, b words}');
  });

  it('asked for from the text, the image goes after the block of the cursor, as before', () => {
    const { editor } = setup({ content: BODY });
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 3);
    expect(editor.state.selection.$from.parent.textContent).toBe('Line 2');
    expect(insertImageBlock(editor, ID)).toBe(true);
    expect(shape(editor.state.doc)).toBe('One  two  three | Line 2 | IMAGE |  | {a words, b words}');
  });
});
