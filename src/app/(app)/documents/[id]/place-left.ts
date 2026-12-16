// The cursor or the selection a person had when they followed a marker or a link of the contents, for the way
// back (./way-back.tsx; register D662). It is held by the shared document's own positions, which what others
// write does not move, and in memory alone. Where the place is no longer there, the cursor is still put
// somewhere outside the lists of footnotes: left where it is, it would be in the entry gone to, and the next
// letter typed would be written there.
import { GapCursor } from '@tiptap/pm/gapcursor';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { AllSelection, NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import type { Editor } from '@tiptap/react';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import type * as Y from 'yjs';
import { LIST } from './footnotes.ts';

export interface Kept {
  /** The kind of the selection, as ProseMirror writes it (`toJSON`). */
  kind: string;
  anchor: Y.RelativePosition | null;
  head: Y.RelativePosition | null;
  /** Where the outermost block of the cursor starts: it still says where the block stood once it is gone. */
  block: Y.RelativePosition | null;
}

const bindingOf = (editor: Editor) =>
  (ySyncPluginKey.getState(editor.state) as { binding: ProsemirrorBinding | null } | undefined)?.binding;

/** A position as the shared document names it, which what others write does not move; null where unbound. */
export function relativeOf(editor: Editor, position: number): Y.RelativePosition | null {
  const binding = bindingOf(editor);
  return binding
    ? (absolutePositionToRelativePosition(position, binding.type, binding.mapping) as Y.RelativePosition)
    : null;
}

/** Where such a position stands now, or null where it is not there any more. */
export function absoluteOf(editor: Editor, position: Y.RelativePosition | null): number | null {
  const binding = bindingOf(editor);
  return binding && position
    ? relativePositionToAbsolutePosition(binding.doc, binding.type, position, binding.mapping)
    : null;
}

export function keptNow(editor: Editor): Kept {
  const named = (position: number) => relativeOf(editor, position);
  const { selection } = editor.state;
  const json = selection.toJSON() as { type: string; anchor?: number; head?: number };
  // A selection of cells is held by its two cells.
  const [anchor, head] =
    json.type === 'cell' ? [json.anchor!, json.head!] : [selection.anchor, selection.head];
  const at = selection instanceof NodeSelection ? selection.$from : selection.$head;
  return {
    kind: json.type,
    anchor: named(anchor),
    head: named(head),
    block: named(at.depth > 0 ? at.before(1) : at.pos),
  };
}

const isCell = ($pos: ResolvedPos) =>
  ['cell', 'header_cell'].includes($pos.nodeAfter?.type.spec.tableRole as string);

/** The selection that was kept, where its places still hold what they held: its own kind, else one of text. */
function asItWas(doc: PMNode, kind: string, from: number | null, to: number | null): Selection | null {
  if (kind === 'all') return new AllSelection(doc);
  if (to === null) return null;
  const $head = doc.resolve(to);
  const $anchor = from === null ? $head : doc.resolve(from);
  if (kind === 'node' && to - $anchor.pos === $anchor.nodeAfter?.nodeSize) return new NodeSelection($anchor);
  if (kind === 'cell' && isCell($anchor) && isCell($head) && $anchor.start(-1) === $head.start(-1)) {
    return new CellSelection($anchor, $head);
  }
  // Only where there is still a gap: a table gone from beside one leaves none. (`valid` is not typed.)
  const { valid } = GapCursor as unknown as { valid($pos: ResolvedPos): boolean };
  if (kind === 'gapcursor' && valid($head)) return new GapCursor($head);
  if (!$head.parent.inlineContent) return null;
  return TextSelection.between($anchor.parent.inlineContent ? $anchor : $head, $head);
}

function inNotes($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === LIST) return true;
  }
  return false;
}

/** A cursor at a position, or after it, or else before it, never in a list of footnotes. */
function cursorBy(doc: PMNode, position: number | null): Selection | null {
  if (position === null) return null;
  for (const side of [1, -1]) {
    const found = Selection.findFrom(doc.resolve(position), side, true);
    if (found && !inNotes(found.$head)) return found;
  }
  return null;
}

/**
 * Puts the selection back. Where it can no longer be, the cursor goes where its block stood, else to the link
 * that was followed (after a contents list, to the text that follows it), else to the start. True then: the
 * place left is gone. A document that cannot be edited has no cursor to put anywhere else.
 */
export function putBack(editor: Editor, kept: Kept, link: Element | null): boolean {
  const at = (position: Y.RelativePosition | null) => absoluteOf(editor, position);
  const { doc, tr } = editor.state;
  const own = asItWas(doc, kept.kind, at(kept.anchor), at(kept.head));
  const gone = !own && editor.isEditable;
  const selection =
    own ??
    (gone
      ? (cursorBy(doc, at(kept.block)) ??
        cursorBy(doc, link ? editor.view.posAtDOM(link, 0) : null) ??
        cursorBy(doc, 0))
      : null);
  if (selection) editor.view.dispatch(tr.setSelection(selection));
  return gone;
}
