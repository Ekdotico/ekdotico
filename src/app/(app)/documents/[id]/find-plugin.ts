// The matches of find and replace in the text (FR-ED-50), as the editor holds them.
//
// NOTHING IS WRITTEN. A match is a decoration: an inline span that carries an attribute and takes its look from
// ./find.module.css. The matches are not stored, not sent, and not part of the document, so another writer sees
// none of yours, and the document's schema is not touched. Only `replaceOne` and `replaceAll` change the text, and
// each is one transaction, so one undo gives the text back. Replace all is written to the shared document itself (see
// `writeShared`), so that it changes only the characters of the matches for the other writers too.
//
// COST. Counting the matches reads the text and draws nothing, and is the same for ten matches or ten thousand.
// Drawing is not: a span for each of ten thousand matches takes the browser a long time to lay out. So the plugin
// draws the matches in sight and a screen of text beyond them (`window`), and redraws when the page scrolls.
//
// ANOTHER WRITER. When the text changes, the matches are moved with it at once (a match whose text was taken out
// is dropped) and counted again after a short quiet (`RECOUNT_AFTER_MS`). A replacement never trusts the moved
// places: it reads the text that stands in each and writes only where it is still the text that was found.
//
// WHAT REPLACE ALL COSTS, IN PLAIN WORDS. Written through the shared document so that it undoes none of another
// writer's work, it takes ROOM IN THE DOCUMENT: one Replace all of 10,000 dense results leaves the stored document
// about 500 kB larger (about 100 kB the old way), so about ten such would fill the 5 MB bound. And a replacement of
// about 520 characters or more for 10,000 results makes a message over the limit and is refused (the old way was no
// smaller). Two more limits: a writer's bold that another writer made offline beside a result can reach the
// replacement, which takes the marks of the first character of what it replaces; and a lone block of text that another
// writer rewrites, keeping three quarters of its text between blocks that did not change, is read as the same block.
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { ySyncPluginKey, type ProsemirrorBinding } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import {
  findMatches,
  NO_OPTIONS,
  replacementsFor,
  type Found,
  type FindOptions,
  type Match,
} from './find-text.ts';
import { SCROLL_THRESHOLD } from './status-room.ts';

export interface FindState {
  options: FindOptions;
  found: Found;
  /** The match the person is at, an index of `found.matches`, or -1. */
  current: number;
  /** The places that are drawn: the text in sight and some beyond it. */
  window: [number, number];
  /** The text changed after the matches were found, and they have been moved and not counted again. */
  stale: boolean;
  /**
   * The result the person was at was taken from under them by ANOTHER WRITER (the shared document's change, not the
   * person's own typing or undo), so there is none they are at, and nothing is replaced until they step to one.
   * `lostAt` is where the result they were at stood, which stepping goes on from, however it was lost.
   */
  lost: boolean;
  lostAt: number;
  /** A change of another writer has come in since the matches were counted. */
  foreign: boolean;
  decorations: DecorationSet;
}

export const findKey = new PluginKey<FindState>('ekdotico-find');

/** A quiet after a change in the text, before the matches are counted again. */
export const RECOUNT_AFTER_MS = 150;
/** How far past the text in sight the matches are drawn, in positions. */
const PAD = 1500;

interface Meta {
  /** A new query or option: the matches are found again, and the first at or after the match the person was at is current. */
  options?: FindOptions;
  /** A match that the person moved to. */
  current?: number;
  /** The text in sight. */
  window?: [number, number];
  /** Count again, near `near` where it is given. */
  recount?: { near?: number };
}

const MATCH = { 'data-find': 'match' };
const CURRENT = { 'data-find': 'current' };
const NONE: Found = { matches: [], fault: null, stopped: null };

/** The first match that ends at `pos` or after, by halving the list. */
function firstEndingAfter(matches: readonly Match[], pos: number): number {
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (matches[mid]!.to < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function draw(doc: PMNode, matches: readonly Match[], current: number, [lo, hi]: [number, number]) {
  const made: Decoration[] = [];
  for (let i = firstEndingAfter(matches, lo); i < matches.length && matches[i]!.from <= hi; i++) {
    if (i !== current) made.push(Decoration.inline(matches[i]!.from, matches[i]!.to, MATCH));
  }
  const at = matches[current];
  if (at) made.push(Decoration.inline(at.from, at.to, CURRENT));
  return DecorationSet.create(doc, made);
}

/** The first match that starts at `near` or after, else the first. */
function nearest(matches: readonly Match[], near: number): number {
  if (matches.length === 0) return -1;
  const at = matches.findIndex((m) => m.from >= near);
  return at < 0 ? 0 : at;
}

/**
 * The match nearest `near` by distance, not the first after it: one that holds the caret, or ends at it, is at none.
 * Of two as near, the earlier. Where a result the person was at has just been mended or undone, it is that one, and a
 * match the person has just typed is the one they are at, not one far away that comes next in the text.
 */
function closest(matches: readonly Match[], near: number): number {
  let best = -1;
  let least = Infinity;
  matches.forEach((m, i) => {
    const gap = near < m.from ? m.from - near : near > m.to ? near - m.to : 0;
    if (gap < least) {
      least = gap;
      best = i;
    }
  });
  return best;
}

function search(doc: PMNode, options: FindOptions, near: number, window: [number, number]): FindState {
  const found = options.query ? findMatches(doc, options) : NONE;
  const current = nearest(found.matches, near);
  return {
    options,
    found,
    current,
    window,
    stale: false,
    lost: false,
    lostAt: 0,
    foreign: false,
    decorations: draw(doc, found.matches, current, window),
  };
}

/**
 * The matches counted again after a change, with the person's place kept. The result they were at stays current only
 * where a match still starts at the same place with the same words; where it does not, nothing is current, and no
 * replacement is written over a result that the person has not been shown. It is SAID (`lost`) only where another
 * writer's change came in since the count: the person's own typing in the result drops it quietly, and so does a
 * result that appears where there was none, which is not made current either.
 */
function recount(doc: PMNode, value: FindState, window: [number, number]): FindState {
  const found = value.options.query ? findMatches(doc, value.options) : NONE;
  const was = value.found.matches[value.current];
  let current = -1;
  let lost = value.lost;
  let lostAt = value.lostAt;
  if (was) {
    current = found.matches.findIndex((m) => m.from === was.from && m.text === was.text);
    if (current < 0) {
      lost = value.lost || value.foreign;
      lostAt = was.from;
    }
  }
  return {
    ...value,
    found,
    current,
    window,
    stale: false,
    lost,
    lostAt,
    foreign: false,
    decorations: draw(doc, found.matches, current, window),
  };
}

/** Where the places of the text before a change stand after it. */
interface Moved {
  keep(match: Match): Match | null;
  place(pos: number, side: -1 | 1): number;
}

/**
 * The places of the text before a replace of the whole of it, as parts: each is a stretch of the old text (`from` to
 * `to`), how far it moved (`shift`), and the one edit within it (`start` to `a` in the old text became the text that
 * ends at `b` in the new), or none where the part is unchanged.
 *
 * The blocks of the two texts, at every depth (`partsIn`), are paired by what they say (`twinsOf`): a block that stands unchanged
 * on both sides is one part with no edit, wherever it moved to. Between two such blocks, one block that became one
 * block is an edit within it (a typed key, the common case), unless more than a quarter of it changed, which is not the
 * same block edited but another in its place. Any other stretch (blocks taken out, put in, or both) is one edit of
 * the whole stretch, so that nothing in it is kept: a result is never carried to another paragraph because the two
 * begin with the same words. Two edits far apart in one transaction thus leave the blocks between them, and what is
 * found in them, in place.
 */
interface Part {
  from: number;
  to: number;
  shift: number;
  edit: { start: number; a: number; b: number } | null;
}

/** The most blocks taken out and put in that the pairing looks for; past it, the whole text is one edit. */
const PAIRING_MOST = 300;

/** The edit that turns `before` into `after`, both read from `at` in the old text and `to` in the new. */
function editBetween(before: Fragment, after: Fragment, at: number, to: number) {
  const start = before.findDiffStart(after);
  if (start === null) return null;
  let { a, b } = before.findDiffEnd(after)!;
  const overlap = start - Math.min(a, b);
  if (overlap > 0) {
    a += overlap;
    b += overlap;
  }
  return { start: at + start, a: at + a, b: to + b };
}

/**
 * The blocks, as pairs of an index in `before` and one in `after`, that stand unchanged in both, in order; or null
 * where more than `PAIRING_MOST` blocks differ. The ends that agree are paired first, and what lies between them by
 * the shortest edit script (Myers).
 */
function blocksAlike(before: Fragment, after: Fragment): [number, number][] | null {
  const n = before.childCount;
  const m = after.childCount;
  const same = (i: number, j: number) => {
    const x = before.child(i);
    const y = after.child(j);
    return x === y || x.eq(y);
  };
  let lo = 0;
  while (lo < n && lo < m && same(lo, lo)) lo += 1;
  let hn = n;
  let hm = m;
  while (hn > lo && hm > lo && same(hn - 1, hm - 1)) {
    hn -= 1;
    hm -= 1;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < lo; i++) pairs.push([i, i]);
  const N = hn - lo;
  const M = hm - lo;
  if (N > 0 && M > 0) {
    const most = Math.min(N + M, PAIRING_MOST);
    const o = most + 1;
    let v: Int32Array = new Int32Array(2 * most + 3);
    const trace: Int32Array[] = [];
    let found = -1;
    for (let d = 0; d <= most && found < 0; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[k - 1 + o]! < v[k + 1 + o]!) ? v[k + 1 + o]! : v[k - 1 + o]! + 1;
        let y = x - k;
        while (x < N && y < M && same(lo + x, lo + y)) {
          x += 1;
          y += 1;
        }
        v[k + o] = x;
        if (x >= N && y >= M) {
          found = d;
          break;
        }
      }
    }
    if (found < 0) return null;
    const middle: [number, number][] = [];
    let x = N;
    let y = M;
    for (let d = found; d > 0; d--) {
      v = trace[d]!;
      const k = x - y;
      const back = k === -d || (k !== d && v[k - 1 + o]! < v[k + 1 + o]!) ? k + 1 : k - 1;
      const px = v[back + o]!;
      const py = px - back;
      while (x > px && y > py) {
        x -= 1;
        y -= 1;
        middle.push([lo + x, lo + y]);
      }
      x = px;
      y = py;
    }
    while (x > 0 && y > 0) {
      x -= 1;
      y -= 1;
      middle.push([lo + x, lo + y]);
    }
    for (let i = middle.length - 1; i >= 0; i--) pairs.push(middle[i]!);
  }
  for (let i = 0; i < n - hn; i++) pairs.push([hn + i, hm + i]);
  return pairs;
}

/**
 * The whole text as one part, with its one edit from its first difference to its last, as `showText` in
 * ./extensions.tsx does for the reader. Where that edit runs across the edge of a text block, at any depth, it is
 * widened to the whole text blocks it touches (`b` moves with `a`, as what follows is the same on both sides), so that
 * a word that the two ends of a deleted paragraph share with its neighbour does not keep a result on the neighbour.
 * An edit inside one text block, or one between blocks, is as it is.
 */
function wholeEdit(before: PMNode, after: PMNode): Part {
  const edit = editBetween(before.content, after.content, 0, 0);
  if (edit) {
    const first = before.resolve(edit.start);
    const last = before.resolve(edit.a);
    const inFirst = first.parent.isTextblock;
    const inLast = last.parent.isTextblock;
    if (!(inFirst && inLast && first.start() === last.start())) {
      if (inFirst) edit.start = first.before();
      if (inLast) {
        const stop = last.after();
        edit.b += stop - edit.a;
        edit.a = stop;
      }
    }
  }
  return { from: 0, to: before.content.size, shift: 0, edit };
}

/**
 * For each block of `before`, the index of its twin in `after`, or -1: a block that says the same, wherever it stands
 * now. Those in the same order are found by `blocksAlike`. The binding makes every node of the text again for a change
 * of another writer, so a node is told by what it says and not by its object. A block that another writer moved is
 * found among the blocks left over, by what it says, each twin used once. Null where more blocks differ than the
 * pairing looks for.
 */
function twinsOf(before: Fragment, after: Fragment): Int32Array | null {
  const pairs = blocksAlike(before, after);
  if (!pairs) return null;
  const twin = new Int32Array(before.childCount).fill(-1);
  const taken = new Uint8Array(after.childCount);
  for (const [i, j] of pairs) {
    twin[i] = j;
    taken[j] = 1;
  }
  const spare = new Map<string, number[]>();
  for (let j = 0; j < after.childCount; j++) {
    if (taken[j]) continue;
    const key = JSON.stringify(after.child(j).toJSON());
    const at = spare.get(key);
    if (at) at.push(j);
    else spare.set(key, [j]);
  }
  if (spare.size) {
    for (let i = 0; i < before.childCount; i++) {
      if (twin[i]! >= 0) continue;
      const at = spare.get(JSON.stringify(before.child(i).toJSON()));
      if (at?.length) twin[i] = at.shift()!;
    }
  }
  return twin;
}

/** Whether no more than a quarter of `was` is inside the one edit that makes it `then`. */
function changedLittle(was: Fragment, then: Fragment): boolean {
  const edit = editBetween(was, then, 0, 0);
  return !edit || (edit.a - edit.start) * 4 <= was.size;
}

/** `plain`'s answers: a large table is read cell against cell, so each block is made plain once. */
const plainOf = new WeakMap<PMNode, Fragment>();

/** What a text block reads as, with no marks: its `textContent`, to which a footnote marker and a line break add nothing. */
function plain(node: PMNode): Fragment {
  let read = plainOf.get(node);
  if (!read) {
    read = node.textContent ? Fragment.from(node.type.schema.text(node.textContent)) : Fragment.empty;
    plainOf.set(node, read);
  }
  return read;
}

/** Whether a text block is one stretch of unmarked text, so that making it plain would change nothing. */
function isPlain(node: PMNode): boolean {
  return node.childCount === 1 && node.child(0).isText && !node.child(0).marks.length;
}

/**
 * Whether `then` can be read as `was` edited, at every depth: the same markup, as many children, and no text block of
 * which more than a quarter was changed.
 */
function fits(was: PMNode, then: PMNode): boolean {
  if (!was.sameMarkup(then)) return false;
  if (was.isTextblock) return changedLittle(was.content, then.content);
  return was.childCount === then.childCount && was.children.every((child, k) => fits(child, then.child(k)));
}

/**
 * Whether `then`, which does not stand in the place of `was`, could all the same be what became of it. It is judged
 * by what it says, whatever either was turned into, wrapped in or taken out of. A block with no text has no result
 * to be carried anywhere. Text blocks are read with their marks and without them (`plain`): formatting must not hide
 * a rival, and line breaks, which the plain text leaves out, must not make one of little weight.
 */
function rivals(was: PMNode, then: PMNode): boolean {
  if (!was.textContent) return false;
  if (was.isTextblock) {
    if (!then.isTextblock) return then.children.some((child) => rivals(was, child));
    if (changedLittle(was.content, then.content)) return true;
    return !(isPlain(was) && isPlain(then)) && changedLittle(plain(was), plain(then));
  }
  // Two of one kind with as many children go child by child: a row is not another row for one cell they share.
  if (was.type === then.type && was.childCount === then.childCount)
    return was.children.every((child, k) => !child.textContent || rivals(child, then.child(k)));
  return was.children.some((child) => rivals(child, then));
}

/**
 * The most the cross-check of one stretch may cost, counted in pairs of short text blocks to compare. The reader waits
 * while a change of another writer is applied; this is about 50 ms where every block is formatted (an M-series Mac).
 */
const RIVALS_MOST = 150_000;

/** The sum of `weigh` over the text blocks of a node, itself included. */
function overTextBlocks(node: PMNode, weigh: (block: PMNode) => number): number {
  return node.isTextblock
    ? weigh(node)
    : node.children.reduce((sum, child) => sum + overTextBlocks(child, weigh), 0);
}

/**
 * Whether the cross-check of a stretch would cost more than `RIVALS_MOST`: each old text block is compared with those
 * of every new block but the one in its place, and counts once more for each further 64 characters of its own, which
 * a comparison may have to read through. It is counted before anything is compared. `before` holds the old blocks of
 * the stretch from `from`, and `free` the places in `after` of its new ones.
 */
function tooMuch(before: Fragment, from: number, after: Fragment, free: number[]): boolean {
  const then = free.map((j) => overTextBlocks(after.child(j), () => 1));
  const all = then.reduce((sum, count) => sum + count, 0);
  const cost = then.reduce((sum, count, k) => {
    const was = overTextBlocks(before.child(from + k), (block) => 1 + Math.floor(block.content.size / 64));
    return sum + was * (all - count);
  }, 0);
  return cost > RIVALS_MOST;
}

/**
 * The parts of the children of one node, written to `out` in order: `before` and `after` are its content before and
 * after, and `oldAt` and `newAt` where that content starts in each text. A child with a twin (`twinsOf`) is one part
 * with no edit, wherever its twin stands. A stretch of children with none is one edit of the whole stretch, and
 * nothing in it is kept, so that a result is never carried to another paragraph because the two begin with the same
 * words, with this exception, which is changes inside what is left of each place: where as many children without a
 * twin lie between the twins of the blocks on either side, the two stretches are paired one for one, in order. A
 * text block is then an edit inside it if no more than a quarter of it changed, and another node (a table, a list, a
 * quote) is paired child by child, so that a row taken out of a table is not read as a change inside the row left.
 *
 * Several blocks are paired only where the order is not all that says which is which: each must `fits` the block in
 * its place, and have no rival (`rivals`) among the others of the stretch. A block that does not puts its kind
 * astray, and a rival its kind too, and no block of a kind that is astray is paired. Otherwise one of them may be a
 * neighbour's, as where a paragraph is taken out, the next is changed and another is put in after it. A new block is
 * given to one stretch only, as unchanged blocks that changed places can leave one between the twins of two. A stretch
 * that would take too long to check this way (`tooMuch`) is not paired at all.
 */
function partsIn(
  before: Fragment,
  after: Fragment,
  oldAt: number,
  newAt: number,
  out: Part[],
  top: boolean,
): boolean {
  const n = before.childCount;
  const m = after.childCount;
  const twin = n && m ? twinsOf(before, after) : new Int32Array(n).fill(-1);
  if (!twin) {
    if (top) return false;
    out.push({
      from: oldAt,
      to: oldAt + before.size,
      shift: newAt - oldAt,
      edit: { start: oldAt, a: oldAt + before.size, b: newAt + after.size },
    });
    return true;
  }
  const old = [oldAt];
  const now = [newAt];
  for (let i = 0; i < n; i++) old.push(old[i]! + before.child(i).nodeSize);
  for (let j = 0; j < m; j++) now.push(now[j]! + after.child(j).nodeSize);
  const used = new Uint8Array(m);
  for (const j of twin) if (j >= 0) used[j] = 1;
  let i = 0;
  while (i < n) {
    if (twin[i]! >= 0) {
      const j = twin[i]!;
      out.push({ from: old[i]!, to: old[i + 1]!, shift: now[j]! - old[i]!, edit: null });
      i += 1;
      continue;
    }
    let end = i;
    while (end < n && twin[end]! < 0) end += 1;
    // The new blocks that have no twin between the twins of the blocks on either side of this stretch.
    const lo = i > 0 ? twin[i - 1]! + 1 : 0;
    const hi = end < n ? twin[end]! : m;
    const free: number[] = [];
    for (let j = lo; j < hi; j++) if (!used[j]) free.push(j);
    if (free.length !== end - i || tooMuch(before, i, after, free)) {
      // Where the stretch lands: where the block before it now ends.
      const from = old[i]!;
      const landing = i > 0 ? now[twin[i - 1]! + 1]! : newAt;
      const edit = { start: from, a: old[end]!, b: landing };
      out.push({ from, to: old[end]!, shift: landing - from, edit });
      i = end;
      continue;
    }
    // The kinds of block that are not paired here.
    const astray = new Set<PMNode['type']>();
    if (free.length > 1) {
      const kinds = new Set(free.flatMap((j, k) => [before.child(i + k).type, after.child(j).type]));
      free.forEach((j, k) => {
        // Where every kind of the stretch is astray, there is nothing more to learn.
        if (astray.size === kinds.size) return;
        const was = before.child(i + k);
        const then = after.child(j);
        let contested = !fits(was, then);
        for (const l of free) {
          const other = after.child(l);
          if (l === j || (astray.has(was.type) && astray.has(other.type)) || !rivals(was, other)) continue;
          astray.add(other.type);
          contested = true;
        }
        if (contested) astray.add(was.type).add(then.type);
      });
    }
    for (const j of free) {
      const was = before.child(i);
      const then = after.child(j);
      used[j] = 1;
      const from = old[i]!;
      const to = old[i + 1]!;
      const shift = now[j]! - from;
      const paired = !astray.has(was.type) && was.sameMarkup(then);
      if (paired && !was.isLeaf && !was.isTextblock) {
        out.push({ from, to: from + 1, shift, edit: null });
        partsIn(was.content, then.content, from + 1, now[j]! + 1, out, false);
        out.push({ from: to - 1, to, shift: now[j]! + then.nodeSize - to, edit: null });
      } else {
        let edit: Part['edit'] = { start: from, a: to, b: now[j]! + then.nodeSize };
        if (paired && was.isTextblock) {
          const within = editBetween(was.content, then.content, from + 1, now[j]! + 1);
          if (within && (within.a - within.start) * 4 <= was.content.size) edit = within;
        }
        out.push({ from, to, shift, edit });
      }
      i += 1;
    }
  }
  return true;
}

function partsOf(before: PMNode, after: PMNode): Part[] {
  const parts: Part[] = [];
  return partsIn(before.content, after.content, 0, 0, parts, true) ? parts : [wholeEdit(before, after)];
}

/**
 * How `tr` moved the places of the text. An ordinary change is mapped by its steps. The change that the shared
 * document makes for every edit of another writer is not: `@tiptap/y-tiptap` applies it as ONE replace of the whole
 * text, which the steps' map reads as every place deleted. It is mapped by what actually differs, from the first
 * difference to the last (as `showText` in ./extensions.tsx does for the reader), so that a match clear of the other
 * writer's edit is kept and shifted, and only one that the edit touches is dropped.
 */
function movedBy(tr: Transaction): Moved {
  const step = tr.steps.length === 1 ? tr.steps[0] : undefined;
  if (step instanceof ReplaceStep && step.from === 0 && step.to === tr.before.content.size) {
    const parts = partsOf(tr.before, tr.doc);
    // The last part that starts at `pos` or before it: the places between two blocks are those of the later.
    const partAt = (pos: number) => {
      let lo = 0;
      let hi = parts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (parts[mid]!.from <= pos) lo = mid;
        else hi = mid - 1;
      }
      return parts[lo]!;
    };
    // As a step map reads one replace of `start` to `a` by `b - a` characters: a place inside the range, or at the
    // edge of one that is only an insertion, goes to whichever end `side` asks for.
    const place = (pos: number, side: -1 | 1) => {
      const { shift, edit } = partAt(pos);
      if (!edit || pos < edit.start) return pos + shift;
      if (pos > edit.a) return pos - edit.a + edit.b;
      const toward = edit.a === edit.start ? side : pos === edit.start ? -1 : pos === edit.a ? 1 : side;
      return toward < 0 ? edit.start + shift : edit.b;
    };
    return {
      keep: (m) => {
        const { edit } = partAt(m.from);
        return !edit || m.to <= edit.start || m.from >= edit.a
          ? { from: place(m.from, 1), to: place(m.to, -1), text: m.text }
          : null;
      },
      place,
    };
  }
  return {
    keep(m) {
      const from = tr.mapping.mapResult(m.from, 1);
      const to = tr.mapping.mapResult(m.to, -1);
      return !from.deleted && !to.deleted && to.pos > from.pos
        ? { from: from.pos, to: to.pos, text: m.text }
        : null;
    },
    place: (pos, side) => tr.mapping.map(pos, side),
  };
}

export const findPlugin = () =>
  new Plugin<FindState>({
    key: findKey,
    state: {
      init: (_, state) => search(state.doc, NO_OPTIONS, 0, [0, state.doc.content.size]),
      apply(tr, value, _before, state) {
        const meta = tr.getMeta(findKey) as Meta | undefined;
        if (meta?.options) {
          const kept = meta.options.query ? value.found.matches[value.current]?.from : undefined;
          const window = meta.window ?? value.window;
          return search(state.doc, meta.options, kept ?? state.selection.from, window);
        }
        if (meta?.recount) {
          const window = meta.window ?? value.window;
          // After a replacement the next result is the one at or after where it was written, and is shown.
          if (meta.recount.near !== undefined)
            return search(state.doc, value.options, meta.recount.near, window);
          return recount(state.doc, value, window);
        }
        if (!tr.docChanged && (meta?.current !== undefined || meta?.window)) {
          const current = meta.current ?? value.current;
          const window = meta.window ?? value.window;
          return {
            ...value,
            current,
            window,
            // To step to a result is to have chosen one.
            lost: meta.current !== undefined ? false : value.lost,
            decorations: draw(state.doc, value.found.matches, current, window),
          };
        }
        if (!tr.docChanged || !value.options.query) return value;
        // Moved with the text: a match whose edges were taken out is dropped, and the one the person is at is kept.
        const was = value.found.matches[value.current];
        const move = movedBy(tr);
        const moved: Match[] = [];
        for (const m of value.found.matches) {
          const kept = move.keep(m);
          if (kept) moved.push(kept);
        }
        // A block that another writer moved takes its matches with it, so the places are put in order again.
        moved.sort((x, y) => x.from - y.from);
        const wasAt = was ? move.place(was.from, 1) : -1;
        const at = was ? moved.findIndex((m) => m.text === was.text && m.from === wasAt) : -1;
        const [lo, hi] = [move.place(value.window[0], -1), move.place(value.window[1], 1)];
        const window: [number, number] = [Math.min(lo, hi), Math.max(lo, hi)];
        // Said only of ANOTHER WRITER's change: the binding's, and not an undo, which is the person's own.
        const binding = tr.getMeta(ySyncPluginKey) as { isUndoRedoOperation?: unknown } | undefined;
        const foreign = !!binding && binding.isUndoRedoOperation !== true;
        return {
          ...value,
          found: { ...value.found, matches: moved },
          current: at,
          window,
          stale: true,
          foreign: value.foreign || foreign,
          lost: value.lost || (foreign && !!was && at < 0),
          lostAt: was ? (at < 0 ? move.place(was.from, -1) : 0) : move.place(value.lostAt, -1),
          decorations: draw(state.doc, moved, at, window),
        };
      },
    },
    props: {
      decorations: (state) => findKey.getState(state)?.decorations,
    },
    view: (view) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let frame = 0;
      const send = (meta: Meta) => {
        if (!view.isDestroyed)
          view.dispatch(view.state.tr.setMeta(findKey, meta).setMeta('addToHistory', false));
      };
      const onScroll = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const state = findKey.getState(view.state);
          if (!state?.options.query || view.isDestroyed) return;
          const [lo, hi] = state.window;
          const seen = visibleRange(view);
          // Still inside what is drawn: nothing to do.
          if (seen && seen[0] >= lo && seen[1] <= hi) return;
          send({ window: windowAround(view, seen) });
        });
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll);
      return {
        update: (updated) => {
          const state = findKey.getState(updated.state);
          if (state?.stale && !timer) {
            timer = setTimeout(() => {
              timer = undefined;
              send({ recount: {}, window: windowAround(view, visibleRange(view)) });
            }, RECOUNT_AFTER_MS);
          }
        },
        destroy: () => {
          clearTimeout(timer);
          if (frame) cancelAnimationFrame(frame);
          window.removeEventListener('scroll', onScroll);
          window.removeEventListener('resize', onScroll);
        },
      };
    },
  });

/** The positions at the top and the foot of the text in sight, clear of the top bar, the row under the title and the foot line. */
export function visibleRange(view: EditorView): [number, number] | null {
  const box = view.dom.getBoundingClientRect();
  if (box.height === 0) return null;
  const x = Math.min(Math.max(window.innerWidth / 2, box.left + 1), box.right - 1);
  const top = Math.max(box.top + 1, SCROLL_THRESHOLD.top + 2);
  const foot = Math.min(box.bottom - 1, window.innerHeight - SCROLL_THRESHOLD.bottom - 2);
  if (foot <= top) return null;
  const a = view.posAtCoords({ left: x, top })?.pos;
  const b = view.posAtCoords({ left: x, top: foot })?.pos;
  return a === undefined || b === undefined ? null : [Math.min(a, b), Math.max(a, b)];
}

/** What is drawn for the text in sight: a screen of text on each side. The whole text where it cannot be told what is in sight. */
export function windowAround(view: EditorView, seen: [number, number] | null): [number, number] {
  if (!seen) return [0, view.state.doc.content.size];
  return [Math.max(0, seen[0] - PAD), Math.min(view.state.doc.content.size, seen[1] + PAD)];
}

// ── What the bar asks of the plugin ─────────────────────────────────────────

const stateOf = (state: EditorState) => findKey.getState(state);

/** Looks for `options`. The drawn window is the one in sight now. */
export function setOptions(view: EditorView, options: FindOptions) {
  view.dispatch(
    view.state.tr
      .setMeta(findKey, { options, window: windowAround(view, visibleRange(view)) } satisfies Meta)
      .setMeta('addToHistory', false),
  );
}

/** Moves to the match at `index`, which is drawn whether it is in sight or not. */
export function setCurrent(view: EditorView, index: number) {
  const state = stateOf(view.state);
  const match = state?.found.matches[index];
  if (!state || !match) return;
  const [lo, hi] = state.window;
  const window: [number, number] = [Math.min(lo, match.from - 100), Math.max(hi, match.to + 100)];
  view.dispatch(
    view.state.tr.setMeta(findKey, { current: index, window } satisfies Meta).setMeta('addToHistory', false),
  );
}

/** Counts again now: the text may have changed under the matches. */
export function recountNow(view: EditorView) {
  view.dispatch(
    view.state.tr
      .setMeta(findKey, { recount: {}, window: windowAround(view, visibleRange(view)) } satisfies Meta)
      .setMeta('addToHistory', false),
  );
}

export function closeFind(view: EditorView) {
  setOptions(view, NO_OPTIONS);
}

/**
 * What a replacement did. `changed`: the text under the matches was not the text that was found, so nothing was written
 * and the matches were counted again. `lost`: another writer changed the result the person was at, so there is none to
 * replace until they step to one. `unavailable`: the document cannot be edited. `refused`: the editor did not take
 * the change (a limit of the document, which it says itself).
 */
export type Replaced =
  | { done: number }
  | { moved: number }
  | { not: 'changed' | 'lost' | 'unavailable' | 'refused' | 'nothing' | 'unreadable' | 'slow' };

/** The matches that are still what they were, or null: every one of them must be, or none is written. */
function unchanged(doc: PMNode, matches: readonly Match[]): boolean {
  return matches.every((m) => m.to <= doc.content.size && doc.textBetween(m.from, m.to) === m.text);
}

/**
 * Writes `texts` over `matches` as one transaction of the editor, with ONE step for each text block that holds a match, taken from
 * the last block to the first so that the places before stay. A step for each match would be a step for each of ten
 * thousand matches, and the editor's own handling of a transaction (Tiptap's `getChangedRanges`) takes time with the
 * square of the steps. A block's step covers what lies from its first match to its last: what stands between the
 * matches (text with its marks, a footnote marker, a line break, an image) is copied across unchanged, and each
 * replacement takes the marks of its match's first character. A match never runs across two blocks, so a block's
 * matches share one parent.
 */
function write(
  view: EditorView,
  matches: readonly Match[],
  texts: readonly string[],
  near: number,
  shared = false,
): Replaced {
  const { state } = view;
  const tr = state.tr.setStoredMarks(null);
  const doc = state.doc;
  let end = matches.length;
  while (end > 0) {
    // The matches of one block: those from `start` up to `end`.
    const block = doc.resolve(matches[end - 1]!.from).before();
    let start = end - 1;
    while (start > 0 && doc.resolve(matches[start - 1]!.from).before() === block) start -= 1;
    let fragment = Fragment.empty;
    let cursor = matches[start]!.from;
    for (let i = start; i < end; i++) {
      const m = matches[i]!;
      if (m.from > cursor) fragment = fragment.append(doc.slice(cursor, m.from).content);
      // An empty text writes nothing: the block is kept, as it is not `deleteRange`, which takes it where the match was all it held.
      if (texts[i])
        fragment = fragment.append(
          Fragment.from(state.schema.text(texts[i]!, doc.resolve(m.from).marksAcross(doc.resolve(m.to)))),
        );
      cursor = m.to;
    }
    tr.replace(matches[start]!.from, matches[end - 1]!.to, new Slice(fragment, 0, 0));
    end = start;
  }
  tr.setMeta(findKey, { recount: { near }, window: windowAround(view, visibleRange(view)) } satisfies Meta);
  const binding = shared ? bindingOf(view) : undefined;
  if (binding) return writeShared(view, binding, tr, matches, texts, near);
  const before = state.doc;
  view.dispatch(tr);
  // A change that a limit of the document refuses leaves the text as it was.
  return view.state.doc === before ? { not: 'refused' } : { done: matches.length };
}

/** The binding to the shared document, where the editor has one (a stand-in for the view in a test has none). */
function bindingOf(view: EditorView): ProsemirrorBinding | undefined {
  const sync = ySyncPluginKey.getState(view.state) as { binding?: ProsemirrorBinding } | undefined;
  return sync?.binding?.prosemirrorView ? sync.binding : undefined;
}

/** Where a match stands in the shared document: the run of text that holds it, how far in, and the marks of its first character. */
interface Spot {
  text: Y.XmlText;
  at: number;
  attributes: Record<string, unknown>;
}

/**
 * The place of each of `matches` (in order, none across two runs of text) in the shared document, or null where the
 * shared document does not read as `doc` does there. The two are walked together: a block of one is a block of the
 * other in the same order, and a run of text of the shared document holds the characters that follow, up to the next
 * node that is not text. What a match says is read again from the run it is found in.
 */
function locate(binding: ProsemirrorBinding, doc: PMNode, matches: readonly Match[]): Spot[] | null {
  const spots: Spot[] = [];
  const runs = new Map<Y.XmlText, { text: string; ends: number[]; marks: Record<string, unknown>[] }>();
  const readRun = (text: Y.XmlText) => {
    let run = runs.get(text);
    if (!run) {
      run = { text: '', ends: [], marks: [] };
      for (const part of text.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
        // A node that is not text counts one place, as in the text of the editor.
        run.text += typeof part.insert === 'string' ? part.insert : '￼';
        run.ends.push(run.text.length);
        run.marks.push(part.attributes ?? {});
      }
      runs.set(text, run);
    }
    return run;
  };
  const walk = (y: Y.XmlFragment, node: PMNode, start: number): boolean => {
    const kids = y.toArray();
    if (node.isTextblock) {
      let pos = start;
      for (const kid of kids) {
        if (!(kid instanceof Y.XmlText)) {
          pos += 1;
          continue;
        }
        const run = readRun(kid);
        const end = pos + run.text.length;
        let m = matches[spots.length];
        while (m && m.from >= pos && m.from < end) {
          if (m.to > end || run.text.slice(m.from - pos, m.to - pos) !== m.text) return false;
          let i = 0;
          while (run.ends[i]! <= m.from - pos) i += 1;
          spots.push({ text: kid, at: m.from - pos, attributes: run.marks[i]! });
          m = matches[spots.length];
        }
        pos = end;
      }
      return pos === start + node.content.size;
    }
    if (kids.length !== node.childCount) return false;
    let pos = start;
    for (let i = 0; i < kids.length; i++) {
      const child = node.child(i);
      const next = matches[spots.length];
      if (next && next.from < pos + child.nodeSize && !child.isLeaf) {
        const kid = kids[i];
        if (!(kid instanceof Y.XmlElement) || !walk(kid, child, pos + 1)) return false;
      }
      pos += child.nodeSize;
    }
    return true;
  };
  return walk(binding.type, doc, 0) && spots.length === matches.length ? spots : null;
}

/**
 * Writes the replacements to the SHARED DOCUMENT, in one Yjs transaction, and lets the binding bring the editor up to
 * date. The editor's own write does not reach the other writers as the steps it was made of: `@tiptap/y-tiptap` makes
 * one change for each run of text, from its first changed character to its last, deleting what lies between two
 * matches and inserting it again, so that what another writer did there meanwhile is undone when the two meet. Here
 * only the characters of each match are deleted and inserted.
 *
 * THE ORIGIN is the binding's own (`ySyncPluginKey`): the document's undo manager tracks it, so ONE undo of the person
 * gives everything back and nothing of another writer's, and the binding's observer runs on it, as on any change of
 * the shared document, and puts the new text in the editor at once. What the editor's own limits would refuse is asked
 * first, of a copy of the state, since the binding's change is the shared document's and not asked of them.
 */
function writeShared(
  view: EditorView,
  binding: ProsemirrorBinding,
  tr: Transaction,
  matches: readonly Match[],
  texts: readonly string[],
  near: number,
): Replaced {
  const { state } = view;
  // Nothing in this function waits (no await, no timer), and a change of another writer reaches the editor only as a
  // task of its own, so the text that was asked about, found in and written to is the one that stands throughout.
  // The undo manager merges a change into the person's last one when it is made within its capture time of it, as it
  // does for the editor's own write; this write is no different, so a Replace all pressed within half a second of the
  // person's own typing is one undo with it, today and now.
  if (state.applyTransaction(tr).state.doc === state.doc) return { not: 'refused' };
  const spots = locate(binding, state.doc, matches);
  if (!spots) return { not: 'changed' };
  binding.doc.transact(() => {
    // From the last to the first, so that the places before stay.
    for (let i = matches.length - 1; i >= 0; i--) {
      const { text, at, attributes } = spots[i]!;
      text.delete(at, matches[i]!.text.length);
      if (texts[i]) text.insert(at, texts[i]!, attributes);
    }
  }, ySyncPluginKey);
  // The binding has put the text in the editor; if it has not, nothing is said to have been replaced.
  if (view.state.doc === state.doc) return { not: 'refused' };
  view.dispatch(
    view.state.tr
      .setMeta(findKey, { recount: { near }, window: windowAround(view, visibleRange(view)) } satisfies Meta)
      .setMeta('addToHistory', false),
  );
  return { done: matches.length };
}

/** Replaces the current match. */
export function replaceOne(view: EditorView, replacement: string): Replaced {
  if (!view.editable) return { not: 'unavailable' };
  let state = stateOf(view.state);
  if (!state) return { not: 'nothing' };
  if (state.stale) {
    // Another writer's change has moved the matches and they are not counted again. Count them now: the result the
    // person is at is replaced where it is still the same words in the same place, and otherwise nothing is.
    const was = state.found.matches[state.current];
    const heldBack = state.lost;
    const theirs = state.foreign;
    recountNow(view);
    state = stateOf(view.state)!;
    const now = state.found.matches[state.current];
    // With no result the person was at, only another writer's change can have brought one: the person's own typing is not said.
    if (
      was
        ? !now || now.from !== was.from || now.text !== was.text
        : theirs && !heldBack && state.found.matches.length > 0
    ) {
      return { not: state.lost && state.found.matches.length > 0 ? 'lost' : 'changed' };
    }
  }
  const match = state.found.matches[state.current];
  // A result that the person was never shown, or was taken from under them, is not replaced.
  if (!match) {
    const { matches } = state.found;
    if (matches.length === 0) return { not: 'nothing' };
    if (state.lost) return { not: 'lost' };
    // There are results and none is current (the person's own typing took it): the press goes to the one nearest where
    // they stood, shows it, and writes nothing, so that what is replaced next is a result the person has seen.
    const at = closest(matches, view.state.selection.from);
    setCurrent(view, at);
    return { moved: at };
  }
  if (!unchanged(view.state.doc, [match])) {
    recountNow(view);
    return { not: 'changed' };
  }
  const texts = replacementsFor(view.state.doc, [match], state.options, replacement);
  if (texts === 'slow') return { not: 'slow' };
  if (!texts) {
    recountNow(view);
    return { not: 'unreadable' };
  }
  return write(view, [match], texts, match.from + texts[0]!.length);
}

/** Replaces every match, in one transaction. */
export function replaceAll(view: EditorView, replacement: string): Replaced {
  if (!view.editable) return { not: 'unavailable' };
  let state = stateOf(view.state);
  if (!state) return { not: 'nothing' };
  if (state.stale) {
    // Counted again now. Where another writer's change has added or taken away a result, the person is told and asks once more.
    const was = state.found.matches;
    recountNow(view);
    state = stateOf(view.state)!;
    const now = state.found.matches;
    if (now.length !== was.length || now.some((m, i) => m.from !== was[i]!.from || m.text !== was[i]!.text)) {
      return { not: 'changed' };
    }
  }
  if (state.found.matches.length === 0) return { not: 'nothing' };
  // Nothing is written over text that moved while the person looked: the matches are counted again and the person asks once more.
  if (!unchanged(view.state.doc, state.found.matches)) {
    recountNow(view);
    return { not: 'changed' };
  }
  const texts = replacementsFor(view.state.doc, state.found.matches, state.options, replacement);
  if (texts === 'slow') return { not: 'slow' };
  if (!texts) {
    recountNow(view);
    return { not: 'unreadable' };
  }
  return write(view, state.found.matches, texts, state.found.matches[0]!.from, true);
}
