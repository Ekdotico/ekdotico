// The settings box (slice A6 of the /4 adoption; register D652, D661): what it writes and through which command,
// the reading settings that are kept in the browser and never in the document, and focus on the line.
// tests/e2e/inspector.spec.ts draws the box, opens and folds it, crosses 1100px, and checks the editor stays.
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import type { DecorationSet } from '@tiptap/pm/view';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  BORDER_ACTIONS,
  TABLE_ACTIONS,
  extensions,
  runTableAction,
} from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { setImageAttributes } from '../../src/app/(app)/documents/[id]/images.tsx';
import { TABLE_GROUPS, widthKept } from '../../src/app/(app)/documents/[id]/inspector.tsx';
import {
  lineDecoration,
  lineFocusKey,
  lineFocusPlugin,
} from '../../src/app/(app)/documents/[id]/line-focus.ts';
import { READINGS, keptValue, type ReadingName } from '../../src/app/(app)/documents/[id]/readings.ts';
import { tableNow } from '../../src/app/(app)/documents/[id]/table-toolbar.tsx';

const ID = 'cabcdefghijklmnopqrstuvwx';
const p = (words = ''): JSONContent => ({
  type: 'paragraph',
  ...(words ? { content: [{ type: 'text', text: words }] } : {}),
});
const cell = (words: string): JSONContent => ({ type: 'tableCell', content: [p(words)] });
const table = (): JSONContent => ({
  type: 'tableBlock',
  content: [
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('a1'), cell('b1')] },
        { type: 'tableRow', content: [cell('a2'), cell('b2')] },
      ],
    },
    { type: 'tableCaption', content: [{ type: 'text', text: 'Results' }] },
  ],
});
const image = (attrs: Record<string, unknown> = {}): JSONContent => ({
  type: 'image',
  attrs: { id: ID, ...attrs },
});

function made(...content: JSONContent[]) {
  const editor = new Editor({
    element: null,
    content: { type: 'doc', content },
    extensions: extensions(new Y.Doc(), undefined, undefined, undefined, false, null, {
      documentId: 'd',
      unreferencedDays: 30,
      report: () => {},
      announce: () => {},
    }),
  });
  let written = 0;
  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) written += 1;
  });
  return {
    editor,
    get written() {
      return written;
    },
    put(words: string) {
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === words) at = pos;
      });
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
    },
    imageAt(): number {
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') at = pos;
      });
      return at;
    },
  };
}

describe('the table settings', () => {
  it('hold the thirteen items of the Table menu, once each, in its order', () => {
    const keys = TABLE_GROUPS.flatMap((group) => [...group.keys]);
    expect(keys).toEqual([...TABLE_ACTIONS.map(([key]) => key), ...BORDER_ACTIONS.map(([key]) => key)]);
    expect(new Set(keys).size).toBe(13);
  });

  it('read what the table toolbar reads, and nothing where the cursor is in no table', () => {
    const t = made(p('before'), table(), p('after'));
    t.put('before');
    expect(tableNow(t.editor)).toBeNull();
    t.put('b2');
    const now = tableNow(t.editor)!;
    expect(now.caption).toBe('Results');
    expect(now.headerRow).toBe(false);
    expect(now.frame).toBe('both');
    expect(now.allowed).toHaveLength(TABLE_ACTIONS.length);
  });

  it('read nothing where the document cannot be edited: a person who may only read has no table settings', () => {
    const t = made(p('before'), table());
    t.put('b2');
    t.editor.setEditable(false);
    expect(tableNow(t.editor)).toBeNull();
  });

  it('write by the commands of the toolbar: one transaction an action', () => {
    const t = made(p('before'), table());
    t.put('b2');
    runTableAction(t.editor, 'addRowAfter');
    expect(t.written).toBe(1);
    runTableAction(t.editor, 'all');
    expect(t.written).toBe(2);
    t.editor.commands.setTableLines({ frame: 'top', lineStyle: 'dashed' });
    expect(t.written).toBe(3);
    let rows = 0;
    t.editor.state.doc.descendants((node) => {
      if (node.type.name === 'tableRow') rows += 1;
    });
    expect(rows).toBe(3);
  });
});

describe('the image settings', () => {
  it('write the alt text, the caption and the width of the chosen image, in one step each', () => {
    const t = made(p('before'), image({ alt: 'old', width: 100 }));
    const at = t.imageAt();
    expect(setImageAttributes(t.editor, at, { alt: 'A harbour at dusk' })).toBe(true);
    expect(setImageAttributes(t.editor, at, { caption: 'The harbour' })).toBe(true);
    expect(setImageAttributes(t.editor, at, { width: 50 })).toBe(true);
    expect(t.written).toBe(3);
    const node = t.editor.state.doc.nodeAt(at)!;
    expect(node.attrs).toMatchObject({ id: ID, alt: 'A harbour at dusk', caption: 'The harbour', width: 50 });
  });

  it('write nothing where there is no image at the place', () => {
    const t = made(p('before'), image());
    expect(setImageAttributes(t.editor, 0, { alt: 'x' })).toBe(false);
    expect(t.written).toBe(0);
  });

  it('write nothing where the document cannot be edited: a person who may only read changes no image', () => {
    const t = made(p('before'), image({ alt: 'old' }));
    t.editor.setEditable(false);
    expect(setImageAttributes(t.editor, t.imageAt(), { alt: 'new' })).toBe(false);
    expect(t.written).toBe(0);
    expect(t.editor.state.doc.nodeAt(t.imageAt())!.attrs.alt).toBe('old');
  });

  it('keep the attribute list as it was: the box adds no attribute to the document', () => {
    const t = made(p('before'), image({ alt: 'a', caption: 'c', width: 75 }));
    const before = Object.keys(t.editor.state.doc.nodeAt(t.imageAt())!.attrs).sort();
    setImageAttributes(t.editor, t.imageAt(), { alt: 'b', caption: 'd', width: 25 });
    expect(Object.keys(t.editor.state.doc.nodeAt(t.imageAt())!.attrs).sort()).toEqual(before);
  });
});

describe('the reading settings', () => {
  const root = () => {
    const style = new Map<string, string>();
    const attributes = new Set<string>();
    return {
      style: {
        setProperty: (name: string, value: string) => void style.set(name, value),
        removeProperty: (name: string) => void style.delete(name),
      },
      setAttribute: (name: string) => void attributes.add(name),
      removeAttribute: (name: string) => void attributes.delete(name),
      seen: { style, attributes },
    };
  };
  const on = (name: ReadingName, value: string) => {
    const page = root();
    READINGS[name].apply(page as unknown as HTMLElement, value);
    const { style, attributes } = page.seen;
    return {
      get: (written: string) => style.get(written),
      has: (written: string) => style.has(written) || attributes.has(written),
      size: style.size + attributes.size,
    };
  };

  it('take the value kept where it is one of the reading’s, and the reading’s own where it is not', () => {
    expect(keptValue('leading', 'loose')).toBe('loose');
    expect(keptValue('leading', 'huge')).toBe('normal');
    expect(keptValue('size', null)).toBe('normal');
    expect(keptValue('notes', 'hidden')).toBe('hidden');
    expect(keptValue('focus', null)).toBe('on');
    expect(keptValue('focus', 'off')).toBe('off');
  });

  it('write the design package’s own two properties and the margin view’s attribute, and nothing else', () => {
    expect(on('leading', 'tight').get('--ekd-leading-scale')).toBe('0.871');
    expect(on('leading', 'loose').get('--ekd-leading-scale')).toBe('1.194');
    expect(on('leading', 'normal').has('--ekd-leading-scale')).toBe(false);
    expect(on('size', 'small').get('--ekd-text-scale')).toBe('0.9');
    expect(on('size', 'large').get('--ekd-text-scale')).toBe('1.15');
    expect(on('size', 'normal').has('--ekd-text-scale')).toBe(false);
    expect(on('notes', 'hidden').has('data-notes-hidden')).toBe(true);
    expect(on('notes', 'shown').has('data-notes-hidden')).toBe(false);
    // Taken off the page with an empty value.
    expect(on('notes', '').has('data-notes-hidden')).toBe(false);
    // The switch is read by the editor, not written to the page.
    expect(on('focus', 'off').size).toBe(0);
  });

  it('are the reader’s own: the document is not given them', () => {
    const t = made(p('words'));
    const before = JSON.stringify(t.editor.getJSON());
    on('leading', 'loose');
    on('size', 'large');
    expect(JSON.stringify(t.editor.getJSON())).toBe(before);
    expect(t.written).toBe(0);
  });
});

describe('the width of the box', () => {
  it('is kept where it is between the least and the most, and not otherwise', () => {
    expect(widthKept('20')).toBe(20);
    expect(widthKept('12')).toBe(12);
    expect(widthKept('28')).toBe(28);
    expect(widthKept('11.9')).toBeNull();
    expect(widthKept('29')).toBeNull();
    expect(widthKept('wide')).toBeNull();
    expect(widthKept(null)).toBeNull();
  });
});

describe('focus on the line', () => {
  function state() {
    const t = made(p('first'), p('second'), table());
    const plugin = lineFocusPlugin();
    const base = EditorState.create({ doc: t.editor.state.doc, plugins: [plugin] });
    return { t, plugin, base };
  }

  it('is off at first, on after typing, and puts a mark on the block at the cursor alone', () => {
    const { t, plugin, base } = state();
    expect(lineFocusKey.getState(base)).toBe(false);
    const withCursor = base.apply(
      base.tr.setSelection(TextSelection.create(base.doc, t.editor.state.doc.child(0).nodeSize + 2)),
    );
    const on = withCursor.apply(withCursor.tr.setMeta(lineFocusKey, true));
    expect(lineFocusKey.getState(on)).toBe(true);
    expect((plugin.props.attributes as (state: EditorState) => Record<string, string>)(on)).toEqual({
      'data-line-focus': '',
    });
    const marked = lineDecoration(on).find();
    expect(marked).toHaveLength(1);
    // The second paragraph, and no other.
    expect(on.doc.nodeAt(marked[0]!.from)!.textContent).toBe('second');
  });

  it('is off again at a selection, and by the one way back', () => {
    const { base } = state();
    const typing = base.apply(
      base.tr.setSelection(TextSelection.create(base.doc, 2)).setMeta(lineFocusKey, true),
    );
    expect(lineFocusKey.getState(typing)).toBe(true);
    const selected = typing.apply(typing.tr.setSelection(TextSelection.create(typing.doc, 1, 4)));
    expect(lineFocusKey.getState(selected)).toBe(false);
    // Asked for by a timer set before the selection was made, it does not come back on.
    const late = selected.apply(selected.tr.setMeta(lineFocusKey, true));
    expect(lineFocusKey.getState(late)).toBe(false);
    const back = typing.apply(typing.tr.setMeta(lineFocusKey, false));
    expect(lineFocusKey.getState(back)).toBe(false);
  });

  it('marks nothing and changes no attribute while it is off, and writes nothing to the document', () => {
    const { plugin, base } = state();
    expect((plugin.props.attributes as (state: EditorState) => Record<string, string>)(base)).toEqual({});
    expect((plugin.props.decorations as (state: EditorState) => DecorationSet)(base).find()).toHaveLength(0);
    const typing = base.apply(base.tr.setMeta(lineFocusKey, true));
    expect(typing.doc.eq(base.doc)).toBe(true);
  });
});

describe('under 1100px (the Open Questions answer of 22 December 2026, row v4a6-readings-narrow)', () => {
  const source = readFileSync('src/app/(app)/documents/[id]/inspector.tsx', 'utf8');
  const page = readFileSync('src/app/(app)/documents/[id]/page.tsx', 'utf8');

  it('has one implementation of the sections, used by the box and by the dialog', () => {
    // The three panels are composed in one place; the box and the dialog each hold that component and no panel.
    expect(source.match(/<TableSettings\b/g)).toHaveLength(1);
    expect(source.match(/<ImageSettings\b/g)).toHaveLength(1);
    expect(source.match(/<DocumentSettings\b/g)).toHaveLength(1);
    expect(source.match(/<Sections\b/g)).toHaveLength(2);
  });

  it('has the page make the place for the button, last in the row under the title', () => {
    expect(page.indexOf('id={INSPECTOR_SLOT}')).toBeGreaterThan(page.indexOf('id={FIND_SLOT}'));
    expect(page.indexOf('id={INSPECTOR_SLOT}')).toBeLessThan(page.indexOf('id={STATUS_LINE}'));
  });
});
