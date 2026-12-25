// Every word that find and replace shows or says (FR-ED-50). The requirement gives none, and says that those of the
// statement about a pattern that cannot be run are approved by the owner before they are built: the owner approves
// them all with the pull request. Written under the Expression Guidelines: plain words, what is wrong and what to do.
import type { PatternFault } from './find-pattern.ts';

export const FIND_WORDS = {
  /** The name of the region. */
  region: 'Find in document',
  find: 'Find',
  /** Shown in the empty field of the words looked for. */
  placeholder: 'Find',
  replaceWith: 'Replace with',
  /** The names of the controls, which are also their tooltips. */
  matchCase: 'Match case',
  wholeWords: 'Whole words',
  ignoreAccents: 'Ignore accents',
  regex: 'Regular expression',
  /** The name of the menu of where to search, shown before it (/4's word). */
  scope: 'In',
  /** Its six choices, in the menu's order (/4's words; D1064). */
  scopes: [
    { value: 'all', label: 'Everywhere' },
    { value: 'text', label: 'Body text' },
    { value: 'headings', label: 'Headings' },
    { value: 'tables', label: 'Tables' },
    { value: 'captions', label: 'Captions' },
    { value: 'footnotes', label: 'Footnotes' },
  ],
  previous: 'Previous result',
  next: 'Next result',
  showReplace: 'Show replace',
  replaceOne: 'Replace',
  replaceAll: 'Replace all',
  close: 'Close',
  /** The button in the row under the title. */
  open: 'Find',
  openTip: 'Find and replace',
  /** The options that the bar keeps out of the first row on a narrow screen. */
  moreOptions: 'More search options',
  /** The count beside the field. */
  none: 'No results',
  of: (current: number, total: number) =>
    `${current.toLocaleString('en-GB')} of ${total.toLocaleString('en-GB')}`,
  results: (total: number) => (total === 1 ? '1 result' : `${total.toLocaleString('en-GB')} results`),
  /** The count when the search found more than it shows. */
  most: (shown: number) => `${shown.toLocaleString('en-GB')}+`,
  /** The count when the search found more than it shows and one of them is current. */
  ofMost: (current: number, shown: number) => `${current} of ${shown.toLocaleString('en-GB')}+`,
  /** Read after the field: how to move and how to leave. */
  keys: 'Enter goes to the next result and Shift and Enter to the previous one. Escape closes the bar.',
  /** What a screen reader is told when the search stopped early. */
  mostSaid: (shown: number) =>
    `More than ${shown.toLocaleString('en-GB')} results. Only the first ${shown.toLocaleString('en-GB')} are marked. Search for more of the word to narrow them.`,
  /** The search stopped before the end of the document, for a pattern that takes too long. */
  tooSlow:
    'The search stopped before the end of the document because the pattern takes too long. Shorten the pattern or make it more exact.',
  /** Replace was asked of a document that cannot be edited. */
  cannotEditRole: 'You cannot change the text of this document, so replace is not offered.',
  cannotEditNow: 'The document cannot be edited now, so replace is off until it can be.',
  /** After a replacement. */
  replacedOne: 'Replaced 1 result.',
  replacedMany: (n: number) => `Replaced ${n.toLocaleString('en-GB')} results.`,
  replacedSomeMore: (n: number) =>
    `Replaced ${n.toLocaleString('en-GB')} results. The search shows only some of the results, so press Replace all again to replace the rest.`,
  /** A replacement that was not written. */
  changed:
    'The text changed while you were looking at it, so nothing was replaced. The results have been counted again. Press Replace again to continue.',
  /** Another writer changed the result the person was at, so nothing is replaced until the person has chosen one. */
  lost: 'Someone else changed the result you were on. Go to the next or previous result, then replace.',
  unreadable:
    'Nothing was replaced, because the groups of the pattern could not be read from the text as it is now. The results have been counted again. Press Replace again to continue.',
  /** The groups of the pattern took more steps to read than a replacement may take. */
  slow: 'Nothing was replaced, because the groups of the pattern take too long to read from the text. Shorten the pattern or make it more exact.',
  refused: 'Nothing was replaced. The reason is stated above the text.',
  /** Replace was pressed with results and none current: it shows the nearest, and the next press replaces it. */
  shown: (current: number, total: number) =>
    `${current.toLocaleString('en-GB')} of ${total.toLocaleString('en-GB')}. Nothing was replaced. Press Replace again to replace this result.`,
} as const;

/** What is wrong with a pattern that cannot be run, and what to do next. */
export const PATTERN_FAULT: Record<PatternFault, string> = {
  brackets:
    'A bracket in the pattern has no partner. Add the missing bracket, or put a backslash before it to search for the bracket itself.',
  repeat:
    'A repeat in the pattern, such as *, + or {2,3}, has nothing in front of it or has its numbers the wrong way round. Put the text to repeat in front of it, or correct the numbers.',
  escape:
    'A backslash in the pattern is followed by nothing, or by a sign it cannot use. Remove the backslash, or follow it with the character it should protect.',
  unsupported:
    'This search cannot run a reference to an earlier group, or a look-ahead or look-behind. Write the pattern without them, or turn off Regular expression to search for the words as typed.',
  large:
    'The pattern is too long or repeats too much for this search. Shorten it, or search for one part of it at a time.',
  range:
    'A range in square brackets runs backwards, such as [z-a]. Put the first character of the range before the last, as in [a-z].',
};
