import { STATUS_LINE, STATUS_ROOM } from './people-slot.ts';

// WCAG 2.4.11: the caret is not left under the top bar or the status line. The editor's own scrolling reads
// these two at each scroll and knows nothing of `scroll-padding`, so they are written to, not made anew.
export const SCROLL_THRESHOLD = { top: 0, bottom: 0, left: 0, right: 0 };
export const SCROLL_MARGIN = { top: 5, bottom: 5, left: 5, right: 5 };

/**
 * Keeps the room of the two bars: for the editor's scrolling, for the browser's (a focused control, a
 * followed link) and at the page's foot, so that the end of the text can be scrolled clear of the line.
 */
export function keepClearOfBars(): () => void {
  const root = document.documentElement;
  const bar = document.querySelector<HTMLElement>('header[data-page-bar]');
  const line = document.getElementById(STATUS_LINE);
  const room = document.getElementById(STATUS_ROOM);
  const measure = () => {
    // Rounded up, and not `offsetHeight`, which rounds a line of 78.25px down and leaves a quarter of a pixel of it
    // inside what is taken for clear.
    const height = (element: HTMLElement | null) => Math.ceil(element?.getBoundingClientRect().height ?? 0);
    const top = height(bar);
    const bottom = height(line);
    Object.assign(SCROLL_THRESHOLD, { top, bottom });
    Object.assign(SCROLL_MARGIN, { top: top + 5, bottom: bottom + 5 });
    root.style.scrollPaddingBlockEnd = `${bottom}px`;
    // The room at the foot is the height of an empty box after the document (./page.tsx). Not a margin of `main`: a
    // change to the margin or padding of anything around the text stops the browser holding a reader's place in that
    // frame, and a page opened at a heading lost it as the contents list above was drawn. And not a custom property on
    // the root: every element inherits one, and in a table of 10,000 cells each write restyled them all.
    if (room) room.style.blockSize = `${bottom}px`;
  };
  const observer = new ResizeObserver(measure);
  for (const element of [bar, line]) if (element) observer.observe(element);
  measure();
  return () => {
    observer.disconnect();
    Object.assign(SCROLL_THRESHOLD, { top: 0, bottom: 0 });
    Object.assign(SCROLL_MARGIN, { top: 5, bottom: 5 });
    root.style.scrollPaddingBlockEnd = '';
    if (room) room.style.blockSize = '';
  };
}
