// The preview of the block of the marked row in the slash list (/4's block preview) is a view of the person
// choosing and of no one else: a decoration, never a step. Two writers on two shared documents show that opening
// the list, moving through it and closing it write nothing that the other receives, and that the other
// writer's own changes leave the list at the cursor, or close it where the cursor's block is gone.
//
// The editors here have no page (the library gives an editor with no element a stand-in for its view, in which
// the collaboration binding does not run). So the two things the binding does are done by hand, as the
// binding does them (`@tiptap/y-tiptap` 3.0.9): a change of this writer is written to the shared document
// (`write`, `updateYFragment`), and a change that arrives makes the whole text again from the shared document,
// puts the cursor back, and marks its transaction (`arrive`, as `ProsemirrorBinding._typeChanged`). The real
// binding, with a server between two browsers, is run in tests/e2e/insert-button.spec.ts.
import { Editor, type JSONContent } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { DecorationSet } from '@tiptap/pm/view';
import { updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  AS_DRAWN,
  chooseSlashCommand,
  closeSlashPalette,
  openSlashPalette,
  PREVIEW_PARTS,
  slashPalette,
  slashPreview,
} from '../../src/app/(app)/documents/[id]/slash-palette.tsx';
import { FRAGMENT_NAME } from '../../src/lib/collab/protocol.ts';
import { SLASH_COMMANDS } from '../../src/lib/editor/slash-commands.ts';

const paragraph = (text?: string): JSONContent => ({
  type: 'paragraph',
  ...(text ? { content: [{ type: 'text', text }] } : {}),
});

/** A writer: an editor with its plugins, and the shared document it writes to and reads from. */
function writer(ydoc: Y.Doc, content: JSONContent[]) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content },
    extensions: extensions(ydoc),
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  return { editor, ydoc };
}
type Writer = ReturnType<typeof writer>;

/** The change of a writer, written to the shared document, as the binding writes it. */
function write({ editor, ydoc }: Writer) {
  ydoc.transact(
    () =>
      updateYFragment(ydoc, ydoc.getXmlFragment(FRAGMENT_NAME), editor.state.doc, {
        mapping: new Map(),
        isOMark: new Map(),
      }),
    'binding',
  );
}

/**
 * The other writer takes one particular block away: the shared document's element at `index` is deleted (as
 * the binding deletes the one the writer removed; `write` leaves the choice among blocks that are alike to its
 * own comparison, which would take the last of three empty paragraphs whichever was removed).
 */
function dropBlock({ ydoc }: Writer, index: number) {
  ydoc.transact(() => ydoc.getXmlFragment(FRAGMENT_NAME).delete(index, 1), 'binding');
}

/**
 * A change that arrives from the shared document, as the binding applies it: the whole text made again, in one
 * step, the cursor put back (here: where the test says), and the binding's mark on the transaction.
 */
function arrive({ editor, ydoc }: Writer, cursor: number) {
  const next = yXmlFragmentToProseMirrorRootNode(ydoc.getXmlFragment(FRAGMENT_NAME), editor.schema);
  const tr = editor.state.tr.replace(0, editor.state.doc.content.size, new Slice(next.content, 0, 0));
  tr.setSelection(TextSelection.create(tr.doc, Math.min(cursor, tr.doc.content.size)));
  editor.view.dispatch(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: false }));
}

/** Two writers on two shared documents that exchange every update, as the server does between them. */
function pair(content: JSONContent[]) {
  const ada = writer(new Y.Doc(), content);
  write(ada);
  const second = new Y.Doc();
  Y.applyUpdate(second, Y.encodeStateAsUpdate(ada.ydoc), 'server');
  const cy = writer(second, [paragraph()]);
  arrive(cy, 1);
  expect(cy.editor.state.doc.toJSON()).toEqual(ada.editor.state.doc.toJSON());
  // From here every update of one reaches the other, and the test counts them.
  const sent: Uint8Array[] = [];
  ada.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'binding') {
      sent.push(update);
      Y.applyUpdate(cy.ydoc, update, 'server');
    }
  });
  cy.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'binding') Y.applyUpdate(ada.ydoc, update, 'server');
  });
  return { ada, cy, sent };
}

/** A key pressed in the text, as ProseMirror hands it to the untyped list. */
const key = (editor: Editor, name: string) => {
  const plugin = editor.state.plugins.find((each) =>
    (each as unknown as { key: string }).key.startsWith('slashPaletteUntyped$'),
  )!;
  return plugin.props.handleKeyDown!.call(plugin, editor.view, { key: name } as unknown as KeyboardEvent);
};

const recording = (editor: Editor) => {
  const seen: Transaction[] = [];
  editor.on('transaction', ({ transaction }) => seen.push(transaction));
  return seen;
};

afterEach(() => vi.unstubAllGlobals());

describe('the preview is drawn in the view of the person choosing only', () => {
  it('is one widget after the cursor’s block, and none while the list is closed', () => {
    const { ada } = pair([paragraph('One'), paragraph('Two')]);
    ada.editor.commands.setTextSelection(4);
    expect(slashPreview(ada.editor.state)).toBe(DecorationSet.empty);
    openSlashPalette(ada.editor);
    const found = slashPreview(ada.editor.state).find();
    expect(found).toHaveLength(1);
    // After the first paragraph, which holds text and is not replaced.
    expect(found[0]!.from).toBe(5);
    closeSlashPalette(ada.editor);
    expect(slashPreview(ada.editor.state)).toBe(DecorationSet.empty);
  });

  it('dims the empty block the command is all of, and follows the marked row', () => {
    const { ada } = pair([paragraph()]);
    ada.editor.commands.setTextSelection(1);
    openSlashPalette(ada.editor);
    // The widget, and the empty block that steps back.
    expect(slashPreview(ada.editor.state).find()).toHaveLength(2);
    key(ada.editor, 'ArrowDown');
    expect(slashPalette(ada.editor.state).activeId).toBe('h1');
    expect(slashPreview(ada.editor.state).find()).toHaveLength(2);
  });

  it('shows nothing where no row matches, and nothing where the person asks for less movement', () => {
    const { ada } = pair([paragraph()]);
    ada.editor.commands.setTextSelection(1);
    openSlashPalette(ada.editor);
    key(ada.editor, 'z');
    expect(slashPalette(ada.editor.state).options).toEqual([]);
    expect(slashPreview(ada.editor.state)).toBe(DecorationSet.empty);
    key(ada.editor, 'Backspace');
    expect(slashPreview(ada.editor.state).find().length).toBeGreaterThan(0);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: /reduce/.test(query) }));
    expect(slashPreview(ada.editor.state)).toBe(DecorationSet.empty);
  });

  it('has a skeleton for every row: parts of its own, or the block as the document draws it', () => {
    // The element itself is drawn in a browser (tests/e2e/insert-button.spec.ts); here, that no row is left out.
    for (const { name } of SLASH_COMMANDS) {
      expect(name in PREVIEW_PARTS || name in AS_DRAWN, name).toBe(true);
    }
  });

  it('is shown for a typed slash too, where the list is the same', () => {
    const { ada } = pair([paragraph('One')]);
    ada.editor.commands.setTextSelection(4);
    ada.editor.view.dispatch(ada.editor.state.tr.insertText(' '));
    ada.editor.view.dispatch(ada.editor.state.tr.insertText('/'));
    expect(slashPalette(ada.editor.state).open).toBe(true);
    expect(slashPreview(ada.editor.state).find()).toHaveLength(1);
  });
});

describe('moving through the list is no step, for the other writer or the history', () => {
  it('opens, moves through every row, filters, and closes with no step, and the other writer’s document and selection stand', () => {
    const { ada, cy, sent } = pair([paragraph('One'), paragraph('Two')]);
    ada.editor.commands.setTextSelection(4);
    cy.editor.commands.setTextSelection(9);
    const adaSeen = recording(ada.editor);
    const cySeen = recording(cy.editor);
    const before = {
      adaDoc: ada.editor.state.doc.toJSON(),
      cyDoc: cy.editor.state.doc.toJSON(),
      cySelection: cy.editor.state.selection.toJSON(),
      adaShared: Y.encodeStateVector(ada.ydoc),
      cyShared: Y.encodeStateVector(cy.ydoc),
    };

    expect(openSlashPalette(ada.editor)).toBe(true);
    for (let row = 0; row < SLASH_COMMANDS.length; row++) key(ada.editor, 'ArrowDown');
    for (let row = 0; row < SLASH_COMMANDS.length; row++) key(ada.editor, 'ArrowUp');
    key(ada.editor, 'h');
    key(ada.editor, 'Backspace');
    key(ada.editor, 'Escape');
    // Every change of the editor that the binding would write.
    write(ada);

    expect(adaSeen.flatMap((each) => each.steps)).toEqual([]);
    expect(adaSeen.some((each) => each.docChanged)).toBe(false);
    expect(sent).toEqual([]);
    expect(cySeen).toEqual([]);
    expect(ada.editor.state.doc.toJSON()).toEqual(before.adaDoc);
    expect(cy.editor.state.doc.toJSON()).toEqual(before.cyDoc);
    expect(cy.editor.state.selection.toJSON()).toEqual(before.cySelection);
    expect(Y.encodeStateVector(ada.ydoc)).toEqual(before.adaShared);
    expect(Y.encodeStateVector(cy.ydoc)).toEqual(before.cyShared);
  });

  it('a choice, by contrast, is one change that the other writer receives, and nothing of the preview comes with it', () => {
    const { ada, cy, sent } = pair([paragraph('One')]);
    ada.editor.commands.setTextSelection(4);
    openSlashPalette(ada.editor);
    key(ada.editor, 'ArrowDown');
    key(ada.editor, 'ArrowDown');
    expect(slashPalette(ada.editor.state).activeId).toBe('h2');
    chooseSlashCommand(ada.editor, 'h2');
    write(ada);
    expect(sent).toHaveLength(1);
    expect(slashPreview(ada.editor.state)).toBe(DecorationSet.empty);
    arrive(cy, 1);
    expect(cy.editor.state.doc.toJSON()).toEqual(ada.editor.state.doc.toJSON());
    expect(cy.editor.getJSON().content?.map(({ type }) => type)).toEqual([
      'paragraph',
      'heading',
      'paragraph',
    ]);
  });

  it('the undo history holds nothing of the list: the opening and the moves are no change to undo', () => {
    const { ada } = pair([paragraph('One')]);
    ada.editor.commands.setTextSelection(4);
    const seen = recording(ada.editor);
    openSlashPalette(ada.editor);
    key(ada.editor, 'ArrowDown');
    key(ada.editor, 'Escape');
    // The binding's undo manager records the steps of the editor's own transactions that change the text:
    // there are none, and none has the mark that asks for a step of history to be kept or dropped.
    expect(seen.filter((each) => each.docChanged || each.getMeta('addToHistory') !== undefined)).toEqual([]);
  });
});

describe('the list stays with the cursor while another writer changes the document', () => {
  it('stays open, and follows the cursor, when the other writer types before it in the same paragraph', () => {
    const { ada, cy } = pair([paragraph('One')]);
    ada.editor.commands.setTextSelection(4);
    openSlashPalette(ada.editor);
    key(ada.editor, 'ArrowDown');
    cy.editor.view.dispatch(cy.editor.state.tr.insertText('Zero ', 1));
    write(cy);
    // The binding puts the cursor back after the five letters that went in before it.
    arrive(ada, 9);
    expect(ada.editor.state.doc.textContent).toBe('Zero One');
    const shown = slashPalette(ada.editor.state);
    expect(shown.open).toBe(true);
    expect(shown.range).toEqual({ from: 9, to: 9 });
    expect(shown.activeId).toBe('h1');
    // The preview stands after the paragraph the cursor is in.
    expect(
      slashPreview(ada.editor.state)
        .find()
        .map(({ from }) => from),
    ).toEqual([10]);
  });

  it('closes where the other writer takes the cursor’s block away', () => {
    const { ada, cy } = pair([paragraph('One'), paragraph('Two')]);
    ada.editor.commands.setTextSelection(10);
    openSlashPalette(ada.editor);
    expect(slashPalette(ada.editor.state).open).toBe(true);
    cy.editor.view.dispatch(cy.editor.state.tr.delete(5, cy.editor.state.doc.content.size));
    write(cy);
    // The cursor, put back where its block was, is at the end of the text that is left: in another block.
    arrive(ada, 99);
    expect(ada.editor.state.doc.textContent).toBe('One');
    expect(slashPalette(ada.editor.state).open).toBe(false);
  });

  it('closes where the other writer types into the empty block it was opened in', () => {
    const { ada, cy } = pair([paragraph()]);
    ada.editor.commands.setTextSelection(1);
    openSlashPalette(ada.editor);
    cy.editor.view.dispatch(cy.editor.state.tr.insertText('Hello', 1));
    write(cy);
    arrive(ada, 1);
    expect(ada.editor.state.doc.textContent).toBe('Hello');
    expect(slashPalette(ada.editor.state).open).toBe(false);
  });

  it('closes where the other writer takes away the empty block it was opened in, and the cursor lands in another empty one', () => {
    // Empty blocks are not told apart by their words, only by the shared document's own elements.
    const { ada, cy } = pair([paragraph('One'), paragraph(), paragraph()]);
    // The second paragraph: 'One' fills 0 to 5, the second begins at 5, so its inside is 6.
    ada.editor.commands.setTextSelection(6);
    openSlashPalette(ada.editor);
    expect(slashPalette(ada.editor.state).open).toBe(true);
    dropBlock(cy, 1);
    // The binding puts the cursor back at 6, which is now inside the third paragraph, also empty.
    arrive(ada, 6);
    expect(ada.editor.getJSON().content?.map(({ type }) => type)).toEqual(['paragraph', 'paragraph']);
    expect(ada.editor.state.selection.$to.parent.content.size).toBe(0);
    expect(slashPalette(ada.editor.state).open).toBe(false);
  });

  it('stays open where the other writer takes away another empty block and the cursor stays in its own', () => {
    const { ada, cy } = pair([paragraph('One'), paragraph(), paragraph()]);
    ada.editor.commands.setTextSelection(8);
    openSlashPalette(ada.editor);
    dropBlock(cy, 1);
    // Ada's own paragraph is now the second, and the binding puts the cursor in it.
    arrive(ada, 6);
    expect(slashPalette(ada.editor.state).open).toBe(true);
  });

  it('an undo closes it', () => {
    const { ada } = pair([paragraph('One')]);
    ada.editor.commands.setTextSelection(4);
    openSlashPalette(ada.editor);
    const tr = ada.editor.state.tr.setSelection(TextSelection.create(ada.editor.state.doc, 4));
    ada.editor.view.dispatch(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: true }));
    expect(slashPalette(ada.editor.state).open).toBe(false);
  });
});
