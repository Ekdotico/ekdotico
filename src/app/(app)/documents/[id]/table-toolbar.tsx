// The table's toolbar (the /4 adoption, slice A4; FR-ED-09, register D647; rows v4-table-lines and
// v4-table-caption): while the cursor or a choice of cells is in a table that can be edited, a raised row of its
// actions stands on the table's top edge, as /4's `TableToolbar` does. Every control is Domico's; the two pictures
// of a value (a table's rules, a line in its style) are drawn here, as the owner allowed for a preview of a value
// (v4w1-value-previews, a). What the package leaves to the application is here: where the row is placed, when it is
// shown, the key that reaches it (Alt+F10, ./editor.tsx) and the key that leaves it (Escape).
//
// The rows and the columns, the cells and their borders are the Table menu's own actions (./extensions.tsx,
// `tableActionsAllowed`), and act on the same table: the innermost one round the selection, the caption counted as
// inside its table. The frame and the line style are the block's. The height of the chosen rows and the width of
// the chosen columns are set by dragging their borders, and here by a field, so that no size needs a drag
// (WCAG 2.5.7; register D647).
'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { tabbableWithin } from '@ekdotico/domico/a11y';
import {
  Button,
  Cluster,
  Dialog,
  FormFault,
  Listbox,
  RadioGroup,
  Stack,
  TextField,
  ToggleButton,
  Toolbar,
  Tooltip,
} from '@ekdotico/domico/components';
import {
  BorderAllIcon,
  BorderNoneIcon,
  BorderOuterIcon,
  ColumnInsertLeftIcon,
  ColumnInsertRightIcon,
  ColumnRemoveIcon,
  PanelTopIcon,
  RotateCcwIcon,
  RowInsertBottomIcon,
  RowInsertTopIcon,
  RowRemoveIcon,
  TableCellsMergeIcon,
  TableCellsSplitIcon,
  TableIcon,
} from '@ekdotico/domico/icons';
import { BLOCK_CONTROLS } from './block-controls.tsx';
import styles from './editor.module.css';
import {
  BORDER_ACTIONS,
  COLUMN_WIDTH_LEAST,
  HEIGHT_MOST,
  ROW_HEIGHT_LEAST,
  TABLE_ACTIONS,
  WIDTH_MOST,
  chosenColumnWidth,
  chosenRows,
  hasHeaderRow,
  runTableAction,
  tableActionsAllowed,
  tableBlockAround,
  tableFrame,
  tableLineStyle,
  type BorderAction,
  type TableFrame,
  type TableLineStyle,
} from './extensions.tsx';

type Action = (typeof TABLE_ACTIONS)[number][0];

/** The glyph of each action; the settings box (./inspector.tsx) draws the same ones. */
export const TABLE_ICONS: Record<Exclude<Action, 'toggleHeaderRow'> | BorderAction, typeof TableIcon> = {
  addRowBefore: RowInsertTopIcon,
  addRowAfter: RowInsertBottomIcon,
  addColumnBefore: ColumnInsertLeftIcon,
  addColumnAfter: ColumnInsertRightIcon,
  deleteRow: RowRemoveIcon,
  deleteColumn: ColumnRemoveIcon,
  mergeCells: TableCellsMergeIcon,
  splitCell: TableCellsSplitIcon,
  all: BorderAllIcon,
  outside: BorderOuterIcon,
  none: BorderNoneIcon,
  default: RotateCcwIcon,
};

// The words of /4's toolbar and sidebar (`TABLE_GROUPS`, `FRAME_OPTIONS`, `LINE_STYLE_OPTIONS`), and of the field.
export const TABLE_TOOLBAR_TEXT = {
  rowsAndColumns: 'Rows and columns',
  cells: 'Cells',
  borders: 'Borders',
  // A toggle has one name in both states, which `aria-pressed` tells apart (the menu's item says "Add" or "Remove").
  headerRow: 'Header row',
  frame: 'Top and bottom rules',
  lineStyle: 'Line style',
  size: 'Size',
  sizeTitle: 'Row height and column width',
  rowHeight: 'Row height',
  rowHint: `In pixels, from ${ROW_HEIGHT_LEAST} to ${HEIGHT_MOST}. Leave it empty for the height its text needs.`,
  rowRule: `Enter a whole number from ${ROW_HEIGHT_LEAST} to ${HEIGHT_MOST}, or leave the field empty.`,
  columnWidth: 'Column width',
  columnHint: `In pixels, from ${COLUMN_WIDTH_LEAST} to ${WIDTH_MOST}. Leave it empty to share the table’s width.`,
  columnRule: `Enter a whole number from ${COLUMN_WIDTH_LEAST} to ${WIDTH_MOST}, or leave the field empty.`,
  sizeFault: 'The size was not set. Each value must be a whole number in its range, or empty.',
  save: 'Save',
  cancel: 'Cancel',
} as const;

export const FRAME_OPTIONS: readonly { value: TableFrame; label: string }[] = [
  { value: 'both', label: 'Both' },
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'none', label: 'None' },
];
export const LINE_STYLE_OPTIONS: readonly { value: TableLineStyle; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'double', label: 'Double' },
];

// The two pictures of a value, /4's `RulesGlyph` and `LineGlyph` drawn on Domico's 24-unit grid at its stroke, in
// the colour of the text round them. Hidden from a screen reader: the option's words name it.

/** A table's rules at its head and foot: faint rows between, the chosen rules drawn full. */
function RulesGlyph({ frame }: { frame: TableFrame }) {
  const top = frame === 'both' || frame === 'top';
  const bottom = frame === 'both' || frame === 'bottom';
  return (
    <svg
      className={styles.glyph}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden="true"
    >
      <path d="M3 9.75h18M3 14.25h18" opacity={0.35} />
      <path d="M3 4.5h18" opacity={top ? 1 : 0.2} strokeDasharray={top ? undefined : '1.5 2.25'} />
      <path d="M3 19.5h18" opacity={bottom ? 1 : 0.2} strokeDasharray={bottom ? undefined : '1.5 2.25'} />
    </svg>
  );
}

/** A line in the chosen style. */
function LineGlyph({ style }: { style: TableLineStyle }) {
  return (
    <svg
      className={styles.glyph}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden="true"
    >
      {style === 'double' ? (
        <path d="M2.25 9.75h19.5M2.25 14.25h19.5" />
      ) : (
        <path
          d="M2.25 12h19.5"
          strokeLinecap={style === 'dotted' ? 'round' : 'butt'}
          strokeDasharray={style === 'dashed' ? '4.5 3' : style === 'dotted' ? '0 4.5' : undefined}
        />
      )}
    </svg>
  );
}

/** A size as the field holds it: empty for none, else a whole number of pixels as written. */
const written = (size: number | null) => (size === null ? '' : String(size));

/** What a field asks for: null for empty, a number inside the bounds, or undefined for a value outside the rule. */
function sizeOf(given: string, least: number, most: number): number | null | undefined {
  const value = given.trim();
  if (value === '') return null;
  if (!/^\d{1,4}$/.test(value)) return undefined;
  const size = Number(value);
  return size >= least && size <= most ? size : undefined;
}

/** The height of the chosen rows and the width of the chosen columns, by a field. A text field stands beside a toolbar and never in one. */
function SizeForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  // As the dialog opened: a field the writer leaves as it was writes nothing, so a mixed choice keeps its sizes.
  const [was] = useState(() => {
    const row = chosenRows(editor.state)[0]?.node.attrs.height as unknown;
    return {
      height: written(typeof row === 'number' ? row : null),
      width: written(chosenColumnWidth(editor.state)),
    };
  });
  const [faults, setFaults] = useState<{ height: boolean; width: boolean; times: number }>({
    height: false,
    width: false,
    times: 0,
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const heightText = String(data.get('height') ?? '');
    const widthText = String(data.get('width') ?? '');
    const height = sizeOf(heightText, ROW_HEIGHT_LEAST, HEIGHT_MOST);
    const width = sizeOf(widthText, COLUMN_WIDTH_LEAST, WIDTH_MOST);
    if (height === undefined || width === undefined) {
      setFaults((now) => ({
        height: height === undefined,
        width: width === undefined,
        times: now.times + 1,
      }));
      return;
    }
    // Both in one transaction: one step of undo.
    let chain = editor.chain().focus();
    if (heightText.trim() !== was.height) chain = chain.setRowHeight(height);
    if (widthText.trim() !== was.width) chain = chain.setColumnWidth(width);
    chain.run();
    onDone();
  }

  const t = TABLE_TOOLBAR_TEXT;
  return (
    <form method="post" noValidate onSubmit={submit}>
      <Stack gap={5}>
        {faults.times > 0 ? (
          <FormFault
            title={t.sizeFault}
            headingLevel={3}
            faults={[
              ...(faults.height ? [{ fieldId: 'table-row-height', message: t.rowRule }] : []),
              ...(faults.width ? [{ fieldId: 'table-column-width', message: t.columnRule }] : []),
            ]}
            focusKey={faults.times}
          />
        ) : null}
        <TextField
          id="table-row-height"
          name="height"
          label={t.rowHeight}
          hint={t.rowHint}
          defaultValue={was.height}
          inputMode="numeric"
          autoComplete="off"
          error={faults.height ? t.rowRule : undefined}
        />
        <TextField
          id="table-column-width"
          name="width"
          label={t.columnWidth}
          hint={t.columnHint}
          defaultValue={was.width}
          inputMode="numeric"
          autoComplete="off"
          error={faults.width ? t.columnRule : undefined}
        />
        <Cluster gap={3}>
          <Button variant="primary" type="submit">
            {t.save}
          </Button>
          <Button onClick={onDone}>{t.cancel}</Button>
        </Cluster>
      </Stack>
    </form>
  );
}

/**
 * Shown while the selection is in a table of a document that can be edited, and the focus is in the text, in the
 * row, or in the field's dialog. A choice of text in one cell is the formatting toolbar's, which stands over it, so
 * this row gives way to it; a choice of cells is this row's, for merging them or setting their borders.
 * `surface` is the positioned element the editor stands in. The row never takes the focus by itself: a press on a
 * button is kept from moving it, and an action gives it back to the text.
 */
// Memoised: the page round the text renders again as each change is sent, and this toolbar, whose props never change,
// has nothing to draw again then (a key in a table of 10,000 cells would pay for every control twice).
/**
 * Whether a toolbar of this size stands beside the Table menu, in the row of its table's own controls: it fits after
 * the menu, and is no taller than the row by more than a gap above and below.
 */
function besideMenu(controls: Element, width: number, height: number, gap: number) {
  const menu = controls.querySelector('button')?.getBoundingClientRect();
  if (!menu) return false;
  const lane = controls.getBoundingClientRect();
  // The row's height without the room it makes under the menu (its only padding, editor.module.css), which would
  // otherwise make it tall enough for the toolbar beside the menu and turn the choice over at the next placing.
  const row = lane.height - (parseFloat(getComputedStyle(controls).paddingBlockEnd) || 0);
  return menu.right + gap + width <= lane.right && height <= row + 2 * gap;
}

/**
 * The table the cursor is in, as the toolbar and the settings box (./inspector.tsx) both read it: what each of the
 * actions allows now, whether it has a header row, and the lines it draws. Null where the cursor is in no table or
 * the document cannot be edited.
 */
export function tableNow(current: Editor) {
  if (!current.isEditable) return null;
  const block = tableBlockAround(current.state);
  if (!block) return null;
  const caption =
    block.node.lastChild?.type.name === 'tableCaption' ? block.node.lastChild.textContent.trim() : '';
  return {
    pos: block.pos,
    allowed: tableActionsAllowed(current, block.pos),
    headerRow: hasHeaderRow(block.node),
    caption,
    frame: tableFrame(block.node.attrs.frame),
    lineStyle: tableLineStyle(block.node.attrs.lineStyle),
  };
}

/**
 * The frame and the line style as two segmented choices, for the settings box (./inspector.tsx): the same two commands
 * as the toolbar's lists, written here so that the lines of a table are named in the one place.
 */
export function TableLinesChoices({
  editor,
  table,
  name,
}: {
  editor: Editor;
  table: NonNullable<ReturnType<typeof tableNow>>;
  /** Makes the names of the two groups of radios this box's own. */
  name: string;
}) {
  return (
    <>
      <RadioGroup
        legend={TABLE_TOOLBAR_TEXT.frame}
        name={`${name}-frame`}
        look="segmented"
        size="medium"
        fill
        options={FRAME_OPTIONS}
        value={table.frame}
        onChange={(frame) => editor.commands.setTableLines({ frame: frame as TableFrame })}
      />
      <RadioGroup
        legend={TABLE_TOOLBAR_TEXT.lineStyle}
        name={`${name}-line-style`}
        look="segmented"
        size="medium"
        fill
        options={LINE_STYLE_OPTIONS}
        value={table.lineStyle}
        onChange={(lineStyle) => editor.commands.setTableLines({ lineStyle: lineStyle as TableLineStyle })}
      />
    </>
  );
}

export const TableToolbar = memo(function TableToolbar({
  editor,
  surface,
  rowRef,
}: {
  editor: Editor;
  surface: React.RefObject<HTMLDivElement | null>;
  /** The element that holds the row, for the key that moves the focus to it. */
  rowRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [inText, setInText] = useState(editor.isFocused);
  const [inRow, setInRow] = useState(false);
  const [sizing, setSizing] = useState(0);
  const [place, setPlace] = useState<{ top: number; left: number; under: boolean } | null>(null);
  // The same toolbar, never shown: measured where no table has the cursor (below).
  const ruler = useRef<HTMLDivElement>(null);
  const editable = useEditorState({ editor, selector: ({ editor: current }) => current.isEditable });

  const table = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const now = tableNow(current);
      if (!now) return null;
      const { selection } = current.state;
      return {
        ...now,
        // Text chosen in one cell (or in the caption, where no mark applies and the formatting toolbar stays away).
        text:
          selection instanceof TextSelection &&
          !selection.empty &&
          selection.$from.parent.type.name !== 'tableCaption',
      };
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  useEffect(() => {
    const focus = () => setInText(true);
    // Not on the way into the row, whose controls would go with it.
    const blur = ({ event }: { event: FocusEvent }) => {
      if (!rowRef.current?.contains(event.relatedTarget as globalThis.Node | null)) setInText(false);
    };
    editor.on('focus', focus);
    editor.on('blur', blur);
    return () => {
      editor.off('focus', focus);
      editor.off('blur', blur);
    };
  }, [editor, rowRef]);

  const open = sizing > 0;
  const shown = table !== null && !table.text && (inText || inRow || open);
  // FR-ED-18: the dialog does not outlast the editing it belongs to.
  if (!table && open) setSizing(0);

  // In the row of the block's own controls, after the Table menu, where it has the room: it covers no text there,
  // as /4's, which stands in the gap above its table, covers none. Where it has not (a phone's width), under that
  // row at the table's start, in room the row makes for it while it shows (`data-under`, editor.module.css): it
  // covers no text and no control there, and the table stands lower by the toolbar's height while it has the
  // cursor. Again when the table, the surface (a block above may move it) or the toolbar changes size, when the
  // table moves in the document, and when the window changes size.
  useLayoutEffect(() => {
    if (!shown || !table) return;
    const own = editor.view.nodeDOM(table.pos);
    const element = own instanceof HTMLElement ? own.querySelector('table') : null;
    const put = () => {
      const box = surface.current?.getBoundingClientRect();
      const row = rowRef.current;
      if (!box || !row || !element?.isConnected || !(own instanceof HTMLElement)) return;
      // The toolbar is lifted by its own height and a gap (editor.module.css, `.toolbar`): `top` is where it ends.
      const gap = parseFloat(getComputedStyle(row).marginBlockEnd) || 0;
      // The block's own row comes before its table's content, and so before the rows of any table in its cells.
      const controls = own.querySelector('[data-block-controls]');
      const menu = controls?.querySelector('button')?.getBoundingClientRect();
      const lane = controls?.getBoundingClientRect();
      // The row's height without the room it makes under the menu (besideMenu, above).
      const height = lane ? lane.height - (parseFloat(getComputedStyle(controls!).paddingBlockEnd) || 0) : 0;
      const start = (element.parentElement ?? element).getBoundingClientRect().left;
      const room = box.width - row.offsetWidth;
      const left = Math.max(0, Math.min(start - box.left, room));
      let next: { top: number; left: number; under: boolean };
      if (menu && lane && besideMenu(controls!, row.offsetWidth, row.offsetHeight, gap)) {
        // Beside the menu, centred on its row; a bar taller than the row (where controls are larger, under 760px of
        // window) stands into the gap above and below it, by less than a gap.
        next = {
          top: lane.top - box.top + (height + row.offsetHeight) / 2 + gap,
          left: menu.right + gap - box.left,
          under: false,
        };
      } else if (menu) {
        // Under the menu, a gap below it; the row's room is the toolbar's height and that gap, read from here.
        surface.current?.style.setProperty('--table-toolbar-room', `${row.offsetHeight + gap}px`);
        next = { top: menu.bottom - box.top + gap + row.offsetHeight + gap, left, under: true };
      } else {
        next = { top: own.getBoundingClientRect().top - box.top, left, under: false };
      }
      setPlace((last) =>
        last?.top === next.top && last.left === next.left && last.under === next.under ? last : next,
      );
    };
    put();
    // The surface's size stands for the blocks above: one that grows or shrinks resizes it, and a change that moves
    // the table in the document places it again by the effect's own run. Watched, not read at each change of the
    // document, which would make a key in a table of 10,000 cells lay the page out twice.
    const watcher = new ResizeObserver(put);
    for (const watched of [element, surface.current, rowRef.current]) if (watched) watcher.observe(watched);
    window.addEventListener('resize', put);
    return () => {
      watcher.disconnect();
      window.removeEventListener('resize', put);
    };
  }, [shown, table, editor, surface, rowRef]);

  // Each table whose toolbar would stand under its Table menu (under 480px of window, from 760px to where the whole
  // toolbar first fits beside the menu, and wider where a list or a quote makes the table narrower) keeps the room
  // above it, the cursor in it or not (`data-table-room` on its row of controls, editor.module.css): nothing moves
  // when the cursor goes in or out, and a second tap lands where the first did (the owner's choice of 20 December
  // 2026, for slice A4). Each row is measured with the ruler by the toolbar's own test, so a table that fits keeps no
  // room (reviewers A and B: measured against the first table alone, a narrower one in a list or a quote still moved
  // 48px). The mark is outside the document's own content, where ProseMirror leaves it. A reader's view has neither.
  useLayoutEffect(() => {
    const host = surface.current;
    const measured = ruler.current;
    if (!editable || !host || !measured) return;
    const rows = () =>
      host.querySelectorAll(
        `.node-tableBlock > [${BLOCK_CONTROLS}], .node-tableBlock > * > [${BLOCK_CONTROLS}]`,
      );
    const size = () => {
      const gap = parseFloat(getComputedStyle(measured).marginBlockEnd) || 0;
      host.style.setProperty('--table-toolbar-room', `${measured.offsetHeight + gap}px`);
      for (const controls of rows()) {
        controls.toggleAttribute(
          'data-table-room',
          !besideMenu(controls, measured.offsetWidth, measured.offsetHeight, gap),
        );
      }
    };
    size();
    // The surface's size stands for the window's width and for most changes to the document; a change that moves a
    // table without changing the surface's size (into a list, out of a quote) is a change of the document, measured
    // once in the frame after it is drawn.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(size);
    };
    const watcher = new ResizeObserver(size);
    watcher.observe(host);
    watcher.observe(measured);
    window.addEventListener('resize', size);
    editor.on('update', later);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      window.removeEventListener('resize', size);
      editor.off('update', later);
      for (const controls of rows()) controls.removeAttribute('data-table-room');
    };
  }, [editable, editor, surface]);

  const keep = (event: React.MouseEvent) => event.preventDefault();
  const action = (name: Exclude<Action, 'toggleHeaderRow'>) => {
    const index = TABLE_ACTIONS.findIndex(([command]) => command === name);
    const label = TABLE_ACTIONS[index]![1];
    return (
      <Button
        variant="quiet"
        size="small"
        icon={TABLE_ICONS[name]}
        label={label}
        // Unavailable and not disabled: it stays in the row for the arrow keys, drawn faded.
        unavailable={!table?.allowed?.[index]}
        onMouseDown={keep}
        onClick={() => runTableAction(editor, name)}
      />
    );
  };
  const border = (name: BorderAction) => (
    <Button
      variant="quiet"
      size="small"
      icon={TABLE_ICONS[name]}
      label={BORDER_ACTIONS.find(([key]) => key === name)![1]}
      unavailable={!table?.allowed}
      onMouseDown={keep}
      onClick={() => runTableAction(editor, name)}
    />
  );
  const t = TABLE_TOOLBAR_TEXT;
  const headerIndex = TABLE_ACTIONS.findIndex(([command]) => command === 'toggleHeaderRow');

  // A table at rest stands for the ruler's where no table has the cursor: its tools take the same room.
  const bar = table ?? {
    pos: -1,
    allowed: null,
    headerRow: false,
    caption: '',
    frame: tableFrame(undefined),
    lineStyle: tableLineStyle(undefined),
    text: false,
  };
  const categories = [
    {
      label: t.rowsAndColumns,
      icon: <TableIcon />,
      tools: (
        <>
          {action('addRowBefore')}
          {action('addRowAfter')}
          {action('addColumnBefore')}
          {action('addColumnAfter')}
          {action('deleteRow')}
          {action('deleteColumn')}
        </>
      ),
    },
    {
      label: t.cells,
      icon: <TableCellsMergeIcon />,
      tools: (
        <>
          {action('mergeCells')}
          {action('splitCell')}
          <Tooltip content={t.headerRow}>
            <ToggleButton
              label={t.headerRow}
              pressed={bar.headerRow}
              // The toggle's own way to say unavailable: it stays in the row, drawn faded, and presses nothing.
              aria-disabled={!bar.allowed?.[headerIndex] || undefined}
              onMouseDown={keep}
              onClick={() => {
                if (bar.allowed?.[headerIndex]) runTableAction(editor, 'toggleHeaderRow');
              }}
            >
              <PanelTopIcon />
            </ToggleButton>
          </Tooltip>
        </>
      ),
    },
    {
      label: t.borders,
      icon: <BorderAllIcon />,
      tools: (
        <>
          {border('all')}
          {border('outside')}
          {border('none')}
          {border('default')}
        </>
      ),
    },
    {
      tool: (
        <Tooltip content={t.frame}>
          <Listbox
            label={t.frame}
            labelHidden
            variant="quiet"
            valueAs="icon"
            value={bar.frame}
            options={FRAME_OPTIONS.map((option) => ({
              ...option,
              icon: <RulesGlyph frame={option.value} />,
            }))}
            onChange={(frame) => editor.commands.setTableLines({ frame: frame as TableFrame })}
          />
        </Tooltip>
      ),
    },
    {
      tool: (
        <Tooltip content={t.lineStyle}>
          <Listbox
            label={t.lineStyle}
            labelHidden
            variant="quiet"
            valueAs="icon"
            value={bar.lineStyle}
            options={LINE_STYLE_OPTIONS.map((option) => ({
              ...option,
              icon: <LineGlyph style={option.value} />,
            }))}
            onChange={(lineStyle) =>
              editor.commands.setTableLines({ lineStyle: lineStyle as TableLineStyle })
            }
          />
        </Tooltip>
      ),
    },
    {
      tool: (
        <Tooltip content={t.sizeTitle}>
          <Button
            variant="quiet"
            size="small"
            unavailable={!bar.allowed}
            aria-haspopup="dialog"
            onMouseDown={keep}
            onClick={() => setSizing((count) => count + 1)}
          >
            {t.size}
          </Button>
        </Tooltip>
      ),
    },
  ];

  return (
    <>
      {shown && table ? (
        <div
          ref={rowRef}
          className={styles.toolbar}
          style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
          data-under={place?.under ? '' : undefined}
          // Alt+F10 comes here from a cell of this table (./editor.tsx). From its caption it goes, as before, to the
          // menu of the block that offers something there, which may be the table round it.
          data-from-cell={table.allowed ? '' : undefined}
          onFocus={() => setInRow(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setInRow(false);
          }}
          onKeyDown={(event) => {
            // Not the Escape that only closed a list or dismissed a tooltip of the row.
            if (event.key === 'Escape' && !event.defaultPrevented) editor.commands.focus();
            // Alt+F10 once more: on to the table's own menu, which holds the same actions (FR-ED-09).
            if (event.altKey && event.key === 'F10') {
              // The first figure is this table's own: a table in one of its cells stands further in.
              const own = editor.view.nodeDOM(table.pos);
              const figure =
                own instanceof HTMLElement
                  ? own.tagName === 'FIGURE'
                    ? own
                    : own.querySelector('figure')
                  : null;
              const controls = figure?.querySelector<HTMLElement>(`:scope > [${BLOCK_CONTROLS}]`);
              const first = controls && tabbableWithin(controls)[0];
              if (first) {
                event.preventDefault();
                first.focus();
              }
            }
          }}
        >
          {/* From 760px of window every tool in this order, as /4 draws it; under it, a category at a time, as the
              formatting toolbar does (the package's `categories`). */}
          <Toolbar
            label={table.caption ? `Table: ${table.caption}` : 'Table'}
            floating
            tooltipPlacement="top"
            categories={categories}
          />
        </div>
      ) : null}
      {/* The ruler: the same toolbar, never shown, and out of reach of the keys and of a screen reader. */}
      {editable ? (
        <div
          ref={ruler}
          className={styles.toolbar}
          style={{ visibility: 'hidden', top: 0, left: 0 }}
          aria-hidden="true"
          inert
        >
          <Toolbar label="Table" floating tooltipPlacement="top" categories={categories} />
        </div>
      ) : null}
      <Dialog open={open} onClose={() => setSizing(0)} title={t.sizeTitle}>
        {open ? <SizeForm key={sizing} editor={editor} onDone={() => setSizing(0)} /> : null}
      </Dialog>
    </>
  );
});
