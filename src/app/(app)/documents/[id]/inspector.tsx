// The settings box, the inspector (register D652): a box at the window's right edge, beside the sheet, from 1100px.
// It shows the settings of what the cursor is in: a table's (the same actions as the table's menu and toolbar, run by
// the same commands), a chosen image's alt text, caption and width (written by the same function as the image's own
// controls), and otherwise how the page reads for this person (./readings.ts). A person who may only read has the
// reading settings alone: nothing here writes to the document for them.
//
// The box is a second route to settings that the blocks' own controls and the table's toolbar keep offering. Under
// 1100px it is not drawn; the same button stands in the row under the title (./people-slot.ts) and opens the same
// sections in the design package's dialog (the Open Questions answer of 22 December 2026, row v4a6-readings-narrow):
// the four reading settings have no other home there, and 1100px is measured in the text's size, so a person at
// 200% on a wide screen, or on a phone, would lose them (WCAG 1.4.4). The sections are one implementation, used by
// both (`Sections`).
//
// Keyboard: its controls come after the text in the Tab order. A press on a table's action does not take the focus
// from the text, so a pointer keeps the cursor. Escape in the box returns to the text.
'use client';

import {
  startTransition,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useEditorState, type Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import {
  Button,
  Checkbox,
  Dialog,
  Listbox,
  RadioGroup,
  ReadOnlyField,
  TextArea,
} from '@ekdotico/domico/components';
import { PanelRightCloseIcon, PanelRightOpenIcon, PanelTopIcon } from '@ekdotico/domico/icons';
import { send } from '../../../../components/send.ts';
import { BORDER_ACTIONS, TABLE_ACTIONS, runTableAction } from './extensions.tsx';
import { Heard } from './heard.tsx';
import { IMAGE_TEXT, IMAGE_WIDTHS, setImageAttributes } from './images.tsx';
import { IMAGE_ALT_MOST, IMAGE_CAPTION_MOST, IMAGE_WIDTH_MOST } from '../../../../lib/images/node.ts';
import {
  LANGUAGE_NAMES,
  LANGUAGE_TAGS,
  detectLanguage,
  languageBlocks,
  languageTag,
  type LANGUAGE_BLOCKS,
  type LanguageTag,
} from './languages.ts';
import { INSPECTOR_SLOT } from './people-slot.ts';
import { READINGS, useReading, type ReadingName } from './readings.ts';
import { TABLE_ICONS, TABLE_TOOLBAR_TEXT, TableLinesChoices, tableNow } from './table-toolbar.tsx';
import styles from './inspector.module.css';

/** The width from which the box is drawn, as the margin view's is (./margin-view.tsx): 1100px at the default size. */
export const INSPECTOR_QUERY = 'screen and (min-width: 68.75em)';

/** What the box says of itself. */
export const INSPECTOR_TEXT = {
  name: 'Inspector',
  show: 'Show inspector',
  hide: 'Hide inspector',
  resize: 'Resize inspector',
  table: 'Table',
  image: 'Image',
  document: 'Document',
} as const;

/** The reading settings: each one's words and the words of its options. */
/** The reading settings drawn as a choice of options: the spelling check is a box of its own, in the language section. */
export type ChosenReading = Exclude<ReadingName, 'spelling'>;
export const READING_TEXT: Record<ChosenReading, { legend: string; options: Record<string, string> }> = {
  leading: { legend: 'Line spacing', options: { tight: 'Tight', normal: 'Normal', loose: 'Loose' } },
  size: { legend: 'Text size', options: { small: 'Small', normal: 'Normal', large: 'Large' } },
  notes: { legend: 'Footnotes in the margin', options: { shown: 'Shown', hidden: 'Hidden' } },
  focus: { legend: 'Focus on the line', options: { on: 'On', off: 'Off' } },
};

// ── The box's own state: open or folded, and its width, kept in this browser ──

const OPEN_KEY = 'ekd:inspector';
const WIDTH = { key: 'ekd:inspector:width', least: 12, most: 28, step: 1, start: 15 } as const;
/** Where a person who has not chosen finds it open: the window that has room for it beside the sheet. The contents
 *  box on the left (./contents.tsx) opens and is kept in the same way. */
export const OPEN_FROM = 1600;

export const kept = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
export const keep = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept for this visit only.
  }
};

const watchWide = (changed: () => void) => {
  const query = window.matchMedia(INSPECTOR_QUERY);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** The width kept, in rem, where it is one the box takes. */
export const widthKept = (stored: string | null): number | null => {
  const rem = Number(stored);
  return stored !== null && rem >= WIDTH.least && rem <= WIDTH.most ? rem : null;
};

// ── What the cursor is in ──

type SelectedImage = { pos: number; alt: string; caption: string; width: number };

/** The image block the selection holds (a selection of the block itself), or null. */
function useSelectedImage(editor: Editor): SelectedImage | null {
  return useEditorState({
    editor,
    selector: ({ editor: now }) => {
      if (!now.isEditable) return null;
      const { selection } = now.state;
      if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'image') return null;
      const { alt, caption, width } = selection.node.attrs as Record<string, unknown>;
      return {
        pos: selection.from,
        alt: typeof alt === 'string' ? alt : '',
        caption: typeof caption === 'string' ? caption : '',
        width: typeof width === 'number' ? width : IMAGE_WIDTH_MOST,
      };
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
}

const keepInText = (event: { preventDefault: () => void }) => event.preventDefault();

// ── A table ──

/** The box's groups of a table's actions: all thirteen of the Table menu, in its order. */
export const TABLE_GROUPS: readonly { name: string; keys: readonly string[] }[] = [
  {
    name: TABLE_TOOLBAR_TEXT.rowsAndColumns,
    keys: ['addRowBefore', 'addRowAfter', 'addColumnBefore', 'addColumnAfter', 'deleteRow', 'deleteColumn'],
  },
  { name: TABLE_TOOLBAR_TEXT.cells, keys: ['mergeCells', 'splitCell', 'toggleHeaderRow'] },
  { name: TABLE_TOOLBAR_TEXT.borders, keys: BORDER_ACTIONS.map(([key]) => key) },
];

/** The level of a section's heading: under the box's own name (the aside) it is 2; under a dialog's title, 3. */
type Level = 2 | 3;
function Heading({
  level,
  ...rest
}: {
  level: 2 | 3 | 4;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return level === 2 ? <h2 {...rest} /> : level === 3 ? <h3 {...rest} /> : <h4 {...rest} />;
}

function TableSettings({
  editor,
  table,
  page,
  level,
}: {
  editor: Editor;
  table: NonNullable<ReturnType<typeof tableNow>>;
  page: DocumentLanguage;
  level: Level;
}) {
  const ids = useId();
  return (
    <div className={styles.panel}>
      <Heading level={level} className={styles.heading}>
        {INSPECTOR_TEXT.table}
        {table.caption ? (
          <span className={styles.caption}>
            <bdi>{table.caption}</bdi>
          </span>
        ) : null}
      </Heading>
      {TABLE_GROUPS.map((group, at) => (
        <section key={group.name} className={styles.group} aria-labelledby={`${ids}-${at}`}>
          <Heading level={level + 1 === 3 ? 3 : 4} id={`${ids}-${at}`} className={styles.groupName}>
            {group.name}
          </Heading>
          <ul className={styles.actions}>
            {group.keys.map((key) => {
              const index = TABLE_ACTIONS.findIndex(([command]) => command === key);
              const border = BORDER_ACTIONS.find(([action]) => action === key);
              if (index < 0 && !border) return null;
              const header = key === 'toggleHeaderRow';
              // The Table menu's own words: the header row's item says what pressing it does now.
              const label = border
                ? border[1]
                : header && table.headerRow
                  ? 'Remove header row'
                  : TABLE_ACTIONS[index]![1];
              const allowed = border ? !!table.allowed : !!table.allowed?.[index];
              return (
                <li key={key}>
                  <Button
                    variant="quiet"
                    className={styles.action}
                    icon={header ? PanelTopIcon : TABLE_ICONS[key as keyof typeof TABLE_ICONS]}
                    // Unavailable, not disabled: the action is there to be found, and drawn as one that is not now.
                    unavailable={!allowed}
                    // The cursor stays in the text: a press does not take the focus.
                    onMouseDown={keepInText}
                    onClick={() => runTableAction(editor, key as Parameters<typeof runTableAction>[1])}
                  >
                    {label}
                  </Button>
                </li>
              );
            })}
          </ul>
          {group.name === TABLE_TOOLBAR_TEXT.borders ? (
            <TableLinesChoices editor={editor} table={table} name={ids} />
          ) : null}
        </section>
      ))}
      {/* D658: a cell's paragraph and the caption hold a language too, and in a table this panel stands in for the
          document's, so the block's language is offered here (/4 offers none in a table). The panel is only drawn
          for a person who may write (`tableNow`). */}
      <LanguageSection editor={editor} page={page} whole={false} level={level === 2 ? 3 : 4} />
    </div>
  );
}

// ── An image ──

// The alt text and the caption are the fields of the image's own controls, with the same words and the same limits,
// written as they are typed, and drawn as /4 draws them: two-row areas. The limit is the browser's own (`maxLength`),
// which says nothing when it stops a key, so no sentence is added. They stay one line of text: a line break, typed
// or pasted, is a space, as in the image's own controls.
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, ' ');

function ImageSettings({ editor, image, level }: { editor: Editor; image: SelectedImage; level: Level }) {
  const widths = [...new Set([...IMAGE_WIDTHS, image.width])].sort((a, b) => a - b);
  return (
    <div className={styles.panel}>
      <Heading level={level} className={styles.heading}>
        {INSPECTOR_TEXT.image}
      </Heading>
      <div className={styles.fields}>
        <TextArea
          label={IMAGE_TEXT.altLabel}
          hint={IMAGE_TEXT.altHint}
          rows={2}
          value={image.alt}
          maxLength={IMAGE_ALT_MOST}
          onChange={(event) => setImageAttributes(editor, image.pos, { alt: oneLine(event.target.value) })}
        />
        <TextArea
          label={IMAGE_TEXT.captionLabel}
          rows={2}
          value={image.caption}
          maxLength={IMAGE_CAPTION_MOST}
          onChange={(event) =>
            setImageAttributes(editor, image.pos, { caption: oneLine(event.target.value) })
          }
        />
        <Listbox
          label={IMAGE_TEXT.widthLabel}
          value={String(image.width)}
          options={widths.map((each) => ({ value: String(each), label: `${each}%` }))}
          onChange={(width) => setImageAttributes(editor, image.pos, { width: Number(width) })}
        />
      </div>
    </div>
  );
}

// ── How the page reads ──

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

/** A serif capital at the size it names. */
function Letter({ rem }: { rem: number }) {
  return (
    <span className={styles.letter} style={{ fontSize: `${rem}rem` }} aria-hidden="true">
      A
    </span>
  );
}

/** Two lines of text, the first with its note's mark, and under a short rule the note: dashed where it is hidden. */
function Notes({ hidden }: { hidden: boolean }) {
  const note = hidden ? { strokeDasharray: '1.5 2.25' } : {};
  return (
    <svg className={styles.glyph} {...GLYPH}>
      <path d="M4 5.5h10M4 9.5h16" />
      <circle cx="18.5" cy="4.5" r="1.4" fill="currentColor" stroke="none" />
      <path d="M4 15h5" {...note} />
      <path d="M4 19h13" {...note} />
    </svg>
  );
}

const READING_ICONS: Partial<Record<ReadingName, Record<string, ReactNode>>> = {
  leading: { tight: <Leading gap={3.5} />, normal: <Leading gap={5} />, loose: <Leading gap={6.5} /> },
  size: { small: <Letter rem={0.75} />, normal: <Letter rem={0.9375} />, large: <Letter rem={1.125} /> },
  notes: { shown: <Notes hidden={false} />, hidden: <Notes hidden /> },
};

function ReadingChoice({ name }: { name: ChosenReading }) {
  const [value, choose] = useReading(name);
  const text = READING_TEXT[name];
  return (
    <RadioGroup
      legend={text.legend}
      name={`reading-${name}`}
      look="segmented"
      size="medium"
      fill
      options={READINGS[name].values.map((each) => ({
        value: each,
        label: text.options[each]!,
        icon: READING_ICONS[name]?.[each],
      }))}
      value={value}
      onChange={choose}
    />
  );
}

// ── Language (D658) ──

/** The words of the language section. */
export const LANGUAGE_TEXT = {
  name: 'Language',
  document: 'Document language',
  notSet: 'Not set',
  block: { paragraph: 'This paragraph', heading: 'This heading', tableCaption: 'This caption' },
  automatic: 'Automatic',
  spelling: 'Check spelling',
} as const;

/** What the page holds of the document's language, and where to set it. */
export interface DocumentLanguage {
  documentId: string;
  language: LanguageTag | null;
  /**
   * Whether this account may set it: whoever may rename the document (`document.rename`). An account that may edit
   * the text and not rename it is shown the language as the title is shown to it, as words with no control, and
   * still sets the language of a block, which is part of the text.
   */
  setsLanguage: boolean;
}

const LANGUAGE_OPTIONS = LANGUAGE_TAGS.map((tag) => ({ value: tag, label: LANGUAGE_NAMES[tag] }));

/** "Automatic", with what it reads the block in where that is a language: Greek by its letters, else the document's. */
export const automaticLabel = (detected: LanguageTag | null, language: LanguageTag | null) => {
  const found = detected ?? language;
  return found ? `${LANGUAGE_TEXT.automatic} (${LANGUAGE_NAMES[found]})` : LANGUAGE_TEXT.automatic;
};

/** Where the blocks of the selection differ: no option of the list is shown as theirs. */
const MIXED = 'mixed';
/** The one value of a list, or MIXED where they differ. */
const settle = <T,>(seen: readonly T[]): T | typeof MIXED =>
  seen.every((each) => each === seen[0]) ? seen[0]! : MIXED;

/**
 * The blocks of the selection that can hold a language, as the command reads them (`languageBlocks`): the kind of
 * the first, their own choice, and what detection finds, each MIXED where they differ.
 */
function useLanguageBlock(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: now }) => {
      const found = languageBlocks(now.state);
      if (found.length === 0) return null;
      return {
        kind: found[0]!.node.type.name as (typeof LANGUAGE_BLOCKS)[number],
        chosen: settle(found.map(({ node }) => languageTag(node.attrs.lang))),
        detected: settle(found.map(({ node }) => detectLanguage(node.textContent))),
      };
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
}

/**
 * The document's language (kept on the server, and set through its route), the language of the block the cursor is
 * in (an attribute of the block, set by the editor's command), and the browser's spelling check (a reading setting,
 * kept in this browser). `whole` is false in a table's panel, which offers the block's language alone. Drawn only
 * for a person who may write: nothing here is a reader's.
 */
function LanguageSection({
  editor,
  page,
  whole,
  level,
}: {
  editor: Editor;
  page: DocumentLanguage;
  whole: boolean;
  level: 3 | 4;
}) {
  const ids = useId();
  const router = useRouter();
  const block = useLanguageBlock(editor);
  const [spelling, chooseSpelling] = useReading('spelling');
  // The language asked for while the server is asked, so that the box shows the choice at once.
  const [asked, setAsked] = useState<string | null>(null);
  const [fault, setFault] = useState<{ words: string; times: number } | null>(null);
  const stored = page.language ?? '';

  const chooseDocument = async (value: string) => {
    setAsked(value);
    setFault(null);
    const refused = await send(
      `/api/documents/${page.documentId}/language`,
      { language: languageTag(value) },
      'PUT',
    );
    // Once the server has answered, the box shows what is stored, whoever's choice landed last. The page is read
    // again in the same transition, so the box keeps the choice until the stored language arrives with it.
    startTransition(() => {
      setAsked(null);
      // The page reads the language again; the other tabs are told by the server.
      if (!refused) router.refresh();
    });
    if (refused) setFault((was) => ({ words: refused.message, times: (was?.times ?? 0) + 1 }));
  };

  if (!whole && !block) return null;
  return (
    <section className={styles.group} aria-labelledby={`${ids}-name`}>
      <Heading level={level} id={`${ids}-name`} className={styles.groupName}>
        {LANGUAGE_TEXT.name}
      </Heading>
      {whole && page.setsLanguage ? (
        <>
          <Listbox
            label={LANGUAGE_TEXT.document}
            value={asked ?? stored}
            options={[{ value: '', label: LANGUAGE_TEXT.notSet }, ...LANGUAGE_OPTIONS]}
            onChange={(value) => void chooseDocument(value)}
            error={fault?.words}
          />
          <Heard kind="language" words={fault?.words ?? ''} again={String(fault?.times ?? 0)} />
        </>
      ) : whole ? (
        <ReadOnlyField label={LANGUAGE_TEXT.document}>
          {page.language ? LANGUAGE_NAMES[page.language] : LANGUAGE_TEXT.notSet}
        </ReadOnlyField>
      ) : null}
      {block ? (
        <Listbox
          label={LANGUAGE_TEXT.block[block.kind]}
          // Blocks that differ show no option as theirs, so that every option, "Automatic" too, sets them all.
          value={block.chosen === MIXED ? MIXED : (block.chosen ?? '')}
          options={[
            {
              value: '',
              // Blocks that detection reads differently are named by no one language.
              label:
                block.detected === MIXED
                  ? LANGUAGE_TEXT.automatic
                  : automaticLabel(block.detected, page.language),
            },
            ...LANGUAGE_OPTIONS,
          ]}
          // The cursor's block keeps the cursor: the command is run without taking the focus from the list.
          onChange={(value) => editor.chain().setBlockLanguage(languageTag(value)).run()}
        />
      ) : null}
      {whole ? (
        <Checkbox
          label={LANGUAGE_TEXT.spelling}
          checked={spelling === 'on'}
          onChange={(event) => chooseSpelling(event.target.checked ? 'on' : 'off')}
        />
      ) : null}
    </section>
  );
}

function DocumentSettings({
  editor,
  editable,
  page,
  level,
}: {
  editor: Editor;
  editable: boolean;
  page: DocumentLanguage;
  level: Level;
}) {
  return (
    <div className={styles.panel}>
      <Heading level={level} className={styles.heading}>
        {INSPECTOR_TEXT.document}
      </Heading>
      <ReadingChoice name="leading" />
      <ReadingChoice name="size" />
      <ReadingChoice name="notes" />
      {/* Typing is what it answers: a person who cannot type has no use for the switch. */}
      {editable ? <ReadingChoice name="focus" /> : null}
      {/* D658: the language section follows the readings, as on /4. A reader sees none of it. */}
      {editable ? <LanguageSection editor={editor} page={page} whole level={level === 2 ? 3 : 4} /> : null}
    </div>
  );
}

/**
 * The settings of what the cursor is in: a table's, a chosen image's, or otherwise how the page reads. The box and the
 * dialog hold this and nothing of their own, so that the two cannot differ.
 */
function Sections({
  editor,
  editable,
  table,
  image,
  page,
  level,
}: {
  editor: Editor;
  editable: boolean;
  table: ReturnType<typeof tableNow>;
  image: SelectedImage | null;
  page: DocumentLanguage;
  level: Level;
}) {
  return table ? (
    <TableSettings editor={editor} table={table} page={page} level={level} />
  ) : image ? (
    <ImageSettings editor={editor} image={image} level={level} />
  ) : (
    <DocumentSettings editor={editor} editable={editable} page={page} level={level} />
  );
}

// ── The box ──

/** The separator that sets the docked box's width: `most` is the widest the desk lets it be drawn, in rem. */
function Resize({ box, most }: { box: React.RefObject<HTMLElement | null>; most: number }) {
  const [width, setWidth] = useState<number | null>(() => widthKept(kept(WIDTH.key)));
  const rem = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  /** Draws the width asked for, as far as the desk allows, and gives the width it took. */
  const apply = (given: number) => {
    const next = Math.round(Math.min(most, Math.max(WIDTH.least, given)) * 4) / 4;
    setWidth(next);
    box.current?.parentElement?.style.setProperty('--inspector-w', `${next}rem`);
    return next;
  };
  useEffect(() => {
    if (width !== null) box.current?.parentElement?.style.setProperty('--inspector-w', `${width}rem`);
  }, [width, box]);
  // What is drawn: a width kept for a wider desk is drawn as the desk allows (the box's own max-inline-size).
  const drawn = Math.min(width ?? WIDTH.start, most);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={INSPECTOR_TEXT.resize}
      aria-valuemin={WIDTH.least}
      aria-valuemax={most}
      aria-valuenow={drawn}
      tabIndex={0}
      className={styles.resize}
      onPointerDown={(event) => {
        const edge = box.current?.getBoundingClientRect();
        if (!edge) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        // The box's inner edge is on its left: dragging left widens it. What is kept is written once, at the end.
        let latest: number | null = null;
        const move = (moved: PointerEvent) => {
          latest = apply((edge.right - moved.clientX) / rem());
        };
        const end = () => {
          removeEventListener('pointermove', move);
          removeEventListener('pointerup', end);
          removeEventListener('pointercancel', end);
          if (latest !== null) keep(WIDTH.key, String(latest));
        };
        addEventListener('pointermove', move);
        addEventListener('pointerup', end);
        addEventListener('pointercancel', end);
      }}
      onKeyDown={(event) => {
        const to = (given: number) => keep(WIDTH.key, String(apply(given)));
        if (event.key === 'ArrowLeft') to(drawn + WIDTH.step);
        else if (event.key === 'ArrowRight') to(drawn - WIDTH.step);
        else if (event.key === 'Home') to(WIDTH.least);
        else if (event.key === 'End') to(most);
        else return;
        event.preventDefault();
      }}
    />
  );
}

/**
 * The toggle and the box. Wherever the box is not drawn (under 1100px) nothing of it is mounted but the shell: the
 * editor is not touched by it opening, folding or being drawn, in either form.
 *
 * Two forms, by the room the sheet leaves on the desk (`desk`, measured below): where the box fits beside the sheet it
 * is docked there, and its open or folded is kept; where it does not, it opens over the sheet's right margin and the
 * desk, only when asked, closed on every load, never of itself, and at its least width. It stands over nothing of the
 * text's measure (e2e measures it), moves nothing and does not change the sheet's width.
 */
export function Inspector({ editor, ...page }: { editor: Editor } & DocumentLanguage) {
  const wide = useSyncExternalStore(
    watchWide,
    () => window.matchMedia(INSPECTOR_QUERY).matches,
    () => false,
  );
  const id = useId();
  // This module is loaded in the browser alone (./document-view.tsx), so the window is there to read.
  const [open, setOpen] = useState<boolean>(() => {
    const stored = kept(OPEN_KEY);
    return stored === null ? window.innerWidth >= OPEN_FROM : stored === 'open';
  });
  // The other form's open or closed: never kept, so it is closed on every load whatever was kept for the docked one.
  const [over, setOver] = useState(false);
  // Under 1100px: the dialog's open or closed, never kept. Where the window grows past the line it is closed, so that
  // nothing is left open or trapped (the dialog is not drawn from there on).
  const [asked, setAsked] = useState(false);
  if (wide && asked) setAsked(false);
  // The place in the row under the title, where the button stands under 1100px (the page makes it).
  const [slot] = useState(() => document.getElementById(INSPECTOR_SLOT));
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const editable = useEditorState({ editor, selector: ({ editor: now }) => now.isEditable });
  const table = useEditorState({
    editor,
    selector: ({ editor: now }) => tableNow(now),
    // The words of the table, and what its actions allow now.
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const image = useSelectedImage(editor);
  const chosen = !!table || !!image;

  // The sheet's width, for the docked box to keep to the desk beside it, and the desk each side of it in rem (to a
  // quarter): where it is too narrow for the box at its least width and a space either side, the box is the other
  // form. Not known before the sheet is measured, and nothing is drawn till it is.
  const [desk, setDesk] = useState<number | null>(null);
  useEffect(() => {
    const sheet = document.querySelector<HTMLElement>('[data-sheet]');
    const own = root.current;
    if (!sheet || !own) return;
    const put = () => {
      const width = sheet.getBoundingClientRect().width;
      own.style.setProperty('--sheet-w', `${width}px`);
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setDesk(Math.floor(((window.innerWidth - width) / 2 / rem) * 4) / 4);
    };
    const watcher = new ResizeObserver(put);
    watcher.observe(sheet);
    window.addEventListener('resize', put);
    return () => {
      watcher.disconnect();
      window.removeEventListener('resize', put);
    };
  }, []);
  const room = desk === null ? null : desk >= WIDTH.least + 2;
  const docked = room === true;
  const shown = docked ? open : over;
  // The widest the docked box can be drawn: the desk less its padding, rule and the space to the sheet.
  const most = Math.min(WIDTH.most, Math.max(WIDTH.least, (desk ?? 0) - 1.625));

  // The text keeps its width where only the box over the sheet fits, whatever the footnotes setting: the box stands
  // over the margin and nothing of the text (./editor.module.css reads this).
  useEffect(() => {
    if (!wide || room !== false) return;
    const html = document.documentElement;
    html.setAttribute('data-inspector-over', '');
    return () => html.removeAttribute('data-inspector-over');
  }, [wide, room]);

  // Docked: something chosen that the box holds the settings of opens it on that, as a design tool's inspector does,
  // and the person's own choice is left as it was. Over the sheet it never opens of itself, and where it docks the
  // form that was open over the sheet is closed, so that it is not open again when the window narrows.
  const [wasChosen, setWasChosen] = useState(false);
  if (chosen !== wasChosen) {
    setWasChosen(chosen);
    if (chosen && docked) setOpen(true);
  }
  if (docked && over) setOver(false);

  // Over the sheet the box covers what stands under it, so keyboard focus is never left there (WCAG 2.4.11): where
  // focus goes to something the box covers, the box closes. The simplest rule that holds; the focus stays where it
  // went. The browser scrolls a focus into view after the event, so it is looked at again a frame later and as the
  // page scrolls.
  useEffect(() => {
    if (docked || !over) return;
    let frame = 0;
    const covered = (target: Element | null) => {
      const edge = box.current?.getBoundingClientRect();
      if (!target || !edge || target === document.body || target === document.documentElement) return;
      if (root.current?.contains(target)) return;
      const at = target.getBoundingClientRect();
      if (at.right > edge.left && at.left < edge.right && at.bottom > edge.top && at.top < edge.bottom)
        setOver(false);
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => covered(document.activeElement));
    };
    const entered = (event: FocusEvent) => {
      if (event.target instanceof Element) covered(event.target);
      later();
    };
    document.addEventListener('focusin', entered);
    window.addEventListener('scroll', later, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', entered);
      window.removeEventListener('scroll', later);
    };
  }, [docked, over]);

  const toggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (docked) {
      const next = !open;
      setOpen(next);
      keep(OPEN_KEY, next ? 'open' : 'closed');
      return;
    }
    // Opened, focus is on the button (some browsers leave it elsewhere on a press), which is also where Escape returns.
    if (!over) event.currentTarget.focus();
    setOver(!over);
  };

  return (
    <>
      <div
        ref={root}
        className={styles.side}
        data-form={room === null ? undefined : docked ? 'docked' : 'over'}
        data-open={shown ? '' : undefined}
        onKeyDown={(event) => {
          // Over the sheet: Escape closes it and focus is on the button that opened it.
          if (event.key !== 'Escape' || event.defaultPrevented || docked || !over) return;
          setOver(false);
          root.current?.querySelector<HTMLButtonElement>('button[aria-expanded]')?.focus();
        }}
      >
        {room !== null ? (
          <Button
            variant="quiet"
            className={styles.toggle}
            icon={shown ? PanelRightCloseIcon : PanelRightOpenIcon}
            label={shown ? INSPECTOR_TEXT.hide : INSPECTOR_TEXT.show}
            aria-expanded={shown}
            aria-controls={shown ? id : undefined}
            onClick={toggle}
          />
        ) : null}
        {shown && wide ? (
          <>
            {docked ? <Resize box={box} most={most} /> : null}
            <aside
              ref={box}
              id={id}
              className={styles.box}
              aria-label={INSPECTOR_TEXT.name}
              onKeyDown={(event) => {
                // Docked: back to the text, unless a control used the key itself (a list closing).
                if (docked && event.key === 'Escape' && !event.defaultPrevented) editor.commands.focus();
              }}
            >
              <Sections
                editor={editor}
                editable={editable}
                table={table}
                image={image}
                page={page}
                level={2}
              />
            </aside>
          </>
        ) : null}
      </div>
      {/* Outside the shell, which is not drawn under 1100px (./inspector.module.css): a dialog in it would not be either. */}
      {!wide ? (
        <>
          {slot
            ? createPortal(
                <Button
                  variant="quiet"
                  icon={PanelRightOpenIcon}
                  label={INSPECTOR_TEXT.show}
                  aria-haspopup="dialog"
                  // Safari does not focus a button that is pressed, and the dialog returns the focus to it.
                  onClick={(event) => {
                    event.currentTarget.focus();
                    setAsked(true);
                  }}
                />,
                slot,
              )
            : null}
          {/* The design package's dialog as it is. Its way out is the box's own word for it. The text keeps its
              selection while it is open, so a table's action pressed here acts where the cursor was. */}
          <Dialog
            open={asked}
            onClose={() => setAsked(false)}
            title={INSPECTOR_TEXT.name}
            closeLabel={INSPECTOR_TEXT.hide}
          >
            <Sections editor={editor} editable={editable} table={table} image={image} page={page} level={3} />
          </Dialog>
        </>
      ) : null}
    </>
  );
}
