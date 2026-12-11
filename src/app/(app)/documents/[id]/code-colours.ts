// The syntax colours of code blocks (FR-ED-03), shown however long the block
// (the owner's decision of 18 October 2026, register row D193, which retires
// the limit of D133 and reduces the fallback of D183).
//
// Only the lines near the visible part of a block are coloured: its window,
// the visible lines and `CODE_COLOURS_MARGIN` lines either side, and never
// more than `CODE_COLOURS_WINDOW_MOST` characters. highlight.js cannot resume
// a colouring, but a colouring that ends in the language's top mode
// (`!result._top.parent`) ends where a fresh start is exact. Such restart
// points are collected from the start of each block, about every
// `CODE_COLOURS_EVERY` lines, in idle slices; a window is coloured from the
// point before it, and so as a colouring of the whole block would colour it.
// Where that point is not yet collected, or is further back than
// `CODE_COLOURS_FROM_POINT_MOST` characters, the window is coloured from its
// own start: provisional colours, which settle when the points reach it.
//
// A key colours again only its own block: the points after the edit are
// dropped, the code from the point before it to the next point is coloured
// again (where that is no longer than `CODE_COLOURS_FROM_POINT_MOST`), and if
// the grammar is back in its top mode there the later points stand, moved by
// the edit; then the window. A change from another client (which replaces the
// whole document) is found again by the text of the code blocks and by their
// order, and leaves a window alone when it lies outside it.
//
// So no colouring is given more than `CODE_COLOURS_FROM_POINT_MOST`
// characters, and one step of the idle work no more than
// `CODE_COLOURS_STEP_MOST`. Where the grammar does not come back to its top
// mode at the end of a line within that many characters (a long comment, a
// long single line, a long script inside HTML), no point is found past it,
// and the windows past it keep their provisional colours. And no colouring
// is used that took longer than `CODE_COLOURS_LONGEST` (D183): the block is
// shown without colours, and its header says so.
//
// The decorations are made afresh at each change from the coloured pieces,
// which are kept to `CODE_COLOURS_PIECES_MOST` beyond the window that crosses
// it: blocks far from the view lose their colours, those that come into view
// are coloured while there is room, and on opening the first blocks are, in
// order, while there is room. In a document dense with long blocks, a block
// in view past that room is shown without colours, and nothing says so.
//
// The ceilings left: each change reads the code of every block (its text,
// compared with what it was), so a change costs time in proportion to all
// the code of the document, which its limits bound at 5 MB. And where the
// grammar does not come back to its top mode at the end of a line within
// `CODE_COLOURS_STEP_MOST` characters, no restart point is found past there:
// the windows past it keep their provisional colours, coloured from their
// own start, for as long as the block is open. That is the price of a bound
// on every step.
//
// The colours are inline decorations with the classes highlight.js writes
// (`hljs-*`), so the design package's code.css colours them as before.
import HighlightJS from 'highlight.js/lib/core';
import { common } from 'lowlight';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { SCROLL_THRESHOLD } from './status-room.ts';

/**
 * The colourer: highlight.js, pinned exactly (D193), with the languages of
 * lowlight's common set (D46). Exported for the tests, which watch it.
 */
export const codeHighlighter = HighlightJS.newInstance();
for (const [name, grammar] of Object.entries(common)) codeHighlighter.registerLanguage(name, grammar);

/** Lines coloured either side of the visible lines (D193, the owner's V1). */
export const CODE_COLOURS_MARGIN = 100;
/** The window moves when the visible lines come within this many lines of its edge. */
export const CODE_COLOURS_NEAR = 50;
/** Lines between restart points, at least. */
export const CODE_COLOURS_EVERY = 64;
/** The time of one slice of idle work, in milliseconds. */
export const CODE_COLOURS_SLICE = 8;
/**
 * The longest window, in characters: 240 lines of 80. Chosen here, as are the
 * two below, so that one key colours at most twice
 * `CODE_COLOURS_FROM_POINT_MOST` characters, a few milliseconds of ordinary
 * code; the owner's to approve.
 */
export const CODE_COLOURS_WINDOW_MOST = 20_000;
/** The longest colouring, in characters: a window coloured from a point further back is provisional. */
export const CODE_COLOURS_FROM_POINT_MOST = 40_000;
/**
 * The most coloured pieces kept across the windows of all blocks, beyond the
 * one window that crosses it: the decorations are made afresh from them at
 * each change. A block far from the view (more than a window's height away)
 * loses its colours, and one that comes into view is coloured while there is
 * room. Chosen here, the owner's to approve: some ten milliseconds of making.
 */
export const CODE_COLOURS_PIECES_MOST = 20_000;
/** The longest step of the idle work, in characters. */
export const CODE_COLOURS_STEP_MOST = 16_000;
/**
 * The longest one colouring may take, in milliseconds, before the block is
 * shown without colours (D183, 16 October 2026: 200, seven times the dearest
 * ordinary colouring of 50 KB). Its length is bounded above, so only a
 * grammar slow on what it is given gets here.
 */
export const CODE_COLOURS_LONGEST = 200;
/**
 * A block longer than this, in characters, moves its window only when
 * scrolling stops (D193, V1, "in a very large block"). The row gives no
 * number: chosen here, the owner's to approve.
 */
export const CODE_COLOURS_VERY_LARGE = 100_000;
/** How long scrolling has been still before it counts as stopped, in milliseconds. */
const SCROLL_STOPPED = 150;

/**
 * What the header of a code block says while its colours are not shown
 * because its grammar threw or took too long (D183, as D193 keeps it). The
 * owner's words of 18 October 2026 (C1).
 */
export const CODE_NOT_COLOURED =
  'Syntax colours are not shown in this code block. Colouring its code took too long or could not complete. Reopen the document to try again.';

/** A coloured piece: from, to (offsets in the block's text), and its classes. */
export type Span = readonly [number, number, string];

// ── Lines ───────────────────────────────────────────────────────────────────

/** The start of the line `lines` lines after the one holding `at`, or the end of the text. */
export function linesAfter(text: string, at: number, lines: number) {
  for (let i = 0; i < lines; i += 1) {
    const end = text.indexOf('\n', at);
    if (end === -1) return text.length;
    at = end + 1;
  }
  return at;
}

/** The start of the line `lines` lines before the one holding `at`. */
export function linesBefore(text: string, at: number, lines: number) {
  at = text.lastIndexOf('\n', at - 1) + 1;
  for (let i = 0; i < lines && at > 0; i += 1) at = text.lastIndexOf('\n', at - 2) + 1;
  return at;
}

/**
 * [from, to), shortened to `CODE_COLOURS_WINDOW_MOST` characters around what
 * is seen, [seenFrom, seenTo), where it is longer.
 */
function bounded(from: number, to: number, seenFrom = from, seenTo = from): [number, number] {
  if (to - from <= CODE_COLOURS_WINDOW_MOST) return [from, to];
  const spare = Math.max(0, CODE_COLOURS_WINDOW_MOST - (seenTo - seenFrom));
  const start = Math.max(from, seenFrom - Math.floor(spare / 2));
  return [start, Math.min(to, start + CODE_COLOURS_WINDOW_MOST)];
}

// ── Colouring ───────────────────────────────────────────────────────────────

// What highlight.js keeps of a colouring, which its types do not show: the
// tree of scopes, and the mode it ended in. The tests hold both to what is
// relied on here.
interface TokenNode {
  scope?: string;
  children: (string | TokenNode)[];
}
interface Inside {
  _top: { parent?: unknown };
  _emitter: { rootNode: TokenNode };
  errorRaised?: Error;
}

// The classes of a scope as lowlight writes them: `title.function` is
// `hljs-title function_`, and code of another language inside is named by it.
const classesOf = (scope: string) =>
  scope.startsWith('language:')
    ? scope.slice('language:'.length)
    : scope
        .split('.')
        .map((part, at) => (at ? part + '_'.repeat(at) : `hljs-${part}`))
        .join(' ');

function walk(node: TokenNode, at: number, classes: string, out: Span[]): number {
  for (const child of node.children) {
    if (typeof child !== 'string') {
      at = walk(child, at, child.scope ? `${classes} ${classesOf(child.scope)}`.trim() : classes, out);
      continue;
    }
    const last = out[out.length - 1];
    if (classes && child.length) {
      // One piece for text of the same classes that follows on.
      if (last && last[1] === at && last[2] === classes)
        out[out.length - 1] = [last[0], at + child.length, classes];
      else out.push([at, at + child.length, classes]);
    }
    at += child.length;
  }
  return at;
}

/** The clock colourings are timed by; the tests replace it. */
export const clock = { now: () => performance.now() };

/**
 * Colours `text` from `from` to `to` in `language`, as a colouring that starts
 * at `from` in the top mode. `top`: whether it ends in the top mode. Throws
 * where the grammar threw (highlight.js catches it and says so in the
 * result), and where the colouring took longer than `CODE_COLOURS_LONGEST`.
 */
export function colour(language: string, text: string, from: number, to: number, spans = true) {
  const start = clock.now();
  const result = codeHighlighter.highlight(text.slice(from, to), {
    language,
    ignoreIllegals: true,
  }) as unknown as Inside;
  if (result.errorRaised) throw result.errorRaised;
  if (clock.now() - start > CODE_COLOURS_LONGEST) throw new Error('The colouring took too long.');
  const out: Span[] = [];
  if (spans) walk(result._emitter.rootNode, from, '', out);
  return { spans: out, top: !result._top.parent };
}

// ── Restart points ──────────────────────────────────────────────────────────

/**
 * The restart points of one text in one language: offsets of line starts
 * where a colouring from the start of the text is in the top mode, so that a
 * colouring from any of them is exact. Collected from the start, a step at a
 * time; a cache of the text, so shared by every state that holds the same text.
 */
export class Restarts {
  points = [0];
  done = false;
  failed = false;
  /** No point is found after the last within a step: collecting stops there. */
  stuck = false;
  // Lines in the next step, doubled while the grammar is not back in its top
  // mode; and where the last step from the last point ended.
  private stride = CODE_COLOURS_EVERY;
  private tried = 0;
  readonly language: string;
  readonly text: string;
  constructor(language: string, text: string) {
    this.language = language;
    this.text = text;
    if (!text.length) this.done = true;
  }
  /** Whether there is more to collect. */
  get collecting() {
    return !this.done && !this.failed && !this.stuck;
  }
  /** The last point at or before `at`. */
  before(at: number) {
    const { points } = this;
    let low = 0;
    let high = points.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (points[mid]! <= at) low = mid;
      else high = mid - 1;
    }
    return points[low]!;
  }
  /** Collects towards the next point: one colouring of at most `CODE_COLOURS_STEP_MOST` characters. */
  step() {
    if (!this.collecting) return;
    const from = this.points[this.points.length - 1]!;
    let to = linesAfter(this.text, from, this.stride);
    if (to - from > CODE_COLOURS_STEP_MOST)
      to = this.text.lastIndexOf('\n', from + CODE_COLOURS_STEP_MOST - 1) + 1;
    if (to <= from || to <= this.tried) {
      this.stuck = true;
      return;
    }
    try {
      const { top } = colour(this.language, this.text, from, to, false);
      if (to === this.text.length) this.done = true;
      else if (top) {
        this.points.push(to);
        this.stride = CODE_COLOURS_EVERY;
        this.tried = 0;
      } else {
        this.tried = to;
        this.stride *= 2;
      }
    } catch {
      this.failed = true;
    }
  }
  /**
   * The points of `text`, which is this text with [start, oldEnd) replaced by
   * [start, newEnd). The points up to the edit stand; the code from the point
   * before it to the next point after it is coloured again, and if the grammar
   * is back in its top mode there, the later points stand too, moved. Throws
   * where the grammar threw.
   */
  edited(text: string, start: number, oldEnd: number, newEnd: number) {
    const next = new Restarts(this.language, text);
    const shift = newEnd - oldEnd;
    const kept = this.points.filter((point) => point <= start);
    next.points = kept;
    next.done = !text.length;
    // A point is a line start: the first after the edit that still is one.
    const after = this.points.findIndex((point) => point > oldEnd);
    if (after === -1) return { restarts: next, back: Infinity };
    const from = kept[kept.length - 1]!;
    const back = this.points[after]! + shift;
    if (back - from > CODE_COLOURS_FROM_POINT_MOST || !colour(this.language, text, from, back, false).top)
      return { restarts: next, back: Infinity };
    next.points = kept.concat(this.points.slice(after).map((point) => point + shift));
    next.done = this.done;
    next.stuck = this.stuck;
    next.stride = this.stride;
    next.tried = this.tried && this.tried + shift;
    return { restarts: next, back };
  }
}

// ── The blocks ──────────────────────────────────────────────────────────────

/** What is known of one code block: its text, its points, and its coloured window. */
export interface Block {
  readonly pos: number;
  readonly language: string;
  readonly text: string;
  readonly restarts: Restarts;
  /** The window, offsets in the text. */
  readonly from: number;
  readonly to: number;
  readonly spans: readonly Span[];
  /** Whether the window was coloured from a restart point. */
  readonly exact: boolean;
  /** Whether a colouring threw or took too long: no colours until the document is opened again. */
  readonly failed: boolean;
  /** Whether the window is coloured: false for a block far from the view, or past the pieces of `CODE_COLOURS_PIECES_MOST`. */
  readonly shown: boolean;
}

/** A block without its colours, until it comes into view. */
const hidden = (block: Block): Block => ({ ...block, spans: [], exact: true, shown: false });

/** The coloured pieces of these blocks. */
const piecesOf = (blocks: readonly Block[]) => blocks.reduce((sum, block) => sum + block.spans.length, 0);

/** Whether the window of `block` can be coloured from a restart point. */
const nearPoint = (block: Pick<Block, 'restarts' | 'from' | 'to'>) =>
  block.to - block.restarts.before(block.from) <= CODE_COLOURS_FROM_POINT_MOST;

/** Colours a block's window from the point before it, or, where that is too far, from its own start. */
function coloured(block: Omit<Block, 'spans' | 'exact' | 'shown'>): Block {
  if (block.failed || block.language === 'plaintext')
    return { ...block, spans: [], exact: true, shown: true };
  const { restarts, from, to, text } = block;
  const exact = nearPoint(block);
  try {
    const { spans } = colour(block.language, text, exact ? restarts.before(from) : from, to);
    return { ...block, spans: spans.filter((span) => span[1] > from), exact, shown: true };
  } catch {
    return { ...block, failed: true, spans: [], exact: true, shown: true };
  }
}

/** A block first met: its first lines, as if the top of it were seen; coloured where `shown`. */
function fresh(pos: number, language: string, text: string, shown: boolean): Block {
  const [from, to] = bounded(0, linesAfter(text, 0, 2 * CODE_COLOURS_MARGIN));
  const block = { pos, language, text, restarts: new Restarts(language, text), from, to, failed: false };
  return shown ? coloured(block) : hidden({ ...block, spans: [], exact: true, shown: false });
}

/** Colours, in order, the blocks `which` picks while the pieces of all of them are fewer than `CODE_COLOURS_PIECES_MOST`. */
function withinPieces(blocks: Block[], which: (block: Block, at: number) => Block | null) {
  let pieces = piecesOf(blocks);
  blocks.forEach((block, at) => {
    if (pieces >= CODE_COLOURS_PIECES_MOST) return;
    const next = which(block, at);
    if (!next) return;
    pieces += next.spans.length - block.spans.length;
    blocks[at] = next;
  });
  return blocks;
}

/** The block `was`, its text now `text`: the edit found by the text the two share at their ends. */
function edited(was: Block, pos: number, text: string): Block {
  // A block whose colouring failed is not coloured again until the document is opened again.
  if (was.failed) return { ...was, pos, text, restarts: new Restarts(was.language, text) };
  const old = was.text;
  const most = Math.min(old.length, text.length);
  let start = 0;
  while (start < most && old.charCodeAt(start) === text.charCodeAt(start)) start += 1;
  let end = 0;
  while (
    end < most - start &&
    old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)
  )
    end += 1;
  const oldEnd = old.length - end;
  const newEnd = text.length - end;
  const shift = newEnd - oldEnd;
  let restarts: Restarts;
  let back: number;
  try {
    ({ restarts, back } = was.restarts.edited(text, start, oldEnd, newEnd));
  } catch {
    return { ...was, pos, text, restarts: new Restarts(was.language, text), spans: [], failed: true };
  }
  const base = { pos, language: was.language, text, restarts, failed: was.failed };
  // Out of view: not coloured.
  if (!was.shown)
    return { ...was, ...base, ...bounds(Math.min(was.from, text.length), Math.min(was.to, text.length)) };
  // After the window, which does not reach the end: nothing of it changes.
  if (start >= was.to && was.to < old.length) return { ...was, ...base };
  // Before it, and the grammar back in its top mode before it: the same
  // colours, moved.
  if (oldEnd <= was.from && start < was.from) {
    const from = was.from + shift;
    const to = was.to + shift;
    if (back <= from) {
      const spans = was.spans.map(([a, b, classes]): Span => [a + shift, b + shift, classes]);
      return { ...base, from, to, spans, exact: was.exact, shown: true };
    }
    return coloured({ ...base, from, to });
  }
  // In it: the window stays where it was, and is coloured again. (It does
  // not grow to hold an edit that runs past it: the page measures what is
  // visible after every change, and moves it.)
  const from = Math.min(was.from, text.length);
  const to = was.to === old.length ? text.length : Math.min(text.length, Math.max(from, was.to + shift));
  return coloured({ ...base, ...bounds(from, to) });
}
const bounds = (from: number, to: number) => {
  const [a, b] = bounded(from, to);
  return { from: a, to: b };
};

/** Where the window of `block` goes for the visible part [seenFrom, seenTo), or null where it stays. */
export function moved(block: Block, seenFrom: number, seenTo: number): [number, number] | null {
  const { text } = block;
  const quarter = CODE_COLOURS_WINDOW_MOST / 4;
  const nearFrom = Math.max(linesBefore(text, seenFrom, CODE_COLOURS_NEAR), seenFrom - quarter);
  const nearTo = Math.min(linesAfter(text, seenTo, CODE_COLOURS_NEAR), seenTo + quarter);
  if (block.from <= nearFrom && block.to >= nearTo) return null;
  const to = bounded(
    linesBefore(text, seenFrom, CODE_COLOURS_MARGIN),
    linesAfter(text, seenTo, CODE_COLOURS_MARGIN),
    seenFrom,
    seenTo,
  );
  return to[0] === block.from && to[1] === block.to ? null : to;
}

// ── The plugin ──────────────────────────────────────────────────────────────

/** What a transaction may tell the plugin. */
export type Meta =
  /**
   * The visible part of blocks, as offsets in each block's text; and, where
   * given, the blocks near the view, the others losing their colours.
   */
  | { visible: { pos: number; from: number; to: number }[]; near?: number[] }
  /** The idle work collected points: settle provisional windows that they reach. */
  | { settle: true };

export interface CodeColoursState {
  readonly blocks: readonly Block[];
  readonly decorations: DecorationSet;
}

export const codeColoursKey = new PluginKey<CodeColoursState>('codeColours');

/** The code blocks of a document, in order. */
function codeBlocks(doc: PMNode) {
  const found: { pos: number; node: PMNode }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') found.push({ pos, node });
    return !node.isTextblock;
  });
  return found;
}

/**
 * The decorations of every block, made afresh: their number is bounded by
 * the windows, and taking pieces out of a set one by one costs the square of
 * their number.
 */
function decorationsOf(doc: PMNode, blocks: readonly Block[]) {
  return DecorationSet.create(
    doc,
    blocks.flatMap((block) => {
      const start = block.pos + 1;
      if (block.failed)
        return [Decoration.node(block.pos, start + block.text.length + 1, {}, { codeColoursFailed: true })];
      return block.spans.map(([from, to, classes]) =>
        Decoration.inline(start + from, start + to, { class: classes }),
      );
    }),
  );
}

/** Whether a step of the transaction touched the range [from, to) of the document before it. */
function touched(tr: Transaction, from: number, to: number) {
  for (const map of tr.mapping.maps) {
    let hit = false;
    map.forEach((oldStart, oldEnd) => {
      if (oldStart <= to && oldEnd >= from) hit = true;
    });
    if (hit) return true;
    from = map.map(from, 1);
    to = map.map(to, -1);
  }
  return false;
}

/** The old blocks each new one continues: the same text first, then the rest in order. */
function paired(old: readonly Block[], now: readonly string[]) {
  const pairs = new Array<Block | undefined>(now.length);
  const left = new Set(old);
  const byText = new Map<string, Block[]>();
  for (const block of old) byText.set(block.text, [...(byText.get(block.text) ?? []), block]);
  now.forEach((text, at) => {
    const same = byText.get(text)?.find((block) => left.has(block));
    if (same) left.delete((pairs[at] = same));
  });
  const rest = [...left];
  now.forEach((_, at) => (pairs[at] ??= rest.shift()));
  return pairs;
}

/**
 * The plugin, given how a block's language is read from its attribute
 * (`language`, which names one of the list or `plaintext`).
 */
export function codeColours(language: (given: unknown) => string) {
  function rematch(prev: CodeColoursState, tr: Transaction) {
    const now = codeBlocks(tr.doc);
    const texts = now.map(({ node }) => node.textContent);
    const pairs = paired(prev.blocks, texts);
    let changed = now.length !== prev.blocks.length;
    const added = new Set<number>();
    const blocks = now.map(({ pos, node }, at): Block => {
      const was = pairs[at];
      const lang = language(node.attrs.language);
      const text = texts[at]!;
      changed ||= was !== prev.blocks[at];
      if (!was || was.language !== lang) {
        changed = true;
        added.add(at);
        return fresh(pos, lang, text, false);
      }
      if (was.text === text) {
        changed ||= touched(tr, was.pos, was.pos + node.nodeSize);
        return was.pos === pos ? was : { ...was, pos };
      }
      changed = true;
      return edited(was, pos, text);
    });
    // Blocks added: coloured while the pieces allow, the rest when they come into view.
    if (added.size) withinPieces(blocks, (block, at) => (added.has(at) ? coloured(block) : null));
    return {
      blocks,
      decorations: changed ? decorationsOf(tr.doc, blocks) : prev.decorations.map(tr.mapping, tr.doc),
    };
  }

  return new Plugin<CodeColoursState>({
    key: codeColoursKey,
    state: {
      init(_, state) {
        // The first blocks while the pieces allow; the others when they come into view.
        const blocks = withinPieces(
          codeBlocks(state.doc).map(({ pos, node }) =>
            fresh(pos, language(node.attrs.language), node.textContent, false),
          ),
          (block) => coloured(block),
        );
        return { blocks, decorations: decorationsOf(state.doc, blocks) };
      },
      apply(tr, prev) {
        const meta = tr.getMeta(codeColoursKey) as Meta | undefined;
        if (!tr.docChanged && !meta) return prev;
        const next = tr.docChanged ? rematch(prev, tr) : prev;
        if (!meta) return next;
        let blocks: Block[];
        if ('settle' in meta)
          blocks = next.blocks.map((block) => {
            if (block.restarts.failed && !block.failed) return { ...block, failed: true, spans: [] };
            return block.shown && !block.exact && nearPoint(block) ? coloured(block) : block;
          });
        else {
          // Blocks far from the view lose their colours first, so that the
          // pieces go to the blocks in it.
          // A coloured window moves as before; a block coming into view is
          // coloured while the pieces allow.
          const { near, visible } = meta;
          const place = (block: Block) => {
            const seen = visible.find((each) => each.pos === block.pos);
            const to = seen && moved(block, seen.from, seen.to);
            return { seen, to };
          };
          blocks = next.blocks.map((block) => {
            if (near && block.shown && !block.failed && !near.includes(block.pos)) return hidden(block);
            const { to } = place(block);
            return block.shown && to ? coloured({ ...block, from: to[0], to: to[1] }) : block;
          });
          withinPieces(blocks, (block) => {
            const { seen, to } = place(block);
            if (block.shown || !seen) return null;
            return coloured({ ...block, from: to?.[0] ?? block.from, to: to?.[1] ?? block.to });
          });
        }
        const changed = blocks.some((block, at) => block !== next.blocks[at]);
        return changed ? { blocks, decorations: decorationsOf(tr.doc, blocks) } : next;
      },
    },
    props: {
      decorations: (state) => codeColoursKey.getState(state)!.decorations,
    },
    view: (view) => watch(view),
  });
}

// ── The page: what is visible, and the idle work ────────────────────────────

/** Runs every step of the idle work at once (for the tests: the page runs it in slices). */
export function collectAll(state: EditorState) {
  for (const block of codeColoursKey.getState(state)!.blocks)
    while (!block.failed && block.restarts.collecting) block.restarts.step();
}

/** The first position in [from, to) for which `past` holds, or `to`: found by halving, as it holds from there on. */
function firstWhere(from: number, to: number, past: (pos: number) => boolean) {
  while (from < to) {
    const middle = (from + to) >> 1;
    if (past(middle)) to = middle;
    else from = middle + 1;
  }
  return from;
}

function watch(view: EditorView) {
  let frame = 0;
  let stopped: ReturnType<typeof setTimeout> | undefined;
  let idle = 0;
  const idleCallbacks = typeof requestIdleCallback === 'function';

  /**
   * Tells the plugin of the visible part of each block whose window should
   * move or which should be coloured, and of the blocks near the view: within
   * a window's height of it.
   */
  function measure(still: boolean) {
    frame = 0;
    const height = window.innerHeight;
    const visible: { pos: number; from: number; to: number }[] = [];
    const near: number[] = [];
    let far = false;
    for (const block of codeColoursKey.getState(view.state)!.blocks) {
      const element = view.nodeDOM(block.pos);
      const code = element instanceof HTMLElement ? (element.querySelector('code') ?? element) : null;
      const box = code?.getBoundingClientRect();
      const close = !!box && box.bottom > -height && box.top < 2 * height;
      // While scrolling, a very large block is left as it is.
      const waits = block.text.length > CODE_COLOURS_VERY_LARGE && !still;
      if (close || (waits && block.shown)) near.push(block.pos);
      else if (block.shown && !block.failed) far = true;
      if (!code || !box || waits) continue;
      // What a person sees lies between the two bars (./status-room.ts).
      const top = Math.max(box.top, SCROLL_THRESHOLD.top);
      const bottom = Math.min(box.bottom, height - SCROLL_THRESHOLD.bottom);
      if (bottom <= top) continue;
      // Where something lies over a point, `posAtCoords` finds no text there and tries a text node a character at a
      // time: seconds in a long block. So it is asked only where the block is what lies at the point, which a bar not
      // yet measured, a toolbar or a dialog may not leave so; otherwise the position is found the other way round.
      const clear = (left: number, y: number) => code.contains(document.elementFromPoint(left, y));
      const start = block.pos + 1;
      const end = start + block.text.length;
      const first = clear(box.left + 1, top + 1)
        ? view.posAtCoords({ left: box.left + 1, top: top + 1 })?.pos
        : firstWhere(start, end, (pos) => view.coordsAtPos(pos).bottom > top);
      const last = clear(box.right - 1, bottom - 1)
        ? view.posAtCoords({ left: box.right - 1, top: bottom - 1 })?.pos
        : firstWhere(start, end, (pos) => view.coordsAtPos(pos).top >= bottom);
      if (first === undefined || last === undefined) continue;
      const inside = (pos: number) => Math.min(Math.max(pos - start, 0), block.text.length);
      const seen = { pos: block.pos, from: inside(first), to: inside(last) };
      if ((!block.shown && !block.failed) || moved(block, seen.from, seen.to)) visible.push(seen);
    }
    if (visible.length || far)
      view.dispatch(view.state.tr.setMeta(codeColoursKey, { visible, near } satisfies Meta));
  }
  const soon = () => (frame ||= requestAnimationFrame(() => measure(false)));
  function scrolled() {
    soon();
    clearTimeout(stopped);
    stopped = setTimeout(() => measure(true), SCROLL_STOPPED);
  }

  /** One slice of collecting points, the blocks whose windows are provisional first. */
  function work() {
    idle = 0;
    const until = performance.now() + CODE_COLOURS_SLICE;
    const blocks = [...codeColoursKey.getState(view.state)!.blocks].sort(
      (a, b) => Number(a.exact) - Number(b.exact),
    );
    for (const block of blocks) {
      while (!block.failed && block.restarts.collecting && performance.now() < until) block.restarts.step();
    }
    const settle = blocks.some(
      (block) => (block.restarts.failed && !block.failed) || (!block.exact && nearPoint(block)),
    );
    if (settle) view.dispatch(view.state.tr.setMeta(codeColoursKey, { settle: true } satisfies Meta));
    later();
  }
  function later() {
    if (idle) return;
    const left = codeColoursKey
      .getState(view.state)!
      .blocks.some((block) => !block.failed && block.restarts.collecting);
    if (!left) return;
    idle = idleCallbacks ? requestIdleCallback(work, { timeout: 1000 }) : window.setTimeout(work, 1);
  }

  window.addEventListener('scroll', scrolled, { capture: true, passive: true });
  window.addEventListener('resize', scrolled, { passive: true });
  soon();
  later();
  return {
    update(_: EditorView, prev: EditorState) {
      if (view.state.doc !== prev.doc) soon();
      later();
    },
    destroy() {
      window.removeEventListener('scroll', scrolled, { capture: true });
      window.removeEventListener('resize', scrolled);
      cancelAnimationFrame(frame);
      clearTimeout(stopped);
      if (idleCallbacks) cancelIdleCallback(idle);
      else clearTimeout(idle);
    },
  };
}
