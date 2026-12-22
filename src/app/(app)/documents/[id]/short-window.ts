// The window that is too short for the foot line's sentences (the owner's answer `v4a2b-short-words`, a): less than
// 30 lines of text tall, which is 480px at the text size a browser starts with. A line of text is a `rem` of it, so the
// rule is in lines and not in pixels: a phone 640px tall with its text at 200% has the height of 20 lines and falls
// under it, a phone held sideways does, and a phone held upright or a laptop does not.
//
// A `rem` in a media query is the browser's own starting size, which a person's text size setting changes and a page
// style does not; ./status-line.module.css asks the same question in the same words, so that what is drawn and what the
// foot line says always agree.
'use client';

import { useSyncExternalStore } from 'react';

/** The query. `<`, not `<=`: a window of exactly 30 lines is tall enough. */
export const SHORT_WINDOW = '(height < 30rem)';

function watch(changed: () => void) {
  const query = window.matchMedia(SHORT_WINDOW);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/** Whether the window is too short for the sentences of the foot line, and so shows its short form. */
export function useShortWindow(): boolean {
  return useSyncExternalStore(
    watch,
    () => window.matchMedia(SHORT_WINDOW).matches,
    () => false,
  );
}
