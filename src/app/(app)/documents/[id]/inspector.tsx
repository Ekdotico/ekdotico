// The settings box, the inspector (register D652): a box at the window's right edge, beside the sheet, from 1100px.
// It shows the settings of what the cursor is in: a table's (the same actions as the table's menu and toolbar, run by
// the same commands), a chosen image's alt text, caption and width (written by the same function as the image's own
// controls), and otherwise how the page reads for this person (./readings.ts). A person who may only read has the
// reading settings alone: nothing here writes to the document for them.
//
// The box is a second route to settings that the blocks' own controls and the table's toolbar keep offering: under
// 1100px it is not drawn, and those are the way (./editor.module.css; `data-open` and the width are this file's).
//
// Keyboard: its controls come after the text in the Tab order. A press on a table's action does not take the focus
// from the text, so a pointer keeps the cursor. Escape in the box returns to the text.
'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import { Button, Listbox, RadioGroup, TextField } from '@ekdotico/domico/components';
import { PanelRightCloseIcon, PanelRightOpenIcon, PanelTopIcon } from '@ekdotico/domico/icons';
import { BORDER_ACTIONS, TABLE_ACTIONS, runTableAction } from './extensions.tsx';
import { IMAGE_TEXT, IMAGE_WIDTHS, setImageAttributes } from './images.tsx';
import { IMAGE_ALT_MOST, IMAGE_CAPTION_MOST, IMAGE_WIDTH_MOST } from '../../../../lib/images/node.ts';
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
export const READING_TEXT: Record<ReadingName, { legend: string; options: Record<string, string> }> = {
  leading: { legend: 'Line spacing', options: { tight: 'Tight', normal: 'Normal', loose: 'Loose' } },
  size: { legend: 'Text size', options: { small: 'Small', normal: 'Normal', large: 'Large' } },
  notes: { legend: 'Footnotes in the margin', options: { shown: 'Shown', hidden: 'Hidden' } },
  focus: { legend: 'Focus on the line', options: { on: 'On', off: 'Off' } },
};

// ── The box's own state: open or folded, and its width, kept in this browser ──

const OPEN_KEY = 'ekd:inspector';
const WIDTH = { key: 'ekd:inspector:width', least: 12, most: 28, step: 1, start: 15 } as const;
/** Where a person who has not chosen finds it open: the window that has room for it beside the sheet. */
const OPEN_FROM = 1600;

const kept = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string) => {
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

function TableSettings({
  editor,
  table,
}: {
  editor: Editor;
  table: NonNullable<ReturnType<typeof tableNow>>;
}) {
  const ids = useId();
  return (
    <div className={styles.panel}>
      <h2 className={styles.heading}>
        {INSPECTOR_TEXT.table}
        {table.caption ? (
          <span className={styles.caption}>
            <bdi>{table.caption}</bdi>
          </span>
        ) : null}
      </h2>
      {TABLE_GROUPS.map((group, at) => (
        <section key={group.name} className={styles.group} aria-labelledby={`${ids}-${at}`}>
          <h3 id={`${ids}-${at}`} className={styles.groupName}>
            {group.name}
          </h3>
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
                    size="small"
                    className={styles.action}
                    icon={header ? PanelTopIcon : TABLE_ICONS[key as keyof typeof TABLE_ICONS]}
                    disabled={!allowed}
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
    </div>
  );
}

// ── An image ──

// The alt text and the caption are the fields of the image's own controls, with the same words and the same limits:
// one line each, written as it is typed. (/4's are two-row areas; the package's area has no limit but a counter that
// speaks, a sentence the owner has not seen.)
function ImageSettings({ editor, image }: { editor: Editor; image: SelectedImage }) {
  const widths = [...new Set([...IMAGE_WIDTHS, image.width])].sort((a, b) => a - b);
  return (
    <div className={styles.panel}>
      <h2 className={styles.heading}>{INSPECTOR_TEXT.image}</h2>
      <div className={styles.fields}>
        <TextField
          label={IMAGE_TEXT.altLabel}
          hint={IMAGE_TEXT.altHint}
          value={image.alt}
          maxLength={IMAGE_ALT_MOST}
          onChange={(event) => setImageAttributes(editor, image.pos, { alt: event.target.value })}
        />
        <TextField
          label={IMAGE_TEXT.captionLabel}
          value={image.caption}
          maxLength={IMAGE_CAPTION_MOST}
          onChange={(event) => setImageAttributes(editor, image.pos, { caption: event.target.value })}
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

function ReadingChoice({ name }: { name: ReadingName }) {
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

function DocumentSettings({ editable }: { editable: boolean }) {
  return (
    <div className={styles.panel}>
      <h2 className={styles.heading}>{INSPECTOR_TEXT.document}</h2>
      <ReadingChoice name="leading" />
      <ReadingChoice name="size" />
      <ReadingChoice name="notes" />
      {/* Typing is what it answers: a person who cannot type has no use for the switch. */}
      {editable ? <ReadingChoice name="focus" /> : null}
    </div>
  );
}

// ── The box ──

function Resize({ box }: { box: React.RefObject<HTMLElement | null> }) {
  const [width, setWidth] = useState<number | null>(() => widthKept(kept(WIDTH.key)));
  const rem = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const apply = (given: number) => {
    const next = Math.round(Math.min(WIDTH.most, Math.max(WIDTH.least, given)) * 4) / 4;
    setWidth(next);
    box.current?.parentElement?.style.setProperty('--inspector-w', `${next}rem`);
    keep(WIDTH.key, String(next));
  };
  useEffect(() => {
    if (width !== null) box.current?.parentElement?.style.setProperty('--inspector-w', `${width}rem`);
  }, [width, box]);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={INSPECTOR_TEXT.resize}
      aria-valuemin={WIDTH.least}
      aria-valuemax={WIDTH.most}
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      className={styles.resize}
      onPointerDown={(event) => {
        const edge = box.current?.getBoundingClientRect();
        if (!edge) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        // The box's inner edge is on its left: dragging left widens it.
        const move = (moved: PointerEvent) => apply((edge.right - moved.clientX) / rem());
        const up = () => {
          removeEventListener('pointermove', move);
          removeEventListener('pointerup', up);
        };
        addEventListener('pointermove', move);
        addEventListener('pointerup', up);
      }}
      onKeyDown={(event) => {
        const now = width ?? (box.current?.getBoundingClientRect().width ?? WIDTH.start * 16) / rem();
        if (event.key === 'ArrowLeft') apply(now + WIDTH.step);
        else if (event.key === 'ArrowRight') apply(now - WIDTH.step);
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
 * Two forms, by the room the sheet leaves on the desk (`room`, measured below): where the box fits beside the sheet it
 * is docked there, and its open or folded is kept; where it does not, it opens over the sheet's right margin and the
 * desk, only when asked, closed on every load, never of itself, and at its least width. It stands over nothing of the
 * text's measure (e2e measures it), moves nothing and does not change the sheet's width.
 */
export function Inspector({ editor }: { editor: Editor }) {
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

  // The sheet's width, for the docked box to keep to the desk beside it, and whether the desk is wide enough for the
  // box at its least width and a space either side: where it is not, the box is the other form. Not known before the
  // sheet is measured, and nothing is drawn till it is.
  const [room, setRoom] = useState<boolean | null>(null);
  useEffect(() => {
    const sheet = document.querySelector<HTMLElement>('[data-sheet]');
    const own = root.current;
    if (!sheet || !own) return;
    const put = () => {
      const width = sheet.getBoundingClientRect().width;
      own.style.setProperty('--sheet-w', `${width}px`);
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setRoom((window.innerWidth - width) / 2 >= (WIDTH.least + 2) * rem);
    };
    const watcher = new ResizeObserver(put);
    watcher.observe(sheet);
    window.addEventListener('resize', put);
    return () => {
      watcher.disconnect();
      window.removeEventListener('resize', put);
    };
  }, []);
  const docked = room === true;
  const shown = docked ? open : over;

  // Docked: something chosen that the box holds the settings of opens it on that, as a design tool's inspector does,
  // and the person's own choice is left as it was. Over the sheet it never opens of itself.
  const [wasChosen, setWasChosen] = useState(false);
  if (chosen !== wasChosen) {
    setWasChosen(chosen);
    if (chosen && docked) setOpen(true);
  }

  // Over the sheet the box covers what stands under it, so keyboard focus is never left there (WCAG 2.4.11): where
  // focus goes to something the box covers, the box closes. The simplest rule that holds; the focus stays where it went.
  useEffect(() => {
    if (docked || !over) return;
    const covered = (event: FocusEvent) => {
      const target = event.target;
      const edge = box.current?.getBoundingClientRect();
      if (!(target instanceof Element) || !edge || root.current?.contains(target)) return;
      const at = target.getBoundingClientRect();
      if (at.right > edge.left && at.left < edge.right && at.bottom > edge.top && at.top < edge.bottom)
        setOver(false);
    };
    document.addEventListener('focusin', covered);
    return () => document.removeEventListener('focusin', covered);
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
          {docked ? <Resize box={box} /> : null}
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
            {table ? (
              <TableSettings editor={editor} table={table} />
            ) : image ? (
              <ImageSettings editor={editor} image={image} />
            ) : (
              <DocumentSettings editable={editable} />
            )}
          </aside>
        </>
      ) : null}
    </div>
  );
}
