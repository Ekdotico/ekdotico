// The search of find and replace (FR-ED-50): where the matches of a query are in a document, and what a
// replacement writes in their place. Pure: it reads a document and writes nothing, and holds no state.
//
// WHERE IT LOOKS. Every text block: paragraphs, headings, list items, the cells of tables, their captions, quotations,
// callouts, code, and the entries of footnotes. A match never runs across two blocks, and never across a thing that
// is no text (a footnote's marker, a line break): a text block is cut into RUNS at each such thing, and each run is
// searched alone. So a replacement can never take a marker out, and a word is never found half on each side of one.
// The caption of an image is an attribute and not text, and is not searched.
//
// A SCOPE narrows that to one part of the document (D1064, with /4's six choices): see `placeOf` for which block
// is in which. Every block is in exactly one part, so the five parts together are everywhere.
//
// WHAT IT BOUNDS. A search stops at `MOST_MATCHES`, and a regular expression stops where it has used `STEP_BUDGET`
// steps (./find-pattern.ts, which says why a step count and not a clock); the result says which.
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  compilePattern,
  groupsOf,
  GROUPS_READ,
  isSpent,
  nextHit,
  STEP_BUDGET,
  type Budget,
  type Edges,
  type Pattern,
  type PatternFault,
  type Spent,
} from './find-pattern.ts';
import { ENTRY } from './footnotes.ts';

/** Where to search. */
export type FindScope = 'all' | 'text' | 'headings' | 'tables' | 'captions' | 'footnotes';

export interface FindOptions {
  query: string;
  scope: FindScope;
  caseSensitive: boolean;
  wholeWord: boolean;
  /** The query is a regular expression; a replacement may then use $1, $2 and $&. */
  regex: boolean;
  /** Accents and the final sigma are ignored: "διοικηση" finds "διοίκηση", "cafe" finds "café". */
  ignoreAccents: boolean;
}

export const NO_OPTIONS: FindOptions = {
  query: '',
  scope: 'all',
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  ignoreAccents: false,
};

/** Where a match is, and the text that stood there when it was found, so that a replacement can see it has not changed. */
export interface Match {
  from: number;
  to: number;
  text: string;
}

export interface Found {
  /** In the order of the document. */
  matches: Match[];
  /** The query, as a regular expression, cannot be run. */
  fault: PatternFault | null;
  /** The search ended before the end of the document: it took more steps than it may, or found more than it shows. */
  stopped: 'steps' | 'count' | null;
}

export const MOST_MATCHES = 10_000;

const NONE: Found = { matches: [], fault: null, stopped: null };

// ── The text, made alike ────────────────────────────────────────────────────

/**
 * `text` with accents taken off and the final sigma made a sigma, and where each character of the result came from.
 * `from` is null where every character is its own (no accent, nothing taken out): the common case, which makes no
 * list for a document of 200 KB.
 */
export function plain(text: string): { text: string; from: Int32Array | null } {
  if (!/[^\u0000-\u007f]/.test(text)) return { text, from: null };
  let out = '';
  const from: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128) {
      out += text[i];
      from.push(i);
      continue;
    }
    const bare = text[i]!.normalize('NFD').replace(/\p{M}/gu, '').replace(/ς/g, 'σ');
    for (let k = 0; k < bare.length; k++) from.push(i);
    out += bare;
  }
  return {
    text: out,
    from: out.length === text.length && from.every((f, i) => f === i) ? null : Int32Array.from(from),
  };
}

const MARK = /^\p{M}$/u;

/** The words of the query with accents off, where that is asked. */
const QUERY_PLAIN = (query: string, ignoreAccents: boolean) => (ignoreAccents ? plain(query).text : query);

// ── The finders ─────────────────────────────────────────────────────────────

/** What searches a run: the matches of the query in `text`, as offsets, until `more` says to stop. */
type Finder = (
  text: string,
  edges: Edges,
  budget: { steps: number },
  add: (start: number, end: number) => boolean,
) => 'steps' | null;

const WORD_CHAR = '[\\p{L}\\p{N}_]';

/** A finder for text as typed: the browser's own engine on a query with every sign of a pattern escaped, so no query can be slow. */
function literal(options: FindOptions): Finder {
  const source = QUERY_PLAIN(options.query, options.ignoreAccents).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wrapped = options.wholeWord ? `(?<!${WORD_CHAR})(?:${source})(?!${WORD_CHAR})` : source;
  const pattern = new RegExp(wrapped, options.caseSensitive ? 'gu' : 'giu');
  return (text, _edges, _budget, add) => {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text))) {
      if (m[0] === '') {
        pattern.lastIndex += 1;
        continue;
      }
      if (!add(m.index, m.index + m[0].length)) break;
    }
    return null;
  };
}

/** A finder for a regular expression, run by ./find-pattern.ts. */
function expression(pattern: Pattern): Finder {
  return (text, edges, budget, add) => {
    let at = 0;
    while (at <= text.length) {
      const hit = nextHit(pattern, text, at, edges, budget, STEP_BUDGET);
      if (isSpent(hit)) return 'steps';
      if (!hit) return null;
      if (hit.end === hit.start) {
        // A match of nothing is no match to show. The search goes on one character past it.
        const cp = text.codePointAt(hit.end);
        at = hit.end + (cp !== undefined && cp > 0xffff ? 2 : 1);
        continue;
      }
      if (!add(hit.start, hit.end)) return null;
      at = hit.end;
    }
    return null;
  };
}

/** The program of a query that is a regular expression, or what is wrong with it. */
export function programOf(options: FindOptions): Pattern | PatternFault {
  return compilePattern(QUERY_PLAIN(options.query, options.ignoreAccents), {
    ignoreCase: !options.caseSensitive,
    wholeWord: options.wholeWord,
  });
}

// ── The document ────────────────────────────────────────────────────────────

/** One run of text in a block, and where it stands. Its characters are at consecutive positions from `start`. */
interface Run {
  text: string;
  start: number;
  edges: Edges;
}

/** The runs of a text block at `pos`: the stretches of text between the things that are none. */
export function runsOf(block: PMNode, pos: number): Run[] {
  const runs: Run[] = [];
  const at = pos + 1;
  let text = '';
  let start = at;
  const flush = (end: number) => {
    if (text)
      runs.push({ text, start, edges: { start: start === at, end: end === at + block.content.size } });
    text = '';
  };
  block.forEach((child, offset) => {
    if (child.isText) {
      if (!text) start = at + offset;
      text += child.text;
    } else flush(at + offset);
  });
  flush(at + block.content.size);
  return runs;
}

/**
 * The part of the document that the text block at `pos` belongs to, as /4 sorts them: a heading is a heading even in
 * a cell of a table; a table's caption is a caption and not the table; the text of a cell is the table; an entry at
 * the foot is a footnote; and every other block (a paragraph, a list item, a quotation, a callout, code) is body text.
 */
function placeOf(doc: PMNode, pos: number, block: PMNode): Exclude<FindScope, 'all'> {
  const { name } = block.type;
  if (name === 'heading') return 'headings';
  if (name === 'tableCaption') return 'captions';
  if (name === ENTRY) return 'footnotes';
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const around = $pos.node(depth).type.name;
    if (around === 'tableCell' || around === 'tableHeader') return 'tables';
  }
  return 'text';
}

/** The matches of `options` in `doc`. A query that is empty finds nothing. */
export function findMatches(doc: PMNode, options: FindOptions): Found {
  if (!options.query) return NONE;
  let find: Finder;
  if (options.regex) {
    const program = programOf(options);
    if (typeof program === 'string') return { matches: [], fault: program, stopped: null };
    find = expression(program);
  } else find = literal(options);

  const matches: Match[] = [];
  const budget = { steps: 0 };
  let stopped: Found['stopped'] = null;
  doc.descendants((block, pos) => {
    if (stopped) return false;
    if (!block.isTextblock) return true;
    if (options.scope !== 'all' && placeOf(doc, pos, block) !== options.scope) return false;
    for (const run of runsOf(block, pos)) {
      const { text, from } = options.ignoreAccents ? plain(run.text) : { text: run.text, from: null };
      const ended = find(text, run.edges, budget, (s, e) => {
        // Back to the characters as written. A match that ends on a letter keeps the marks that follow the letter.
        let first = from ? from[s]! : s;
        let last = from ? from[e - 1]! + 1 : e;
        if (options.ignoreAccents) while (last < run.text.length && MARK.test(run.text[last]!)) last += 1;
        // Without that option a mark after the last letter is part of the letter, and a match that ends before it is not one.
        else if (last < run.text.length && MARK.test(run.text[last]!)) return true;
        if (first < 0) first = 0;
        matches.push({ from: run.start + first, to: run.start + last, text: run.text.slice(first, last) });
        if (matches.length >= MOST_MATCHES) {
          stopped = 'count';
          return false;
        }
        return true;
      });
      if (ended) stopped = ended;
      if (stopped) return false;
    }
    return false;
  });
  return { matches, fault: null, stopped };
}

// ── The replacement ─────────────────────────────────────────────────────────

/** The groups of a match, for the replacement's $1 to $9: the text as written, and undefined for a group that took no part. */
function groupsAt(
  doc: PMNode,
  match: Match,
  options: FindOptions,
  program: Pattern,
  budget: Budget,
): (string | undefined)[] | null | Spent {
  const $from = doc.resolve(match.from);
  const block = $from.parent;
  const blockPos = $from.start() - 1;
  const run = runsOf(block, blockPos).find(
    (r) => match.from >= r.start && match.to <= r.start + r.text.length,
  );
  if (!run) return null;
  const { text, from } = options.ignoreAccents ? plain(run.text) : { text: run.text, from: null };
  // A place in the text the matcher saw, as a place in the text as written.
  const place = (i: number) => (from ? (i < from.length ? from[i]! : run.text.length) : i);
  // The match's own place in the run, as the matcher saw it.
  let start = -1;
  let end = -1;
  if (from) {
    start = from.indexOf(match.from - run.start);
    for (let i = from.length - 1; i >= 0; i--) {
      if (from[i]! < match.to - run.start) {
        end = i + 1;
        break;
      }
    }
  } else {
    start = match.from - run.start;
    end = match.to - run.start;
  }
  if (start < 0 || end < start) return null;
  const caps = groupsOf(program, text, { start, end }, run.edges, budget);
  if (!caps || isSpent(caps)) return caps;
  const out: (string | undefined)[] = [];
  // Only the groups a replacement can name: the whole match, and $1 to $9.
  for (let g = 0; g <= Math.min(program.groups, GROUPS_READ); g++) {
    const s = caps[2 * g]!;
    const e = caps[2 * g + 1]!;
    if (s < 0 || e < 0 || e < s) {
      out.push(undefined);
      continue;
    }
    const from = place(s);
    let to = e === s ? from : place(e - 1) + 1;
    // With accents ignored a group, like a match, takes the combining marks that follow its last letter.
    if (options.ignoreAccents && e > s) while (to < run.text.length && MARK.test(run.text[to]!)) to += 1;
    out.push(run.text.slice(from, to));
  }
  return out;
}

/** What `template` writes for a match of a regular expression: $& is the match, $1 to $9 its groups, $$ a dollar. */
export function expand(template: string, groups: readonly (string | undefined)[]): string {
  return template.replace(/\$(\$|&|[1-9])/g, (_all, sign: string) => {
    if (sign === '$') return '$';
    if (sign === '&') return groups[0] ?? '';
    const n = Number(sign);
    // A group that the pattern does not have is written as typed, as the browser does.
    return n < groups.length ? (groups[n] ?? '') : `$${sign}`;
  });
}

/**
 * What the replacement writes for each of `matches`, in order, or null where one cannot be made (the text has
 * changed so that a group is no longer where it was). A replacement is the text as typed, except for a regular expression.
 */
export function replacementsFor(
  doc: PMNode,
  matches: readonly Match[],
  options: FindOptions,
  template: string,
): string[] | null | 'slow' {
  if (!options.regex || !/\$[1-9&]/.test(template))
    return matches.map(() => (options.regex ? template.replace(/\$\$/g, '$') : template));
  const program = programOf(options);
  if (typeof program === 'string') return null;
  const out: string[] = [];
  // One budget for every match of the replacement, as for a search: it stops, and says so, where it is spent.
  const budget: Budget = { steps: 0 };
  for (const match of matches) {
    const groups = groupsAt(doc, match, options, program, budget);
    if (isSpent(groups)) return 'slow';
    if (!groups) return null;
    out.push(expand(template, groups));
  }
  return out;
}
