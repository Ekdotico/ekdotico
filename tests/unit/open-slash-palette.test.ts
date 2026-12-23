// The Insert control's way to the palette (ui-dc-insert): `openSlashPalette` opens the same list that a typed
// slash opens, with no slash typed. Nothing is written to the document to open it, to filter it, or to close it
// (FR-ED-10); a choice puts the block exactly where a typed command's choice does.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  chooseSlashCommand,
  closeSlashPalette,
  openSlashPalette,
  slashPalette,
} from '../../src/app/(app)/documents/[id]/slash-palette.tsx';
import { SLASH_COMMANDS } from '../../src/lib/editor/slash-commands.ts';

const paragraph = (text?: string): JSONContent => ({
  type: 'paragraph',
  ...(text ? { content: [{ type: 'text', text }] } : {}),
});

function editorOf(content: JSONContent[], cursor: number) {
  const made = new Editor({
    element: null,
    content: { type: 'doc', content },
    extensions: extensions(new Y.Doc()),
  });
  made.view.updateState(made.state.reconfigure({ plugins: made.extensionManager.plugins }));
  made.commands.setTextSelection(cursor);
  return made;
}

/** A key pressed in the text, as ProseMirror hands it to the untyped list. True where the list took it. */
function press(editor: Editor, key: string, more: object = {}): boolean {
  const plugin = editor.state.plugins.find((each) =>
    (each as unknown as { key: string }).key.startsWith('slashPaletteUntyped$'),
  )!;
  return (
    plugin.props.handleKeyDown!.call(plugin, editor.view, { key, ...more } as unknown as KeyboardEvent) ===
    true
  );
}

/** The transactions the editor's view applies from now on, to say what a thing did to the document. */
function recording(editor: Editor) {
  const seen: Transaction[] = [];
  editor.on('transaction', ({ transaction }) => seen.push(transaction));
  return seen;
}

const listed = (editor: Editor) => slashPalette(editor.state).options.map(({ id }) => id);
const ALL = SLASH_COMMANDS.map(({ name }) => name);

describe('opening the palette from the Insert control (FR-ED-10)', () => {
  it('opens it in an empty block, with every command, and writes nothing', () => {
    const editor = editorOf([paragraph()], 1);
    const seen = recording(editor);
    expect(openSlashPalette(editor)).toBe(true);
    expect(editor.state.doc.textContent).toBe('');
    expect(listed(editor)).toEqual(ALL);
    expect(seen.flatMap((each) => each.steps)).toEqual([]);
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });

  it('opens it after a word, a space, and a tab, and adds neither a slash nor a space', () => {
    for (const [text, cursor] of [
      ['word', 5],
      ['word ', 6],
      ['word\t', 6],
    ] as const) {
      const editor = editorOf([paragraph(text)], cursor);
      expect(openSlashPalette(editor), text).toBe(true);
      expect(editor.state.doc.textContent).toBe(text);
      expect(listed(editor)).not.toEqual([]);
    }
  });

  it('opens nowhere a typed slash would not: the start of a block that holds text, and code', () => {
    const word = editorOf([paragraph('word')], 1);
    expect(openSlashPalette(word)).toBe(false);
    expect(slashPalette(word.state).open).toBe(false);
    const code = editorOf([{ type: 'codeBlock', content: [{ type: 'text', text: 'let a' }] }], 6);
    expect(openSlashPalette(code)).toBe(false);
    expect(slashPalette(code.state).open).toBe(false);
    expect(code.state.doc.textContent).toBe('let a');
  });

  it('lists what a typed slash lists in a list item', () => {
    const editor = editorOf(
      [
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [paragraph()] }],
        },
      ],
      3,
    );
    expect(openSlashPalette(editor)).toBe(true);
    expect(listed(editor)).toEqual(['text', 'footnote']);
  });

  it('needs no mounted view: it asks for no focus where the editor has none, and still opens', () => {
    const editor = editorOf([paragraph()], 1);
    expect(editor.isInitialized).toBe(false);
    expect(() => openSlashPalette(editor)).not.toThrow();
    expect(slashPalette(editor.state).open).toBe(true);
  });

  it('does nothing where the document cannot be edited', () => {
    const editor = editorOf([paragraph()], 1);
    editor.setEditable(false);
    expect(openSlashPalette(editor)).toBe(false);
    expect(slashPalette(editor.state).open).toBe(false);
  });
});

describe('closing it leaves nothing behind', () => {
  it('Escape closes it and the text is as it was, with no step', () => {
    const editor = editorOf([paragraph('word')], 5);
    openSlashPalette(editor);
    const seen = recording(editor);
    expect(press(editor, 'Escape')).toBe(true);
    expect(slashPalette(editor.state).open).toBe(false);
    expect(editor.state.doc.textContent).toBe('word');
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });

  it('closes on Tab, on a move of the cursor, on a change of the text, and when the editing ends', () => {
    const tab = editorOf([paragraph('word')], 5);
    openSlashPalette(tab);
    expect(press(tab, 'Tab')).toBe(false);
    expect(slashPalette(tab.state).open).toBe(false);

    const moved = editorOf([paragraph('word')], 5);
    openSlashPalette(moved);
    moved.commands.setTextSelection(2);
    expect(slashPalette(moved.state).open).toBe(false);

    const changed = editorOf([paragraph('word')], 5);
    openSlashPalette(changed);
    changed.view.dispatch(changed.state.tr.insertText('s', 5));
    expect(slashPalette(changed.state).open).toBe(false);

    const frozen = editorOf([paragraph('word')], 5);
    openSlashPalette(frozen);
    frozen.setEditable(false);
    expect(slashPalette(frozen.state).open).toBe(false);
  });

  it('closeSlashPalette closes it from outside, as a press away does, and writes nothing', () => {
    const editor = editorOf([paragraph('word')], 5);
    openSlashPalette(editor);
    const seen = recording(editor);
    closeSlashPalette(editor);
    expect(slashPalette(editor.state).open).toBe(false);
    expect(editor.state.doc.textContent).toBe('word');
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });
});

describe('typing while it is open filters the list and writes nothing', () => {
  it('a letter filters by prefix, Backspace takes it back, and with none Backspace closes the list', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    const seen = recording(editor);
    expect(press(editor, 'h')).toBe(true);
    // The names and the aliases: the divider's alias is "hr".
    expect(listed(editor)).toEqual(['h1', 'h2', 'h3', 'divider']);
    expect(slashPalette(editor.state).query).toBe('h');
    expect(press(editor, '2')).toBe(true);
    expect(listed(editor)).toEqual(['h2']);
    expect(press(editor, 'Backspace')).toBe(true);
    expect(listed(editor)).toEqual(['h1', 'h2', 'h3', 'divider']);
    expect(press(editor, 'Backspace')).toBe(true);
    expect(listed(editor)).toEqual(ALL);
    expect(press(editor, 'Backspace')).toBe(true);
    expect(slashPalette(editor.state).open).toBe(false);
    expect(editor.state.doc.textContent).toBe('');
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });

  it('a space, or a slash, ends the list and is left to be typed', () => {
    for (const key of [' ', '/']) {
      const editor = editorOf([paragraph('word')], 5);
      openSlashPalette(editor);
      expect(press(editor, 'h')).toBe(true);
      expect(press(editor, key), key).toBe(false);
      expect(slashPalette(editor.state).open).toBe(false);
    }
  });

  it('a key with Control, Command or Alt, and a key of an input method that is composing, are not the list’s', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
      expect(press(editor, 'a', more), JSON.stringify(more)).toBe(false);
    }
    expect(slashPalette(editor.state).query).toBe('');
  });

  it('the arrows move the mark and write nothing', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    const seen = recording(editor);
    expect(slashPalette(editor.state).activeId).toBe('text');
    expect(press(editor, 'ArrowDown')).toBe(true);
    expect(slashPalette(editor.state).activeId).toBe('h1');
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });
});

describe('what the caret carries for the next letter survives the list', () => {
  it('keeps bold pressed at an empty caret through opening, moving, filtering and Escape', () => {
    const editor = editorOf([paragraph()], 1);
    editor.commands.setBold();
    const carried = () => (editor.state.storedMarks ?? []).map(({ type }) => type.name);
    expect(carried()).toEqual(['bold']);
    expect(openSlashPalette(editor)).toBe(true);
    expect(carried()).toEqual(['bold']);
    press(editor, 'ArrowDown');
    press(editor, 'h');
    press(editor, 'Backspace');
    expect(carried()).toEqual(['bold']);
    press(editor, 'Escape');
    expect(slashPalette(editor.state).open).toBe(false);
    expect(carried()).toEqual(['bold']);
    // And what is typed next is bold.
    editor.view.dispatch(editor.state.tr.insertText('x', 1));
    expect(editor.getJSON().content?.[0]?.content?.[0]?.marks?.map(({ type }) => type)).toEqual(['bold']);
  });

  it('carries nothing that was not carried', () => {
    const editor = editorOf([paragraph('word')], 5);
    openSlashPalette(editor);
    expect(editor.state.storedMarks).toBeNull();
  });
});

describe('text that arrives as input, not as keys (a keyboard whose keydown is "Unidentified")', () => {
  const plugin = (editor: Editor) =>
    editor.state.plugins.find((each) =>
      (each as unknown as { key: string }).key.startsWith('slashPaletteUntyped$'),
    )!;
  const typed = (editor: Editor, text: string) =>
    plugin(editor).props.handleTextInput!.call(
      plugin(editor),
      editor.view,
      1,
      1,
      text,
      () => editor.state.tr,
    );
  const input = (editor: Editor, inputType: string, data: string | null = null, more: object = {}) => {
    let prevented = false;
    const taken = plugin(editor).props.handleDOMEvents!.beforeinput!.call(plugin(editor), editor.view, {
      inputType,
      data,
      cancelable: true,
      isComposing: false,
      preventDefault: () => (prevented = true),
      ...more,
    } as unknown as InputEvent);
    return { taken, prevented };
  };

  it('a letter filters the list and is not written', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    const seen = recording(editor);
    expect(typed(editor, 'h')).toBe(true);
    expect(listed(editor)).toEqual(['h1', 'h2', 'h3', 'divider']);
    expect(typed(editor, 'e')).toBe(true);
    expect(slashPalette(editor.state).query).toBe('he');
    expect(editor.state.doc.textContent).toBe('');
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });

  it('a space or a slash closes the list and is left to be typed; with the list closed nothing is taken', () => {
    for (const text of [' ', '/', 'a b']) {
      const editor = editorOf([paragraph('word')], 5);
      openSlashPalette(editor);
      expect(typed(editor, text), text).toBe(false);
      expect(slashPalette(editor.state).open).toBe(false);
    }
    const closed = editorOf([paragraph('word')], 5);
    expect(typed(closed, 'h')).toBe(false);
    expect(input(closed, 'deleteContentBackward')).toEqual({ taken: false, prevented: false });
  });

  it('a delete by input takes a letter off the filter, then closes the list, and deletes no character', () => {
    const editor = editorOf([paragraph('word')], 5);
    openSlashPalette(editor);
    typed(editor, 'h');
    const seen = recording(editor);
    expect(input(editor, 'deleteContentBackward')).toEqual({ taken: true, prevented: true });
    expect(slashPalette(editor.state).query).toBe('');
    expect(slashPalette(editor.state).open).toBe(true);
    expect(input(editor, 'deleteContentBackward')).toEqual({ taken: true, prevented: true });
    expect(slashPalette(editor.state).open).toBe(false);
    expect(editor.state.doc.textContent).toBe('word');
    expect(seen.some((each) => each.docChanged)).toBe(false);
  });

  it('a letter by input is taken too, but a composition’s input, which cannot be cancelled, is the input method’s', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    expect(input(editor, 'insertText', 'h')).toEqual({ taken: true, prevented: true });
    expect(slashPalette(editor.state).query).toBe('h');
    expect(input(editor, 'insertText', 'e', { cancelable: false })).toEqual({
      taken: false,
      prevented: false,
    });
    expect(input(editor, 'deleteContentBackward', null, { isComposing: true })).toEqual({
      taken: false,
      prevented: false,
    });
    expect(slashPalette(editor.state).query).toBe('h');
  });
});

describe('choosing a row from it', () => {
  it('in an empty block replaces the block, as a typed command alone in its block does', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    chooseSlashCommand(editor, 'h1');
    expect(slashPalette(editor.state).open).toBe(false);
    expect(slashPalette(editor.state).closed).toBe('');
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 1 } });
    expect(editor.state.doc.textContent).not.toContain('/');
  });

  it('after a word puts the block after it and keeps the word whole', () => {
    const editor = editorOf([paragraph('word')], 5);
    openSlashPalette(editor);
    chooseSlashCommand(editor, 'divider');
    expect(slashPalette(editor.state).open).toBe(false);
    expect(editor.state.doc.textContent).toBe('word');
    expect(editor.getJSON().content?.map(({ type }) => type)).toEqual([
      'paragraph',
      'horizontalRule',
      'paragraph',
    ]);
  });

  it('a row that is not listed is not chosen', () => {
    const editor = editorOf([paragraph()], 1);
    openSlashPalette(editor);
    press(editor, 'h');
    chooseSlashCommand(editor, 'table');
    expect(editor.getJSON().content).toHaveLength(1);
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'paragraph' });
  });
});
