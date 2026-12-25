// Footnotes in the editor (FR-ED-05, FR-ED-02; docs/plan/slice-20.md): the
// three nodes, the numbering, the rule that keeps the list of entries what it
// must be, the way from a marker to its entry, and what a copied marker becomes.
//
// A FOOTNOTE IS A MARKER AND AN ENTRY THAT SHARE AN IDENTIFIER. The marker is an
// inline node in the text; the entries are the blocks of one list at the end of
// the document (the owner's decision on Q16 (c), 7 October 2026). Each holds the
// identifier and nothing else (src/lib/footnotes/node.ts); the server holds a
// client to that (src/lib/collab/shape.ts).
//
// THE NUMBER IS STORED NOWHERE. It is the place of a marker among the markers in
// the order of the document, from 1, and the number of an entry is the number of
// its marker. Both are drawn from the text of the editor by a decoration, so two
// clients that hold the same document draw the same numbers whatever order they
// received its changes in, and whatever place an entry stands in.
//
// ONE FUNCTION SAYS WHAT THE LIST MUST HOLD (`applyNotes`): one entry for each
// marker, and none else. What is not wanted is taken out, and what is missing is
// put in, each by a change of its own that touches nothing that stays: an entry
// is never written again to put it in another place, which the binding would
// write as one in the place of the other, with a change that another writer made
// to the place gone to the wrong entry (the register row S20-11).
//
// - After a change THIS writer made, in the same transaction (so in the same
//   step of undo): what is not wanted is taken out, and the entry of each marker
//   that has none is made, empty, at its place in the order of the markers.
// - After a change that arrives from the binding, another client's or an undo:
//   what is not wanted is taken out, and nothing is put in. A deletion that every
//   client makes is the same deletion, so any number of them converge (an entry
//   twice: each deletes the later and keeps the same first). An entry that every
//   client made would be one for each, so a marker that arrives without its
//   entry waits for the next change of this writer, which makes it. The deletions that follow an arriving
//   change are applied in the editor at once and written to the shared document with this writer's next
//   change (the binding applies an arriving change under its own lock), so they join that step of undo, and
//   what is stored, read, or exported by another meanwhile still holds the entry (register row S20-13).
//
// THE MARKUP IS THE PACKAGE'S (`@ekdotico/domico` 0.38.0, "The document surface";
// register row S20-1): `sup > a.ekd-footnote-ref` for the marker, `section.ekd-footnotes > ol`
// for the list, `li.ekd-footnote` for an entry, and `data-footnote-target` on the entry a reader has just
// jumped to. The package owes nothing else: the identifiers and addresses, the names, moving the reader
// and removing the attribute a moment later are made here (`markerView`, `followMarker`, `NUMBERS`).
import { Extension, Node, type Editor } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import {
  Fragment,
  Slice,
  type DOMOutputSpec,
  type Node as PMNode,
  type NodeType,
  type ResolvedPos,
} from '@tiptap/pm/model';
import { ReplaceStep, Transform } from '@tiptap/pm/transform';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { isFootnoteId, newFootnoteId } from '../../../../lib/footnotes/node.ts';
import type { Landed } from './place-gone-to.ts';

/** The names of the three nodes. */
export const MARKER = 'footnoteReference';
export const LIST = 'footnotes';
export const ENTRY = 'footnote';

// The owner approves the words with the pull request (docs/plan/slice-20.md, section 7).
/** The name of the region that holds the entries. */
export const FOOTNOTES_NAME = 'Footnotes';
/** The name of a marker, a link: the number is the derived one, and is in the name as it is on the screen (WCAG 2.5.3). */
export const markerName = (number: number) => `Footnote ${number}`;
/** The prompt of an empty entry: generated content, which a screen reader may read (the plan says so, section 7). */
export const ENTRY_PROMPT = 'Footnote text';

/** The anchor of an entry, which a marker links to. */
const anchor = (id: string) => `footnote-${id}`;

// ── What is in a document ───────────────────────────────────────────────────
/**
 * The markers a node holds, in the order of the document: their identifiers, how many hold none that is valid,
 * and how many carry a mark (none may: `marks: ''` of the node keeps a mark off what it holds, but ProseMirror asks
 * the parent when a mark is put across a marker, so bold or a link over a sentence reached the marker).
 */
interface Scan {
  ids: readonly string[];
  bad: number;
  marked: number;
}
const NONE: Scan = { ids: [], bad: 0, marked: 0 };
// A node never changes, and a change keeps every node it does not touch: what was read once is not read
// again at the next key.
const SCANS = new WeakMap<PMNode, Scan>();

/** The markers of a node, itself among them, wherever they stand; the lists of entries are not looked in. */
function scan(node: PMNode): Scan {
  if (node.isText) return NONE;
  if (node.type.name === MARKER) {
    const id: unknown = node.attrs.id;
    const marked = node.marks.length > 0 ? 1 : 0;
    return isFootnoteId(id) ? { ids: [id], bad: 0, marked } : { ids: [], bad: 1, marked };
  }
  if (node.isLeaf || node.type.name === LIST) return NONE;
  let held = SCANS.get(node);
  if (held) return held;
  const ids: string[] = [];
  let bad = 0;
  let marked = 0;
  node.forEach((child) => {
    const inside = scan(child);
    for (const id of inside.ids) ids.push(id);
    bad += inside.bad;
    marked += inside.marked;
  });
  held = ids.length === 0 && bad === 0 && marked === 0 ? NONE : { ids, bad, marked };
  SCANS.set(node, held);
  return held;
}

/** Each marker of the body with its place, its identifier (null where it holds none), and whether it carries a mark, in the order of the document. */
function markersIn(doc: PMNode): { pos: number; id: string | null; marked: boolean }[] {
  const found: { pos: number; id: string | null; marked: boolean }[] = [];
  const walk = (node: PMNode, start: number) => {
    node.forEach((child, offset) => {
      const pos = start + offset;
      if (child.type.name === MARKER) {
        const id: unknown = child.attrs.id;
        found.push({ pos, id: isFootnoteId(id) ? id : null, marked: child.marks.length > 0 });
      } else if (!child.isText && !child.isLeaf && child.type.name !== LIST) {
        const inside = scan(child);
        if (inside.ids.length > 0 || inside.bad > 0 || inside.marked > 0) walk(child, pos + 1);
      }
    });
  };
  walk(doc, 0);
  return found;
}

/** A list of entries among the children of the document, with the place before it. */
interface Listed {
  node: PMNode;
  pos: number;
}

/**
 * Every list of entries of a document, in its order. There is one, at the end, where one writer made it. Two
 * writers who each make the first list, or a writer who adds a block at the end while another makes it, leave
 * two, or a block after one, and the schema tolerates both: nothing a writer wrote is taken out to mend them.
 */
function listsOf(doc: PMNode): Listed[] {
  const found: Listed[] = [];
  doc.forEach((child, offset) => {
    if (child.type.name === LIST) found.push({ node: child, pos: offset });
  });
  return found;
}

/**
 * Where the body of the document ends: the place before its last run of lists, or the end of the document
 * where it does not end in one. The paragraph kept at the end of the document stands here.
 */
export function bodyEnd(doc: PMNode): number {
  let end = doc.content.size;
  for (let at = doc.childCount - 1; at > 0 && doc.child(at).type.name === LIST; at -= 1)
    end -= doc.child(at).nodeSize;
  return end;
}

/** An entry with its place (before it) and the list it stands in. */
interface Placed {
  id: unknown;
  node: PMNode;
  pos: number;
  list: Listed;
}

/** Every entry of every list, in the order of the document. */
function entriesOf(doc: PMNode): Placed[] {
  const found: Placed[] = [];
  for (const list of listsOf(doc)) {
    list.node.forEach((node, offset) =>
      found.push({ id: node.attrs.id, node, pos: list.pos + 1 + offset, list }),
    );
  }
  return found;
}

/** The identifiers of the markers in the order of the document, each once, the first of it standing. */
const orderOf = (doc: PMNode): string[] => [...new Set(scan(doc).ids)];

/** The number of each footnote: the place of its marker among the markers, from 1. */
export function numbering(doc: PMNode): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>();
  for (const id of orderOf(doc)) numbers.set(id, numbers.size + 1);
  return numbers;
}

/** The entry of a footnote, wherever it stands, with its place; the first of it in the document where there are two, or null. */
export function entryOf(doc: PMNode, id: string): { pos: number; node: PMNode } | null {
  const found = entriesOf(doc).find((each) => each.id === id);
  return found ? { pos: found.pos, node: found.node } : null;
}

/** A footnote as the margin view repeats it (register D651): its identifier, its number, and its words, plain. */
export interface MarginNote {
  id: string;
  number: number;
  text: string;
}

// An entry that has not changed is the same node, so its words are read once.
const WORDS = new WeakMap<PMNode, string>();

/** Each footnote that has a marker and an entry, in the order of the markers; a line break of an entry is kept. */
export function marginNotes(doc: PMNode): MarginNote[] {
  const words = new Map<unknown, string>();
  for (const { id, node } of entriesOf(doc)) {
    if (words.has(id)) continue;
    let text = WORDS.get(node);
    if (text === undefined) {
      text = node.textBetween(0, node.content.size, undefined, '\n');
      WORDS.set(node, text);
    }
    words.set(id, text);
  }
  return [...numbering(doc)].flatMap(([id, number]) => {
    const text = words.get(id);
    return text === undefined ? [] : [{ id, number, text }];
  });
}

/**
 * Whether a change is text put for text in the body, which leaves each footnote's number and words as they
 * were. Anything else may not: another writer's change and an undo arrive as the whole document replaced.
 */
export function onlyTyping(transaction: Transaction): boolean {
  return transaction.steps.every((step, at) => {
    if (!(step instanceof ReplaceStep) || step.slice.openStart > 0 || step.slice.openEnd > 0) return false;
    const before = transaction.docs[at]!;
    const [$from, $to] = [before.resolve(step.from), before.resolve(step.to)];
    if (!$from.parent.inlineContent || !$from.sameParent($to) || $from.node(1).type.name === LIST)
      return false;
    const replaced = $from.parent.content.cut($from.parentOffset, $to.parentOffset);
    return [...replaced.content, ...step.slice.content.content].every((node) => node.isText);
  });
}

// What a pasted marker's entry is made with. A marker that is pasted is a new footnote with a new
// identifier (`transformPasted`), and its entry holds the words of the one it was copied from; the words
// wait here, by the new identifier, until the list is made, which takes them.
const PENDING = new Map<string, Fragment>();
// The words of the entries of what was last copied or cut, by the old identifier: a cut takes the entry
// with its marker, and the paste comes after. One tab, in memory, the last `KEPT_MOST`.
const KEPT = new Map<string, Fragment>();
const KEPT_MOST = 50;
const PENDING_MOST = 200;

function remember(map: Map<string, Fragment>, id: string, words: Fragment, most: number) {
  map.delete(id);
  map.set(id, words);
  while (map.size > most) map.delete(map.keys().next().value!);
}

/** What `applyNotes` did. */
interface Applied {
  changed: boolean;
  /** The entries it made, whose words (if any) it took from `PENDING`. */
  made: string[];
}

/**
 * Makes the entries of `tr.doc` what they must be (see the head of this file), in `tr`. The markers that are not
 * wanted go first: one that holds no valid identifier, and one whose identifier an earlier marker holds, each taken
 * out by deletion, so that every client that does it deletes the same; and a mark on a marker is taken off it.
 *
 * NOTHING A WRITER WROTE IS TAKEN OUT TO MEND A STRUCTURE, and a list is never deleted once it is made: an
 * entry that no marker wants goes, and a second entry of one identifier, by deletion of the entry alone, and the
 * list it stood in stays, empty, where it was. Two writers who each made the first list, or one who added a block
 * after the end while another made it, left two lists or a block after one, which the schema takes, and entries
 * are found by their identifier wherever they stand.
 *
 * With `deletionsOnly` it takes out what is not wanted and puts nothing in: no entry made. That is what a client
 * does after a change that arrives from another (the binding's), where doing the same as the other clients all
 * together converges, and making an entry would not: two clients that made the entry of one marker would leave two.
 */
export function applyNotes(tr: Transform, deletionsOnly = false): Applied {
  const applied: Applied = { changed: false, made: [] };
  const { nodes } = tr.doc.type.schema;
  const entryType = nodes[ENTRY] as NodeType | undefined;
  const listType = nodes[LIST] as NodeType | undefined;
  if (!entryType || !listType) return applied;

  // The places below are read from the document as it stands now, and moved through what this function does.
  const first = tr.steps.length;
  const read = scan(tr.doc);
  if (read.bad > 0 || read.marked > 0 || new Set(read.ids).size !== read.ids.length) {
    const seen = new Set<string>();
    const going: number[] = [];
    const bare: number[] = [];
    for (const { pos, id, marked } of markersIn(tr.doc)) {
      if (id === null || seen.has(id)) going.push(pos);
      else {
        seen.add(id);
        if (marked) bare.push(pos);
      }
    }
    // The deletions from the last, so that no place moves before it is used; a mark taken off moves none.
    for (const pos of going.reverse()) tr.delete(pos, pos + 1);
    for (const pos of bare) {
      const at = tr.mapping.slice(first).map(pos);
      tr.removeMark(at, at + 1);
    }
    applied.changed = going.length > 0 || bare.length > 0;
  }

  const wanted = orderOf(tr.doc);

  // 1. TAKE OUT what is not wanted, each entry by deletion and none put in again: an entry of no marker, one that
  // holds no valid identifier, and a second of one identifier (the first in the order of the document stands).
  // Two writers who do this at once delete the same entries, and nothing that stays is touched.
  const isWanted = new Set(wanted);
  const seen = new Set<string>();
  const going: { pos: number; size: number }[] = [];
  for (const entry of entriesOf(tr.doc)) {
    const id = entry.id;
    if (isFootnoteId(id) && isWanted.has(id) && !seen.has(id)) seen.add(id);
    else going.push({ pos: entry.pos, size: entry.node.nodeSize });
  }
  for (const { pos, size } of going.reverse()) tr.delete(pos, pos + size);
  applied.changed ||= going.length > 0;

  if (deletionsOnly) return applied;

  // 2. PUT IN the entry of each marker that has none, empty, at its place in the order of the markers: before the
  // entry of the next marker that has one, or at the end of the last list where the document ends in one, or in a
  // new list at the end. Nothing that stays is touched, and the entries are NEVER WRITTEN AGAIN to put them in
  // the order of the markers: the binding writes a reorder of same-named elements by writing each in the place of
  // the other (its id and its words), so what another writer typed in one in that moment would stand in the
  // other. Entries stand in the order their markers had when they were made, which is the order of the markers
  // unless two writers put theirs in at one place; each entry is drawn with the number of its own marker
  // whatever its place (`numbersOf`), so the number is right and the order of the list, there, can lag
  // (register row S20-11).
  const rank = new Map(wanted.map((id, at) => [id, at]));
  const have = new Set(seen);
  for (const id of wanted) {
    if (have.has(id)) continue;
    applied.made.push(id);
    const entry = entryType.create({ id }, PENDING.get(id) ?? Fragment.empty);
    const next = entriesOf(tr.doc).find((each) => rank.get(each.id as string)! > rank.get(id)!);
    if (next) {
      tr.insert(next.pos, entry);
    } else {
      const last = listsOf(tr.doc).at(-1);
      // The last list, where it ends the document: its end, inside it.
      if (last && last.pos + last.node.nodeSize === tr.doc.content.size) {
        tr.insert(last.pos + last.node.nodeSize - 1, entry);
      } else tr.insert(tr.doc.content.size, listType.create(null, [entry]));
    }
    applied.changed = true;
  }
  return applied;
}

/** The document as `applyNotes` would leave it, for a rule that asks about the document after the entries are made. */
export function withNotes(doc: PMNode): PMNode {
  const tr = new Transform(doc);
  applyNotes(tr);
  return tr.doc;
}

// ── Putting a footnote in ───────────────────────────────────────────────────

/**
 * The change that puts a footnote where `range` stands (the selection where none
 * is given): the marker in place of what the range holds, the entry made, and the
 * cursor at the end of the entry, scrolled into view. Null where a marker cannot
 * stand there: in a code block, a caption, an entry.
 */
export function insertingFootnote(
  state: EditorState,
  range: { from: number; to: number } = state.selection,
  id: string = newFootnoteId(),
): Transaction | null {
  const marker = state.schema.nodes[MARKER];
  if (!marker) return null;
  const $from = state.doc.resolve(range.from);
  if (!$from.parent.canReplaceWith($from.index(), state.doc.resolve(range.to).indexAfter(), marker))
    return null;
  const tr = state.tr.replaceWith(range.from, range.to, marker.create({ id }));
  applyNotes(tr);
  const entry = entryOf(tr.doc, id);
  if (!entry) return null;
  return tr.setSelection(TextSelection.create(tr.doc, entry.pos + entry.node.nodeSize - 1)).scrollIntoView();
}

// ── Reaching an entry from its marker ───────────────────────────────────────

/**
 * The way from a marker to its entry (FR-ED-05, "shall scroll the editor to the
 * corresponding footnote entry"). Where the document can be edited the cursor
 * goes to the end of the entry, and the entry is scrolled to; where it cannot,
 * the entry is scrolled to and takes the focus, so that what it holds is read.
 */
export function followMarker(editor: Editor, id: unknown, keyboard = false): boolean {
  if (!isFootnoteId(id)) return false;
  const entry = entryOf(editor.state.doc, id);
  if (!entry) return false;
  // Before anything moves, so that the place left can be read (register D662; ./way-back.tsx). The number is the
  // one drawn on the marker and the sidenote, which both lead here; one that is drawn nowhere has no notice.
  const number = numbering(editor.state.doc).get(id);
  if (number !== undefined) {
    sayFollowing(editor, {
      keyboard,
      link: () => editor.view.dom.querySelector<HTMLElement>(`a[role="doc-noteref"][href="#footnote-${id}"]`),
      target: () => editor.view.dom.querySelector(`#footnote-${id}`),
      landed: { footnote: { id, number } },
    });
  }
  if (editor.isEditable) {
    editor
      .chain()
      .setTextSelection(entry.pos + entry.node.nodeSize - 1)
      .focus(undefined, { scrollIntoView: false })
      .run();
  }
  const dom = editor.view.nodeDOM(entry.pos);
  if (dom instanceof HTMLElement) {
    // Without motion of its own: the browser's, which follows the reader's setting.
    dom.scrollIntoView({ block: 'center' });
    if (!editor.isEditable) dom.focus({ preventScroll: true });
  }
  markTarget(editor, id);
  return true;
}

/** Said on the editor's element when a link of the text (a marker, a contents entry) is about to be followed. */
export const FOLLOWING = 'ekdotico-following';
export interface Following {
  /** Followed by the keyboard or by a screen reader, and not by the pointer. */
  keyboard: boolean;
  /** The link followed, as it stands now: what others write draws the text again. Null where it is gone. */
  link: () => HTMLElement | null;
  /** The link stands outside the text (the contents box, its menu): it says nothing of where the page was. */
  outside?: boolean;
  /** Where it leads: the footnote's entry, or the heading. */
  target: () => Element | null;
  /** Where the person has landed, for the words of the notice and for when it goes (./place-gone-to.ts). */
  landed: Landed;
}
export function sayFollowing(editor: Editor, following: Following) {
  editor.view.dom.dispatchEvent(new CustomEvent<Following>(FOLLOWING, { detail: following }));
}

/** How long the entry a reader has jumped to keeps `data-footnote-target`, the package's wash that fades. */
const TARGET_MS = 1500;
const TARGET_TIMERS = new WeakMap<Editor, ReturnType<typeof setTimeout>>();

/**
 * Marks the entry just jumped to with `data-footnote-target`, and takes the mark off a moment later: the package
 * draws it and owes nothing else. It is a decoration of the plugin's state, never an attribute set on the
 * element, which the view would take off at its next update; and the transaction changes no document.
 */
function markTarget(editor: Editor, id: string) {
  clearTimeout(TARGET_TIMERS.get(editor));
  const set = (target: string | null) => editor.view.dispatch(editor.state.tr.setMeta(NUMBERS, { target }));
  set(id);
  TARGET_TIMERS.set(
    editor,
    setTimeout(() => {
      set(null);
    }, TARGET_MS),
  );
}

// ── The nodes ───────────────────────────────────────────────────────────────

/** The markup of a marker, which the view draws; this is what a clipboard and `getHTML` carry: the identifier, no link. */
const MARKER_MARKUP = (id: unknown): DOMOutputSpec => [
  'sup',
  { 'data-footnote-id': isFootnoteId(id) ? id : '' },
];

/**
 * The marker's own view: a superscript link, named by its number (`numbersOf` hands the number in a decoration).
 *
 * THE LINK IS A STOP OF TAB, in the text as well as where the document cannot be edited. An arrow key does not
 * select an inline node (ProseMirror moves the cursor over it), so the way to a marker's entry from the keyboard
 * is the link's own: Tab from the text reaches the markers in the order of the document, from the first and not
 * from the caret (register row S20-12), and Enter follows the one that has the focus.
 * The keys pressed on the link are the link's and not the editor's, which would otherwise answer Enter by
 * splitting the paragraph at the cursor (`stopEvent`).
 */
export function markerView({
  node,
  editor,
  decorations = [],
}: {
  node: PMNode;
  editor: Editor;
  decorations?: readonly Decoration[];
}) {
  let id: unknown = node.attrs.id;
  const dom = document.createElement('sup');
  const link = document.createElement('a');
  link.className = 'ekd-footnote-ref';
  link.setAttribute('role', 'doc-noteref');
  // Said, and not left to the element: a link inside an editable region is not always a stop of Tab.
  link.tabIndex = 0;
  dom.append(link);
  link.addEventListener('click', (event) => {
    event.preventDefault();
    // A click that no pointer made (Enter on the link, a screen reader's) counts no press.
    followMarker(editor, id, event.detail === 0);
  });
  const draw = (given: PMNode, decorations: readonly Decoration[]) => {
    id = given.attrs.id;
    const spec = decorations.map((each) => each.spec as { footnoteNumber?: number });
    const number = spec.find((each) => typeof each.footnoteNumber === 'number')?.footnoteNumber;
    // A marker with no valid identifier, which nothing links to, is not shown: it is taken out at the next change.
    dom.hidden = number === undefined || !isFootnoteId(id);
    if (dom.hidden) return;
    link.href = `#${anchor(id as string)}`;
    link.textContent = String(number);
    link.setAttribute('aria-label', markerName(number!));
  };
  draw(node, decorations);
  return {
    dom,
    update(updated: PMNode, decorations: readonly Decoration[]) {
      if (updated.type !== node.type) return false;
      draw(updated, decorations);
      return true;
    },
    // The keys of a link that has the focus are the browser's.
    stopEvent: (event: Event) =>
      event.type === 'keydown' || event.type === 'keyup' || event.type === 'keypress',
    ignoreMutation: () => true,
  };
}

const FootnoteReference = Node.create({
  name: MARKER,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  // A marker is no text: no mark is put on it, and a link mark could not be put round the link it is.
  marks: '',
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-footnote-id'),
      },
    };
  },
  // Before the superscript mark's own rule for `sup`.
  parseHTML() {
    return [{ tag: 'sup[data-footnote-id]', priority: 1000 }];
  },
  renderHTML({ node }) {
    return MARKER_MARKUP(node.attrs.id);
  },
  addNodeView() {
    return markerView;
  },
});

/** The markup of the list of entries: a region that is named, round the list the entries stand in. */
const LIST_MARKUP: DOMOutputSpec = [
  'section',
  { class: 'ekd-footnotes', role: 'doc-endnotes', 'aria-label': FOOTNOTES_NAME },
  ['ol', 0],
];

const FootnoteList = Node.create({
  name: LIST,
  // It may stand empty, and is never deleted once made: a writer who adds an entry to it while another takes the
  // last entry out would otherwise lose the new one with the list. It is not drawn while it is empty (`numbersOf`).
  content: 'footnote*',
  // Nothing is put across its edge: a block is not put in it and it is put in no block. It is made by
  // `applyNotes`, and is never parsed from HTML: a pasted list is an ordinary one.
  isolating: true,
  renderHTML() {
    return LIST_MARKUP;
  },
});

/** The markup of an entry: a list item that its marker links to. */
const ENTRY_MARKUP = (id: unknown): DOMOutputSpec => [
  'li',
  { class: 'ekd-footnote', ...(isFootnoteId(id) ? { id: anchor(id) } : {}) },
  0,
];

const FootnoteEntry = Node.create({
  name: ENTRY,
  // FR-ED-02: the nine marks, as a paragraph takes them. Text and a line break, and no marker.
  content: '(text | hardBreak)*',
  // Backspace at its start does not join it to the entry before.
  isolating: true,
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-footnote-id'),
      },
    };
  },
  renderHTML({ node }) {
    return ENTRY_MARKUP(node.attrs.id);
  },
});

/** The document: the blocks, and after them the list of footnotes where there is one (FR-ED-05). */
export const FootnoteDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'block+ (footnotes | block)*',
});

// ── The behaviour ───────────────────────────────────────────────────────────

const NUMBERS = new PluginKey('footnoteNumbers');

/** The decorations of a document: the number of each marker, and of each entry. One result is kept, for the one document. */
let LAST: { doc: PMNode; editable: boolean; set: DecorationSet } | null = null;
function numbersOf(doc: PMNode, editable: boolean): DecorationSet {
  if (LAST?.doc === doc && LAST.editable === editable) return LAST.set;
  const lists = listsOf(doc);
  let set = DecorationSet.empty;
  if (scan(doc).ids.length > 0 || lists.length > 0) {
    const numbers = numbering(doc);
    const found: Decoration[] = [];
    for (const { pos, id } of markersIn(doc)) {
      if (id) found.push(Decoration.node(pos, pos + 1, {}, { footnoteNumber: numbers.get(id) }));
    }
    for (const list of lists) {
      // A list with no entry is not drawn: no empty region is read, and none stands between the text and its end.
      if (list.node.childCount === 0)
        found.push(Decoration.node(list.pos, list.pos + list.node.nodeSize, { hidden: 'hidden' }));
    }
    for (const entry of entriesOf(doc)) {
      const number = isFootnoteId(entry.id) ? numbers.get(entry.id) : undefined;
      const attributes: Record<string, string> = {};
      // `value` is the ordinal of a list item, whatever its place in the list.
      if (number !== undefined) attributes.value = String(number);
      // An entry is focused when a marker leads to it in a document that cannot be edited.
      if (!editable) attributes.tabindex = '-1';
      found.push(Decoration.node(entry.pos, entry.pos + entry.node.nodeSize, attributes));
    }
    set = DecorationSet.create(doc, found);
  }
  LAST = { doc, editable, set };
  return set;
}

/**
 * What a slice holds, as the text and line breaks of an entry: the words of each block in the order of the slice,
 * a line break between one block and the next. A marker, an image and every other node that is no text is left out.
 *
 * It gives the same result run twice: a line break outside any block is kept, as text there is. The editor hands a
 * drag's slice to `transformPasted`, which runs this where the dragged words are in an entry, and then to
 * `handleDrop`, which runs it again; and HTML from another program, pasted into an entry, is parsed to words and
 * line breaks outside any block. The break was lost in both (the review of #206, after the merge of #204 and #208).
 */
function inlineOnly(slice: Slice): Slice {
  const out: PMNode[] = [];
  const lineBreak = slice.content.firstChild?.type.schema.nodes.hardBreak;
  let blocks = 0;
  slice.content.descendants((node) => {
    if (node.isTextblock) {
      if (blocks > 0 && lineBreak) out.push(lineBreak.create());
      blocks += 1;
      node.forEach((child) => {
        if (child.isText || child.type.name === 'hardBreak') out.push(child);
      });
      return false;
    }
    if (node.isText || node.type.name === 'hardBreak') {
      out.push(node);
      return false;
    }
    return true;
  });
  return new Slice(Fragment.fromArray(out), 0, 0);
}

/**
 * Whether `inlineOnly` leaves out more of a slice than the blocks around its words: a marker, an entry, a table,
 * an image, a list. Such a slice dragged into an entry cannot be put down whole, so nothing of it may be taken.
 */
function strips(slice: Slice): boolean {
  let left = false;
  slice.content.descendants((node) => {
    if (left || node.isText || node.type.name === 'hardBreak') return false;
    if (node.isTextblock && node.type.name !== ENTRY) return true;
    left = true;
    return false;
  });
  return left;
}

/** The entries' words in what a slice holds a marker of, by the identifier the marker holds. */
function wordsFor(slice: { content: Fragment }, view: EditorView, from: Map<string, Fragment>) {
  slice.content.descendants((node) => {
    if (node.type.name !== MARKER) return;
    const id: unknown = node.attrs.id;
    if (isFootnoteId(id)) {
      const entry = entryOf(view.state.doc, id);
      if (entry) remember(from, id, entry.node.content, KEPT_MOST);
    }
  });
}

/**
 * Whether a transaction is a change this writer made, and not what arrives or an
 * undo (the binding's), nor what a plugin appended to one of those.
 */
const own = (transactions: readonly Transaction[]) =>
  transactions.some(
    (each) =>
      each.docChanged && !each.getMeta(ySyncPluginKey) && each.getMeta('appendedTransaction') === undefined,
  );

/**
 * A line break where the cursor is in an entry, in place of what is selected, and never a second entry,
 * which would hold the same identifier. False where the cursor is not in an entry: the key is then
 * another's.
 */
export function lineBreakInEntry(editor: Editor): boolean {
  const { state } = editor;
  const lineBreak = state.schema.nodes.hardBreak;
  if (!lineBreak || state.selection.$from.parent.type.name !== ENTRY) return false;
  editor.view.dispatch(state.tr.replaceSelectionWith(lineBreak.create()).scrollIntoView());
  return true;
}

/**
 * The place in an entry for what is put at a place between entries of the list: the start of the entry after
 * it, or, after the last, the end of the entry before it. Null where the place is not in the list. Put at the place
 * itself, what is not an entry split the list in two around it.
 */
export function entryBeside($place: ResolvedPos): number | null {
  if ($place.parent.type.name !== LIST) return null;
  if ($place.nodeAfter?.type.name === ENTRY) return $place.pos + 1;
  if ($place.nodeBefore?.type.name === ENTRY) return $place.pos - 1;
  return null;
}

/** Where a letter typed on a gap beside an entry goes (`entryBeside`); null where the selection is no such gap. */
export function entryBesideGap(state: EditorState): number | null {
  return state.selection instanceof GapCursor ? entryBeside(state.selection.$head) : null;
}

/**
 * Whether what is pasted now goes into an entry: the cursor is in one, or on a gap beside one (where the paste puts
 * it in the entry first). What goes there is only what an entry holds (`inlineOnly`).
 */
const pastesIntoEntry = (state: EditorState) =>
  state.selection.$from.parent.type.name === ENTRY || entryBesideGap(state) !== null;

/**
 * The place in an entry where what is dropped at a place goes: the place itself in an entry's words, or the entry
 * beside a place between entries (`entryBeside`). Null anywhere else, where the drop is the editor's own.
 */
export function dropIntoEntry($place: ResolvedPos): number | null {
  return $place.parent.type.name === ENTRY ? $place.pos : entryBeside($place);
}

/**
 * Where a block asked for from the list of footnotes goes in the text: the place of the marker of the entry that
 * the place is in, or beside (a gap between entries), so that it goes after the block that holds the marker. An
 * entry holds words only, and an image chosen, pasted or dropped while the cursor is in one is not thrown away: it
 * goes in the text, near the footnote it was asked for from. Before the list where that entry has no marker (it is
 * the repair's to take out). Null where the place is not in the list.
 */
export function textPlaceFor($place: ResolvedPos): number | null {
  if ($place.depth === 0 || $place.node(1).type.name !== LIST) return null;
  const beside = $place.depth === 1 ? entryBeside($place) : null;
  const entry =
    $place.depth >= 2 ? $place.node(2) : beside === null ? null : $place.doc.resolve(beside).parent;
  let marker: number | null = null;
  if (entry) {
    $place.doc.descendants((node, pos) => {
      if (marker === null && node.type.name === MARKER && node.attrs.id === entry.attrs.id) marker = pos;
      return marker === null;
    });
  }
  return marker ?? $place.before(1);
}

/** Into the entry beside the gap, where the selection is such a gap. */
function intoEntry(view: EditorView): boolean {
  const into = entryBesideGap(view.state);
  if (into === null) return false;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, into)).scrollIntoView());
  return true;
}

/** Whether a transaction is a change that arrives from the binding: another client's, or an undo. */
const arrived = (transactions: readonly Transaction[]) =>
  transactions.some((each) => each.docChanged && each.getMeta(ySyncPluginKey));

/**
 * Whether a change leaves the entries whole: no block put among the footnotes, no identifier on two entries, no entry
 * without one. An entry holds words and line breaks only, and a command made for a block took its words, wherever the
 * cursor stood in it (the owner's decision of 20 December 2026, owed to the Docs):
 *  - a list, a code block, a heading or a plain paragraph made of it (and `clearNodes`, which those commands run
 *    first, and report false after) gave it no identifier, and the repair put an empty entry in its place;
 *  - a block put in it (a table, a rule, a paragraph) cut the list in two, and with it the entry, whose two halves
 *    held the same identifier; the repair took the second. At the start of an entry it cut the list before it, and
 *    at the end of the last it stood after the list: a block among the footnotes either way.
 * Refused, such a change does nothing. A delete of what is selected is not one: an entry selected whole and deleted,
 * or the words of all the list, come back empty, which is what was asked (to remove a footnote is to remove its
 * marker). It is judged against the document before it: two lists, or one identifier twice, that two writers left
 * (`listsOf`) are the repair's to mend, and stop no one writing.
 */
export function keepsEntries(before: PMNode, after: PMNode): boolean {
  const [was, now] = [listsOf(before), listsOf(after)];
  // A block that is not a list, from the first list to the end: a list cut in two holds one between its halves, and
  // a block put after the list (an image placed from an entry) leaves the list itself untouched. Lists made where
  // there were none are a document loaded.
  const among = (doc: PMNode, lists: Listed[]) => {
    let blocks = 0;
    doc.forEach((block, offset) => {
      if (offset >= lists[0]!.pos && block.type.name !== LIST) blocks += 1;
    });
    return blocks;
  };
  if (was.length > 0 && now.length > 0 && among(after, now) > among(before, was)) return false;
  // Typing in the text, which is most changes, leaves the lists as they were, node for node.
  if (was.length === now.length && was.every((list, at) => list.node === now[at]!.node)) return true;
  const entries = (lists: Listed[]) => {
    const ids: unknown[] = [];
    for (const list of lists) list.node.forEach((entry) => ids.push(entry.attrs.id));
    return ids;
  };
  // What is wrong with the entries: one with no identifier, and each identifier held more than once.
  const wrong = (ids: unknown[]) =>
    ids.filter((id) => !isFootnoteId(id)).length + ids.length - new Set(ids).size;
  return wrong(entries(now)) <= wrong(entries(was));
}

export const Footnotes = Extension.create({
  // Not `footnotes`, which is the name of the node that holds the list.
  name: 'footnoteBehaviour',
  addExtensions() {
    return [FootnoteDocument, FootnoteReference, FootnoteList, FootnoteEntry];
  },
  // The words kept from a copy or a cut, and those waiting for an entry, are of this document and of this
  // editor's schema: a page that opens another document in the same tab starts with none (S20-4).
  onDestroy() {
    clearTimeout(TARGET_TIMERS.get(this.editor));
    KEPT.clear();
    PENDING.clear();
  },
  addKeyboardShortcuts() {
    return {
      // In an entry: a line break, and never a second entry, which would hold the same identifier. On a gap beside
      // an entry, Enter goes into the entry and writes nothing, as decided on 20 December 2026. (It did so before by
      // the library's Enter, which made an entry with no identifier on the gap for the repair to take out, and the
      // cursor went with it; `keepsEntries` refuses that entry now.)
      Enter: () => this.editor.isEditable && (lineBreakInEntry(this.editor) || intoEntry(this.editor.view)),
      // The library's own key for a line break does nothing in an entry, which is isolating (its command
      // refuses an isolating block), and the entry takes a line break all the same.
      'Shift-Enter': () => this.editor.isEditable && lineBreakInEntry(this.editor),
    };
  },
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      // A change of this writer's own, asked for from the list (the selection begins or ends in an entry, or on a gap
      // in the list), that would not leave the entries whole is not made (`keepsEntries`), whichever command, key or
      // rule asked for it. What arrives from another client or from an undo is the shared document's, and what a
      // plugin appends is the repair's.
      new Plugin({
        filterTransaction: (tr, state) => {
          // The whole list is never selected as a node. A second Cmd-click (Ctrl-click elsewhere) in an entry
          // selected it, as ProseMirror selects the parent of a selected node whether it may be selected or not, and
          // a letter, Backspace or Delete then took every footnote's words. An entry, and words, are still selected.
          if (
            tr.selectionSet &&
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type.name === LIST
          )
            return false;
          if (!tr.docChanged || tr.getMeta(ySyncPluginKey) || tr.getMeta('appendedTransaction') !== undefined)
            return true;
          const { $from, $to } = state.selection;
          const inList = [$from, $to].some(($at) => $at.depth > 0 && $at.node(1).type.name === LIST);
          return !inList || keepsEntries(tr.before, tr.doc);
        },
      }),
      // A letter typed on a gap beside an entry goes into the entry; nothing else in the list takes it. A "/" is a
      // letter there, as in an entry, where the palette has nothing to offer (the owner's decision of 20 December
      // 2026).
      new Plugin({
        props: {
          handleTextInput: (view, _from, _to, typed) => {
            if (!intoEntry(view)) return false;
            view.dispatch(view.state.tr.insertText(typed).scrollIntoView());
            return true;
          },
          // What is pasted goes there too: the cursor is put in the entry first, and the editor's own paste goes
          // on from there, with only what an entry holds (`transformPasted`, which runs before this). Pasted on the
          // gap itself, it split the list in two around it. (What is composed, a dead key or an input method, went
          // into the entry already in Chromium, tests/e2e/footnotes.spec.ts.)
          handlePaste: (view) => {
            intoEntry(view);
            return false;
          },
          // Text that comes with no key press (an input method that commits without composing, dictation, a
          // character picker) reaches no `handleTextInput` on a gap: the browser writes it into the page, where
          // the list takes no text, and it went nowhere in Chromium. It goes as a letter does.
          handleDOMEvents: {
            beforeinput: (view, event) => {
              if (!view.editable) return false;
              // A composition begun on a gap goes on in the entry beside it, where its letters go. The gap cursor's
              // own answer put an empty entry with no identifier on the gap, for the repair to take out with the
              // cursor going along; `keepsEntries` refuses that entry, and the composition was left on the gap.
              if (event.inputType === 'insertCompositionText') {
                intoEntry(view);
                return false;
              }
              if (event.inputType !== 'insertText' || !event.data || !intoEntry(view)) return false;
              event.preventDefault();
              view.dispatch(view.state.tr.insertText(event.data).scrollIntoView());
              return true;
            },
          },
          // What is dropped in an entry or between entries, wherever the cursor is: only what an entry holds,
          // into the entry at the place or beside it, taken from where it was dragged, and selected, as the
          // editor drops it elsewhere. Nothing of the entry or of its neighbours is taken or moved.
          handleDrop: (view, event, slice, moved) => {
            // Files dropped are the image upload's (`ImageUpload`), which puts an image asked for here in the text
            // after its marker's block. Their slice holds no words, and they were dropped here and lost.
            if (event.dataTransfer?.files.length) return false;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!at) return false;
            const into = dropIntoEntry(view.state.doc.resolve(at.pos));
            if (into === null) return false;
            const { tr, selection } = view.state;
            // Dropped on what is dragged, which may hold the entry: the editor's own way, which drops nothing. Asked of
            // the place of the drop, not of the place in the entry it goes to: words dragged from the start of an entry
            // onto the gap above it go to where they were taken from, and the editor's way lost them (B).
            if (moved && at.pos >= selection.from && at.pos <= selection.to) return false;
            // Nothing an entry holds, such as an image: nothing is dropped, and nothing is taken from where it was.
            // Nor where what is dragged holds more than its words (a marker, a table): taking it from where it was
            // would delete what is not put down here, and a marker taken deletes its footnote (B, M-2).
            const words = inlineOnly(slice);
            if (words.size === 0 || (moved && strips(slice))) return true;
            if (moved) tr.deleteSelection();
            const place = tr.mapping.map(into);
            const size = tr.doc.content.size;
            tr.replaceRange(place, place, words);
            tr.setSelection(TextSelection.create(tr.doc, place, place + tr.doc.content.size - size));
            view.focus();
            view.dispatch(tr.setMeta('uiEvent', 'drop').scrollIntoView());
            return true;
          },
        },
      }),
      new Plugin({
        key: NUMBERS,
        // The entry a reader has just jumped to (`markTarget`), or null.
        state: {
          init: (): string | null => null,
          apply: (tr, value: string | null) => {
            const meta = tr.getMeta(NUMBERS) as { target: string | null } | undefined;
            return meta ? meta.target : value;
          },
        },
        props: {
          decorations: (state) => {
            const set = numbersOf(state.doc, editor.isEditable);
            const target = NUMBERS.getState(state) as string | null;
            const entry = target ? entryOf(state.doc, target) : null;
            return entry
              ? set.add(state.doc, [
                  Decoration.node(entry.pos, entry.pos + entry.node.nodeSize, { 'data-footnote-target': '' }),
                ])
              : set;
          },
          // A copied marker pastes as a new footnote with a new identifier and the words of its entry.
          transformCopied(slice, view) {
            wordsFor(slice, view, KEPT);
            return slice;
          },
          transformPasted(slice, view) {
            const marker = view.state.schema.nodes[MARKER];
            if (!marker) return slice;
            // Into an entry, what is pasted is its words and line breaks and nothing else: a block that the
            // entry cannot hold would otherwise close the entry and the list and stand after it, where the
            // schema now takes a block (S20-5). The same on a gap beside an entry, where the paste goes into the
            // entry (`handlePaste`): there a block split the entry, and the repair took its second half.
            if (pastesIntoEntry(view.state)) return inlineOnly(slice);
            try {
              // Most pastes hold no marker, and are handed back as they are, whatever their size.
              let holds = false;
              slice.content.descendants((node) => {
                if (node.type.name === MARKER) holds = true;
                return !holds;
              });
              if (!holds) return slice;
              const swap = (fragment: Fragment): Fragment => {
                const out: PMNode[] = [];
                fragment.forEach((node) => {
                  if (node.type.name === MARKER) {
                    const old: unknown = node.attrs.id;
                    const id = newFootnoteId();
                    const words = isFootnoteId(old)
                      ? (entryOf(view.state.doc, old)?.node.content ?? KEPT.get(old))
                      : undefined;
                    if (words) remember(PENDING, id, words, PENDING_MOST);
                    out.push(marker.create({ id }));
                  } else out.push(node.isLeaf ? node : node.copy(swap(node.content)));
                });
                return Fragment.fromArray(out);
              };
              return new Slice(swap(slice.content), slice.openStart, slice.openEnd);
            } catch {
              // Content nested past what the stack takes is the editor's to refuse (`holdBinding`, the limits),
              // and is not made a fault of the paste here: its markers stand as they were, and a marker whose
              // identifier an earlier one holds is taken out at the next change.
              return slice;
            }
          },
        },
        // After a change this writer made: the list is what it must be, in the same step of undo. After a
        // change that arrives, or an undo: what is not wanted is taken out, which every client does alike.
        appendTransaction: (transactions, _before, state) => {
          if (!editor.isEditable) return null;
          const local = own(transactions);
          if (!local && !arrived(transactions)) return null;
          const tr = state.tr;
          const { changed, made } = applyNotes(tr, !local);
          if (!changed) return null;
          for (const id of made) PENDING.delete(id);
          return tr;
        },
      }),
    ];
  },
});

/**
 * The paragraph that the starter kit keeps at the end of a document that does not end in one, so that the
 * cursor has a place after a table, goes before the list of footnotes where there is one: the kit's own is
 * turned off (./extensions.tsx) and this takes its place, **in the same place of the order of the editor's
 * extensions**, which is before the table's. The order is the order in which the plugins answer a change, and
 * a table that stands last in a document past a limit is mended differently if this answers after the table's
 * own repair: the repair was refused, and its refusal said aloud (tests/e2e/editor.spec.ts, "a table block
 * emptied by a client at 100 tables").
 */
export const TrailingParagraph = Extension.create({
  name: 'trailingParagraph',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _before, state) => {
          if (!transactions.some((each) => each.docChanged)) return null;
          if (transactions.some((each) => each.getMeta('skipTrailingNode'))) return null;
          const { doc, schema } = state;
          const paragraph = schema.nodes.paragraph!;
          // The last block of the body: the one before the last run of lists, which is the last child where the
          // document ends in none.
          const end = bodyEnd(doc);
          const body = doc.resolve(end).nodeBefore;
          if (!body || body.type === paragraph) return null;
          return state.tr.insert(end, paragraph.create());
        },
      }),
    ];
  },
});
