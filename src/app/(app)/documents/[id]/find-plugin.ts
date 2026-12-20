// The matches of find and replace in the text (FR-ED-50), as the editor holds them.
//
// NOTHING IS WRITTEN. A match is a decoration: an inline span that carries an attribute and takes its look from
// ./find.module.css. The matches are not stored, not sent, and not part of the document, so another writer sees
// none of yours, and the document's schema is not touched. Only `replaceOne` and `replaceAll` change the text, and
// each is one transaction, so one undo gives the text back.
//
// COST. Counting the matches reads the text and draws nothing, and is the same for ten matches or ten thousand.
// Drawing is not: a span for each of ten thousand matches takes the browser a long time to lay out. So the plugin
// draws the matches in sight and a screen of text beyond them (`window`), and redraws when the page scrolls.
//
// ANOTHER WRITER. When the text changes, the matches are moved with it at once (a match whose text was taken out
// is dropped) and counted again after a short quiet (`RECOUNT_AFTER_MS`). A replacement never trusts the moved
// places: it reads the text that stands in each and writes only where it is still the text that was found.
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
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

function search(doc: PMNode, options: FindOptions, near: number, window: [number, number]): FindState {
  const found = options.query ? findMatches(doc, options) : NONE;
  const current = nearest(found.matches, near);
  return {
    options,
    found,
    current,
    window,
    stale: false,
    decorations: draw(doc, found.matches, current, window),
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
          const near = meta.recount.near ?? value.found.matches[value.current]?.from ?? state.selection.from;
          return search(state.doc, value.options, near, meta.window ?? value.window);
        }
        if (!tr.docChanged && (meta?.current !== undefined || meta?.window)) {
          const current = meta.current ?? value.current;
          const window = meta.window ?? value.window;
          return {
            ...value,
            current,
            window,
            decorations: draw(state.doc, value.found.matches, current, window),
          };
        }
        if (!tr.docChanged || !value.options.query) return value;
        // Moved with the text: a match whose edges were taken out is dropped, and the one the person is at is kept.
        const was = value.found.matches[value.current];
        const moved: Match[] = [];
        for (const m of value.found.matches) {
          const from = tr.mapping.mapResult(m.from, 1);
          const to = tr.mapping.mapResult(m.to, -1);
          if (!from.deleted && !to.deleted && to.pos > from.pos)
            moved.push({ from: from.pos, to: to.pos, text: m.text });
        }
        const at = was
          ? moved.findIndex((m) => m.text === was.text && m.from === tr.mapping.map(was.from, 1))
          : -1;
        const window: [number, number] = [tr.mapping.map(value.window[0]), tr.mapping.map(value.window[1])];
        return {
          ...value,
          found: { ...value.found, matches: moved },
          current: at,
          window,
          stale: true,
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
 * and the matches were counted again. `unavailable`: the document cannot be edited. `refused`: the editor did not take
 * the change (a limit of the document, which it says itself).
 */
export type Replaced =
  { done: number } | { not: 'changed' | 'unavailable' | 'refused' | 'nothing' | 'unreadable' };

/** The matches that are still what they were, or null: every one of them must be, or none is written. */
function unchanged(doc: PMNode, matches: readonly Match[]): boolean {
  return matches.every((m) => m.to <= doc.content.size && doc.textBetween(m.from, m.to) === m.text);
}

/** Writes `texts` over `matches`, from the end so that the places before stay, as one transaction. */
function write(
  view: EditorView,
  matches: readonly Match[],
  texts: readonly string[],
  near: number,
): Replaced {
  const { state } = view;
  const tr = state.tr.setStoredMarks(null);
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i]!;
    const text = texts[i]!;
    // Not `insertText` with an empty text, which is `deleteRange` and takes the block too where the match was all it held.
    if (!text) tr.delete(m.from, m.to);
    else
      tr.replaceWith(
        m.from,
        m.to,
        state.schema.text(text, tr.doc.resolve(m.from).marksAcross(tr.doc.resolve(m.to))),
      );
  }
  tr.setMeta(findKey, { recount: { near }, window: windowAround(view, visibleRange(view)) } satisfies Meta);
  const before = state.doc;
  view.dispatch(tr);
  // A change that a limit of the document refuses leaves the text as it was.
  return view.state.doc === before ? { not: 'refused' } : { done: matches.length };
}

/** Replaces the current match. */
export function replaceOne(view: EditorView, replacement: string): Replaced {
  if (!view.editable) return { not: 'unavailable' };
  const state = stateOf(view.state);
  const match = state?.found.matches[state.current];
  if (!state || !match) return { not: 'nothing' };
  if (state.stale || !unchanged(view.state.doc, [match])) {
    recountNow(view);
    return { not: 'changed' };
  }
  const texts = replacementsFor(view.state.doc, [match], state.options, replacement);
  if (!texts) {
    recountNow(view);
    return { not: 'unreadable' };
  }
  return write(view, [match], texts, match.from + texts[0]!.length);
}

/** Replaces every match, in one transaction. */
export function replaceAll(view: EditorView, replacement: string): Replaced {
  if (!view.editable) return { not: 'unavailable' };
  const state = stateOf(view.state);
  if (!state || state.found.matches.length === 0) return { not: 'nothing' };
  // Nothing is written over text that moved while the person looked: the matches are counted again and the person asks once more.
  if (state.stale || !unchanged(view.state.doc, state.found.matches)) {
    recountNow(view);
    return { not: 'changed' };
  }
  const texts = replacementsFor(view.state.doc, state.found.matches, state.options, replacement);
  if (!texts) {
    recountNow(view);
    return { not: 'unreadable' };
  }
  return write(view, state.found.matches, texts, state.found.matches[0]!.from);
}
