// The faces and the swatches of the two colour menus of the formatting toolbar (the /4 adoption, slice B2; row
// v4-text-colours-highlights). The menu itself, its button and its panel, is ./text-menu.tsx's; what lies in them
// is here. Both take what the selection holds (`textColoursAt`), read once by the toolbar, so that the face and
// the panel say the same.
//
// A swatch is the design package's toggle button: on or off, and a press on the one that is on turns it off. Its
// name is its colour's name in words, which a screen reader hears and a tooltip shows; a swatch never says its colour
// alone, and forced colours, which have none to show, draw the name. "Default colour" and "No highlight" are on when
// nothing is set, and a press on them then changes nothing.
'use client';

import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { ToggleButton, Tooltip } from '@ekdotico/domico/components';
import { BanIcon, HighlighterIcon, LetterAIcon } from '@ekdotico/domico/icons';
import type { ReactNode } from 'react';
import styles from './text-colours.module.css';
import {
  MIXED,
  afterPress,
  setHighlightTone,
  setTextTone,
  textColoursAt,
  type HighlightTone,
  type Reading,
  type TextTone,
} from './text-colours.ts';
import { HIGHLIGHT_TONES, TEXT_TONES } from './text-style.ts';

export const TEXT_COLOUR_LABEL = 'Text colour';
export const HIGHLIGHT_LABEL = 'Highlight';

const TONE_NAMES: Record<TextTone, string> = {
  red: 'Red',
  orange: 'Orange',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  grey: 'Grey',
};
const WASH_NAMES: Record<HighlightTone, string> = {
  yellow: 'Yellow highlight',
  green: 'Green highlight',
  blue: 'Blue highlight',
  pink: 'Pink highlight',
  orange: 'Orange highlight',
};
export const DEFAULT_COLOUR_NAME = 'Default colour';
export const NO_HIGHLIGHT_NAME = 'No highlight';

/** The glyph over a bar in what the selection has: the chosen colour, or a broken bar for more than one. */
function Face({
  glyph,
  tone,
  wash,
}: {
  glyph: ReactNode;
  tone?: Reading<TextTone>;
  wash?: Reading<HighlightTone>;
}) {
  const named = tone ?? wash;
  const mixed = named === MIXED;
  // A text with no colour of its own has the ink's bar; a highlight with none has no bar.
  const bare = wash !== undefined && wash === null;
  return (
    <span className={styles.face} aria-hidden="true" data-bare={bare ? '' : undefined}>
      {glyph}
      <span
        className={styles.bar}
        data-mixed={mixed ? '' : undefined}
        data-tone={tone && !mixed ? tone : undefined}
        data-wash={wash && !mixed ? wash : undefined}
      />
    </span>
  );
}

export function TextColourFace({ tone }: { tone: Reading<TextTone> }) {
  return <Face glyph={<LetterAIcon />} tone={tone} />;
}

export function HighlightFace({ wash }: { wash: Reading<HighlightTone> }) {
  return <Face glyph={<HighlighterIcon />} wash={wash} />;
}

/**
 * One swatch: the design package's toggle (its wash, bar, size, ring and forced colours are the package's), which keeps
 * the selection in the text (the press is cancelled) and says whether it is chosen. A press on the chosen one is the
 * caller's to turn into the way back, so that the toggle toggles.
 */
function Swatch({
  name,
  chosen,
  onPress,
  children,
}: {
  name: string;
  chosen: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <li>
      <Tooltip content={name}>
        <ToggleButton
          label={name}
          pressed={chosen}
          className={styles.swatch}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onPress}
        >
          {children}
          <span className={styles.name}>{name}</span>
        </ToggleButton>
      </Tooltip>
    </li>
  );
}

/**
 * The words above a panel's swatches. The panel is a dialog that is named already and holds this one list, so the
 * words are not a second name (a group of the same name would be heard twice), and they are not a heading: one three
 * levels under the page's would skip one in the outline.
 */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.group}>
      <p className={styles.groupName}>{label}</p>
      <ul className={styles.swatches}>{children}</ul>
    </div>
  );
}

/** What the selection holds, read for one menu: the face and the panel of a menu each read it for themselves. */
const useColours = (editor: Editor) =>
  useEditorState({ editor, selector: ({ editor: current }) => textColoursAt(current) });

export const TextColourMenuFace = ({ editor }: { editor: Editor }) => (
  <TextColourFace tone={useColours(editor).tone} />
);
export const HighlightMenuFace = ({ editor }: { editor: Editor }) => (
  <HighlightFace wash={useColours(editor).highlight} />
);
export const TextColourPanel = ({ editor }: { editor: Editor }) => (
  <TextColourSwatches editor={editor} tone={useColours(editor).tone} />
);
export const HighlightPanel = ({ editor }: { editor: Editor }) => (
  <HighlightSwatches editor={editor} wash={useColours(editor).highlight} />
);

/** The six text colours and the way back to the text's own. */
export function TextColourSwatches({ editor, tone }: { editor: Editor; tone: Reading<TextTone> }) {
  return (
    <Group label={TEXT_COLOUR_LABEL}>
      {/* The way back is chosen when nothing is set, and a press on it then changes nothing. */}
      <Swatch name={DEFAULT_COLOUR_NAME} chosen={tone === null} onPress={() => setTextTone(editor, null)}>
        <span className={styles.dot} aria-hidden="true" />
      </Swatch>
      {TEXT_TONES.map((each) => (
        <Swatch
          key={each}
          name={TONE_NAMES[each]}
          chosen={tone === each}
          onPress={() => setTextTone(editor, afterPress(tone, each))}
        >
          <span className={styles.dot} data-tone={each} aria-hidden="true" />
        </Swatch>
      ))}
    </Group>
  );
}

/** The five highlights and the way back to none. Yellow is the one the document always had. */
export function HighlightSwatches({ editor, wash }: { editor: Editor; wash: Reading<HighlightTone> }) {
  return (
    <Group label={HIGHLIGHT_LABEL}>
      <Swatch name={NO_HIGHLIGHT_NAME} chosen={wash === null} onPress={() => setHighlightTone(editor, null)}>
        <span className={styles.dot} data-none="" aria-hidden="true">
          <BanIcon />
        </span>
      </Swatch>
      {HIGHLIGHT_TONES.map((each) => (
        <Swatch
          key={each}
          name={WASH_NAMES[each]}
          chosen={wash === each}
          onPress={() => setHighlightTone(editor, afterPress(wash, each))}
        >
          <span className={styles.dot} data-wash={each} aria-hidden="true" />
        </Swatch>
      ))}
    </Group>
  );
}
