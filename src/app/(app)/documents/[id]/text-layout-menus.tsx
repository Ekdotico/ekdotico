// The three menus of the formatting toolbar that set the layout (the /4 adoption, slice B1; row v4-text-layout):
// Font and size, Alignment, and Paragraph spacing and indent. /4's `TextSettings` in Inspector.tsx is the pattern:
// each menu's panel holds groups of square tools. Here a group of choices is Domico's segmented radio group (one is
// chosen, the arrows move between them), and the indent's three buttons are its toggle buttons. The small pictures
// of a value (a letter in its face, lines as far apart as the spacing) are drawn here, in the colour of the text
// round them (row v4w1-value-previews). The commands are ./text-layout.ts's.
'use client';

import { useId, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { RadioGroup, ToggleButton, Tooltip } from '@ekdotico/domico/components';
import {
  AlignCenterIcon,
  AlignJustifyIcon,
  AlignLeftIcon,
  AlignRightIcon,
  IndentDecreaseIcon,
  IndentIncreaseIcon,
  MinusIcon,
  PilcrowIcon,
  TextWrapIcon,
} from '@ekdotico/domico/icons';
import {
  INDENT_MOST,
  MIXED,
  firstLineAfterPress,
  firstLinePressed,
  indentSteps,
  textLayoutAt,
  type Reading,
  type TextLayout,
} from './text-layout.ts';
import styles from './text-layout.module.css';
import type { TextMenuEntry } from './text-menu.tsx';

/** Every word of the three menus a person reads or hears. */
export const TEXT_LAYOUT_TEXT = {
  fontMenu: 'Font and size',
  alignMenu: 'Alignment',
  paragraphMenu: 'Paragraph spacing and indent',
  font: 'Font',
  size: 'Size',
  alignment: 'Alignment',
  lineSpacing: 'Line spacing',
  spaceAfter: 'Space after the paragraph',
  indent: 'Indent',
  fonts: { default: 'Serif', sans: 'Sans', mono: 'Mono' },
  sizes: { small: 'Small', default: 'Default size', large: 'Large', larger: 'Larger' },
  alignments: { left: 'Align left', center: 'Centre', right: 'Align right', justify: 'Justify' },
  spacings: { single: 'Single', default: 'Default spacing', oneHalf: '1.5 lines', double: 'Double' },
  afters: { none: 'No space after', default: 'Default space after', extra: 'Extra space after' },
  decreaseIndent: 'Decrease indent',
  increaseIndent: 'Increase indent',
  firstLine: 'First-line indent',
  /** What a screen reader is told of the indent as it changes. */
  indentNow: (steps: number | typeof MIXED) =>
    steps === MIXED
      ? 'The paragraphs differ'
      : steps === 0
        ? 'No indent'
        : steps === 1
          ? '1 step in'
          : `${steps} steps in`,
} as const;

const T = TEXT_LAYOUT_TEXT;

/** The option a reading chooses; a mixed selection chooses none. */
const chosen = (reading: Reading<string>, none = 'default') =>
  reading === MIXED ? MIXED : (reading ?? none);
/** The value an option stands for: null (the document's own) for `default`. */
const stored = (value: string) => (value === 'default' ? null : value);

const GLYPH = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  'aria-hidden': true,
} as const;

/** Three lines, as far apart as the spacing they stand for. */
function Leading({ gap }: { gap: number }) {
  return (
    <svg className={styles.glyph} {...GLYPH}>
      {[-gap, 0, gap].map((dy) => (
        <path key={dy} d={`M4 ${12 + dy}h16`} />
      ))}
    </svg>
  );
}

/** Two paragraphs of two lines, as far apart as the space after the first. */
function After({ gap }: { gap: number }) {
  // The pair of paragraphs is as tall as its lines and the gap, and stands in the middle of the square.
  const top = (24 - (6 + gap)) / 2;
  return (
    <svg className={styles.glyph} {...GLYPH}>
      {[0, 3, 3 + gap, 6 + gap].map((dy) => (
        <path key={dy} d={`M4 ${top + dy}h${dy === 3 || dy === 6 + gap ? 10 : 16}`} />
      ))}
    </svg>
  );
}

/** A letter in the face it names, or at the size it names. */
function Letter({ children, family, rem }: { children: string; family?: string; rem?: number }) {
  return (
    <span
      className={styles.letter}
      style={{ fontFamily: family, fontSize: rem ? `${rem}rem` : undefined }}
      aria-hidden="true"
    >
      {children}
    </span>
  );
}

const useLayout = (editor: Editor): TextLayout =>
  useEditorState({ editor, selector: ({ editor: now }) => textLayoutAt(now.state) });

type Choice = { value: string; label: string; icon: ReactNode };

/** One setting: the choices as a segmented bar, with the setting's name over it. */
function Choices({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: readonly Choice[];
  value: string;
  onChange: (value: string) => void;
}) {
  // The radios of one bar share a name, and no two bars of the page do.
  const name = useId();
  return (
    <RadioGroup
      legend={legend}
      name={name}
      look="segmented"
      size="medium"
      fill
      options={options.map((option) => ({ ...option, iconOnly: true }))}
      value={value}
      onChange={onChange}
    />
  );
}

function FontPanel({ editor }: { editor: Editor }) {
  const at = useLayout(editor);
  return (
    <>
      <Choices
        legend={T.font}
        options={[
          { value: 'default', label: T.fonts.default, icon: <Letter family="var(--font-serif)">Ag</Letter> },
          { value: 'sans', label: T.fonts.sans, icon: <Letter family="var(--font-sans)">Ag</Letter> },
          { value: 'mono', label: T.fonts.mono, icon: <Letter family="var(--font-mono)">Ag</Letter> },
        ]}
        value={chosen(at.font)}
        onChange={(value) => editor.commands.setTextFont(stored(value) as 'sans' | 'mono' | null)}
      />
      <Choices
        legend={T.size}
        options={[
          { value: 'small', label: T.sizes.small, icon: <Letter rem={0.8125}>A</Letter> },
          { value: 'default', label: T.sizes.default, icon: <Letter rem={1}>A</Letter> },
          { value: 'large', label: T.sizes.large, icon: <Letter rem={1.1875}>A</Letter> },
          { value: 'larger', label: T.sizes.larger, icon: <Letter rem={1.375}>A</Letter> },
        ]}
        value={chosen(at.size)}
        onChange={(value) =>
          editor.commands.setTextSize(stored(value) as 'small' | 'large' | 'larger' | null)
        }
      />
    </>
  );
}

const ALIGN_ICONS = {
  left: <AlignLeftIcon />,
  center: <AlignCenterIcon />,
  right: <AlignRightIcon />,
  justify: <AlignJustifyIcon />,
} as const;

function AlignPanel({ editor }: { editor: Editor }) {
  const at = useLayout(editor);
  return (
    <Choices
      legend={T.alignment}
      options={(['left', 'center', 'right', 'justify'] as const).map((align) => ({
        value: align,
        label: T.alignments[align],
        icon: ALIGN_ICONS[align],
      }))}
      value={chosen(at.align, 'left')}
      onChange={(value) => editor.commands.setTextAlign(value as 'left' | 'center' | 'right' | 'justify')}
    />
  );
}

function ParagraphPanel({ editor }: { editor: Editor }) {
  const at = useLayout(editor);
  const steps = at.indent === MIXED ? MIXED : indentSteps(at.indent);
  const none = steps === 0;
  const last = steps === INDENT_MOST;
  const titleId = useId();
  return (
    <>
      <Choices
        legend={T.lineSpacing}
        options={[
          { value: 'single', label: T.spacings.single, icon: <Leading gap={2.75} /> },
          { value: 'default', label: T.spacings.default, icon: <Leading gap={4} /> },
          { value: 'oneHalf', label: T.spacings.oneHalf, icon: <Leading gap={5.25} /> },
          { value: 'double', label: T.spacings.double, icon: <Leading gap={6.5} /> },
        ]}
        value={chosen(at.lineSpacing)}
        onChange={(value) =>
          editor.commands.setLineSpacing(stored(value) as 'single' | 'oneHalf' | 'double' | null)
        }
      />
      <Choices
        legend={T.spaceAfter}
        options={[
          { value: 'none', label: T.afters.none, icon: <After gap={3} /> },
          { value: 'default', label: T.afters.default, icon: <After gap={5.5} /> },
          { value: 'extra', label: T.afters.extra, icon: <After gap={8} /> },
        ]}
        value={chosen(at.spaceAfter)}
        onChange={(value) => editor.commands.setSpaceAfter(stored(value) as 'none' | 'extra' | null)}
      />
      <div role="group" aria-labelledby={titleId} className={styles.indent}>
        <p id={titleId} className={styles.title}>
          {T.indent}
          {steps === MIXED ? null : !none ? <span aria-hidden="true"> · {steps}</span> : null}
        </p>
        {/* Said once a press has changed it: the count beside the title is for the eye. */}
        <span className="sr-only" aria-live="polite">
          {T.indentNow(steps)}
        </span>
        <div className={styles.tools}>
          <Tooltip content={T.decreaseIndent}>
            <ToggleButton
              pressed={null}
              label={T.decreaseIndent}
              aria-disabled={steps !== MIXED && none ? true : undefined}
              onClick={() => editor.commands.stepIndent(-1)}
            >
              <IndentDecreaseIcon />
            </ToggleButton>
          </Tooltip>
          <Tooltip content={T.increaseIndent}>
            <ToggleButton
              pressed={null}
              label={T.increaseIndent}
              aria-disabled={last ? true : undefined}
              onClick={() => editor.commands.stepIndent(1)}
            >
              <IndentIncreaseIcon />
            </ToggleButton>
          </Tooltip>
          <Tooltip content={T.firstLine}>
            <ToggleButton
              pressed={firstLinePressed(at.firstLine)}
              label={T.firstLine}
              // Over paragraphs that differ a press sets the indent on all of them (the usual rule for a mixed toggle).
              onClick={() => editor.commands.setFirstLine(firstLineAfterPress(at.firstLine))}
            >
              <TextWrapIcon />
            </ToggleButton>
          </Tooltip>
        </div>
      </div>
    </>
  );
}

const FaceLetters = () => <span className={styles.faceLetters}>Aa</span>;
const AlignFace = ({ editor }: { editor: Editor }) => {
  const at = useLayout(editor);
  // Paragraphs that differ are drawn with the dash that stands for a mixed state, not with any one alignment.
  if (at.align === MIXED) return <MinusIcon />;
  return ALIGN_ICONS[at.align ?? 'left'];
};

/** The menus in /4's order; ./selection-toolbar.tsx merges them with the colour menus of the other slice. */
export const TEXT_LAYOUT_MENUS: Record<'font' | 'align' | 'paragraph', TextMenuEntry> = {
  font: { name: 'font', label: T.fontMenu, Face: FaceLetters, Panel: FontPanel },
  align: { name: 'align', label: T.alignMenu, Face: AlignFace, Panel: AlignPanel },
  paragraph: {
    name: 'paragraph',
    label: T.paragraphMenu,
    Face: () => <PilcrowIcon />,
    Panel: ParagraphPanel,
  },
};
