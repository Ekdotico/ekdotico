// A reader's heading, held through the change that `showText` makes (FR-ED-05; answer v4a7-notice-leaves). A reader's
// text is not bound to the shared document, and follows it by one replace from the first difference to the last,
// which can cover the heading. The heading is held by the token that opens it and the one that closes it: it is the
// heading the opening and the first letter are in now, and where both are gone with the stretch that was replaced it
// is the one heading with its words that lay in that stretch before and the one after, else gone. A heading put
// directly before it that begins with the same letters can be taken for it (the known limit of `hold`).
// The cases are those of the reviewers of #202; the fuzz is the idea of reviewer B's.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { arrives, extensions, showText } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { placeGoneTo } from '../../src/app/(app)/documents/[id]/place-gone-to.ts';

type Json = JSONContent;
const t = (words: string): Json => ({ type: 'text', text: words });
const p = (words: string): Json => ({ type: 'paragraph', content: [t(words)] });
const h = (words: string, level: number): Json => ({
  type: 'heading',
  attrs: { level },
  content: [t(words)],
});

function at(doc: PMNode, words: string, nth = 0): number {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && node.textContent === words) found.push(pos);
  });
  if (found[nth] === undefined) throw new Error(`no heading ${words} ${nth}`);
  return found[nth]!;
}

function reader(content: Json[], words: string, nth = 0) {
  const editor = new Editor({
    element: null,
    editable: false,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    extensions: extensions(new Y.Doc(), undefined, undefined, undefined, true),
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  const { tr } = editor.state;
  editor.view.dispatch(
    arrives(
      tr.replaceWith(0, tr.doc.content.size, editor.schema.nodeFromJSON({ type: 'doc', content }).content),
    ),
  );
  const place = placeGoneTo(editor, { heading: { pos: at(editor.state.doc, words, nth), text: words } });
  const shows = (made: Json[]) =>
    showText(editor.view, editor.schema.nodeFromJSON({ type: 'doc', content: made }));
  /** The heading the place is the section of: its level and words, or null where the place is gone. */
  const said = () => {
    const range = place.range();
    if (!range) return null;
    const node = editor.state.doc.nodeAt(range.from)!;
    return `${node.attrs.level} "${node.textContent}"`;
  };
  return { editor, place, shows, said };
}
const base = (): Json[] => [
  p('Opening'),
  h('Inventory', 2),
  h('Sub', 3),
  p('Sub 1'),
  h('Next', 2),
  p('Next 1'),
];
const twice = (): Json[] => [
  h('Chapter one', 1),
  h('Notes', 2),
  p('a'),
  h('Chapter two', 1),
  h('Notes', 2),
  p('b'),
];

describe('a heading whose words another heading shares is never taken for the held one', () => {
  it('the first "Notes" deleted alone: gone, and not the second', () => {
    const { shows, said } = reader(twice(), 'Notes', 0);
    shows([h('Chapter one', 1), p('a'), h('Chapter two', 1), h('Notes', 2), p('b')]);
    expect(said()).toBeNull();
  });

  it('the first "Notes" turned into a paragraph: gone, and not the second', () => {
    const { shows, said } = reader(twice(), 'Notes', 0);
    shows([h('Chapter one', 1), p('Notes'), p('a'), h('Chapter two', 1), h('Notes', 2), p('b')]);
    expect(said()).toBeNull();
  });

  it('the first "Notes" renamed, with an edit in its section in the same showing: given up, not the other', () => {
    // Its first letter is replaced, so it is not known whether it was written over or taken away.
    const { shows, said } = reader(twice(), 'Notes', 0);
    shows([
      h('Chapter one', 1),
      h('Bibliography', 2),
      p('a, more'),
      h('Chapter two', 1),
      h('Notes', 2),
      p('b'),
    ]);
    expect(said()).toBeNull();
  });

  it('the second "Notes" kept while the first is deleted in one change that covers both: given up, not the first', () => {
    const { shows, said } = reader(twice(), 'Notes', 1);
    shows([h('Chapter one', 1), p('a'), h('Chapter two', 1), h('Notes', 2), p('b, more')]);
    expect(said()).toBeNull();
  });

  it('the second "Notes" kept while the first is deleted in a change that stops short of it: still the second', () => {
    const { shows, said } = reader(twice(), 'Notes', 1);
    shows([h('Chapter one', 1), p('a'), h('Chapter two', 1), h('Notes', 2), p('b')]);
    expect(said()).toBe('2 "Notes"');
  });
});

describe('where one change covers the heading', () => {
  it('a heading deleted and one with the same words written elsewhere in the stretch is the heading moved', () => {
    const { shows, said } = reader([h('Sub', 2), p('para 1'), p('N text'), p('x')], 'Sub');
    // What a cut and paste looks like: the held heading turned into the paragraph below it, and a "Sub" put below.
    shows([p('Subpara 1'), p('N text'), h('Sub', 2), p('x')]);
    expect(said()).toBe('2 "Sub"');
  });

  it('two headings with the same words in one stretch give the place up', () => {
    const { place, shows } = reader(twice(), 'Notes', 1);
    shows([h('Chapter one!', 1), h('Notes', 2), p('a'), h('Chapter two', 1), h('Notes', 2), p('b!')]);
    expect(place.range()).toBeNull();
  });

  it('two headings with the same words before, and one after, give the place up', () => {
    const { place, shows } = reader(twice(), 'Notes', 0);
    shows([h('Chapter one!', 1), p('a!'), h('Chapter two', 1), h('Notes', 2), p('b!')]);
    expect(place.range()).toBeNull();
  });

  it('a change of more than one step that covers it gives the place up', () => {
    const { editor, place } = reader(base(), 'Inventory');
    const { tr } = editor.state;
    const next = editor.schema.nodeFromJSON({ type: 'doc', content: base() });
    tr.replaceWith(0, tr.doc.content.size, next.content).insert(0, editor.schema.nodeFromJSON(p('Above')));
    editor.view.dispatch(arrives(tr));
    expect(place.range()).toBeNull();
  });
});

describe('the words of the heading change at its edges', () => {
  it('its last letters changed: still it, with its new words', () => {
    const { shows, said } = reader(
      [p('Opening'), h('The inventory', 2), p('a'), h('Next', 2)],
      'The inventory',
    );
    shows([p('Opening'), h('The inventories', 2), p('a'), h('Next', 2)]);
    expect(said()).toBe('2 "The inventories"');
  });

  it('its trailing letter deleted: still it', () => {
    const { shows, said } = reader(
      [p('Opening'), h('The inventory', 2), p('a'), h('Next', 2)],
      'The inventory',
    );
    shows([p('Opening'), h('The inventor', 2), p('a'), h('Next', 2)]);
    expect(said()).toBe('2 "The inventor"');
  });

  it('words typed at its very end: it, with the new words', () => {
    const { shows, said } = reader(base(), 'Inventory');
    shows([p('Opening'), h('Inventory list', 2), h('Sub', 3), p('Sub 1'), h('Next', 2), p('Next 1')]);
    expect(said()).toBe('2 "Inventory list"');
  });

  it('the heading after it joined onto it: it, with the joined words', () => {
    const { shows, said } = reader(base(), 'Inventory');
    shows([p('Opening'), h('InventorySub', 2), p('Sub 1'), h('Next', 2), p('Next 1')]);
    expect(said()).toBe('2 "InventorySub"');
  });

  it('it joined onto the heading before it: gone, and not the heading it joined', () => {
    const { shows, said } = reader([h('Opening', 2), h('Inventory', 2), p('b'), h('Next', 2)], 'Inventory');
    shows([h('OpeningInventory', 2), p('b'), h('Next', 2)]);
    expect(said()).toBeNull();
  });

  it('it split in its words: the first part, as a writer keeps it', () => {
    const { shows, said } = reader(base(), 'Inventory');
    shows([p('Opening'), h('Inv', 2), h('entory', 2), h('Sub', 3), p('Sub 1'), h('Next', 2), p('Next 1')]);
    expect(said()).toBe('2 "Inv"');
  });
});

// A seeded fuzz. The writer's own text is a plain state, each edit one small step, and the heading jumped to is
// tracked through those steps (the oracle): alive while the token that opens it is not deleted. The reader is shown
// the writer's text by showText after one to four edits, and asked where its place is. It may give the place up;
// it must never name a heading that is not the one jumped to.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("fuzz: the reader's heading against an oracle", () => {
  it('never names a heading that is not the one jumped to, and keeps it in most showings', () => {
    // Every word is new, so that a heading with the held one's words is the held one by its words, and two
    // headings that look alike (which no diff can tell apart) do not stand in the fuzz. What the reader may name is
    // then: where the oracle has the heading, that one; where a change and its undoing within one showing leave a
    // heading with the words the held one had, that one.
    const tally = { right: 0, gaveUp: 0, wrong: 0 };
    const wrongs: string[] = [];
    for (let seed = 1; seed <= 150; seed += 1) {
      const r = rng(seed);
      const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)]!;
      let made = 0;
      // Each word begins with a letter of its own: a heading whose words change only after the first letter is
      // the same heading (a last letter changed), which the fuzz does not ask the reader to tell from a new one.
      const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
      const POOL = { next: () => `${LETTERS[(made += 1) % LETTERS.length]}ord${made}` };
      const content: Json[] = [];
      for (let n = 0; n < 8; n += 1)
        content.push(r() < 0.5 ? h(POOL.next(), 1 + Math.floor(r() * 3)) : p(`para ${n}`));
      if (!content.some((each) => each.type === 'heading')) content.push(h(POOL.next(), 2));
      const target = content.findIndex((each) => each.type === 'heading');
      const words = (content[target]!.content![0] as { text: string }).text;
      const { editor, place } = reader(content, words);
      let state = EditorState.create({ doc: editor.state.doc });
      let tracked: number | null = at(state.doc, words);
      let known = words;
      const log: string[] = [];
      for (let showing = 0; showing < 8 && tracked !== null; showing += 1) {
        const edits = 1 + Math.floor(r() * 4);
        for (let e = 0; e < edits; e += 1) {
          const doc = state.doc;
          const blocks: { pos: number; node: PMNode }[] = [];
          doc.forEach((node, pos) => blocks.push({ pos, node }));
          const { pos, node } = pick(blocks);
          const tr = state.tr;
          const kind = pick([
            'type',
            'delete-text',
            'delete-block',
            'level',
            'to-heading',
            'to-paragraph',
            'split',
            'join',
            'rename',
            'insert-heading',
          ]);
          try {
            if (kind === 'type')
              tr.insertText(
                pick([' x', 'more ', POOL.next()]),
                pos + 1 + Math.floor(r() * (node.content.size + 1)),
              );
            else if (kind === 'delete-text' && node.content.size > 1) {
              const from = pos + 1 + Math.floor(r() * node.content.size);
              tr.delete(from, Math.min(pos + 1 + node.content.size, from + 1 + Math.floor(r() * 4)));
            } else if (kind === 'delete-block' && blocks.length > 1) tr.delete(pos, pos + node.nodeSize);
            else if (kind === 'level' && node.type.name === 'heading')
              tr.setNodeAttribute(pos, 'level', 1 + Math.floor(r() * 3));
            else if (kind === 'to-heading' && node.type.name === 'paragraph')
              tr.setBlockType(pos + 1, pos + 1, doc.type.schema.nodes.heading!, { level: 2 });
            else if (kind === 'to-paragraph' && node.type.name === 'heading')
              tr.setBlockType(pos + 1, pos + 1, doc.type.schema.nodes.paragraph!);
            else if (kind === 'split' && node.content.size > 1)
              tr.split(pos + 1 + 1 + Math.floor(r() * (node.content.size - 1)));
            else if (kind === 'join' && pos > 0) tr.join(pos);
            else if (kind === 'rename' && node.type.name === 'heading')
              tr.insertText(POOL.next(), pos + 1, pos + 1 + node.content.size);
            else if (kind === 'insert-heading')
              tr.insert(pos, doc.type.schema.nodeFromJSON(h(POOL.next(), 2)));
          } catch {
            continue;
          }
          if (!tr.docChanged) continue;
          if (tracked !== null) {
            const opened = tr.mapping.mapResult(tracked, 1);
            const after = opened.deleted ? null : tr.doc.nodeAt(opened.pos);
            tracked = after && after.type.name === 'heading' ? opened.pos : null;
          }
          log.push(`${kind}@${pos}`);
          state = state.apply(tr.setSelection(TextSelection.create(tr.doc, 0 < tr.doc.content.size ? 1 : 0)));
        }
        const was = editor.state.doc.toString();
        showText(editor.view, state.doc);
        const range = place.range();
        if (range === null) {
          if (tracked !== null) tally.gaveUp += 1;
          break;
        }
        const named = state.doc.nodeAt(range.from)!.textContent;
        // A heading that another was joined onto the front of reads as words typed at the start of the held one,
        // which no diff can tell from it: that is the held heading with words in front of its own.
        if (range.from === tracked || named.includes(known)) {
          tally.right += 1;
          known = named;
        } else {
          tally.wrong += 1;
          if (wrongs.length < 8)
            wrongs.push(
              `seed ${seed}: ${log.join(' ')} -> reader @${range.from}, oracle ${tracked ?? 'gone'}\n  ${was}\n  ${state.doc.toString()}`,
            );
          break;
        }
      }
    }
    expect(wrongs).toEqual([]);
    expect(tally.wrong).toBe(0);
    // The fuzz must have run: most showings keep the place.
    expect(tally.right).toBeGreaterThan(tally.gaveUp);
    // A fixed seed and many showings: some seconds on a loaded machine, and nothing at fault.
  }, 90_000);
});
