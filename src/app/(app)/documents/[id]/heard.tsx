'use client';

import { useEffect, useRef } from 'react';

// How long a region stands empty before its words are written: long enough for a screen reader to have seen it
// empty.
export const HEARD_AFTER_MS = 150;

/**
 * What a screen reader is given of the statements about the document (capacity,
 * a role or its permissions changed, a clearing, a change that could not be
 * repaired): one region that is in the page throughout, emptied and then written
 * at each change, as `heard` is for a refusal (./editor.tsx). A region created in
 * the same render as its words is not certain to be spoken (WCAG 4.1.3). `again`
 * changes when the same words are to be said again.
 */
export function Heard({
  words,
  again,
  kind = 'statements',
}: {
  words: string;
  again: string;
  /** Which region it is, for a page that has more than one (`data-heard`). */
  kind?: 'statements' | 'history' | 'upload' | 'way-back' | 'find' | 'language';
}) {
  const region = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = region.current;
    if (!element) return;
    element.textContent = '';
    if (!words) return;
    const timer = setTimeout(() => (element.textContent = words), HEARD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [words, again]);
  return <span ref={region} role="status" className="sr-only" data-heard={kind} />;
}
