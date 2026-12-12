// Where a writer's cursor stands after a change arrives (FR-ED-16): where the shared document says it stands.
//
// The binding (`@tiptap/y-tiptap` 3.0.9) makes the whole text again from the shared document for each change
// that arrives, and for each undo, and puts the cursor back from the positions it read in the shared document
// before the change. Those are exact: they name the element the cursor stood in. But the binding then asks a
// guess of its own, meant for a block that a drag deleted and wrote again elsewhere (`recoverSelectionEndpoint`):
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
// So, after the binding's change, the cursor is put where the shared document's positions say, wherever they
// name an element that still stands in the document: those are not guessed. The guess is left to answer only
// where they cannot be read, or name what was deleted, which is the case it was written for.
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import {
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import * as Y from 'yjs';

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

export const KEPT_CURSOR = new PluginKey('keptCursor');

export const keptCursor = () =>
  new Plugin({
    key: KEPT_CURSOR,
    appendTransaction: (transactions, _before, state) => {
      // The binding's change for what arrived or an undo (`_typeChanged`), which alone says whether it is an undo:
      // its whole making again on its own (`_forceRerender`) puts no cursor back from the shared document.
      const at = transactions.findIndex((each) => {
        const meta = each.getMeta(ySyncPluginKey) as { isUndoRedoOperation?: unknown } | undefined;
        return each.docChanged && typeof meta?.isUndoRedoOperation === 'boolean';
      });
      if (at < 0 || !(state.selection instanceof TextSelection)) return null;
      const { binding } = ySyncPluginKey.getState(state) as { binding: ProsemirrorBinding | null };
      // Still the positions the binding put the cursor back from: it forgets them once the change is done.
      const read = binding?.beforeTransactionSelection;
      if (!binding || !read || read.type !== 'text' || !read.anchor || !read.head) return null;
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
      return state.tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head)));
    },
  });
