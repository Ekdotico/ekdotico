// The search of find and replace (FR-ED-50; src/app/(app)/documents/[id]/find-text.ts and find-pattern.ts), in the
// document's own schema: case, whole words in Latin and Greek, accents, a match across marks, beside a marker,
// in a cell, a caption and a footnote, and what a regular expression may and may not do. The bounds that keep a
// pattern from freezing the page are asked of a pathological pattern on a document of 200 KB.
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  compilePattern,
  groupsOf,
  isSpent,
  nextHit,
  PROGRAM_MOST,
  STEP_BUDGET,
} from '../../src/app/(app)/documents/[id]/find-pattern.ts';
import {
  expand,
  findMatches,
  MOST_MATCHES,
  NO_OPTIONS,
  plain,
  replacementsFor,
  type FindOptions,
} from '../../src/app/(app)/documents/[id]/find-text.ts';

const schema = getSchema(extensions(new Y.Doc()));
type Json = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Json[];
  text?: string;
  marks?: { type: string }[];
};
const t = (text: string, ...marks: string[]): Json => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: Json[]): Json => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const doc = (...content: Json[]): PMNode => schema.nodeFromJSON({ type: 'doc', content });
const ID = '0123456789abcdef01234567';

const opts = (query: string, more: Partial<FindOptions> = {}): FindOptions => ({
  ...NO_OPTIONS,
  query,
  ...more,
});
/** The words found, as the document holds them. */
const words = (node: PMNode, options: FindOptions) => findMatches(node, options).matches.map((m) => m.text);

describe('plain text', () => {
  it('is blind to case unless asked', () => {
    const d = doc(p(t('Cat cat CAT')));
    expect(words(d, opts('cat'))).toEqual(['Cat', 'cat', 'CAT']);
    expect(words(d, opts('cat', { caseSensitive: true }))).toEqual(['cat']);
  });

  it('takes every sign of a pattern as typed', () => {
    const d = doc(p(t('a.b a+b (x) [y] a|b')));
    for (const query of ['a.b', 'a+b', '(x)', '[y]', 'a|b']) expect(words(d, opts(query))).toEqual([query]);
  });

  it('finds whole words in Latin: not inside another word', () => {
    const d = doc(p(t('cat concat cat_ cats cat.')));
    expect(words(d, opts('cat', { wholeWord: true }))).toEqual(['cat', 'cat']);
  });

  it('finds whole words in Greek: a letter of another script is a letter', () => {
    const d = doc(p(t('λόγος λογοτέχνης λόγος.')));
    expect(words(d, opts('λόγος', { wholeWord: true })).length).toBe(2);
    expect(words(d, opts('λόγ', { wholeWord: true }))).toEqual([]);
  });

  it('ignores accents in Greek, and the final sigma', () => {
    const d = doc(p(t('Η διοίκηση και ΔΙΟΙΚΗΣΗ· οι λόγοι, ο λόγος')));
    expect(words(d, opts('διοικηση', { ignoreAccents: true }))).toEqual(['διοίκηση', 'ΔΙΟΙΚΗΣΗ']);
    // Without the option an accent counts: only the capitals, which carry none, are found.
    expect(words(d, opts('διοικηση'))).toEqual(['ΔΙΟΙΚΗΣΗ']);
    // ς is σ, in the text and in the query.
    expect(words(d, opts('λογοσ', { ignoreAccents: true }))).toEqual(['λόγος']);
    expect(words(d, opts('λογος', { ignoreAccents: true }))).toEqual(['λόγος']);
  });

  it('ignores accents in Latin, in a letter written whole or in two parts', () => {
    const d = doc(p(t('café, café, CAFÉ and cafe')));
    expect(words(d, opts('cafe', { ignoreAccents: true }))).toEqual(['café', 'café', 'CAFÉ', 'cafe']);
    // The accent that follows the last letter is part of what is found, so a replacement leaves none behind.
    expect(findMatches(d, opts('cafe', { ignoreAccents: true })).matches[1]!.text.endsWith('́')).toBe(true);
  });

  it('does not end a match between a letter and its accent when accents count', () => {
    const d = doc(p(t('café cafe')));
    expect(words(d, opts('cafe'))).toEqual(['cafe']);
  });

  it('finds a match across marks, one that is written in three pieces', () => {
    const d = doc(p(t('one '), t('two', 'bold'), t(' three', 'italic')));
    const found = findMatches(d, opts('one two three')).matches;
    expect(found).toHaveLength(1);
    expect(d.textBetween(found[0]!.from, found[0]!.to)).toBe('one two three');
  });

  it('finds nothing for an empty query, nothing that is not there, and nothing of the empty string', () => {
    const d = doc(p(t('words')));
    expect(findMatches(d, opts(''))).toMatchObject({ matches: [], fault: null, stopped: null });
    expect(words(d, opts('absent'))).toEqual([]);
    expect(words(d, opts('x*', { regex: true }))).toEqual([]);
  });

  it('never runs across a footnote marker, and never takes the marker', () => {
    const d = doc(p(t('foot'), { type: 'footnoteReference', attrs: { id: ID } }, t('note and footnote')));
    expect(words(d, opts('footnote'))).toEqual(['footnote']);
    const found = findMatches(d, opts('foot')).matches;
    expect(found).toHaveLength(2);
    // The first match ends where the marker stands: the marker is outside it.
    expect(d.textBetween(found[0]!.from, found[0]!.to)).toBe('foot');
    expect(found[0]!.to).toBeLessThanOrEqual(found[0]!.to);
    expect(d.nodeAt(found[0]!.to)?.type.name).toBe('footnoteReference');
  });

  it('treats a marker as the edge of a word', () => {
    const d = doc(p(t('word'), { type: 'footnoteReference', attrs: { id: ID } }, t(' word')));
    expect(words(d, opts('word', { wholeWord: true }))).toEqual(['word', 'word']);
  });

  it('looks in a table cell, a caption and the entry of a footnote', () => {
    const d = doc(
      p(t('body needle')),
      {
        type: 'tableBlock',
        content: [
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [{ type: 'tableCell', content: [p(t('cell needle'))] }],
              },
            ],
          },
          { type: 'tableCaption', content: [t('caption needle')] },
        ],
      },
      { type: 'footnotes', content: [{ type: 'footnote', attrs: { id: ID }, content: [t('note needle')] }] },
    );
    expect(words(d, opts('needle'))).toHaveLength(4);
    const inCaption = findMatches(d, opts('caption needle')).matches[0]!;
    expect(d.resolve(inCaption.from).parent.type.name).toBe('tableCaption');
    const inNote = findMatches(d, opts('note needle')).matches[0]!;
    expect(d.resolve(inNote.from).parent.type.name).toBe('footnote');
  });

  it('looks only in the part of the document that is chosen, and the five parts make up everywhere', () => {
    const block = (type: string, ...content: Json[]): Json => ({ type, content });
    const d = doc(
      { type: 'heading', attrs: { level: 2 }, content: [t('needle heading')] },
      p(t('needle paragraph')),
      block('bulletList', block('listItem', p(t('needle item')))),
      block('blockquote', p(t('needle quoted'))),
      block('callout', p(t('needle callout'))),
      block('codeBlock', t('needle code')),
      block(
        'tableBlock',
        block(
          'table',
          block(
            'tableRow',
            block(
              'tableHeader',
              { type: 'heading', attrs: { level: 3 }, content: [t('needle celled')] },
              p(t('needle head')),
            ),
            block('tableCell', block('bulletList', block('listItem', p(t('needle cell'))))),
          ),
        ),
        block('tableCaption', t('needle caption')),
      ),
      block('footnotes', { type: 'footnote', attrs: { id: ID }, content: [t('needle note')] }),
    );
    d.check();
    const at = (scope: FindOptions['scope']) =>
      findMatches(d, opts('needle \\w+', { regex: true, scope })).matches.map((m) => m.text.slice(7));
    expect(at('headings')).toEqual(['heading', 'celled']);
    expect(at('text')).toEqual(['paragraph', 'item', 'quoted', 'callout', 'code']);
    expect(at('tables')).toEqual(['head', 'cell']);
    expect(at('captions')).toEqual(['caption']);
    expect(at('footnotes')).toEqual(['note']);
    const parts = (['headings', 'text', 'tables', 'captions', 'footnotes'] as const).flatMap(at);
    expect([...parts].sort()).toEqual([...at('all')].sort());
  });

  it('stops at the most it shows, and says so', () => {
    const d = doc(p(t('a '.repeat(MOST_MATCHES + 500))));
    const found = findMatches(d, opts('a'));
    expect(found.matches).toHaveLength(MOST_MATCHES);
    expect(found.stopped).toBe('count');
  });
});

describe('regular expressions', () => {
  const match = (source: string, text: string, flags: { ignoreCase?: boolean } = {}) => {
    const program = compilePattern(source, { ignoreCase: flags.ignoreCase ?? false });
    if (typeof program === 'string') throw new Error(program);
    const hit = nextHit(program, text, 0, { start: true, end: true }, { steps: 0 });
    if (isSpent(hit)) throw new Error('spent');
    return hit && text.slice(hit.start, hit.end);
  };

  it.each([
    ['a+', 'baaac', 'aaa'],
    ['a+?', 'baaac', 'a'],
    ['a*', 'baaac', ''],
    ['(ab|a)(bc)?', 'abc', 'ab'],
    ['a|ab', 'ab', 'a'],
    ['\\d{2,3}', 'x12345', '123'],
    ['\\d{2}', 'x1 22', '22'],
    ['[a-c]+', 'xxabcabcz', 'abcabc'],
    ['[^a-c]+', 'abcxyzabc', 'xyz'],
    ['\\bcat\\b', 'concat cat', 'cat'],
    ['^a', 'ba', null],
    ['a$', 'ab', null],
    ['^a$', 'a', 'a'],
    ['a.c', 'a\nc abc', 'abc'],
    ['\\.', 'a.b', '.'],
    ['\\p{Lu}+', 'abΓΔe', 'ΓΔ'],
    ['\\w+', '  λόγος!', 'λόγος'],
    ['\\s+', 'a  b', '  '],
    ['x?y', 'xy', 'xy'],
  ])('%s in %j finds %j', (source, text, expected) => {
    expect(match(source, text)).toBe(expected);
  });

  it('is blind to case when asked, in a class and a letter alike', () => {
    expect(match('hello', 'say HELLO', { ignoreCase: true })).toBe('HELLO');
    expect(match('[a-c]+', 'xABC', { ignoreCase: true })).toBe('ABC');
    expect(match('[^a]', 'Ab', { ignoreCase: true })).toBe('b');
    expect(match('σ', 'Σ', { ignoreCase: true })).toBe('Σ');
  });

  it('counts the whole-word option as an edge of the match, so a longer word is not taken for a shorter', () => {
    const d = doc(p(t('ab a abc')));
    expect(words(d, opts('a|ab', { regex: true, wholeWord: true }))).toEqual(['ab', 'a']);
  });

  it.each([
    ['(ab', 'brackets'],
    ['ab)', 'brackets'],
    ['[ab', 'brackets'],
    ['*a', 'repeat'],
    ['a**', 'repeat'],
    ['a{3,1}', 'repeat'],
    ['a{', 'repeat'],
    ['[z-a]', 'range'],
    ['ab\\', 'escape'],
    ['\\p{Nonsense}', 'escape'],
    ['\\q', 'escape'],
    ['(a)\\1', 'unsupported'],
    ['a(?=b)', 'unsupported'],
    ['(?<!a)b', 'unsupported'],
    ['(?<n>a)', 'unsupported'],
    ['(a{100}){100}', 'large'],
  ])('refuses %s, as %s', (source, fault) => {
    expect(compilePattern(source, { ignoreCase: false })).toBe(fault);
  });

  it('reports a fault in a search, and finds nothing', () => {
    expect(findMatches(doc(p(t('a(b'))), opts('a(b', { regex: true }))).toMatchObject({
      matches: [],
      fault: 'brackets',
    });
  });

  it('keeps its program small', () => {
    const program = compilePattern('\\d{1,4}-\\d{1,4}', { ignoreCase: false });
    expect(typeof program).toBe('object');
    expect(PROGRAM_MOST).toBeGreaterThan(100);
  });

  it('finds a match that is a single character of an astral plane, as one character', () => {
    expect(match('.', '😀a')).toBe('😀');
  });
});

describe('a pattern that would run for years', () => {
  // (a+)+$ on a long run of "a" and a letter that is not: the browser's engine takes 2^n steps. Ours takes about n,
  // and a count of steps ends the search where it is.
  const big = 'a'.repeat(200_000) + 'b';
  const document200k = doc(p(t(big)));

  it('ends at once on a document of 200 KB, in a bounded number of steps, and says that it stopped', () => {
    const started = performance.now();
    const found = findMatches(document200k, opts('(a+)+$', { regex: true }));
    const took = performance.now() - started;
    expect(found.fault).toBeNull();
    expect(found.stopped === 'steps' || found.matches.length === 0).toBe(true);
    // Not a measure of speed on this machine: a bound that years could not meet.
    expect(took).toBeLessThan(10_000);
  });

  it('shares one budget over the whole search, so many short blocks cannot pass it', () => {
    const blocks = Array.from({ length: 2000 }, () => p(t('a'.repeat(1000) + 'b')));
    const found = findMatches(doc(...blocks), opts('(a|aa)*c', { regex: true }));
    expect(found.stopped).toBe('steps');
  });

  it('stops when the steps are spent, and the matches found so far stay', () => {
    const blocks = [p(t('ONE')), ...Array.from({ length: 2000 }, () => p(t('a'.repeat(1000) + 'b')))];
    const found = findMatches(doc(...blocks), opts('ONE|(a|aa)*c', { regex: true }));
    expect(found.matches.map((m) => m.text)).toEqual(['ONE']);
    expect(found.stopped).toBe('steps');
  });

  it('is the same count of steps on every run, which is why it is a count and not a clock', () => {
    const run = () => {
      const program = compilePattern('(a+)+$', { ignoreCase: false });
      if (typeof program === 'string') throw new Error(program);
      const budget = { steps: 0 };
      nextHit(program, 'a'.repeat(5000) + 'b', 0, { start: true, end: true }, budget);
      return budget.steps;
    };
    expect(run()).toBe(run());
    // Linear in the text: the browser's engine would need 2^5000.
    expect(run()).toBeLessThan(STEP_BUDGET);
  });
});

describe('what the engine bounds, and how it folds', () => {
  const regex = (query: string, more: Partial<FindOptions> = {}) => opts(query, { regex: true, ...more });

  it('charges a class for the ranges it holds, so that a long class spends the budget and is said to have', () => {
    // 5,000 ranges that are not next to each other, over 200 KB of a letter that is in none of them.
    const klass = Array.from({ length: 5000 }, (_, i) => String.fromCodePoint(0x4e00 + i * 2)).join('');
    const found = findMatches(doc(p(t('a'.repeat(200_000)))), regex(`[${klass}]`));
    expect(found.stopped).toBe('steps');
    // The same class is cheap in a short text: the cost is the ranges times the characters, not a fixed step.
    const program = compilePattern(`[${klass}]`, { ignoreCase: false });
    if (typeof program === 'string') throw new Error(program);
    const budget = { steps: 0 };
    nextHit(program, 'aaaa', 0, { start: true, end: true }, budget);
    expect(budget.steps).toBeGreaterThan(4 * 5000);
  });

  it('reads the groups of a replacement under a budget, and says where it is spent', () => {
    const program = compilePattern('(a)(b)', { ignoreCase: false });
    if (typeof program === 'string') throw new Error(program);
    const edges = { start: true, end: true };
    expect(groupsOf(program, 'ab', { start: 0, end: 2 }, edges, { steps: 0 })).toEqual([0, 2, 0, 1, 1, 2]);
    expect(isSpent(groupsOf(program, 'ab', { start: 0, end: 2 }, edges, { steps: STEP_BUDGET }))).toBe(true);
  });

  it('tracks the groups $1 to $9 and no more, so that a pattern of hundreds of groups is read in few steps', () => {
    const many = '(a)'.repeat(300);
    const d = doc(p(t('a'.repeat(300))));
    const options = regex(many);
    const matches = findMatches(d, options).matches;
    expect(matches).toHaveLength(1);
    expect(replacementsFor(d, matches, options, '$9-$1')).toEqual(['a-a']);
  });

  it('folds the final sigma with the sigma, as the browser does: λογος finds ΛΟΓΟΣ, and a class does too', () => {
    const d = doc(p(t('Λόγος λογος ΛΟΓΟΣ λογοσ')));
    expect(words(d, regex('λογος'))).toEqual(['λογος', 'ΛΟΓΟΣ', 'λογοσ']);
    expect(words(d, regex('λογο[ς]'))).toEqual(['λογος', 'ΛΟΓΟΣ', 'λογοσ']);
    expect(words(d, regex('λογος', { caseSensitive: true }))).toEqual(['λογος']);
  });

  it('gives a group the combining marks that follow it, when accents are ignored, as a match has them', () => {
    const d = doc(p(t('café')));
    const options = regex('(caf)(e)', { ignoreAccents: true });
    const matches = findMatches(d, options).matches;
    expect(matches.map((m) => m.text)).toEqual(['café']);
    expect(replacementsFor(d, matches, options, '$2$1')).toEqual(['écaf']);
  });

  it('ends on a repeat that can match nothing, and finds what the browser finds', () => {
    const d = doc(p(t('baab')));
    // An empty match is never listed, so these end with the letters they do take.
    expect(words(d, regex('(a*)*'))).toEqual(['aa']);
    expect(words(d, regex('(|a)*'))).toEqual(['aa']);
    const options = regex('(a*)*b');
    const matches = findMatches(d, options).matches;
    expect(matches.map((m) => m.text)).toEqual(['b', 'aab']);
    expect(replacementsFor(d, matches, options, '[$1]')).toEqual(['[]', '[aa]']);
  });

  it('refuses an escaped hyphen outside a class, as a pattern with the u flag does, and takes it inside one', () => {
    expect(compilePattern('a\\-b', { ignoreCase: false })).toBe('escape');
    expect(typeof compilePattern('[a\\-b]', { ignoreCase: false })).toBe('object');
  });
});

describe('the replacement', () => {
  it('writes the text as typed, and a dollar sign means nothing in plain text', () => {
    const d = doc(p(t('price')));
    const matches = findMatches(d, opts('price')).matches;
    expect(replacementsFor(d, matches, opts('price'), '$1 $&')).toEqual(['$1 $&']);
  });

  it('expands $1, $& and $$ for a regular expression', () => {
    expect(expand('<$1|$2|$&|$$|$3>', ['whole', 'one', undefined])).toBe('<one||whole|$|$3>');
  });

  it('gives the groups as the text was written, with the accents the search ignored', () => {
    const d = doc(p(t('Γεια σου κόσμε')));
    const options = opts('(κοσμε)', { regex: true, ignoreAccents: true });
    const matches = findMatches(d, options).matches;
    expect(replacementsFor(d, matches, options, '[$1]')).toEqual(['[κόσμε]']);
  });

  it('gives the groups of each match', () => {
    const d = doc(p(t('2026-12-20 and 2027-01-05')));
    const options = opts('(\\d+)-(\\d+)-(\\d+)', { regex: true });
    const matches = findMatches(d, options).matches;
    expect(replacementsFor(d, matches, options, '$3/$2/$1')).toEqual(['20/12/2026', '05/01/2027']);
  });
});

describe('plain', () => {
  it('leaves an unaccented text alone, with no list of places', () => {
    expect(plain('abc')).toEqual({ text: 'abc', from: null });
  });
  it('takes accents off and keeps where each letter came from', () => {
    const out = plain('éa');
    expect(out.text).toBe('ea');
    expect(out.from).toBeNull();
    const longer = plain('éa');
    expect(longer.text).toBe('ea');
    expect(Array.from(longer.from!)).toEqual([0, 2]);
  });
});
