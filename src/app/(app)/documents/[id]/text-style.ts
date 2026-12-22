// What a paragraph or a heading may hold of its layout, and the three marks of the text's colour, face and size,
// with the tone of a highlight (the /4 adoption, rows v4-text-layout and v4-text-colours-highlights, decided by the
// owner on 3 December 2026; ported from ui-exploration's src/core/editor/text-style.ts).
//
// THE SCHEMA, AND THE CONTROLS THAT HAVE ARRIVED (row v4-rollout-two-releases). This release reads, keeps and draws
// these. The layout of a block and the face and size of a run are set by the menus of ./text-layout-menus.tsx
// (commands in ./text-layout.ts); the colour and tone controls come with their own slices. A tab of the release before
// takes out of the shared document what it does not know (./extensions.tsx, `holdBinding`), so the controls come in
// a later release, once every open tab knows them.
//
// Each is one of a few named values, never a free colour or a length: a name is drawn by the design package's
// tokens, and nothing another client sends can put a style of its own on the page. The rule of each is in
// `ATTRIBUTE_RULES` (./extensions.tsx); a value outside its list is read as none.
import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';

export const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;
export const TEXT_TONES = ['red', 'orange', 'green', 'blue', 'purple', 'grey'] as const;
/** Yellow is the highlight the document always had, and is stored as none. */
export const HIGHLIGHT_TONES = ['yellow', 'green', 'blue', 'pink', 'orange'] as const;
/** The text's own face (the serif) is the default, so it is no value. */
export const FONT_FACES = ['sans', 'mono'] as const;
/** Relative to the text round it, so that the reader's own text size still scales it. */
export const FONT_SIZES = ['small', 'large', 'larger'] as const;
export const LINE_SPACINGS = ['single', 'oneHalf', 'double'] as const;
export const SPACES_AFTER = ['none', 'extra'] as const;
/** Steps in from the margin, as text: one to four. */
export const INDENTS = ['1', '2', '3', '4'] as const;
export const FIRST_LINES = ['indent'] as const;

/** The blocks that hold a layout. */
export const LAID_OUT = ['paragraph', 'heading'] as const;

/** The value where it is one of the list, and null otherwise. */
export const oneOf = (list: readonly string[], given: unknown): string | null =>
  typeof given === 'string' && list.includes(given) ? given : null;

/** An attribute of a block held to a list, written as `data-<name>`; the list's `none`, where it has one, is not written. */
const blockAttribute = (key: string, data: string, values: readonly string[], none?: string) => ({
  default: null,
  parseHTML: (element: HTMLElement) => oneOf(values, element.getAttribute(`data-${data}`)),
  renderHTML: (attributes: Record<string, unknown>) => {
    const value = oneOf(values, attributes[key]);
    return value && value !== none ? { [`data-${data}`]: value } : {};
  },
});

/**
 * On paragraphs and headings: `data-align` (left, the default, is stored as none), `data-spacing` (line spacing),
 * `data-after` (space after), `data-indent` (one to four steps in) and `data-first-line`.
 */
export const TextAlign = Extension.create({
  name: 'textAlign',
  addGlobalAttributes() {
    return [
      {
        types: [...LAID_OUT],
        attributes: {
          textAlign: blockAttribute('textAlign', 'align', ALIGNMENTS, 'left'),
          lineSpacing: blockAttribute('lineSpacing', 'spacing', LINE_SPACINGS),
          spaceAfter: blockAttribute('spaceAfter', 'after', SPACES_AFTER),
          indent: blockAttribute('indent', 'indent', INDENTS),
          firstLine: blockAttribute('firstLine', 'first-line', FIRST_LINES),
        },
      },
    ];
  },
});

/** The one attribute of a mark, held to a list and written as `data-<name>`. */
const named = (name: string, values: readonly string[]) => ({
  [name]: {
    default: null,
    parseHTML: (element: HTMLElement) => oneOf(values, element.getAttribute(`data-${name}`)),
    renderHTML: (attributes: Record<string, unknown>) => {
      const value = oneOf(values, attributes[name]);
      return value ? { [`data-${name}`]: value } : {};
    },
  },
});

/** A face for the text: `<span data-text-font data-font="…">`. */
export const TextFont = Mark.create({
  name: 'textFont',
  addAttributes: () => named('font', FONT_FACES),
  parseHTML: () => [{ tag: 'span[data-text-font]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes({ 'data-text-font': '' }, HTMLAttributes), 0],
});

/** A size for the text: `<span data-text-size data-size="…">`. */
export const TextSize = Mark.create({
  name: 'textSize',
  addAttributes: () => named('size', FONT_SIZES),
  parseHTML: () => [{ tag: 'span[data-text-size]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes({ 'data-text-size': '' }, HTMLAttributes), 0],
});

/** A colour for the text: `<span data-text-tone data-tone="…">`. */
export const TextTone = Mark.create({
  name: 'textTone',
  addAttributes: () => named('tone', TEXT_TONES),
  parseHTML: () => [{ tag: 'span[data-text-tone]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes({ 'data-text-tone': '' }, HTMLAttributes), 0],
});

/**
 * The library's highlight, given a named tone: `<mark data-tone="…">`. One with none is the yellow it always was,
 * which is what the formatting toolbar makes (it passes no tone).
 */
export const TonedHighlight = Highlight.extend({
  addAttributes: () => named('tone', HIGHLIGHT_TONES),
});

export const TEXT_STYLE_EXTENSIONS = [TextAlign, TextTone, TonedHighlight, TextFont, TextSize];
