// The short form of the foot line (the owner's answer `v4a2b-short-words`, a, of 14 December 2026): the words of each
// state, the rule that decides when they are drawn, and what the package draws and a screen reader hears. The words are
// written out here from the question's `what` and not taken from the code under test: a word changed there fails here
// until the owner has approved it.
import { readFileSync } from 'node:fs';
import { SyncStatus } from '@ekdotico/domico/components';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { syncShort, syncStatus } from '../../src/lib/collab/client.ts';

const folder = 'src/app/(app)/documents/[id]/';
const read = (path: string) => readFileSync(path, 'utf8');

// The states a connection can be in, as the fields that `syncStatus` and `syncShort` read.
const connected = { phase: 'connected', opened: true } as const;
const states = [
  ['in sync', { ...connected, unsent: false, heard: true }, 'In sync'],
  [
    'syncing, in the first second',
    { ...connected, unsent: true, unsentWarned: false, heard: true },
    'Syncing.',
  ],
  ['unsent for a second', { ...connected, unsent: true, unsentWarned: true, heard: true }, 'Not sent'],
  ['opening, before the server has said', { ...connected, unsent: false, heard: false }, 'Opening document'],
  ['opening', { phase: 'opening', unsent: false, opened: false }, 'Opening document'],
  ['not saved by the server', { ...connected, unsent: false, unstored: true, heard: true }, 'Not saved'],
  [
    'not saved, with changes unsent',
    { ...connected, unsent: true, unsentWarned: true, unstored: true },
    'Not saved',
  ],
  ['lost', { phase: 'lost', unsent: false, opened: true }, 'Not connected'],
  ['lost, with changes unsent', { phase: 'lost', unsent: true, opened: true }, 'Not connected'],
  ['restoring', { phase: 'restoring', unsent: false, opened: true }, 'Restoring connection'],
  [
    'restoring, with changes unsent',
    { phase: 'restoring', unsent: true, opened: true },
    'Restoring connection',
  ],
] as const;

describe('the short words of the foot line, whole', () => {
  it.each(states)('say %s as one state', (_name, state, words) => {
    expect(syncShort(state as never)).toBe(words);
  });

  it('are the three approved with the sentences and the four the owner added, and no others', () => {
    const all = new Set(states.map(([, , words]) => words));
    expect([...all].sort()).toEqual(
      [
        'In sync',
        'Syncing.',
        'Not connected',
        'Not sent',
        'Opening document',
        'Not saved',
        'Restoring connection',
      ].sort(),
    );
  });

  it('are two words or fewer, which is what the line has room for in a short window', () => {
    for (const [, , words] of states) expect(words.split(' ').length).toBeLessThanOrEqual(2);
  });
});

describe('the package draws the short words and has a screen reader hear the whole sentence', () => {
  for (const [name, state, words] of states) {
    it(`for ${name}`, () => {
      const { label, state: mark } = syncStatus(state as never);
      const html = renderToStaticMarkup(
        createElement(SyncStatus, { state: mark, label, short: words, compact: true, onClick: () => {} }),
      );
      // Drawn: the short words, and not the sentence.
      expect(html).toContain(`<span class="ekd-sync-label">${words}</span>`);
      if (label !== words) expect(html).not.toContain(`<span class="ekd-sync-label">${label}</span>`);
      // Heard: the sentence, after the words where it begins with them and not repeated where it does not.
      const heard = /<button[^>]*>(.*)<\/button>/s.exec(html)![1]!.replace(/<[^>]*>/g, '');
      expect(heard).toBe(label.startsWith(words) ? label : `${words} ${label}`);
    });
  }

  it('draws the sentence while the window is tall enough', () => {
    const { label, state } = syncStatus({ ...connected, unsent: true, unsentWarned: true } as never);
    const html = renderToStaticMarkup(
      createElement(SyncStatus, { state, label, short: 'Not sent', compact: false, onClick: () => {} }),
    );
    expect(html).toContain(`<span class="ekd-sync-label">${label}</span>`);
    expect(html).not.toContain('>Not sent<');
  });
});

describe('the rule: a window less than 30 lines of text tall', () => {
  it('is one query, in lines of text and not in pixels, that the style sheet and the page both ask', () => {
    const rule = read(`${folder}short-window.ts`);
    expect(rule).toContain("export const SHORT_WINDOW = '(height < 30rem)';");
    const css = read(`${folder}status-line.module.css`);
    expect(css).toContain('@media (height < 30rem) {');
  });

  it('puts the counts in the box while the short form shows, and the line stays one row', () => {
    const css = read(`${folder}status-line.module.css`);
    const block = css.slice(css.indexOf('@media (height < 30rem) {'));
    expect(block).toMatch(/\.counts \{\s*display: none;/);
    expect(block).toMatch(/\.inner \{\s*display: flex;/);
  });

  it('is what the editor passes the package, with the short words of the state', () => {
    const source = read(`${folder}editor.tsx`);
    expect(source).toContain('short={syncShort(state)}');
    expect(source).toContain('compact={short}');
    expect(source).toContain('const short = useShortWindow();');
  });

  it('shows the sentence and the counts in the box only while the short form shows', () => {
    const source = read(`${folder}editor.tsx`);
    expect(source).toMatch(/\{short \? \(\s*\/\/[^\n]*\n\s*<SyncReading\s+sentence=\{status\.label\}/);
  });
});
