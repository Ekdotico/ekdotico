// When the notice of the way back goes by itself (FR-ED-05; register D662; answer v4a7-notice-leaves): the place
// a jump lands on, and the watching of it, with real bindings between two writers and with a reader's text, which
// is not bound to the shared document. Reviewers' cases of #202 (a deleted heading is gone, not the next one; a
// reader's heading is held; this writer's own undo is a move) are pinned here.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey, yUndoPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  arrives,
  extensions,
  holdBinding,
  showText,
} from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { ENTRY, LIST, MARKER, entryOf } from '../../src/app/(app)/documents/[id]/footnotes.ts';
import type { Editor as EditorType } from '@tiptap/react';
import { placeGoneTo, watchLeaving } from '../../src/app/(app)/documents/[id]/place-gone-to.ts';

type Json = JSONContent;
const A = 'a'.repeat(24);
const t = (words: string): Json => ({ type: 'text', text: words });
const p = (words: string): Json => ({ type: 'paragraph', content: [t(words)] });
const h = (words: string, level: number): Json => ({
  type: 'heading',
  attrs: { level },
  content: [t(words)],
});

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
  return {
    document,
    editor,
    write(make: (tr: Transaction) => Transaction) {
      editor.view.dispatch(make(editor.state.tr));
      binding._prosemirrorChanged(editor.state.doc);
    },
  };
}
type Client = ReturnType<typeof client>;
const undoOf = (made: Client) =>
  (yUndoPluginKey.getState(made.editor.state) as { undoManager: Y.UndoManager }).undoManager;

function opened(content: Json[]): [Client, Client] {
  const first = new Y.Doc();
  const writer = client(first);
  writer.write((tr) =>
    tr.replaceWith(
      0,
      tr.doc.content.size,
      writer.editor.schema.nodeFromJSON({ type: 'doc', content }).content,
    ),
  );
  const second = new Y.Doc();
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
  const other = client(second);
  for (const each of [writer, other]) undoOf(each).clear();
  return [writer, other];
}
function exchange(...clients: Client[]) {
  for (let round = 0; round < 4; round += 1)
    for (const from of clients)
      for (const to of clients)
        if (from !== to)
          Y.applyUpdate(to.document, Y.encodeStateAsUpdate(from.document, Y.encodeStateVector(to.document)));
}
function at(doc: PMNode, name: string, words: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === name && node.textContent === words) found = pos;
  });
  if (found < 0) throw new Error(`no ${name} ${words}`);
  return found;
}
const cursorAt = (made: Client, position: number) =>
  made.write((tr) => tr.setSelection(TextSelection.create(tr.doc, position)));

/** What the page says of the focus, which `watchLeaving` reads: nothing on the notice unless a test says so. */
function page(active: unknown = null) {
  const heard = new Map<string, (event: unknown) => void>();
  vi.stubGlobal('document', {
    activeElement: active,
    body: { body: true },
    hasFocus: () => true,
    addEventListener: (type: string, handler: (event: unknown) => void) => heard.set(type, handler),
    removeEventListener: (type: string) => heard.delete(type),
  });
  return heard;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const withFootnote = (): Json[] => [
  { type: 'paragraph', content: [t('Body text here'), { type: MARKER, attrs: { id: A } }] },
  p('Second paragraph'),
  { type: LIST, content: [{ type: ENTRY, attrs: { id: A }, content: [t('Source')] }] },
];

describe('a writer after a jump to a footnote: what counts as a move or a change outside the entry', () => {
  function jumped(notice: () => HTMLElement | null = () => null, active: unknown = null) {
    const [mine, theirs] = opened(withFootnote());
    const entry = entryOf(mine.editor.state.doc, A)!;
    cursorAt(mine, entry.pos + entry.node.nodeSize - 1);
    page(active);
    const leave = vi.fn();
    const place = placeGoneTo(mine.editor, { footnote: { id: A, number: 1 } });
    const stop = watchLeaving(mine.editor, place.range, notice, leave);
    return { mine, theirs, leave, stop };
  }

  it("another writer's changes, however many, are no move; two own moves out in a row are", () => {
    const { mine, theirs, leave } = jumped();
    for (let n = 0; n < 4; n += 1) {
      theirs.write((tr) => tr.insertText('x', 1));
      exchange(mine, theirs);
    }
    expect(leave).not.toHaveBeenCalled();
    cursorAt(mine, 3);
    // Changes between the two moves do not count either: the first move is one, the other's four are none.
    for (let n = 0; n < 3; n += 1) {
      theirs.write((tr) => tr.insertText('y', 1));
      exchange(mine, theirs);
    }
    expect(leave).not.toHaveBeenCalled();
    cursorAt(mine, 9);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('a move back inside begins the count again', () => {
    const { mine, leave } = jumped();
    const entry = entryOf(mine.editor.state.doc, A)!;
    cursorAt(mine, 3);
    cursorAt(mine, entry.pos + 2);
    cursorAt(mine, 4);
    expect(leave).not.toHaveBeenCalled();
    cursorAt(mine, 5);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('moves inside the entry, and a letter typed in it, are none', () => {
    const { mine, leave } = jumped();
    const entry = entryOf(mine.editor.state.doc, A)!;
    for (const along of [2, 3, 4]) cursorAt(mine, entry.pos + along);
    mine.write((tr) => tr.insertText('typed'));
    expect(leave).not.toHaveBeenCalled();
  });

  it('a letter typed outside, or a mark put on there, counts as a move', () => {
    const { mine, leave } = jumped();
    cursorAt(mine, 3);
    expect(leave).not.toHaveBeenCalled();
    mine.write((tr) => tr.insertText('z'));
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("this writer's own undo is a move", () => {
    const { mine, leave } = jumped();
    // One own change outside: the first move.
    mine.write((tr) => tr.setSelection(TextSelection.create(tr.doc, 3)).insertText('z', 3));
    expect(leave).not.toHaveBeenCalled();
    undoOf(mine).stopCapturing();
    mine.editor.commands.undo();
    expect(mine.editor.state.doc.textContent).not.toContain('Bodz');
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('a remote insertion above shifts the place with it: moves inside the entry as it now stands are none', () => {
    const { mine, theirs, leave } = jumped();
    theirs.write((tr) => tr.insert(0, tr.doc.type.schema.nodeFromJSON(p('Above, a long new paragraph'))));
    exchange(mine, theirs);
    const entry = entryOf(mine.editor.state.doc, A)!;
    cursorAt(mine, entry.pos + 2);
    cursorAt(mine, entry.pos + 3);
    expect(leave).not.toHaveBeenCalled();
  });

  it('where the entry is gone, every own move counts as outside', () => {
    const { mine, theirs, leave } = jumped();
    const marker = at(theirs.editor.state.doc, MARKER, '');
    theirs.write((tr) => tr.delete(marker, marker + 1));
    exchange(mine, theirs);
    expect(entryOf(mine.editor.state.doc, A)).toBeNull();
    cursorAt(mine, 3);
    cursorAt(mine, 4);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('is not taken away while the focus is on the notice itself', () => {
    const onNotice = { contains: () => true } as unknown as HTMLElement;
    const { mine, leave } = jumped(() => onNotice, {});
    cursorAt(mine, 3);
    cursorAt(mine, 5);
    cursorAt(mine, 7);
    expect(leave).not.toHaveBeenCalled();
  });

  it('stops watching when told', () => {
    const { mine, leave, stop } = jumped();
    stop();
    cursorAt(mine, 3);
    cursorAt(mine, 5);
    expect(leave).not.toHaveBeenCalled();
  });
});

describe('the heading landed on, held by the shared positions', () => {
  const content = (): Json[] => [
    p('Opening'),
    h('Inv', 2),
    p('Inv 1'),
    h('Sub', 3),
    p('Sub 1'),
    h('Next', 2),
    p('Next 1'),
  ];
  const heading = (made: Client, words = 'Inv') =>
    placeGoneTo(made.editor, { heading: { pos: at(made.editor.state.doc, 'heading', words), text: words } });

  it('is the section under it', () => {
    const [mine] = opened(content());
    const doc = mine.editor.state.doc;
    expect(heading(mine).range()).toEqual({
      from: at(doc, 'heading', 'Inv'),
      to: at(doc, 'heading', 'Next'),
    });
  });

  it('is still the heading after another writer inserts above it, or rewrites its words', () => {
    const [mine, theirs] = opened(content());
    const place = heading(mine);
    theirs.write((tr) => tr.insert(0, tr.doc.type.schema.nodeFromJSON(p('Above'))));
    exchange(mine, theirs);
    const doc = mine.editor.state.doc;
    expect(place.range()).toEqual({ from: at(doc, 'heading', 'Inv'), to: at(doc, 'heading', 'Next') });
    const inv = at(theirs.editor.state.doc, 'heading', 'Inv');
    theirs.write((tr) => tr.insertText(' list', inv + 4));
    exchange(mine, theirs);
    const now = mine.editor.state.doc;
    expect(place.range()).toEqual({ from: at(now, 'heading', 'Inv list'), to: at(now, 'heading', 'Next') });
  });

  it('is gone once another writer deletes the heading, though a heading then stands where it stood', () => {
    const [mine, theirs] = opened(content());
    const place = heading(mine);
    const doc = theirs.editor.state.doc;
    // The heading and its first paragraph, so that the heading "Sub" now stands where "Inv" stood.
    theirs.write((tr) => tr.delete(at(doc, 'heading', 'Inv'), at(doc, 'heading', 'Sub')));
    exchange(mine, theirs);
    expect(place.range()).toBeNull();
  });

  it('is gone once another writer deletes the heading alone, before a paragraph', () => {
    const [mine, theirs] = opened(content());
    const place = heading(mine);
    const from = at(theirs.editor.state.doc, 'heading', 'Inv');
    theirs.write((tr) => tr.delete(from, from + 5));
    exchange(mine, theirs);
    expect(place.range()).toBeNull();
  });

  it('ends at the list of footnotes where it is the last section', () => {
    const [mine] = opened([...withFootnote().slice(0, 1), h('Last', 2), p('Words'), withFootnote()[2]!]);
    const doc = mine.editor.state.doc;
    const entry = entryOf(doc, A)!;
    expect(heading(mine, 'Last').range()).toEqual({ from: at(doc, 'heading', 'Last'), to: entry.pos - 1 });
  });
});

describe("a reader's place: the reader's text is not bound to the shared document", () => {
  function reader(content: Json[]) {
    const [writer] = opened(content);
    const shared = new Y.Doc();
    Y.applyUpdate(shared, Y.encodeStateAsUpdate(writer.document));
    const editor = new Editor({
      element: null,
      editable: false,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
      extensions: extensions(shared, undefined, undefined, undefined, true),
    });
    editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
    // The text as followShared would show it: put in directly, since no socket runs here.
    const shows = (made: Json[]) => {
      const { tr } = editor.state;
      editor.view.dispatch(
        arrives(
          tr.replaceWith(
            0,
            tr.doc.content.size,
            editor.schema.nodeFromJSON({ type: 'doc', content: made }).content,
          ),
        ),
      );
    };
    shows(content);
    expect(ySyncPluginKey.getState(editor.state)).toBeUndefined();
    return { editor, shows };
  }
  const content = [p('Opening'), h('Inv', 2), p('Inv 1'), h('Next', 2), p('Next 1')];

  it('after a contents link, is the section under the heading', () => {
    const { editor } = reader(content);
    const doc = editor.state.doc;
    const place = placeGoneTo(editor, { heading: { pos: at(doc, 'heading', 'Inv'), text: 'Inv' } });
    expect(place.range()).toEqual({ from: at(doc, 'heading', 'Inv'), to: at(doc, 'heading', 'Next') });
  });

  it('follows the heading as the text above it changes, by the smallest change that followShared makes', () => {
    const { editor } = reader(content);
    const place = placeGoneTo(editor, {
      heading: { pos: at(editor.state.doc, 'heading', 'Inv'), text: 'Inv' },
    });
    editor.view.dispatch(
      arrives(editor.state.tr.insert(0, editor.schema.nodeFromJSON(p('Above, a new paragraph')))),
    );
    const doc = editor.state.doc;
    expect(place.range()).toEqual({ from: at(doc, 'heading', 'Inv'), to: at(doc, 'heading', 'Next') });
    place.stop();
  });

  it('is gone where the heading is deleted, though a heading then stands where it stood', () => {
    const { editor } = reader([p('Opening'), h('Inv', 2), p('Inv 1'), h('Sub', 3), p('Sub 1')]);
    const place = placeGoneTo(editor, {
      heading: { pos: at(editor.state.doc, 'heading', 'Inv'), text: 'Inv' },
    });
    const { doc } = editor.state;
    editor.view.dispatch(
      arrives(editor.state.tr.delete(at(doc, 'heading', 'Inv'), at(doc, 'heading', 'Sub'))),
    );
    expect(place.range()).toBeNull();
    place.stop();
  });

  describe("when followShared's one change covers the heading (`showText`, the real change)", () => {
    const follows = (editor: EditorType, made: Json[]) =>
      showText(editor.view, editor.schema.nodeFromJSON({ type: 'doc', content: made }));
    const heading = (editor: EditorType, words = 'Inv') =>
      placeGoneTo(editor, { heading: { pos: at(editor.state.doc, 'heading', words), text: words } });
    const sectionOf = (editor: EditorType, words: string, to: string) => ({
      from: at(editor.state.doc, 'heading', words),
      to: at(editor.state.doc, 'heading', to),
    });
    const before = [
      p('Opening'),
      h('Zed', 2),
      p('Zed 1'),
      h('Inv', 2),
      p('Inv 1'),
      h('Next', 2),
      p('Next 1'),
    ];

    it('typing above and below the heading within one showing keeps the place', () => {
      const { editor } = reader(before);
      const place = heading(editor);
      follows(editor, [
        p('Opening!'),
        h('Zed', 2),
        p('Zed 1'),
        h('Inv', 2),
        p('Inv 1!'),
        h('Next', 2),
        p('Next 1'),
      ]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv', 'Next'));
      place.stop();
    });

    it('a change of its level keeps the place, with the level it has now', () => {
      const { editor } = reader(before);
      const place = heading(editor);
      follows(editor, [
        p('Opening'),
        h('Zed', 2),
        p('Zed 1'),
        h('Inv', 3),
        p('Inv 1!'),
        h('Next', 2),
        p('Next 1'),
      ]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv', 'Next'));
      follows(editor, [
        p('Opening'),
        h('Zed', 2),
        p('Zed 1'),
        h('Inv', 3),
        h('Sub', 3),
        p('Inv 1!'),
        h('Next', 2),
      ]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv', 'Sub'));
      place.stop();
    });

    it("an edit in the heading before it and one in its section do not make the place that heading's", () => {
      const { editor } = reader(before);
      const place = heading(editor);
      follows(editor, [
        p('Opening'),
        h('Zed again', 2),
        p('Zed 1'),
        h('Inv', 2),
        p('Inv 1!'),
        h('Next', 2),
        p('Next 1'),
      ]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv', 'Next'));
      place.stop();
    });

    it('the whole-text fallback keeps the place too', () => {
      const { editor } = reader(before);
      const place = heading(editor);
      const next = editor.schema.nodeFromJSON({
        type: 'doc',
        content: [p('Another opening'), h('Inv', 2), p('Inv 1'), h('Next', 2)],
      });
      editor.view.dispatch(
        arrives(editor.state.tr.replaceWith(0, editor.state.doc.content.size, next.content)),
      );
      expect(place.range()).toEqual(sectionOf(editor, 'Inv', 'Next'));
      place.stop();
    });

    it('the words of the heading rewritten while the place stands are followed, and a covering change finds them', () => {
      const { editor } = reader(before);
      const place = heading(editor);
      follows(editor, [
        p('Opening'),
        h('Zed', 2),
        p('Zed 1'),
        h('Inv list', 2),
        p('Inv 1'),
        h('Next', 2),
        p('Next 1'),
      ]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv list', 'Next'));
      follows(editor, [
        p('Opening!'),
        h('Zed', 2),
        p('Zed 1'),
        h('Inv list', 2),
        p('Inv 1!'),
        h('Next', 2),
        p('Next 1'),
      ]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv list', 'Next'));
      place.stop();
    });

    it('two headings with the same words are told apart by their level', () => {
      const same = [p('Opening'), h('Inv', 2), p('Inv 1'), h('Inv', 3), p('Sub 1'), h('Next', 2)];
      const { editor } = reader(same);
      const place = heading(editor);
      follows(editor, [p('Opening!'), h('Inv', 2), p('Inv 1'), h('Inv', 3), p('Sub 1!'), h('Next', 2)]);
      expect(place.range()).toEqual(sectionOf(editor, 'Inv', 'Next'));
      place.stop();
    });

    it('is given up where the heading is deleted, and where its words are now another heading too', () => {
      const { editor } = reader(before);
      const place = heading(editor);
      // The heading, with the paragraph above, gone in one change; the section of another heading takes its place.
      follows(editor, [p('Opening'), h('Zed', 2), p('Zed 1'), h('Next', 2), p('Next 1')]);
      expect(place.range()).toBeNull();
      place.stop();

      const twice = reader(before);
      const held = heading(twice.editor);
      // The whole text shown again, with a second heading of the same words that was not there: the number of
      // headings with these words differs, so the held one is not known to be among them.
      const { tr } = twice.editor.state;
      const next = twice.editor.schema.nodeFromJSON({
        type: 'doc',
        content: [p('x'), h('Inv', 2), p('a'), h('Inv', 2)],
      });
      twice.editor.view.dispatch(arrives(tr.replaceWith(0, tr.doc.content.size, next.content)));
      expect(held.range()).toBeNull();
      held.stop();
    });
  });

  it('after a footnote, is the entry', () => {
    const { editor } = reader(withFootnote());
    const entry = entryOf(editor.state.doc, A)!;
    expect(placeGoneTo(editor, { footnote: { id: A, number: 1 } }).range()).toEqual({
      from: entry.pos,
      to: entry.pos + entry.node.nodeSize,
    });
  });

  describe('the focus leaving it', () => {
    // The page is not drawn in these tests (a text with no element has no view of its own), so the elements are
    // stand-ins: each says where in the text it is, and the text's own element holds the ones that are in it.
    class Stand {
      pos: number;
      inText: boolean;
      constructor(pos: number, inText = true) {
        this.pos = pos;
        this.inText = inText;
      }
    }
    function watched() {
      vi.stubGlobal('Element', Stand);
      const text = new Stand(0, false) as Stand & { contains(element: unknown): boolean };
      text.contains = (element) => element === text || (element instanceof Stand && element.inText);
      const editor = {
        isEditable: false,
        view: { dom: text, posAtDOM: (element: Stand) => element.pos },
      } as unknown as EditorType;
      // The section of the heading: from 10 to 20.
      const place = () => ({ from: 10, to: 20 });
      const heard = page();
      const leave = vi.fn();
      const stop = watchLeaving(editor, place, () => null, leave);
      const focus = (to: unknown) => heard.get('focusin')!({ target: to });
      return {
        editor: { view: { dom: text } },
        inside: new Stand(12),
        outside: new Stand(25),
        heard,
        leave,
        stop,
        focus,
      };
    }

    it('to an element inside the section is none; to one outside it is the leaving', () => {
      const { inside, outside, leave, focus } = watched();
      focus(inside);
      expect(leave).not.toHaveBeenCalled();
      focus(outside);
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('to anything that is not in the text at all is the leaving', () => {
      const { leave, focus } = watched();
      focus(new Stand(12, false));
      expect(leave).toHaveBeenCalledTimes(1);
    });

    // What a browser does: a press on the text from elsewhere moves the focus to the text's own element (a
    // `focusin`); a press when the focus is on that element already moves nothing, and no `focusin` comes.
    const focused = (element: unknown) => {
      (globalThis.document as unknown as { activeElement: unknown }).activeElement = element;
    };

    it('by a first press, which gives the text its own element the focus, is judged by the press', () => {
      const { editor, inside, heard, leave, focus } = watched();
      heard.get('pointerdown')!({ target: inside });
      focus(editor.view.dom);
      expect(leave).not.toHaveBeenCalled();
    });

    it('by a first press beyond the section, the same', () => {
      const { editor, outside, heard, leave, focus } = watched();
      heard.get('pointerdown')!({ target: outside });
      focus(editor.view.dom);
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('by a later press, which moves nothing and brings no focusin, is judged by the press too', () => {
      const { editor, inside, outside, heard, leave, focus } = watched();
      heard.get('pointerdown')!({ target: inside });
      focus(editor.view.dom);
      focused(editor.view.dom);
      // Inside again, and then outside: only pointerdown is heard.
      heard.get('pointerdown')!({ target: inside });
      expect(leave).not.toHaveBeenCalled();
      heard.get('pointerdown')!({ target: outside });
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('a press on the text element itself (the gap between blocks) is not judged where the focus stays on it', () => {
      const { editor, heard, leave } = watched();
      focused(editor.view.dom);
      heard.get('pointerdown')!({ target: editor.view.dom });
      expect(leave).not.toHaveBeenCalled();
    });

    it('to the text by a key, with no press, is the leaving', () => {
      const { editor, leave, focus } = watched();
      focus(editor.view.dom);
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('to nothing is the leaving, unless the window has lost it', () => {
      vi.useFakeTimers();
      const { heard, leave } = watched();
      const document = globalThis.document as unknown as { hasFocus: () => boolean };
      document.hasFocus = () => false;
      heard.get('focusout')!({ relatedTarget: null });
      vi.runAllTimers();
      expect(leave).not.toHaveBeenCalled();
      document.hasFocus = () => true;
      heard.get('focusout')!({ relatedTarget: null });
      vi.runAllTimers();
      expect(leave).toHaveBeenCalledTimes(1);
    });
  });
});
