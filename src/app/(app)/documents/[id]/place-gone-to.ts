// Where a person landed after a footnote marker, its sidenote or a link of the contents was followed, and when they
// have clearly left it (register D662; /4 adoption A7, answers v4a7-way-back-words and v4a7-notice-leaves).
// The notice of the way back (./way-back.tsx) says where the person is, and after a jump by the keyboard it goes
// by itself once they have left that place. The place is held by the shared document's own positions, so that what
// others write does not move it; a reader's text, which is not bound to the shared document, holds it by mapping it
// through each change, and by finding the heading again by its words where one change covers it.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Editor } from '@tiptap/react';
import { LIST, entryOf } from './footnotes.ts';
import { absoluteOf, relativeOf } from './place-left.ts';

/** What the person landed on: a footnote, by its number as drawn, or a heading, by its own words. */
export type Landed =
  { footnote: { id: string; number: number } } | { heading: { pos: number; text: string } };

/** A stretch of the document, by the positions before its first node and after its last. */
export interface Range {
  from: number;
  to: number;
}

/** The place landed on: where it stands now, and the end of what holds it. */
export interface Place {
  /** Where the place stands now; null where it is gone (the entry deleted, the heading deleted). */
  range(): Range | null;
  stop(): void;
}

/**
 * The section a heading opens: from the heading to the next heading of its level or a higher one (a lower number),
 * or to the list of footnotes, or to the end of the document. Null where there is no heading at `pos`.
 */
export function sectionAt(doc: PMNode, pos: number): Range | null {
  const heading = doc.nodeAt(pos);
  if (heading?.type.name !== 'heading') return null;
  const level = Number(heading.attrs.level);
  const start = pos + heading.nodeSize;
  let to = doc.content.size;
  let found = false;
  doc.nodesBetween(start, doc.content.size, (node, at) => {
    if (found) return false;
    const ends =
      at >= start &&
      (node.type.name === LIST || (node.type.name === 'heading' && Number(node.attrs.level) <= level));
    if (ends) {
      to = at;
      found = true;
      return false;
    }
    return !node.isTextblock;
  });
  return { from: pos, to };
}

/**
 * A position that stays with what it was put in. Where the text is bound to the shared document it is a position
 * of that document, which another writer's changes do not move and which is gone with what held it. Where it is
 * not (a reader's), it is mapped through each change that is made to the text.
 */
function hold(editor: Editor, position: number): { at(): number | null; stop(): void } {
  const named = relativeOf(editor, position);
  if (named) return { at: () => absoluteOf(editor, named), stop: () => {} };
  // A reader's text follows the shared document by one replace from the first difference to the last
  // (`showText`), which can cover the heading, so the heading is held by both of its tokens, the one that opens it
  // and the one that closes it, each mapped through every change:
  //  1. the opening survives, and the first letter with it: the heading it now lies in is the held one (read again,
  //     its words too; this holds where its last letters change, where something is joined onto it, and where it is
  //     split, the first part stays);
  //  2. both are gone with the stretch that the change replaced: the headings with its words that lay wholly in
  //     that stretch are counted before and after. Where the number is the same, the nth after is the held one if
  //     it was the nth before and the block before it or after it is the same; where it differs, the held one is
  //     not among them. Another heading that shares the words is never taken for it;
  //  3. anything else (only the closing survives, which is a join onto what stood before it; the first letter
  //     replaced; more than one step): gone. The place is given up, which is a stated limit; another heading's
  //     section is not what is said.
  const inside = editor.state.doc.resolve(position);
  let words = inside.parent.textContent;
  let opens: number | null = words === '' ? null : inside.start();
  let closes: number | null = words === '' ? null : inside.end();
  const read = (doc: PMNode, at: number) => {
    const heading = at < 0 || at > doc.content.size ? null : doc.resolve(at);
    if (heading?.parent.type.name !== 'heading') {
      opens = closes = null;
      return;
    }
    opens = heading.start();
    closes = heading.end();
    words = heading.parent.textContent;
  };
  const mapped = ({ transaction }: { transaction: Transaction }) => {
    if (opens === null || closes === null || !transaction.docChanged) return;
    const { doc } = editor.state;
    const { mapping } = transaction;
    const opening = mapping.mapResult(opens, -1);
    const closing = mapping.mapResult(closes, 1);
    // The opening is kept, and so is the first letter after it: a change that began later than the start of the
    // words. Where the first letter is replaced it is not known whether the heading was written over or taken
    // away, and the next heading's words may have come into its place.
    // The position is the one after what was put in at the start of the words: the heading is the one that the
    // first letter is in.
    const first = mapping.mapResult(opens, 1);
    if (!opening.deleted && !first.deleted) return read(doc, first.pos);
    // Both tokens are gone with the stretch that the change replaced. Where it is not one step the stretch is not
    // known; where the first letter alone was replaced the heading was written over or taken away, and which is
    // not known either.
    if (opening.deleted && closing.deleted && transaction.steps.length === 1) {
      const [step] = mapping.maps;
      let found: number | null = null;
      step!.forEach((oldFrom, oldTo, newFrom, newTo) => {
        if (oldFrom > opens! || oldTo < closes!) return;
        // The headings with these words that lie wholly in the stretch, before and after: where the number is the
        // same and the held one was the nth, the nth after is it. Where another heading shares the words, a number
        // that differs says that the held one is not among them.
        const sameIn = (of: PMNode, from: number, to: number) => {
          const at: number[] = [];
          of.nodesBetween(from, to, (node, pos) => {
            if (node.type.name !== 'heading') return !node.isTextblock;
            if (pos >= from && pos + node.nodeSize <= to && node.textContent === words) at.push(pos);
            return false;
          });
          return at;
        };
        const before = sameIn(transaction.before, oldFrom, oldTo);
        const after = sameIn(doc, newFrom, newTo);
        const nth = before.indexOf(opens! - 1);
        if (nth < 0 || before.length !== after.length) return;
        // And the block before it, or the block after it, is the same: a heading that is written again somewhere
        // else, with the same words, is not the held one that stood here.
        const around = (of: PMNode, pos: number) => {
          const $pos = of.resolve(pos);
          return [$pos.parent.maybeChild($pos.index() - 1), $pos.parent.maybeChild($pos.index() + 1)];
        };
        const [was0, was1] = around(transaction.before, opens! - 1);
        const [now0, now1] = around(doc, after[nth]!);
        const same = (a: PMNode | null | undefined, b: PMNode | null | undefined) =>
          a != null && b != null && a.eq(b);
        if (same(was0, now0) || same(was1, now1)) found = after[nth]! + 1;
      });
      if (found !== null) return read(doc, found);
    }
    opens = closes = null;
  };
  editor.on('transaction', mapped);
  return { at: () => opens, stop: () => void editor.off('transaction', mapped) };
}

/**
 * The place landed on. A footnote's is its entry, found again by its identifier. A heading's is the section it
 * opens, and the heading is held by the end of its own words: that stays inside it whatever is written above, and
 * where another writer deletes the heading it is gone, and does not become that of the heading that took its place.
 */
export function placeGoneTo(editor: Editor, landed: Landed): Place {
  if ('footnote' in landed) {
    const { id } = landed.footnote;
    return {
      range() {
        const entry = entryOf(editor.state.doc, id);
        return entry ? { from: entry.pos, to: entry.pos + entry.node.nodeSize } : null;
      },
      stop() {},
    };
  }
  const heading = editor.state.doc.nodeAt(landed.heading.pos);
  const held =
    heading?.type.name === 'heading' ? hold(editor, landed.heading.pos + heading.nodeSize - 1) : null;
  return {
    range() {
      const at = held?.at();
      const { doc } = editor.state;
      if (at === null || at === undefined || at < 0 || at > doc.content.size) return null;
      const $at = doc.resolve(at);
      return $at.parent.type.name === 'heading' ? sectionAt(doc, $at.before()) : null;
    },
    stop: () => held?.stop(),
  };
}

/** The cursor, or the focus, is in the place: a head strictly after its start, up to its end. */
const within = (range: Range | null, position: number) =>
  range !== null && range.from < position && position <= range.to;

/**
 * Calls `leave` once the person has clearly left the place, and never while the focus is on the notice itself.
 *
 * A writer has left it when two moves or changes of their own outside it come one after the other: only their own
 * count, and not a change that another writer makes, nor one that shifts positions (the binding marks both). A
 * letter typed, a mark put on, a paste are changes of their own as much as a move of the cursor. One that is back
 * inside begins the count again. Typing, selecting and scrolling inside the place leave it standing.
 *
 * A reader has no cursor: the focus leaving the place is the leaving, to anything outside it or to nothing. A press
 * on the text gives the text's own element the focus, and then the place is where the press was.
 *
 * Returns what stops the watching.
 */
export function watchLeaving(
  editor: Editor,
  place: () => Range | null,
  notice: () => HTMLElement | null,
  leave: () => void,
): () => void {
  const onNotice = (element: Element | null) => element !== null && notice()?.contains(element) === true;

  if (editor.isEditable) {
    let outside = 0;
    let seen = editor.state.selection;
    const written = ({ transaction }: { transaction: Transaction }) => {
      const was = seen;
      seen = editor.state.selection;
      const by = transaction.getMeta(ySyncPluginKey) as
        { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
      // Another writer's change, which the binding marks as a change of origin; this writer's own undo is marked
      // the same way, and says that it is an undo.
      if (by?.isChangeOrigin && !by.isUndoRedoOperation) return;
      // A transaction that moved nothing (a cursor of another drawn, a focus) is no move.
      if (!transaction.docChanged && was.eq(seen)) return;
      if (onNotice(document.activeElement)) return;
      if (within(place(), seen.head)) {
        outside = 0;
        return;
      }
      outside += 1;
      if (outside >= 2) leave();
    };
    editor.on('transaction', written);
    return () => {
      editor.off('transaction', written);
    };
  }

  // Where the last press was, for the moment the text's own element takes the focus by it.
  let pressed: Element | null = null;
  let unpress: ReturnType<typeof setTimeout> | undefined;
  const where = (element: Element | null) => {
    const at = element === editor.view.dom && pressed !== null ? pressed : element;
    if (at === null || !editor.view.dom.contains(at) || at === editor.view.dom) return false;
    return within(place(), editor.view.posAtDOM(at, 0));
  };
  const press = (event: Event) => {
    pressed = event.target instanceof Element ? event.target : null;
    clearTimeout(unpress);
    unpress = setTimeout(() => (pressed = null), 0);
    // Where the text's own element has the focus already, a press on the text does not move it and no `focusin`
    // comes, so the press is judged here. Otherwise the focus moves, and `focusin` judges it by the press.
    if (
      pressed !== null &&
      document.activeElement === editor.view.dom &&
      pressed !== editor.view.dom &&
      editor.view.dom.contains(pressed) &&
      !onNotice(pressed) &&
      !where(pressed)
    )
      leave();
  };
  const focusin = (event: FocusEvent) => {
    const to = event.target instanceof Element ? event.target : null;
    if (!onNotice(to) && !where(to)) leave();
  };
  // The focus let go to nothing (a press on something that takes none): once the browser has settled where it is,
  // and only where the window itself still has the focus, which a window put aside does not.
  let settle: ReturnType<typeof setTimeout> | undefined;
  const focusout = (event: FocusEvent) => {
    if (event.relatedTarget !== null) return;
    clearTimeout(settle);
    // Where it went to an element, `focusin` has judged it.
    settle = setTimeout(() => {
      const now = document.activeElement;
      if (document.hasFocus() && (now === null || now === document.body)) leave();
    }, 0);
  };
  document.addEventListener('pointerdown', press, true);
  document.addEventListener('focusin', focusin);
  document.addEventListener('focusout', focusout);
  return () => {
    clearTimeout(settle);
    clearTimeout(unpress);
    document.removeEventListener('pointerdown', press, true);
    document.removeEventListener('focusin', focusin);
    document.removeEventListener('focusout', focusout);
  };
}
