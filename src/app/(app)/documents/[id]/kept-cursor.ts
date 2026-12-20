// Where a writer's cursor stands after a change arrives (FR-ED-16): where the shared document says it stands.
//
// The binding (`@tiptap/y-tiptap` 3.0.9) makes the whole text again from the shared document for each change
// that arrives, and for each undo, and puts the cursor back from the positions it read in the shared document
// before the change. Such a position names a character, or an empty element, and the element it stands in. It
// names the writer's block only while that element still holds the writer's block: another writer's binding can
// write an element again in place, with the words of another block (`updateYFragment`, where it cannot pair the
// children by their nodes: two blocks of one parent reordered in one change, or the same blocks pasted back in
// another order; and `reconcileUnanchoredChildren`, which pairs the children left between two that did pair by
// their order, the first with the first). The binding then asks a guess of its own, meant for a block that a drag deleted and wrote
// again elsewhere (`recoverSelectionEndpoint`):
// where the cursor stands at the start of a block, it finds "the same" block among the blocks of the document by
// its kind and its words, and the cursor's place inside it by the number of the child it stood in. Where another
// writer has put a block before the cursor's inside that block, the guess is the wrong child. A writer who has
// just added a footnote stands at the start of its empty entry; another adds one above, whose empty entry goes
// before it in the same list; the list has the same words as before, so the guess takes it, and the cursor goes
// to the child of the cursor's old number, the entry of another footnote. What the writer types then goes there
// (ekdotico run 48911425396, tests/e2e/footnotes.spec.ts, "two writers add footnotes at once"). An empty list
// item, or an empty paragraph of the body, is open to the same while another writer adds an empty one above it
// (tests/unit/footnote-collab.test.ts).
//
// So, after the binding's change, the cursor is put where the shared document's positions say, but only where
// each end names an element that still stands (`standing`), and the block it names now is like the block that
// end stood in before the change: the same kind, the same attributes and the same words (`like`). The second
// check is what keeps a block written again in place from taking the cursor: there the element stands, but holds
// another block, and the guess answers (right for two paragraphs swapped, wrong for two items of a list swapped,
// as it was before this plugin). Everywhere else the binding's own answer stands, which is what it was
// before this plugin: a change that arrives and also changes the writer's own block (an empty block added above
// it and a word typed into it, in one update) is left to the guess, wrong or right, and never made worse.
//
// After an undo the selection the undo saved stays in `beforeTransactionSelection` until the writer's next
// change of the view, which writes it again; a change that arrives in that moment is put back from it by the
// binding. This plugin follows it only where `like` holds against the cursor the undo left; otherwise the
// binding's answer stands.
//
// A gap cursor (beside a table, an image or an entry of the footnotes, where no text is) the binding reads as
// one position, the start of the document or the place before the block after it, but puts back only as text: the
// next text after it, or the image itself where the document has none. What the writer types then goes into a
// table's first cell or another entry (tests/e2e/footnotes.spec.ts, "a writer on a gap cursor while another
// writer types"). So the gap is put back where that position is now, through what other plugins have appended
// since, if the editor still takes a gap there (a gap cursor, mapped, is another selection where it does not:
// `GapCursor.valid` is not exported). That holds only for the gap the writer stood on as the change came: a gap
// the undo saved is read with the change after the undo, wherever the writer has gone since, and is left to the
// binding.
import { GapCursor } from '@tiptap/pm/gapcursor';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Selection } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import {
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { ENTRY, MARKER, entryOf } from './footnotes.ts';

/** Whether a position of the shared document stands in an element of `root` that no deletion has taken out. */
function standing(doc: Y.Doc, root: Y.XmlFragment, position: Y.RelativePosition): boolean {
  const at = Y.createAbsolutePositionFromRelativePosition(position, doc);
  if (!at) return false;
  let type: Y.AbstractType<unknown> = at.type;
  while (type._item) {
    if (type._item.deleted) return false;
    type = type._item.parent as Y.AbstractType<unknown>;
  }
  return type === root;
}

/** A cursor at a position of the document, or at the nearest place that takes one. */
function placedAt(state: EditorState, pos: number) {
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
  return state.tr.setSelection(TextSelection.between($pos, $pos));
}

/** The footnote whose entry holds both ends of a selection, if one does. */
function entryHolding(selection: Selection): string | null {
  const ids = [selection.$anchor, selection.$head].map(($pos) => {
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth);
      if (node.type.name === ENTRY) return node.attrs.id as unknown;
    }
    return null;
  });
  return typeof ids[0] === 'string' && ids[0] === ids[1] ? ids[0] : null;
}

/**
 * Where the deleted marker of a footnote stood, as a position of the text the binding made. The marker's item is
 * still in the shared document while the binding makes the change (it is collected after), and names the
 * paragraph it stood in, which still stands. In that paragraph the marker stood after the words that were before
 * it, where they are still there; else before the words that were after it; else as far in as before, or at the
 * end. Not its place among the paragraph's children: another writer's binding writes a marker's deletion by
 * joining the text after it to the text before it, so nothing stands where the marker did. Only the elements that
 * stand are searched, so a marker whose paragraph is deleted has no place.
 *
 * A deleted marker of the footnote can also be one deleted at any earlier time and kept: this writer's undo keeps
 * what this writer deleted, such as a marker they moved. So there is no place where a marker of the footnote still
 * stands in the text the binding made (it was moved, or only its entry deleted), and where more than one deleted
 * marker is found, only the one whose paragraph's words say the marker stood there, and none where that is not one.
 */
function placeOfMarker(binding: ProsemirrorBinding, id: string, then: PMNode, made: PMNode): number | null {
  const found: Y.Item[] = [];
  const find = (type: Y.XmlElement | Y.XmlFragment) => {
    for (let item = type._start; item; item = item.right) {
      if (!(item.content instanceof Y.ContentType)) continue;
      const inner = item.content.type;
      if (!(inner instanceof Y.XmlElement)) continue;
      if (item.deleted) {
        // A deleted element's attributes are deleted with it, so they are read from their items.
        const named = inner._map.get('id')?.content.getContent()[0] as unknown;
        if (inner.nodeName === MARKER && named === id) found.push(item);
      } else find(inner);
    }
  };
  find(binding.type);
  if (found.length === 0) return null;
  let stood: ResolvedPos | null = null;
  let stands = false;
  then.descendants((node, pos) => {
    if (!stood && node.type.name === MARKER && node.attrs.id === id) stood = then.resolve(pos);
    return !stood;
  });
  made.descendants((node) => {
    if (node.type.name === MARKER && node.attrs.id === id) stands = true;
    return !stands;
  });
  if (!stood || stands) return null;
  // The words of a paragraph, each inline node that is no text (a marker) one character, as positions count it.
  const words = (node: PMNode, from = 0, to = node.content.size) => node.textBetween(from, to, '', '￼');
  const was = (stood as ResolvedPos).parent;
  const offset = (stood as ResolvedPos).parentOffset;
  const [before, after] = [words(was, 0, offset), words(was, offset + 1)];
  // Of more than one, words that are not there say nothing: every paragraph begins and ends with none.
  const one = found.length === 1;
  const places = new Set<number>();
  for (const item of found) {
    const paragraph = Y.createRelativePositionFromTypeIndex(item.parent as Y.XmlElement, 0);
    const start = relativePositionToAbsolutePosition(binding.doc, binding.type, paragraph, binding.mapping);
    if (start === null || start > made.content.size) continue;
    const now = words(made.resolve(start).parent);
    if (now.startsWith(before) && (one || before)) places.add(start + before.length);
    else if (now.endsWith(after) && (one || after)) places.add(start + now.length - after.length);
    else if (one) places.add(start + Math.min(before.length, now.length));
  }
  return places.size === 1 ? [...places][0]! : null;
}

/** A gap in a node that holds nothing, such as a list of footnotes emptied and kept: nothing is drawn there. */
const holdsNothing = (selection: Selection) =>
  selection instanceof GapCursor && selection.$head.parent.childCount === 0;

export const KEPT_CURSOR = new PluginKey('keptCursor');

export const keptCursor = () => {
  // The gap this editor's plugin put back in the dispatch under way, and the binding's answer it took the place
  // of: read in the plugin's later round of the same dispatch, and forgotten once the dispatch is done.
  let held: { gap: Selection; answer: Selection } | null = null;
  // Likewise the footnote whose entry the writer stood in, its marker deleted by the change and its entry still
  // standing, and where the marker stood: this writer's own repair takes the entry out in a later round.
  let note: { id: string; place: number } | null = null;
  return new Plugin({
    key: KEPT_CURSOR,
    view: () => ({
      update: () => {
        held = null;
        note = null;
      },
    }),
    appendTransaction: (transactions, before, state) => {
      // The binding's change for what arrived or an undo (`_typeChanged`), which alone says whether it is an undo:
      // its whole making again on its own (`_forceRerender`) puts no cursor back from the shared document.
      const at = transactions.findIndex((each) => {
        const meta = each.getMeta(ySyncPluginKey) as { isUndoRedoOperation?: unknown } | undefined;
        return each.docChanged && typeof meta?.isUndoRedoOperation === 'boolean';
      });
      if (at < 0) {
        // A later round of the same change: what the plugins after this one appended to it, the repair of the
        // footnotes among them, can empty the place of a gap put back, which the gap, mapped, keeps. Then the
        // binding's answer stands, mapped through them as well.
        const [kept, noted] = [held, note];
        held = null;
        note = null;
        const appended = new Mapping(transactions.flatMap((each) => each.mapping.maps));
        if (kept?.gap === before.selection && holdsNothing(state.selection)) {
          return state.tr.setSelection(kept.answer.map(state.doc, appended));
        }
        // The same repair takes out an entry whose marker the change deleted, the writer's entry among them.
        if (noted && !entryOf(state.doc, noted.id)) return placedAt(state, appended.map(noted.place));
        return null;
      }
      const { binding } = ySyncPluginKey.getState(state) as { binding: ProsemirrorBinding | null };
      // The writer stood in an entry whose footnote the change deleted: the cursor goes where its marker stood.
      // Where the change took the entry out too, at once; where it left the entry, only once this writer's repair
      // takes it out, in a later round (a marker moved leaves the entry, and the writer in it).
      const id = binding ? entryHolding(before.selection) : null;
      if (binding && id !== null) {
        const stood = placeOfMarker(binding, id, before.doc, transactions[at]!.doc);
        if (stood !== null) {
          const later = new Mapping(transactions.slice(at + 1).flatMap((each) => each.mapping.maps));
          const place = later.map(stood);
          if (!entryOf(state.doc, id)) return placedAt(state, place);
          note = { id, place };
        }
      }
      // Still the positions the binding put the cursor back from: it forgets them once the change is done.
      const read = binding?.beforeTransactionSelection;
      if (!binding || !read?.anchor) return null;
      if (read.type === 'gapcursor') {
        // Only the gap the writer stood on as the change came, and not one an undo saved, read one change late.
        if (!(before.selection instanceof GapCursor) || before.selection.head !== read.absAnchor) return null;
        // A gap's position names the block after it, or the end of its parent. Where that block is deleted it can
        // still resolve, to where the block stood in its parent, while the undo manager keeps the block or until
        // it is collected. What keeps that safe is the gap's own check below: in this schema the document takes a
        // gap only at its start, and a parent that holds nothing is refused.
        const placed = relativePositionToAbsolutePosition(
          binding.doc,
          binding.type,
          read.anchor,
          binding.mapping,
        );
        const made = transactions[at]!.doc;
        if (placed === null || placed > made.content.size) return null;
        // A gap cursor asks of its own place, when it is mapped, whether that is still a gap, and is another
        // selection where it is not: then the binding's answer stands. The mapping through transactions appended
        // after the binding's is for a plugin that appends and is ordered before this one; none is today.
        const later = new Mapping(transactions.slice(at + 1).flatMap((each) => each.mapping.maps));
        const gap = new GapCursor(made.resolve(placed)).map(state.doc, later);
        if (!(gap instanceof GapCursor) || holdsNothing(gap) || gap.eq(state.selection)) return null;
        held = { gap, answer: state.selection };
        return state.tr.setSelection(gap);
      }
      if (!(state.selection instanceof TextSelection) || read.type !== 'text' || !read.head) return null;
      if (![read.anchor, read.head].every((each) => standing(binding.doc, binding.type, each))) return null;
      // Places in the text the binding made, and then through what other plugins have appended to it since.
      const placed = [read.anchor, read.head].map((each) =>
        relativePositionToAbsolutePosition(binding.doc, binding.type, each, binding.mapping),
      );
      if (placed.some((each) => each === null)) return null;
      const [anchor, head] = placed.map((each) =>
        transactions.slice(at + 1).reduce((pos, each) => each.mapping.map(pos), each!),
      ) as [number, number];
      if (anchor === state.selection.anchor && head === state.selection.head) return null;
      const { doc } = state;
      if (Math.max(anchor, head) > doc.content.size) return null;
      // Each end only where the block there now is like the block it stood in before the change.
      const like = (now: number, then: number) => {
        const there = doc.resolve(now).parent;
        const was = before.doc.resolve(then).parent;
        return there.sameMarkup(was) && there.textContent === was.textContent;
      };
      if (!like(anchor, before.selection.anchor) || !like(head, before.selection.head)) return null;
      return state.tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head)));
    },
  });
};
