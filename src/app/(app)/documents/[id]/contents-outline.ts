// What the contents box and its menu list (./contents.tsx), and which entry is the reader's. Pure, so that both forms
// read one list and cannot differ.
import type { Node as PMNode } from '@tiptap/pm/model';
import { headingsOf, type DocumentHeading } from './heading-ids.ts';

/**
 * A heading with its number as /4 writes it ("1", "1.2", "1.2.3"), counted over the headings of the document's own
 * column. A heading inside a callout, a table or a list is listed, as the contents block lists it, with no number.
 */
export type OutlineHeading = DocumentHeading & { coordinate: string | null; node: PMNode };

const read = new WeakMap<PMNode, OutlineHeading[]>();

/** The headings of a document that have text, in order. Read once for each version of the document. */
export function outlineOf(doc: PMNode): OutlineHeading[] {
  const known = read.get(doc);
  if (known) return known;
  const counts = [0, 0, 0];
  // The document's own column, read in one pass: a search by position for each heading grows with their square.
  const own = new Map<number, PMNode>();
  doc.forEach((node, pos) => own.set(pos, node));
  const found = headingsOf(doc).map((heading) => {
    const top = own.get(heading.pos);
    if (!top) return { ...heading, coordinate: null, node: doc.nodeAt(heading.pos)! };
    const level = Math.min(3, Math.max(1, heading.level || 1));
    counts[level - 1]! += 1;
    counts.fill(0, level);
    return { ...heading, coordinate: counts.slice(0, level).join('.'), node: top };
  });
  read.set(doc, found);
  return found;
}

/**
 * A key for each heading of the list, given what each heading is known by, in order, which stays with the heading as
 * others are added, renamed or removed: an entry that has the focus then goes on naming the heading it named. A
 * heading is known by its element of the shared document (./contents.tsx): the editor's own node for it is made again
 * at every change of another writer. One not known, which a move makes of a heading, takes the place after the last
 * that is.
 */
export function keyKeeper(): (headings: readonly object[]) => number[] {
  let before: { heading: object; key: number }[] = [];
  let last = 0;
  return (headings) => {
    const known = new Map(before.map((each, at) => [each.heading, at]));
    const here = new Set(headings);
    const used = new Set<number>();
    let from = 0;
    const next = headings.map((heading) => {
      let at = known.get(heading);
      if (at === undefined && before[from] && !here.has(before[from]!.heading)) at = from;
      let key = at === undefined ? undefined : before[at]!.key;
      // Two entries cannot have one key, where one node stands twice in a document.
      if (key === undefined || used.has(key)) key = ++last;
      else from = at! + 1;
      used.add(key);
      return { heading, key };
    });
    before = next;
    return next.map((each) => each.key);
  };
}

/** The section that holds the cursor: the last heading that starts before it. -1 above the first. */
export function headingAtCursor(headings: readonly { pos: number }[], head: number): number {
  let low = 0;
  let high = headings.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (headings[middle]!.pos < head) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * The section scrolled to: the last heading whose top has passed `line`, a third of the way down the window. Above
 * the first heading, the first is the one being read. The tops are asked for as few times as the search needs, since
 * each is a measure of the page. -1 where there is no heading.
 */
export function headingAtLine(count: number, top: (index: number) => number, line: number): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (top(middle) <= line) low = middle + 1;
    else high = middle;
  }
  return count === 0 ? -1 : Math.max(0, low - 1);
}
