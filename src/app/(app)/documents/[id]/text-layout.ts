// The layout of a run of text and of a paragraph, as the formatting toolbar sets and reads it (the /4 adoption, slice
// B1; row v4-text-layout). A run gains a font and a size (the two marks of ./text-style.ts); a paragraph or a heading
// gains its alignment, line spacing, space after, indent and first-line indent (its five attributes). The values are
// the closed lists of ./text-style.ts, and none is added here: a value outside its list is refused and changes
// nothing, as the schema would read it as none anyway.
//
// Every command is one transaction over what the selection touches: every block of it, in a table's cell, in a
// heading, across several blocks. A block's attribute is changed in place, so a second writer's typing in the same
// paragraph merges with it, and a mark is written over a range of text, which another writer's text beside it does
// not disturb. Each command can be cleared back to none by giving it `null`.
import { Extension, type Command } from '@tiptap/core';
import type { MarkType } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import {
  ALIGNMENTS,
  FIRST_LINES,
  FONT_FACES,
  FONT_SIZES,
  INDENTS,
  LAID_OUT,
  LINE_SPACINGS,
  SPACES_AFTER,
  oneOf,
} from './text-style.ts';

type Alignment = (typeof ALIGNMENTS)[number];
type FontFace = (typeof FONT_FACES)[number];
type FontSize = (typeof FONT_SIZES)[number];
type LineSpacing = (typeof LINE_SPACINGS)[number];
type SpaceAfter = (typeof SPACES_AFTER)[number];
export type Indent = (typeof INDENTS)[number];

/** The most steps in a paragraph may be set, from the list of `INDENTS`. */
export const INDENT_MOST = INDENTS.length;

/** What a selection holds of one setting where its parts differ. */
export const MIXED = 'mixed' as const;

/**
 * One setting as the selection holds it: the value, or null for none (the default of the document), or `MIXED`
 * where some of what is selected has one value and some another.
 */
export type Reading<T extends string> = T | null | typeof MIXED;

export type TextLayout = {
  /** Left, the default, is stored as none. */
  align: Reading<Exclude<Alignment, 'left'>>;
  lineSpacing: Reading<LineSpacing>;
  spaceAfter: Reading<SpaceAfter>;
  indent: Reading<Indent>;
  firstLine: Reading<(typeof FIRST_LINES)[number]>;
  font: Reading<FontFace>;
  size: Reading<FontSize>;
};

/** The one value of a list of readings, none for an empty list, and `MIXED` where they differ. */
function settle<T extends string>(seen: readonly (T | null)[]): Reading<T> {
  const first = seen[0] ?? null;
  return seen.every((each) => each === first) ? first : MIXED;
}

/** The blocks that hold a layout and that the selection touches, with where each stands. */
function touchedBlocks(state: EditorState) {
  const found: { pos: number; attrs: Record<string, unknown> }[] = [];
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!(LAID_OUT as readonly string[]).includes(node.type.name)) return true;
      if (!found.some((each) => each.pos === pos)) found.push({ pos, attrs: node.attrs });
      // A paragraph or a heading holds text and no block, so there is nothing to look into.
      return false;
    });
  }
  return found;
}

/** The value a mark of the text under the selection holds for `key`, by each run of text it may be written on. */
function markReading<T extends string>(
  state: EditorState,
  type: MarkType,
  key: string,
  list: readonly T[],
): Reading<T> {
  const valueOf = (marks: readonly { type: MarkType; attrs: Record<string, unknown> }[]) =>
    oneOf(list, marks.find((mark) => mark.type === type)?.attrs[key]) as T | null;
  const { selection } = state;
  // A caret: what the next typed character would carry.
  if (selection.empty) return valueOf(state.storedMarks ?? selection.$from.marks());
  const seen: (T | null)[] = [];
  for (const { $from, $to } of selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, _pos, parent) => {
      // Text that cannot carry the mark (a code block, text in inline code) is not part of what the selection holds.
      if (!node.isText || !parent?.type.allowsMarkType(type)) return;
      if (node.marks.some((mark) => mark.type !== type && mark.type.excludes(type))) return;
      seen.push(valueOf(node.marks));
    });
  }
  return settle(seen);
}

/** What the selection holds of each setting. */
export function textLayoutAt(state: EditorState): TextLayout {
  const blocks = touchedBlocks(state);
  const block = <T extends string>(key: string, list: readonly T[], none?: T) =>
    settle(
      blocks.map(({ attrs }) => {
        const value = oneOf(list, attrs[key]) as T | null;
        return value === none ? null : value;
      }),
    );
  return {
    align: block('textAlign', ALIGNMENTS, 'left') as TextLayout['align'],
    lineSpacing: block('lineSpacing', LINE_SPACINGS),
    spaceAfter: block('spaceAfter', SPACES_AFTER),
    indent: block('indent', INDENTS),
    firstLine: block('firstLine', FIRST_LINES),
    font: markReading(state, state.schema.marks.textFont!, 'font', FONT_FACES),
    size: markReading(state, state.schema.marks.textSize!, 'size', FONT_SIZES),
  };
}

/** The steps of indent a reading stands for, and 0 where there is none or the blocks differ. */
export const indentSteps = (reading: Reading<Indent>) =>
  reading === null || reading === MIXED ? 0 : Number(reading);

/** What the first-line indent button says of itself: on, off, or `'mixed'` where only some of the paragraphs have it. */
export const firstLinePressed = (reading: TextLayout['firstLine']) =>
  reading === MIXED ? MIXED : reading === FIRST_LINES[0];

/** What a press sets: on, unless every paragraph has it already. A mixed selection is set to on, all of it. */
export const firstLineAfterPress = (reading: TextLayout['firstLine']) => reading !== FIRST_LINES[0];

/**
 * Changes attributes of every block the selection touches, each from its own attributes. Nothing is written for a
 * block that already holds the value, so a press that changes nothing leaves the history alone.
 */
function changeBlocks(
  state: EditorState,
  tr: Transaction,
  change: (attrs: Record<string, unknown>) => Record<string, unknown>,
) {
  for (const { pos, attrs } of touchedBlocks(state)) {
    const next = { ...attrs, ...change(attrs) };
    if (Object.keys(next).some((key) => next[key] !== attrs[key])) tr.setNodeMarkup(pos, undefined, next);
  }
}

/** Writes the mark over the selected text, or takes it from there for none. */
function changeMark(state: EditorState, tr: Transaction, type: MarkType, key: string, value: string | null) {
  if (state.selection.empty) {
    // A caret: the next typed character takes it.
    const marks = (state.storedMarks ?? state.selection.$from.marks()).filter((mark) => mark.type !== type);
    tr.setStoredMarks(value ? [...marks, type.create({ [key]: value })] : marks);
    return;
  }
  for (const { $from, $to } of state.selection.ranges) {
    if (!value) {
      tr.removeMark($from.pos, $to.pos, type);
      continue;
    }
    const mark = type.create({ [key]: value });
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
      // Text that cannot carry the mark (a code block, inline code) is left as it is, so that no step is written
      // that changes nothing, as `markReading` leaves it out of what the selection holds.
      if (!node.isText || !parent?.type.allowsMarkType(type)) return;
      if (node.marks.some((each) => each.type !== type && each.type.excludes(type))) return;
      tr.addMark(Math.max(pos, $from.pos), Math.min(pos + node.nodeSize, $to.pos), mark);
    });
  }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textLayout: {
      /** The alignment of every paragraph and heading the selection touches; null or `left` for the default. */
      setTextAlign: (align: Alignment | null) => ReturnType;
      /** Their line spacing; null for the document's own. */
      setLineSpacing: (spacing: LineSpacing | null) => ReturnType;
      /** The space after each; null for the document's own. */
      setSpaceAfter: (after: SpaceAfter | null) => ReturnType;
      /** Each one's own indent, one step further in (1) or out (-1), from none to the most. */
      stepIndent: (by: 1 | -1) => ReturnType;
      /** Whether each one's first line is set in; false for none. */
      setFirstLine: (on: boolean) => ReturnType;
      /** The face of the selected text; null for the text's own (the serif). */
      setTextFont: (font: FontFace | null) => ReturnType;
      /** The size of the selected text; null for the text round it. */
      setTextSize: (size: FontSize | null) => ReturnType;
    };
  }
}

/** The commands of the layout menus. They stand beside the schema (./text-style.ts) and add nothing to it. */
export const TextLayoutCommands = Extension.create({
  name: 'textLayout',
  addCommands() {
    // A value outside its list is refused and changes nothing, rather than read as the default.
    const inList = (list: readonly string[], given: string | null) => given === null || list.includes(given);
    const block =
      (change: (attrs: Record<string, unknown>) => Record<string, unknown>): Command =>
      ({ state, tr, dispatch }) => {
        if (dispatch) changeBlocks(state, tr, change);
        return true;
      };
    const mark =
      (name: string, key: string, list: readonly string[], value: string | null): Command =>
      ({ state, tr, dispatch }) => {
        const type = state.schema.marks[name];
        if (!type || !inList(list, value)) return false;
        if (dispatch) changeMark(state, tr, type, key, value);
        return true;
      };
    const refuse: Command = () => false;
    return {
      setTextAlign: (align) =>
        inList(ALIGNMENTS, align) ? block(() => ({ textAlign: align === 'left' ? null : align })) : refuse,
      setLineSpacing: (spacing) =>
        inList(LINE_SPACINGS, spacing) ? block(() => ({ lineSpacing: spacing })) : refuse,
      setSpaceAfter: (after) => (inList(SPACES_AFTER, after) ? block(() => ({ spaceAfter: after })) : refuse),
      stepIndent: (by) =>
        by !== 1 && by !== -1
          ? refuse
          : block((attrs) => {
              const own = indentSteps(oneOf(INDENTS, attrs.indent) as Indent | null);
              const next = Math.min(INDENT_MOST, Math.max(0, own + by));
              return { indent: next ? String(next) : null };
            }),
      setFirstLine: (on) => block(() => ({ firstLine: on ? FIRST_LINES[0] : null })),
      setTextFont: (font) => mark('textFont', 'font', FONT_FACES, font),
      setTextSize: (size) => mark('textSize', 'size', FONT_SIZES, size),
    };
  },
});
