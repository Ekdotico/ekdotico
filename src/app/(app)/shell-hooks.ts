'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface RunningHead {
  text: string;
  shown: boolean;
}

/**
 * D667: the title of the page, once its heading has gone under the bar. Read at a scroll and a resize, and
 * not by watching the text: a key typed in a large document must cost nothing here. An editable title is a
 * text area, whose value is the title.
 */
export function useRunningHead(bar: RefObject<HTMLElement | null>): RunningHead {
  const pathname = usePathname();
  const [head, setHead] = useState<RunningHead>({ text: '', shown: false });
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const heading = document.querySelector<HTMLElement>('#main-content h1');
      const box = heading?.getBoundingClientRect();
      const under = bar.current?.getBoundingClientRect().bottom;
      const gone = box !== undefined && under !== undefined && box.height > 0 && box.bottom <= under;
      const text = gone
        ? (heading?.querySelector('textarea')?.value ?? heading?.textContent ?? '').trim()
        : '';
      setHead((was) => {
        // The words stay while they fade out.
        if (!text) return was.shown ? { text: was.text, shown: false } : was;
        return was.shown && was.text === text ? was : { text, shown: true };
      });
    };
    const soon = () => {
      frame ||= requestAnimationFrame(read);
    };
    soon();
    window.addEventListener('scroll', soon, { passive: true });
    window.addEventListener('resize', soon);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', soon);
      window.removeEventListener('resize', soon);
    };
  }, [bar, pathname]);
  return head;
}

/**
 * A balanced second line leaves its box wider than its lines: the box takes the width of the longest, so
 * that the rules at its sides stand at the words.
 */
export function useFittedLines(words: string) {
  const column = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = text.current;
    if (!element || !column.current) return;
    const fit = () => {
      element.style.inlineSize = '';
      const range = document.createRange();
      range.selectNodeContents(element);
      const widest = Math.max(0, ...Array.from(range.getClientRects(), (line) => line.width));
      if (widest > 0) element.style.inlineSize = `${Math.ceil(widest)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(column.current);
    return () => observer.disconnect();
  }, [words]);
  return { column, text };
}

const FOLD_AFTER_MS = 1500;
const STILL_TYPING_MS = 1000;
const POINTER_PX = 24;

/**
 * D668: after a second and a half of typing in the text, the bar's words fold to their icons
 * (`data-writing` on the bar; the names stay). A pointer that moves, focus that leaves the text, or Escape
 * brings them back. The attribute is on the bar alone, so folding restyles nothing in the document.
 */
export function useWriting(bar: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let timer = 0;
    let typed = 0;
    let from: { x: number; y: number } | null = null;
    const inText = (node: EventTarget | null) =>
      node instanceof Element && node.closest('[contenteditable="true"]') !== null;
    const moved = (event: PointerEvent) => {
      from ??= { x: event.clientX, y: event.clientY };
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > POINTER_PX) unfold();
    };
    function unfold() {
      window.clearTimeout(timer);
      timer = 0;
      from = null;
      bar.current?.removeAttribute('data-writing');
      window.removeEventListener('pointermove', moved);
    }
    const input = (event: Event) => {
      if (!inText(event.target)) return;
      typed = Date.now();
      if (timer || bar.current?.hasAttribute('data-writing')) return;
      timer = window.setTimeout(() => {
        timer = 0;
        if (Date.now() - typed >= STILL_TYPING_MS) return;
        bar.current?.setAttribute('data-writing', '');
        window.addEventListener('pointermove', moved, { passive: true });
      }, FOLD_AFTER_MS);
    };
    const focused = (event: FocusEvent) => {
      if (!inText(event.target)) unfold();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') unfold();
    };
    document.addEventListener('beforeinput', input, true);
    document.addEventListener('focusin', focused);
    document.addEventListener('keydown', key, true);
    return () => {
      unfold();
      document.removeEventListener('beforeinput', input, true);
      document.removeEventListener('focusin', focused);
      document.removeEventListener('keydown', key, true);
    };
  }, [bar]);
}
