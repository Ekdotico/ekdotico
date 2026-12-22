// The reading settings (register D652, D661): how a person's own screen shows a document. They are the reader's
// preference, kept in this browser and written to the page's root while a document is open. They are never the
// document's: nothing here reaches the shared text, and a person who may only read has them too.
//
//   leading   the text's line height, as a factor of the design package's own (`--ekd-leading-scale`)
//   size      the text's size and its headings' (`--ekd-text-scale`)
//   notes     the footnotes in the sheet's margin, shown or hidden (`data-notes-hidden`, ./editor.module.css)
//   focus     the block at the cursor in full ink while one types, the rest a tone back (./line-focus.ts)
//   spelling  the browser's own spelling check of the text, on or off (`spellcheck`, ./languages.ts; D657)
'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';

export type ReadingName = 'leading' | 'size' | 'notes' | 'focus' | 'spelling';

export interface Reading {
  readonly key: string;
  /** What a person may choose, the first being what the design package draws with nothing written. */
  readonly values: readonly string[];
  readonly initial: string;
  /** Writes the chosen value to the root: a property or an attribute, or nothing for the plain value. */
  readonly apply: (root: HTMLElement, value: string) => void;
}

const property = (name: string, factors: Record<string, string>) => (root: HTMLElement, value: string) => {
  const factor = factors[value];
  if (factor) root.style.setProperty(name, factor);
  else root.style.removeProperty(name);
};

/** /4's 1.35 and 1.85 over the text's own 1.55, and its 0.9 and 1.15 of the text size. */
export const READINGS: Record<ReadingName, Reading> = {
  leading: {
    key: 'ekd:reading:leading',
    values: ['tight', 'normal', 'loose'],
    initial: 'normal',
    apply: property('--ekd-leading-scale', { tight: '0.871', loose: '1.194' }),
  },
  size: {
    key: 'ekd:reading:size',
    values: ['small', 'normal', 'large'],
    initial: 'normal',
    apply: property('--ekd-text-scale', { small: '0.9', large: '1.15' }),
  },
  notes: {
    key: 'ekd:reading:notes',
    values: ['shown', 'hidden'],
    initial: 'shown',
    apply: (root, value) => {
      if (value === 'hidden') root.setAttribute('data-notes-hidden', '');
      else root.removeAttribute('data-notes-hidden');
    },
  },
  focus: {
    key: 'ekd:reading:focus',
    values: ['on', 'off'],
    initial: 'on',
    // Read by the editor (./line-focus.ts), not written to the page.
    apply: () => {},
  },
  spelling: {
    key: 'ekd:reading:spelling',
    values: ['on', 'off'],
    initial: 'on',
    // Read by the editor, which writes `spellcheck` on the text's root (./languages.ts), not written to the page.
    apply: () => {},
  },
};

const NAMES = Object.keys(READINGS) as ReadingName[];

/** What is kept for a reading: the kept value where it is one of the reading's, else the reading's own. */
export function keptValue(name: ReadingName, stored: string | null): string {
  const reading = READINGS[name];
  return stored !== null && reading.values.includes(stored) ? stored : reading.initial;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // Storage that is switched off: the plain values, for this visit.
    return null;
  }
}

// The values this page holds, read from storage once; and who is to be told of a change.
const held = new Map<ReadingName, string>();
const listeners = new Set<() => void>();

function read(name: ReadingName): string {
  let value = held.get(name);
  if (value === undefined) {
    let stored: string | null = null;
    try {
      stored = storage()?.getItem(READINGS[name].key) ?? null;
    } catch {
      stored = null;
    }
    held.set(name, (value = keptValue(name, stored)));
  }
  return value;
}

function keep(name: ReadingName, value: string) {
  if (!READINGS[name].values.includes(value) || read(name) === value) return;
  held.set(name, value);
  try {
    storage()?.setItem(READINGS[name].key, value);
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab of this browser changed one: read again.
  const changed = (event: StorageEvent) => {
    const name = NAMES.find((each) => READINGS[each].key === event.key);
    if (!name) return;
    held.delete(name);
    listener();
  };
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

/** One reading and the way to change it. The server's value is the plain one. */
export function useReading(name: ReadingName): [string, (value: string) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(name),
    () => READINGS[name].initial,
  );
  const choose = useCallback((next: string) => keep(name, next), [name]);
  return [value, choose];
}

/** The readings, written to the page's root for as long as a document stands, the settings box open or not. */
export function useKeptReadings() {
  const [leading] = useReading('leading');
  const [size] = useReading('size');
  const [notes] = useReading('notes');
  useEffect(() => {
    const root = document.documentElement;
    READINGS.leading.apply(root, leading);
    READINGS.size.apply(root, size);
    READINGS.notes.apply(root, notes);
    // Off the page of a document, the other pages read as they always do.
    return () => {
      READINGS.leading.apply(root, '');
      READINGS.size.apply(root, '');
      READINGS.notes.apply(root, '');
    };
  }, [leading, size, notes]);
}
