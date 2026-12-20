// The words of the notice of the way back (./way-back.tsx). The two texts that say where the person has landed are
// approved by the owner (register D665; answer v4a7-way-back-words, 15 December 2026); so are the other three.
import type { Landed } from './place-gone-to.ts';

export const WAY_BACK_KEY = 'Alt+F10 moves to Go back.';
export const GO_BACK = 'Go back';
/** Heard only, where the cursor could not go back to where it was. */
export const PLACE_GONE = 'The place you left no longer exists.';
/**
 * In place of where the person is, once the footnote they went to has been deleted, by anyone, while the notice
 * stands: approved by the owner (answer v4fn-wayback-deleted-words, 20 December 2026, owed to the Docs).
 */
export const FOOTNOTE_GONE = 'The footnote you went to was deleted.';

/** Where the person has landed: the footnote's number as drawn, or the heading's own words. */
export function youAreAt(landed: Landed, gone = false): string {
  if ('footnote' in landed) return gone ? FOOTNOTE_GONE : `You are at footnote ${landed.footnote.number}.`;
  // The words as the contents list shows them: no line break, no run of spaces.
  return `You are at the heading “${landed.heading.text.replace(/\s+/g, ' ').trim()}”.`;
}
