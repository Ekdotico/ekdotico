// The colour of the text and the wash behind it: what the formatting toolbar reads of a selection and the two
// commands it writes with (the /4 adoption, slice B2; row v4-text-colours-highlights; ported from ui-exploration's
// src/core/editor/text-style.ts). The names are the closed lists of ./text-style.ts, which the schema keeps: a
// tone is stored by name and never as a colour, and yellow is the highlight the document always had, so it is
// stored as none.
//
// Both commands are one transaction. They set no focus: the toolbar's controls keep the text's selection by
// cancelling the press (the pointer), and a keyboard reader's focus stays on the swatch they chose.
import type { Editor } from '@tiptap/core';
import type { Mark } from '@tiptap/pm/model';
import { HIGHLIGHT_TONES, TEXT_TONES, oneOf } from './text-style.ts';

export type TextTone = (typeof TEXT_TONES)[number];
export type HighlightTone = (typeof HIGHLIGHT_TONES)[number];

/** What a selection holds: one value, none (null), or more than one. */
export const MIXED = 'mixed';
export type Reading<Tone> = Tone | null | typeof MIXED;

export type TextColours = { tone: Reading<TextTone>; highlight: Reading<HighlightTone> };

/** The tone of a text colour mark; one with a name outside the list is drawn as none, so it reads as none. */
const toneOf = (mark: Mark | undefined): TextTone | null =>
  mark ? (oneOf(TEXT_TONES, mark.attrs.tone) as TextTone | null) : null;

/** A highlight with no tone, or none the list knows, is the yellow it always was (the design package draws it so). */
const washOf = (mark: Mark | undefined): HighlightTone | null =>
  mark ? ((oneOf(HIGHLIGHT_TONES, mark.attrs.tone) as HighlightTone | null) ?? 'yellow') : null;

/**
 * What the selection holds of each. Text of inline code is not counted: no mark may stand with it, so it
 * neither has a colour nor makes the rest mixed. A cursor reads the marks the next typed word would have.
 */
export function textColoursAt(editor: Editor): TextColours {
  const { state } = editor;
  const { selection, schema } = state;
  const text = schema.marks.textTone;
  const wash = schema.marks.highlight;
  const code = schema.marks.code;
  const tones = new Set<TextTone | null>();
  const washes = new Set<HighlightTone | null>();
  const take = (marks: readonly Mark[]) => {
    if (code?.isInSet(marks)) return;
    tones.add(toneOf(text?.isInSet(marks) || undefined));
    washes.add(washOf(wash?.isInSet(marks) || undefined));
  };
  if (selection.empty) take(state.storedMarks ?? selection.$from.marks());
  else
    for (const { $from, $to } of selection.ranges)
      state.doc.nodesBetween($from.pos, $to.pos, (node) => {
        if (node.isText) take(node.marks);
      });
  const one = <Tone>(held: Set<Tone | null>): Reading<Tone> =>
    held.size > 1 ? MIXED : (held.values().next().value ?? null);
  return { tone: one(tones), highlight: one(washes) };
}

/**
 * What a press on a swatch writes: its own tone, or none where it is the one the selection holds, so that the toggle
 * toggles. A mix holds no swatch, so a press on any of them writes its own.
 */
export const afterPress = <Tone extends string>(held: Reading<Tone>, swatch: Tone): Tone | null =>
  held === swatch ? null : swatch;

/**
 * Writes the mark `name` with `attrs` over the selected text, or takes the type from it (null). Text that cannot carry
 * it (inline code, which no mark may stand with, or a block that holds no such mark) is left alone, and so is text that
 * already has it exactly, so a press that changes nothing writes no step. A caret takes it for the next typed word.
 */
function writeMark(editor: Editor, name: string, attrs: Record<string, unknown> | null): boolean {
  return editor
    .chain()
    .command(({ state, tr, dispatch }) => {
      const type = state.schema.marks[name];
      if (!type) return false;
      if (!dispatch) return true;
      const mark = attrs ? type.create(attrs) : null;
      const { selection } = state;
      if (selection.empty) {
        const held = state.storedMarks ?? selection.$from.marks();
        if (held.some((each) => each.type !== type && each.type.excludes(type))) return true;
        const rest = held.filter((each) => each.type !== type);
        tr.setStoredMarks(mark ? [...rest, mark] : rest);
        return true;
      }
      for (const { $from, $to } of selection.ranges)
        state.doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
          if (!node.isText || !parent?.type.allowsMarkType(type)) return;
          if (node.marks.some((each) => each.type !== type && each.type.excludes(type))) return;
          const from = Math.max(pos, $from.pos);
          const to = Math.min(pos + node.nodeSize, $to.pos);
          if (mark) {
            if (!mark.isInSet(node.marks)) tr.addMark(from, to, mark);
          } else if (type.isInSet(node.marks)) tr.removeMark(from, to, type);
        });
      return true;
    })
    .run();
}

/**
 * Colours the selected text, or gives it back its own colour (null). Several blocks, a cell's text and a choice
 * of cells all take it, and it joins the marks the words already have.
 */
export function setTextTone(editor: Editor, tone: TextTone | null): boolean {
  if (!editor.isEditable) return false;
  if (tone !== null && !TEXT_TONES.includes(tone)) return false;
  return writeMark(editor, 'textTone', tone ? { tone } : null);
}

/**
 * Puts a wash behind the selected text, or takes it away (null). Yellow is written with no tone: it is the
 * highlight the document always had. The tone is given outright, so that a wash replaces whichever the words had.
 */
export function setHighlightTone(editor: Editor, tone: HighlightTone | null): boolean {
  if (!editor.isEditable) return false;
  if (tone !== null && !HIGHLIGHT_TONES.includes(tone)) return false;
  return writeMark(editor, 'highlight', tone ? { tone: tone === 'yellow' ? null : tone } : null);
}
