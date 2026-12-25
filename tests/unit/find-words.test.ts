// The words of find and replace that the owner reads and approves, pinned whole, to the letter, so that a change of
// one is a change of this test too (FR-ED-50; Docs `origin/main` 50864ca).
import { describe, expect, it } from 'vitest';
import { FIND_WORDS, PATTERN_FAULT } from '../../src/app/(app)/documents/[id]/find-words.ts';

describe('the words of find and replace', () => {
  it('say what happened when another writer changed the result the person was on', () => {
    expect(FIND_WORDS.lost).toBe(
      'Someone else changed the result you were on. Go to the next or previous result, then replace.',
    );
  });

  it('say which result Replace went to, that nothing was replaced, and what the next press does', () => {
    expect(FIND_WORDS.shown(12, 30)).toBe(
      '12 of 30. Nothing was replaced. Press Replace again to replace this result.',
    );
    expect(FIND_WORDS.shown(1, 1200)).toBe(
      '1 of 1,200. Nothing was replaced. Press Replace again to replace this result.',
    );
  });

  it('say what is wrong with a pattern, and what to do', () => {
    expect(PATTERN_FAULT.range).toBe(
      'A range in square brackets runs backwards, such as [z-a]. Put the first character of the range before the last, as in [a-z].',
    );
    expect(PATTERN_FAULT.brackets).toBe(
      'A bracket in the pattern has no partner. Add the missing bracket, or put a backslash before it to search for the bracket itself.',
    );
    expect(Object.keys(PATTERN_FAULT).sort()).toEqual(
      ['brackets', 'escape', 'large', 'range', 'repeat', 'unsupported'].sort(),
    );
  });

  it('name the empty field', () => {
    expect(FIND_WORDS.find).toBe('Find');
    expect(FIND_WORDS.placeholder).toBe('Find');
  });

  it('name the menu of where to search and its six choices', () => {
    expect(FIND_WORDS.scope).toBe('In');
    expect(FIND_WORDS.scopes.map((each) => each.label)).toEqual([
      'Everywhere',
      'Body text',
      'Headings',
      'Tables',
      'Captions',
      'Footnotes',
    ]);
  });
});
