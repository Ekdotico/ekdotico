// Tab writes a tab (the owner's decision of 3 December 2026, an amendment to
// FR-ED-13), and the reader's tip: the words, and which of the editor's keys is
// asked first. tests/e2e/editor.spec.ts presses them.
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import { readerTip } from '../../src/app/(app)/documents/[id]/reader-line.ts';
import { TAB_HINT } from '../../src/app/(app)/documents/[id]/shortcuts.ts';
import { el, heading, md, p, tx } from './export-fixtures.ts';

// New words, pinned whole until the owner approves or changes them.
describe('the words', () => {
  it('tell a writer what Tab does and how to leave the text', () => {
    expect(TAB_HINT).toBe(
      'Tab writes a tab. To move out of the text, press Escape and then Tab. Shift+Tab takes back the tab before the cursor, or moves out of the text when there is none.',
    );
  });

  it.each([
    ['owner', 'You cannot edit this document. Your role on it is Owner.'],
    ['editor', 'You cannot edit this document. Your role on it is Editor.'],
    ['reviewer', 'You cannot edit this document. Your role on it is Reviewer.'],
    ['viewer', 'You cannot edit this document. Your role on it is Viewer.'],
  ] as const)('tell a reader whose role is %s that they cannot edit', (role, words) => {
    expect(readerTip(role)).toBe(words);
  });
});

// A tab the writer typed goes into the Markdown draft. What Markdown itself drops, a tab at the start of a
// heading or at the end of a block, is left as it was for spaces.
describe('a tab in the Markdown export', () => {
  it.each([
    ['between words', md(p('A\tB')), 'A\tB\n'],
    ['at the start of a paragraph', md(p('\tA')), '&#9;A\n'],
    ['twice at the start', md(p('\t\tA')), '&#9;\tA\n'],
    ['in code', md(el('codeBlock', {}, tx('\tx = 1'))), '```\n\tx = 1\n```\n'],
    ['at the start of a heading', md(heading(1, '\tTitle\there')), '# Title\there\n'],
    ['at the end of a paragraph', md(p('end\t')), 'end\n'],
  ])('%s', (_, written, expected) => {
    expect(written).toBe(expected);
  });
});

describe('the order of the Tab key', () => {
  const made = new Editor({
    element: null,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    extensions: extensions(new Y.Doc()),
  });
  const order = made.extensionManager.extensions;
  const at = (name: string) => order.findIndex((extension) => extension.name === name);

  it.each(['listItem', 'table', 'codeBlock', 'slashPalette', 'shortcuts'])(
    'asks %s before the tab stop',
    (name) => {
      expect(at(name)).toBeGreaterThanOrEqual(0);
      expect(at(name)).toBeLessThan(at('tabStop'));
    },
  );

  // Extensions are ordered by their priority: the plugins the editor is given follow that order.
  it('asks the tab stop last of all', () => {
    expect(at('tabStop')).toBe(order.length - 1);
  });
});
