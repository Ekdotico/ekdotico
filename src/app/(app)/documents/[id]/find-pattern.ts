// The regular expressions of the find bar (FR-ED-50), run by a matcher of our own and not by the browser's.
//
// WHY. The browser cannot interrupt a regular expression that is running, and the policy of the page admits no
// worker (src/lib/csp.ts), so a pattern such as `(a+)+$` on a long run of "a" would freeze the tab for as long as
// it takes, which may be years. This matcher is a Pike VM: it keeps every way the pattern could be matching at
// once and moves them all one character at a time, so its work is the length of the text times the size of the
// pattern, whatever the pattern is, and it COUNTS its steps. A search that passes `STEP_BUDGET` stops where it is
// and says so (./find-text.ts). A class is charged for the ranges it holds (a character is tested against each in
// turn), and only the whole match and the groups `$1` to `$9` are tracked, so that a class of thousands of
// characters, or a pattern of hundreds of groups, spends the budget and does not run for seconds. A replacement
// that reads groups has a budget of its own (`groupsOf`), shared by all its matches; where it is spent, nothing is
// written and the person is told.
//
// WHAT IT RUNS. The part of the language a writer uses: characters, `.`, classes `[a-z]`, `\d \w \s \b` and their
// opposites, `\p{L}`, the groups `( )` and `(?: )`, `|`, the repeats `* + ? {n} {n,} {n,m}` and their lazy forms,
// and `^ $` for the start and the end of a block. NOT run: a reference to an earlier group (`\1`) and look-ahead
// or look-behind, which need the backtracking that makes the browser's engine freeze; they are refused with words
// that say so (`PatternFault`).
//
// WHERE IT DIFFERS FROM THE BROWSER'S, on purpose: `\w` and `\b` count every letter and digit of every script, as
// the "whole words" option does, so that `\w+` finds a Greek word. The browser's `\w` is ASCII alone.
//
// Three more differences, which are what a Pike VM that keeps one thread for each place in the program does, and
// which a writer will meet only in a pattern with a repeat that can match nothing:
//   1. An iteration of a repeat past its least that matches nothing is taken: `(\w*){1,2}` on "abc def" leaves `$1`
//      empty where the browser's engine has `abc`.
//   2. A group inside a repeat is not cleared at each pass: `((a)|b)+` on "ab" has `$2` = "a" where the browser's
//      engine has none.
//   3. A repeat inside a repeat that can match nothing stops early: `(?:[^k]*?)*` on "1e" matches "1" where the
//      browser's engine matches "1e".
// And in a replacement `$10` is group 1 followed by "0", and `` $` `` and `$'` are written as typed, where the
// browser's `replace` writes group 10, the text before and the text after. Not folded: the long s (ſ) and the capital
// sharp s (ẞ), and a Hangul syllable taken apart when accents are ignored. A match of nothing is no match to show, so a
// pattern that can match the empty string finds only what it matches that is not empty: `a*` on "baab" finds `aa`
// where the browser's engine finds "", `aa`, "" and "", and replaces it with `-` to `b-b` where the browser makes `-b-b-`.

/** What is wrong with a pattern that cannot be run. The words are ./find-words.ts's. */
export type PatternFault = 'brackets' | 'repeat' | 'escape' | 'unsupported' | 'large' | 'range';

/** The most instructions a pattern may compile to: `(a{100}){100}` is refused, `\d{1,4}` is not. */
export const PROGRAM_MOST = 1500;

/** The steps one search may take over a whole document. About a tenth of a second on an ordinary machine. */
export const STEP_BUDGET = 5_000_000;

/** The last group of a pattern that a replacement can write (`$9`). */
export const GROUPS_READ = 9;

class Fault extends Error {
  readonly fault: PatternFault;
  constructor(fault: PatternFault) {
    super(fault);
    this.fault = fault;
  }
}

type Test = (cp: number) => boolean;
type Node =
  | { t: 'char'; cp: number }
  /** `cost` is how many steps a character is tested against the set for: the ranges that it holds. */
  | { t: 'set'; test: Test; cost?: number }
  | { t: 'assert'; op: number }
  | { t: 'group'; index: number | null; body: Node }
  | { t: 'seq'; items: Node[] }
  | { t: 'alt'; alts: Node[] }
  | { t: 'rep'; body: Node; min: number; max: number; lazy: boolean };

// The instructions. `a` and `b` are the operands: a character or a set, the two places of a split, a jump.
const CHAR = 0;
const CHAR_FOLDED = 1;
const SET = 2;
const ANY = 3;
const SPLIT = 4;
const JMP = 5;
const SAVE = 6;
const MATCH = 7;
const BLOCK_START = 8;
const BLOCK_END = 9;
const WORD_EDGE = 10;
const NOT_WORD_EDGE = 11;
const NOT_WORD_BEFORE = 12;
const NOT_WORD_AFTER = 13;

export interface Pattern {
  readonly op: Int32Array;
  readonly a: Int32Array;
  readonly b: Int32Array;
  readonly sets: readonly Test[];
  /** What a character costs to test against each set, in steps. */
  readonly costs: Int32Array;
  /** How many capturing groups, not counting the whole match. */
  readonly groups: number;
}

/** Where the text stands in its block: `^` and `$` mean the block's start and end, not a run's. */
export interface Edges {
  start: boolean;
  end: boolean;
}

export interface Hit {
  start: number;
  end: number;
}

/** A budget, handed from one run to the next so that a whole search shares it. */
export interface Budget {
  steps: number;
}

// ── The characters ──────────────────────────────────────────────────────────

const cache = <T>(test: (cp: number) => T): ((cp: number) => T) => {
  const known = new Map<number, T>();
  return (cp) => {
    let held = known.get(cp);
    if (held === undefined) known.set(cp, (held = test(cp)));
    return held;
  };
};
const property = (name: string, negated: boolean): Test => {
  let pattern: RegExp;
  try {
    pattern = new RegExp(`^\\p{${name}}$`, 'u');
  } catch {
    throw new Fault('escape');
  }
  return cache((cp) => pattern.test(String.fromCodePoint(cp)) !== negated);
};
const WORD = cache((cp) => cp === 95 || /^[\p{L}\p{N}]$/u.test(String.fromCodePoint(cp)));
const SPACE = cache((cp) => /^\s$/u.test(String.fromCodePoint(cp)));
const DIGIT: Test = (cp) => cp >= 48 && cp <= 57;
const NOT =
  (test: Test): Test =>
  (cp) =>
    !test(cp);
const LINE_END: Test = (cp) => cp === 10 || cp === 13 || cp === 0x2028 || cp === 0x2029;

/** The Greek small letters sigma: the one in the middle of a word and the one at its end, and the capital folds to the first. */
const SIGMA = 0x3c3;
const FINAL_SIGMA = 0x3c2;

/**
 * The character that a case-blind comparison sees: the lower case where it is one character, else the same. The
 * final sigma is the sigma, as the browser's own case-blind comparison has it, so that `λογος` finds `ΛΟΓΟΣ`.
 */
const fold = cache((cp) => {
  if (cp === FINAL_SIGMA) return SIGMA;
  const lower = String.fromCodePoint(cp).toLowerCase();
  return [...lower].length === 1 ? lower.codePointAt(0)! : cp;
});
const upper = cache((cp) => {
  const up = String.fromCodePoint(cp).toUpperCase();
  return [...up].length === 1 ? up.codePointAt(0)! : cp;
});

// ── The parser ──────────────────────────────────────────────────────────────

class Parser {
  readonly cps: number[];
  at = 0;
  groups = 0;
  private readonly ignoreCase: boolean;
  constructor(source: string, ignoreCase: boolean) {
    this.ignoreCase = ignoreCase;
    this.cps = Array.from(source, (c) => c.codePointAt(0)!);
  }
  peek = () => (this.at < this.cps.length ? this.cps[this.at]! : -1);
  eat(c: string) {
    if (this.peek() === c.codePointAt(0)) {
      this.at += 1;
      return true;
    }
    return false;
  }

  parse(): Node {
    const node = this.alt();
    if (this.at < this.cps.length) throw new Fault('brackets'); // a ")" with no "("
    return node;
  }

  alt(): Node {
    const alts = [this.seq()];
    while (this.eat('|')) alts.push(this.seq());
    return alts.length === 1 ? alts[0]! : { t: 'alt', alts };
  }

  seq(): Node {
    const items: Node[] = [];
    while (this.at < this.cps.length && this.peek() !== 124 /* | */ && this.peek() !== 41 /* ) */) {
      items.push(this.repeat());
    }
    return { t: 'seq', items };
  }

  repeat(): Node {
    const c = this.peek();
    if (c === 42 || c === 43 || c === 63) throw new Fault('repeat'); // * + ? with nothing before
    const atom = this.atom();
    const q = this.peek();
    let min: number;
    let max: number;
    if (q === 42) [min, max] = [0, Infinity];
    else if (q === 43) [min, max] = [1, Infinity];
    else if (q === 63) [min, max] = [0, 1];
    else if (q === 123) {
      // {n} {n,} {n,m}: a "{" that is no repeat is an error in a pattern with the u flag, so it is one here.
      this.at += 1;
      const lo = this.number();
      if (lo < 0) throw new Fault('repeat');
      min = lo;
      max = lo;
      if (this.eat(',')) max = this.peek() === 125 ? Infinity : this.number();
      if (max < 0 || !this.eat('}')) throw new Fault('repeat');
      if (max < min) throw new Fault('repeat');
      this.at -= 1; // the shared step below passes the last sign
    } else return atom;
    this.at += 1;
    const lazy = this.eat('?');
    if (this.peek() === 42 || this.peek() === 43 || this.peek() === 63) throw new Fault('repeat');
    if (atom.t === 'assert') throw new Fault('repeat');
    return { t: 'rep', body: atom, min, max, lazy };
  }

  number(): number {
    let n = -1;
    while (this.peek() >= 48 && this.peek() <= 57) {
      n = (n < 0 ? 0 : n) * 10 + (this.peek() - 48);
      this.at += 1;
      if (n > 100_000) throw new Fault('large');
    }
    return n;
  }

  atom(): Node {
    const c = this.peek();
    this.at += 1;
    switch (c) {
      case 40: {
        // (
        let index: number | null = null;
        if (this.eat('?')) {
          if (!this.eat(':')) throw new Fault('unsupported'); // look-ahead, look-behind, a named group
        } else index = ++this.groups;
        const body = this.alt();
        if (!this.eat(')')) throw new Fault('brackets');
        return { t: 'group', index, body };
      }
      case 91:
        return this.klass();
      case 46:
        return { t: 'set', test: NOT(LINE_END) };
      case 94:
        return { t: 'assert', op: BLOCK_START };
      case 36:
        return { t: 'assert', op: BLOCK_END };
      case 92:
        return this.escape(false);
      case 123: // a "{" that opens no repeat
        throw new Fault('repeat');
      default:
        return { t: 'char', cp: c };
    }
  }

  /** An escape: in a class (`inClass`) `\b` is a backspace and an assertion has no meaning. */
  escape(inClass: boolean): Node {
    const c = this.peek();
    if (c < 0) throw new Fault('escape'); // a backslash at the end
    this.at += 1;
    const ch = String.fromCodePoint(c);
    switch (ch) {
      case 'd':
        return { t: 'set', test: DIGIT };
      case 'D':
        return { t: 'set', test: NOT(DIGIT) };
      case 'w':
        return { t: 'set', test: WORD };
      case 'W':
        return { t: 'set', test: NOT(WORD) };
      case 's':
        return { t: 'set', test: SPACE };
      case 'S':
        return { t: 'set', test: NOT(SPACE) };
      case 'b':
        return inClass ? { t: 'char', cp: 8 } : { t: 'assert', op: WORD_EDGE };
      case 'B':
        if (inClass) throw new Fault('escape');
        return { t: 'assert', op: NOT_WORD_EDGE };
      case 'n':
        return { t: 'char', cp: 10 };
      case 'r':
        return { t: 'char', cp: 13 };
      case 't':
        return { t: 'char', cp: 9 };
      case 'f':
        return { t: 'char', cp: 12 };
      case 'v':
        return { t: 'char', cp: 11 };
      case '0':
        return { t: 'char', cp: 0 };
      case 'x':
        return { t: 'char', cp: this.hex(2) };
      case 'u': {
        if (this.eat('{')) {
          let value = 0;
          let digits = 0;
          while (this.peek() !== 125) {
            const d = this.peek() < 0 ? NaN : parseInt(String.fromCodePoint(this.peek()), 16);
            if (Number.isNaN(d)) throw new Fault('escape');
            value = value * 16 + d;
            digits += 1;
            this.at += 1;
          }
          this.at += 1;
          if (digits === 0 || value > 0x10ffff) throw new Fault('escape');
          return { t: 'char', cp: value };
        }
        return { t: 'char', cp: this.hex(4) };
      }
      case 'p':
      case 'P': {
        if (!this.eat('{')) throw new Fault('escape');
        let name = '';
        while (this.peek() !== 125) {
          if (this.peek() < 0) throw new Fault('escape');
          name += String.fromCodePoint(this.peek());
          this.at += 1;
        }
        this.at += 1;
        return { t: 'set', test: property(name, ch === 'P') };
      }
      case 'k':
        throw new Fault('unsupported');
      default:
        // A reference to an earlier group.
        if (c >= 49 && c <= 57) throw new Fault('unsupported');
        // An escaped sign stands for itself. A letter that means nothing is an error, as in a pattern with u.
        if (/^[A-Za-z]$/.test(ch)) throw new Fault('escape');
        // A hyphen is escaped only inside a class, as in a pattern with u.
        if (ch === '-' && !inClass) throw new Fault('escape');
        return { t: 'char', cp: c };
    }
  }

  hex(length: number): number {
    let value = 0;
    for (let i = 0; i < length; i++) {
      const d = this.peek() < 0 ? NaN : parseInt(String.fromCodePoint(this.peek()), 16);
      if (Number.isNaN(d)) throw new Fault('escape');
      value = value * 16 + d;
      this.at += 1;
    }
    return value;
  }

  klass(): Node {
    const negated = this.eat('^');
    const ranges: [number, number][] = [];
    const tests: Test[] = [];
    let closed = false;
    while (this.at < this.cps.length) {
      if (this.eat(']')) {
        closed = true;
        break;
      }
      const lo = this.classAtom(tests);
      if (lo === null) continue;
      // A range, unless the "-" is the last sign of the class.
      if (this.peek() === 45 && this.cps[this.at + 1] !== undefined && this.cps[this.at + 1] !== 93) {
        this.at += 1;
        const hi = this.classAtom(tests);
        if (hi === null) throw new Fault('repeat'); // a class as the end of a range
        if (hi < lo) throw new Fault('range'); // [z-a]
        ranges.push([lo, hi]);
      } else ranges.push([lo, lo]);
    }
    if (!closed) throw new Fault('brackets');
    const within: Test = (cp) =>
      ranges.some(([lo, hi]) => cp >= lo && cp <= hi) || tests.some((test) => test(cp));
    // Upper and lower case are alike before the class is turned round: [^a] does not match "A" when case is ignored.
    // The two small sigmas and the capital are one letter.
    const sigma = (cp: number) => fold(cp) === SIGMA;
    const inside: Test = this.ignoreCase
      ? (cp) =>
          within(cp) ||
          within(fold(cp)) ||
          within(upper(cp)) ||
          (sigma(cp) && (within(SIGMA) || within(FINAL_SIGMA) || within(0x3a3)))
      : within;
    // A character is tested against every range in turn, so a class is charged for them (three times where case is ignored).
    const cost = Math.max(1, ranges.length + tests.length) * (this.ignoreCase ? 3 : 1);
    return { t: 'set', test: negated ? NOT(inside) : inside, cost };
  }

  /** One character of a class, or null where it was a whole class (`\d`) that is now among the tests. */
  classAtom(tests: Test[]): number | null {
    const c = this.peek();
    this.at += 1;
    if (c !== 92) return c;
    const node = this.escape(true);
    if (node.t === 'char') return node.cp;
    if (node.t === 'set') {
      tests.push(node.test);
      return null;
    }
    throw new Fault('escape');
  }
}

// ── The program ─────────────────────────────────────────────────────────────

/** The program of `source`, or what is wrong with it. `ignoreCase` compares upper and lower case alike. */
export function compilePattern(
  source: string,
  { ignoreCase, wholeWord = false }: { ignoreCase: boolean; wholeWord?: boolean },
): Pattern | PatternFault {
  const op: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  const sets: Test[] = [];
  const costs: number[] = [];
  const put = (o: number, x = 0, y = 0) => {
    if (op.length >= PROGRAM_MOST) throw new Fault('large');
    op.push(o);
    a.push(x);
    b.push(y);
    return op.length - 1;
  };
  const emit = (node: Node): void => {
    switch (node.t) {
      case 'char':
        if (ignoreCase && (fold(node.cp) !== node.cp || upper(node.cp) !== node.cp))
          put(CHAR_FOLDED, fold(node.cp));
        else put(CHAR, node.cp);
        return;
      case 'set':
        sets.push(node.test);
        costs.push(node.cost ?? 1);
        put(SET, sets.length - 1);
        return;
      case 'assert':
        put(node.op);
        return;
      case 'group':
        if (node.index !== null) put(SAVE, node.index * 2);
        emit(node.body);
        if (node.index !== null) put(SAVE, node.index * 2 + 1);
        return;
      case 'seq':
        for (const item of node.items) emit(item);
        return;
      case 'alt': {
        const jumps: number[] = [];
        node.alts.forEach((alt, i) => {
          if (i < node.alts.length - 1) {
            const split = put(SPLIT);
            a[split] = op.length;
            emit(alt);
            jumps.push(put(JMP));
            b[split] = op.length;
          } else emit(alt);
        });
        for (const j of jumps) a[j] = op.length;
        return;
      }
      case 'rep': {
        for (let i = 0; i < node.min; i++) emit(node.body);
        // A greedy repeat prefers the body (the split's first place); a lazy one prefers to leave.
        if (node.max === Infinity) {
          const split = put(SPLIT);
          if (node.lazy) b[split] = op.length;
          else a[split] = op.length;
          emit(node.body);
          put(JMP, split);
          const leave = op.length;
          if (node.lazy) a[split] = leave;
          else b[split] = leave;
        } else {
          const splits: number[] = [];
          for (let i = node.min; i < node.max; i++) {
            const split = put(SPLIT);
            splits.push(split);
            if (node.lazy) b[split] = op.length;
            else a[split] = op.length;
            emit(node.body);
          }
          const leave = op.length;
          for (const split of splits) {
            if (node.lazy) a[split] = leave;
            else b[split] = leave;
          }
        }
        return;
      }
    }
  };

  try {
    const parser = new Parser(source, ignoreCase);
    const tree = parser.parse();
    if (wholeWord) put(NOT_WORD_BEFORE);
    emit(tree);
    if (wholeWord) put(NOT_WORD_AFTER);
    put(MATCH);
    return {
      op: Int32Array.from(op),
      a: Int32Array.from(a),
      b: Int32Array.from(b),
      sets,
      costs: Int32Array.from(costs),
      groups: parser.groups,
    };
  } catch (error) {
    if (error instanceof Fault) return error.fault;
    throw error;
  }
}

// ── The run ─────────────────────────────────────────────────────────────────

const BUDGET_SPENT = Symbol('budget spent');
export type Spent = typeof BUDGET_SPENT;
export const isSpent = (value: unknown): value is Spent => value === BUDGET_SPENT;

/**
 * The first match of `pattern` in `text` that starts at `from` or later, leftmost and preferring the earlier
 * alternative and the greedier repeat, as the browser's engine does; null where there is none; `BUDGET_SPENT`
 * (`isSpent`) where the budget ran out first. With `groups` the hit also carries where each group matched.
 */
export function nextHit(
  pattern: Pattern,
  text: string,
  from: number,
  edges: Edges,
  budget: Budget,
  limit = STEP_BUDGET,
): Hit | null | Spent {
  const found = run(pattern, text, from, edges, budget, limit, null);
  return found === BUDGET_SPENT ? found : found && { start: found.start, end: found.end };
}

/**
 * Where each group matched in the one match that starts at `hit.start`: pairs of offsets in `text`, the whole
 * match first, and -1 for a group that took no part. Asked only when a replacement is made.
 */
export function groupsOf(
  pattern: Pattern,
  text: string,
  hit: Hit,
  edges: Edges,
  budget: Budget,
): number[] | null | Spent {
  // The groups that a replacement can name are 1 to 9, and the whole match: ten in all.
  const found = run(
    pattern,
    text,
    hit.start,
    edges,
    budget,
    STEP_BUDGET,
    Math.min(pattern.groups, GROUPS_READ),
    hit.start,
  );
  if (found === BUDGET_SPENT) return found;
  return !found || found.end !== hit.end ? null : found.caps;
}

interface Found {
  start: number;
  end: number;
  caps: number[];
}

function run(
  p: Pattern,
  text: string,
  from: number,
  edges: Edges,
  budget: Budget,
  limit: number,
  groups: number | null,
  only: number = -1,
): Found | Spent | null {
  const track = groups !== null;
  const slots = track ? 2 * (groups + 1) : 0;
  // Two lists of threads: where each is in the program, where its match began, and what its groups hold. Kept
  // between the runs of one pattern, which are one for each match, so that a search makes no garbage of them.
  const held = SCRATCH.get(p) ?? scratchOf(p);
  let now = held.lists[0]!;
  let next = held.lists[1]!;
  now.n = 0;
  next.n = 0;
  const { seen, stackPc, stackCaps } = held;
  let round = held.round;
  // The round is written back where the run ends (`finish`), so the next run does not meet a mark of this one.
  const finish = <T>(value: T): T => {
    held.round = round + 1;
    return value;
  };

  const isWordAt = (index: number) => index >= 0 && index < text.length && WORD(text.codePointAt(index)!);
  const isWordBefore = (pos: number) => {
    if (pos <= 0) return false;
    const low = text.charCodeAt(pos - 1);
    const cp = low >= 0xdc00 && low <= 0xdfff && pos > 1 ? text.codePointAt(pos - 2)! : low;
    return WORD(cp);
  };

  const add = (list: typeof now, pc0: number, start: number, pos: number, caps0: Int32Array | null) => {
    let top = 0;
    stackPc[top] = pc0;
    stackCaps[top++] = caps0;
    while (top > 0) {
      top -= 1;
      const pc = stackPc[top]!;
      let caps = stackCaps[top]!;
      if (seen[pc] === round) continue;
      seen[pc] = round;
      budget.steps += 1;
      switch (p.op[pc]) {
        case JMP:
          stackPc[top] = p.a[pc]!;
          stackCaps[top++] = caps;
          break;
        case SPLIT:
          stackPc[top] = p.b[pc]!;
          stackCaps[top++] = caps;
          stackPc[top] = p.a[pc]!;
          stackCaps[top++] = caps;
          break;
        case SAVE:
          // Only the slots that are read (groups 0 to 9) are kept, so a pattern of hundreds of groups copies no more.
          if (track && p.a[pc]! < slots) {
            caps = caps!.slice();
            caps[p.a[pc]!] = pos;
          }
          stackPc[top] = pc + 1;
          stackCaps[top++] = caps;
          break;
        case BLOCK_START:
          if (pos === 0 && edges.start) {
            stackPc[top] = pc + 1;
            stackCaps[top++] = caps;
          }
          break;
        case BLOCK_END:
          if (pos === text.length && edges.end) {
            stackPc[top] = pc + 1;
            stackCaps[top++] = caps;
          }
          break;
        case WORD_EDGE:
        case NOT_WORD_EDGE: {
          const edge = isWordBefore(pos) !== isWordAt(pos);
          if (edge === (p.op[pc] === WORD_EDGE)) {
            stackPc[top] = pc + 1;
            stackCaps[top++] = caps;
          }
          break;
        }
        case NOT_WORD_BEFORE:
          if (!isWordBefore(pos)) {
            stackPc[top] = pc + 1;
            stackCaps[top++] = caps;
          }
          break;
        case NOT_WORD_AFTER:
          if (!isWordAt(pos)) {
            stackPc[top] = pc + 1;
            stackCaps[top++] = caps;
          }
          break;
        default:
          list.pc[list.n] = pc;
          list.start[list.n] = start;
          list.caps[list.n] = caps;
          list.n += 1;
      }
    }
  };

  let found: Found | null = null;
  let pos = from;
  for (;;) {
    // A thread that starts here has the lowest priority, so it is added last; none once a match is found.
    if (!found && (only < 0 || pos === only)) {
      round += 1;
      // The threads already in `now` were added in an earlier round; mark their places so none is added twice.
      for (let i = 0; i < now.n; i++) seen[now.pc[i]!] = round;
      let caps: Int32Array | null = null;
      if (track) {
        caps = new Int32Array(slots).fill(-1);
        caps[0] = pos;
      }
      add(now, 0, pos, pos, caps);
    }
    // Nothing is running and nothing has matched: the next place may still begin a match.
    if (now.n === 0 && found) break;
    const cp = pos < text.length ? text.codePointAt(pos)! : -1;
    const width = cp > 0xffff ? 2 : 1;
    next.n = 0;
    round += 1;
    for (let i = 0; i < now.n; i++) {
      const pc = now.pc[i]!;
      budget.steps += 1;
      if (budget.steps > limit) return finish(BUDGET_SPENT);
      let take = false;
      switch (p.op[pc]) {
        case MATCH: {
          const caps = track ? now.caps[i]!.slice() : [];
          if (track) caps[1] = pos;
          found = { start: now.start[i]!, end: pos, caps: track ? Array.from(caps) : [] };
          i = now.n; // the threads of a lower priority end here
          break;
        }
        case CHAR:
          take = cp === p.a[pc];
          break;
        case CHAR_FOLDED:
          take = cp >= 0 && fold(cp) === p.a[pc];
          break;
        case SET:
          // A class is tested range by range: it costs as many steps as it has ranges, so a long one cannot run for seconds.
          budget.steps += p.costs[p.a[pc]!]! - 1;
          take = cp >= 0 && p.sets[p.a[pc]!]!(cp);
          break;
        case ANY:
          take = cp >= 0;
          break;
      }
      if (take) add(next, pc + 1, now.start[i]!, pos + width, now.caps[i]!);
    }
    if (cp < 0) break;
    [now, next] = [next, now];
    pos += width;
  }
  return finish(found);
}

interface Lists {
  pc: Int32Array;
  start: Int32Array;
  caps: (Int32Array | null)[];
  n: number;
}
interface Scratch {
  lists: [Lists, Lists];
  seen: Int32Array;
  stackPc: Int32Array;
  stackCaps: (Int32Array | null)[];
  round: number;
}
const SCRATCH = new WeakMap<Pattern, Scratch>();
function scratchOf(p: Pattern): Scratch {
  const size = p.op.length;
  const list = (): Lists => ({
    pc: new Int32Array(size),
    start: new Int32Array(size),
    caps: new Array<Int32Array | null>(size).fill(null),
    n: 0,
  });
  const made: Scratch = {
    lists: [list(), list()],
    seen: new Int32Array(size).fill(-1),
    stackPc: new Int32Array(size * 2 + 4),
    stackCaps: new Array<Int32Array | null>(size * 2 + 4).fill(null),
    round: 0,
  };
  SCRATCH.set(p, made);
  return made;
}
