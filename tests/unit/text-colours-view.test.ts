// What the two colour menus say (slice B2 of the /4 adoption): the names a screen reader hears, which swatch is
// chosen, and that every colour on the page is the design package's, by the name the document stores. The
// components are drawn here with what the selection holds given to them; reading it from a real selection is
// tested in text-colours.test.ts.
import { readFileSync } from 'node:fs';
import { Editor } from '@tiptap/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { extensions } from '../../src/app/(app)/documents/[id]/extensions.tsx';
import {
  MIXED,
  type HighlightTone,
  type Reading,
  type TextTone,
} from '../../src/app/(app)/documents/[id]/text-colours.ts';
import { HIGHLIGHT_TONES, TEXT_TONES } from '../../src/app/(app)/documents/[id]/text-style.ts';

const { HighlightFace, HighlightSwatches, TextColourFace, TextColourSwatches } =
  await import('../../src/app/(app)/documents/[id]/text-colours.tsx');

const STYLES = readFileSync('src/app/(app)/documents/[id]/text-colours.module.css', 'utf8');
const DOMICO = readFileSync('node_modules/@ekdotico/domico/dist/styles/editor.css', 'utf8');

// The swatches hold the editor for their clicks, which these tests do not make.
const editor = new Editor({
  element: null,
  content: { type: 'doc', content: [{ type: 'paragraph' }] },
  extensions: extensions(new Y.Doc()),
});
const textSwatches = (tone: Reading<TextTone>) =>
  renderToStaticMarkup(createElement(TextColourSwatches, { editor, tone }));
const washSwatches = (wash: Reading<HighlightTone>) =>
  renderToStaticMarkup(createElement(HighlightSwatches, { editor, wash }));

/** The buttons of a rendering, by name, and whether each says it is pressed. */
function buttons(markup: string) {
  return [...markup.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g)].map(
    (match) => ({
      name: /<span class="[^"]*name[^"]*">([^<]*)<\/span>/.exec(match[2]!)![1]!,
      pressed: match[1] === 'true',
    }),
  );
}
const chosen = (markup: string) =>
  buttons(markup)
    .filter((each) => each.pressed)
    .map((each) => each.name);

describe('the swatches', () => {
  it('say the colour in words, in the order of the lists, with the way back first', () => {
    expect(buttons(textSwatches(null)).map((each) => each.name)).toEqual([
      'Default colour',
      'Red',
      'Orange',
      'Green',
      'Blue',
      'Purple',
      'Grey',
    ]);
    expect(buttons(washSwatches(null)).map((each) => each.name)).toEqual([
      'No highlight',
      'Yellow highlight',
      'Green highlight',
      'Blue highlight',
      'Pink highlight',
      'Orange highlight',
    ]);
  });

  it('are the lists of the schema, one swatch for each name and one more for the way back', () => {
    expect(buttons(textSwatches(null))).toHaveLength(TEXT_TONES.length + 1);
    expect(buttons(washSwatches(null))).toHaveLength(HIGHLIGHT_TONES.length + 1);
  });

  it('have the words above them once, as text and not as a group named the same as the panel, and their dots are no part of what is read', () => {
    const text = textSwatches(null);
    expect(text).toMatch(/<p class="[^"]*">Text colour<\/p>/);
    expect(washSwatches(null)).toMatch(/<p class="[^"]*">Highlight<\/p>/);
    // The panel is a dialog of the same name already: a group of it would be heard twice.
    expect(text).not.toMatch(/role="group"|aria-labelledby/);
    expect(washSwatches(null)).not.toMatch(/role="group"|aria-labelledby/);
    expect(text).not.toMatch(/<h\d/);
    const dots = [...text.matchAll(/<span class="[^"]*dot[^"]*"[^>]*>/g)];
    expect(dots).toHaveLength(7);
    expect(dots.every((each) => each[0].includes('aria-hidden="true"'))).toBe(true);
  });

  it('show the one the words have as chosen, the way back where they have none, and none where they are mixed', () => {
    expect(chosen(textSwatches(null))).toEqual(['Default colour']);
    expect(chosen(textSwatches('purple'))).toEqual(['Purple']);
    expect(chosen(textSwatches(MIXED))).toEqual([]);
    expect(chosen(washSwatches(null))).toEqual(['No highlight']);
    expect(chosen(washSwatches('pink'))).toEqual(['Pink highlight']);
    expect(chosen(washSwatches('yellow'))).toEqual(['Yellow highlight']);
    expect(chosen(washSwatches(MIXED))).toEqual([]);
  });

  it('are buttons that keep the selection in the text, each with a name and none a link or a label for a colour alone', () => {
    const text = textSwatches('red');
    expect(text.match(/<button[^>]*type="button"/g)).toHaveLength(7);
    expect(text).not.toMatch(/style="[^"]*(color|background)/);
  });

  it('are the design package’s toggle buttons, each named by its colour, and draw no toggle of their own', () => {
    for (const markup of [textSwatches('red'), washSwatches('pink')]) {
      const found = [...markup.matchAll(/<button[^>]*>/g)].map((each) => each[0]);
      expect(found.length).toBeGreaterThan(5);
      for (const button of found) {
        expect(button).toMatch(/class="ekd-toggle /);
        expect(button).toMatch(/aria-label="[^"]+"/);
      }
    }
    // The package draws the wash, the bar, the size and the ring; the swatch's stylesheet writes none of them.
    expect(STYLES).not.toMatch(/aria-pressed|:focus-visible|:hover|outline|::after/);
  });
});

describe('the faces', () => {
  const face = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(element);

  it('show the chosen tone and wash by their name, and are no part of what is read', () => {
    const text = face(createElement(TextColourFace, { tone: 'green' }));
    expect(text).toContain('data-tone="green"');
    expect(text).toContain('aria-hidden="true"');
    expect(face(createElement(HighlightFace, { wash: 'blue' }))).toContain('data-wash="blue"');
    expect(face(createElement(HighlightFace, { wash: 'yellow' }))).toContain('data-wash="yellow"');
  });

  it('have the ink’s own bar for text with no colour, and no bar for words with no highlight', () => {
    const plain = face(createElement(TextColourFace, { tone: null }));
    expect(plain).not.toContain('data-tone');
    expect(plain).not.toContain('data-bare');
    const none = face(createElement(HighlightFace, { wash: null }));
    expect(none).toContain('data-bare=""');
  });

  it('show a mix as a broken bar, which is a shape and not a colour', () => {
    expect(face(createElement(TextColourFace, { tone: MIXED }))).toContain('data-mixed=""');
    expect(face(createElement(HighlightFace, { wash: MIXED }))).toContain('data-mixed=""');
    expect(face(createElement(HighlightFace, { wash: MIXED }))).not.toContain('data-bare');
  });
});

describe('the colours', () => {
  it('are the design package’s tokens, none a value of its own and none the prototype’s', () => {
    expect(STYLES).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|oklab\(|--v4-/i);
    const used = new Set([...STYLES.matchAll(/var\((--[a-z0-9-]+)/g)].map((each) => each[1]));
    for (const name of used) {
      // A token of the package, or of this file (`--_ink`).
      expect(name, name).toMatch(
        /^--(_ink|scale|sp-\d|fg-\d|bg-surface-2|bg-raised|accent(-soft)?|rule-control|radius-md|fs-sm|fw-medium|lh-normal|font-sans|shadow-swatch-ring|fg-mark-[a-z]+|hl-mark(-[a-z]+)?)$/,
      );
    }
  });

  it('are named for each tone the document may hold, and the package draws the same name', () => {
    const rule = (selector: string, token: string) =>
      new RegExp(`${selector.replace(/[[\]()]/g, '\\$&')}\\s*\\{\\s*--_ink:\\s*var\\(${token}\\);\\s*\\}`);
    for (const tone of TEXT_TONES) {
      expect(STYLES, tone).toMatch(rule(`:is(.bar, .dot)[data-tone='${tone}']`, `--fg-mark-${tone}`));
      expect(DOMICO, tone).toContain(
        `span[data-text-tone][data-tone="${tone}"] { color: var(--fg-mark-${tone}); }`,
      );
    }
    for (const wash of HIGHLIGHT_TONES) {
      const token = wash === 'yellow' ? '--hl-mark' : `--hl-mark-${wash}`;
      expect(STYLES, wash).toMatch(rule(`:is(.bar, .dot)[data-wash='${wash}']`, token));
      // Yellow is the package's rule for a highlight with no name, so it has no rule of its own to find.
      if (wash !== 'yellow')
        expect(DOMICO, wash).toContain(`mark[data-tone="${wash}"] { background: var(${token}); }`);
    }
  });
});
