// Where a person landed after a footnote marker, its sidenote or a link of the contents was followed, and when they
// have clearly left it (register D662; /4 adoption A7, answers v4a7-way-back-words and v4a7-notice-leaves).
// The notice of the way back (./way-back.tsx) says where the person is, and after a jump by the keyboard it goes
// by itself once they have left that place. The place is held by the shared document's own positions, so that what
// others write does not move it.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Editor } from '@tiptap/react';
import { entryOf } from './footnotes.ts';
import { absoluteOf, relativeOf } from './place-left.ts';

/** What the person landed on: a footnote, by its number as drawn, or a heading, by its own words. */
export type Landed =
  { footnote: { id: string; number: number } } | { heading: { pos: number; text: string } };

/** A stretch of the document, by the positions before its first node and after its last. */
export interface Range {
  from: number;
  to: number;
}

/**
 * The section a heading opens: from the heading to the next heading of its level or a higher one (a lower number),
 * or to the end of the document. Null where there is no heading at `pos`.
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
    if (node.type.name === 'heading' && at >= start && Number(node.attrs.level) <= level) {
      to = at;
      found = true;
      return false;
    }
    return !node.isTextblock;
  });
  return { from: pos, to };
}

/** The place landed on, as it stands now; null where it is gone (the entry deleted, the heading deleted). */
export function placeGoneTo(editor: Editor, landed: Landed): () => Range | null {
  if ('footnote' in landed) {
    const { id } = landed.footnote;
    return () => {
      const entry = entryOf(editor.state.doc, id);
      return entry ? { from: entry.pos, to: entry.pos + entry.node.nodeSize } : null;
    };
  }
  const named = relativeOf(editor, landed.heading.pos);
  return () => {
    const at = absoluteOf(editor, named);
    return at === null ? null : sectionAt(editor.state.doc, at);
  };
}

/** The cursor, or the focus, is in the place: a head strictly after its start, up to its end. */
const within = (range: Range | null, position: number) =>
  range !== null && range.from < position && position <= range.to;

/**
 * Calls `leave` once the person has clearly left the place, and never while the focus is on the notice itself.
 *
 * A writer has left it when two moves of their own cursor in a row end outside it: only their own moves count, and
 * not a change that another writer makes, nor one that shifts positions (the binding marks both). A move back
 * inside begins the count again. Typing, selecting and scrolling inside leave it standing.
 *
 * A reader has no cursor: the focus leaving the place is the leaving, to anything outside it or to nothing.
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

  const where = (element: Element | null) => {
    if (element === null || !editor.view.dom.contains(element)) return false;
    return within(place(), editor.view.posAtDOM(element, 0));
  };
  const focusin = (event: FocusEvent) => {
    const to = event.target instanceof Element ? event.target : null;
    if (!onNotice(to) && !where(to)) leave();
  };
  // The focus let go to nothing (a press on plain text): once the browser has settled where it is, and only where
  // the window itself still has the focus, which a window put aside does not.
  let settle = 0;
  const focusout = (event: FocusEvent) => {
    if (event.relatedTarget !== null) return;
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (document.hasFocus() && !onNotice(document.activeElement) && !where(document.activeElement)) leave();
    }, 0);
  };
  document.addEventListener('focusin', focusin);
  document.addEventListener('focusout', focusout);
  return () => {
    window.clearTimeout(settle);
    document.removeEventListener('focusin', focusin);
    document.removeEventListener('focusout', focusout);
  };
}
