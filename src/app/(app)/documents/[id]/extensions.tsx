// What a document may hold (FR-ED-01, FR-ED-02, as far as the cut and this
// slice go): the blocks, the nine marks, and the controls each block carries
// inside itself (the owner's decision E3 of 8 October 2026). The /4 adoption
// adds three marks and the attributes of a block's layout, language and lines
// (./text-style.ts, ./languages.ts, the table below), with no control yet
// (row v4-rollout-two-releases). Footnotes are
// ./footnotes.ts; the LaTeX block, the Mermaid block and the citation node are
// not in α 0.1.0.
//
// THE SCHEMA IS THE SANITISER (NFR-SE-06, A03). Nothing here renders markup
// that a document or a clipboard supplied: a paste and a change from another
// client both become nodes of this schema or nothing, there is no node for
// raw HTML, and the one attribute that a browser acts on, the address of a
// link, is held to src/lib/editor/link.ts.
//
// The collaboration server holds a document to its size and its depth and
// reads nothing else of it (src/lib/collab/state.ts), so every attribute of
// every node and mark that arrives is hostile, whatever its type. Each
// attribute the schema defines has one rule in `ATTRIBUTE_RULES` below, a
// closed list or a bounded number, and the rule is applied where the schema
// makes a node or a mark (`closeSchema`): a plugin, a node view and
// `renderHTML` are all handed the value the rule returned, and never the one
// that arrived. A value outside its rule becomes the default; nothing throws.
// The same of what the cells of a table make together (`closeGrid`), and of a
// node put where the schema cannot hold it, which is left out alone
// (`closeSchema`, `holdBinding`).
//
// Every control is the design package's (E2), and every name the stylesheet
// answers to is the one its contract gives (`@ekdotico/domico`, "The document
// surface"). Nothing of Novel is here: docs/decisions/0005-editor-and-novel.md.
'use client';

import { useContext, useId, useState } from 'react';
import { Extension, mergeAttributes, Node, type Attributes } from '@tiptap/core';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Collaboration from '@tiptap/extension-collaboration';
import Link from '@tiptap/extension-link';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Table, TableCell, TableHeader, TableRow, TableView, updateColumns } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Fragment, type Node as PMNode, type NodeType, type Schema } from '@tiptap/pm/model';
import { GapCursor } from '@tiptap/pm/gapcursor';
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { TableMap, columnResizingPluginKey, selectedRect, updateColumnsOnResize } from '@tiptap/pm/tables';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type Editor,
  type NodeViewProps,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  updateYFragment,
  ySyncPluginKey,
  yXmlFragmentToProseMirrorRootNode,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import { common, createLowlight } from 'lowlight';
import * as Y from 'yjs';
import { Button, MenuButton, RadioGroup, Select } from '@ekdotico/domico/components';
import { LightbulbIcon, StickyNoteIcon, TriangleAlertIcon } from '@ekdotico/domico/icons';
import type { Awareness } from 'y-protocols/awareness';
import { FRAGMENT_NAME } from '../../../../lib/collab/protocol.ts';
import { shapeOf } from '../../../../lib/collab/shape.ts';
import { LANGUAGES, codeLanguage } from '../../../../lib/editor/code-languages.ts';
import { linkAddress } from '../../../../lib/editor/link.ts';
import { isFootnoteId } from '../../../../lib/footnotes/node.ts';
import { IMAGE_WIDTH_MOST, imageAttributeAllowed } from '../../../../lib/images/node.ts';
import { BLOCK_CONTROLS, BlockControls, Editable } from './block-controls.tsx';
import { useBlockPlace } from './block-place.ts';
import { codeBlockName } from '../../../../lib/editor/block-names.ts';
import styles from './editor.module.css';
import { ENTRY, ENTRY_PROMPT, Footnotes, MARKER, TrailingParagraph, sayFollowing } from './footnotes.ts';
import { keptCursor } from './kept-cursor.ts';
import { ImageBlockView, ImageUpload } from './images.tsx';
import { MarkdownInput } from './input-rules.ts';
import { Shortcuts, TabStop } from './shortcuts.ts';
import { SlashPalette } from './slash-palette.tsx';
import { limitRefusal, overLimits } from './block-limits.ts';
import { CODE_NOT_COLOURED, codeColours } from './code-colours.ts';
import { Cursors } from './cursors.ts';
import { HeadingIds, headingsOf } from './heading-ids.ts';
import { HeadingLevels } from './heading-levels.ts';
import { HISTORY_DONE, REDONE, UNDONE } from './spoken.ts';
import { Languages, languageTag } from './languages.ts';
import {
  ALIGNMENTS as TEXT_ALIGNMENTS,
  FIRST_LINES,
  FONT_FACES,
  HIGHLIGHT_TONES,
  INDENTS,
  LINE_SPACINGS,
  SPACES_AFTER,
  TEXT_STYLE_EXTENSIONS,
  TEXT_TONES,
  FONT_SIZES,
  oneOf,
} from './text-style.ts';
import { TextLayoutCommands } from './text-layout.ts';
import { UnreadSelection } from './unread-selection.ts';
import {
  TABLE_MOST,
  closeNested,
  firstOf,
  madeOf,
  tableRoom,
  tablesEndingCells,
  tablesIn,
} from './table-bounds.ts';

// Shared with ./images.tsx, and named here as before for the page (./editor.tsx).
export { BLOCK_CONTROLS, Editable };

/**
 * Writes text to the clipboard. False where the browser refused it, or offers
 * no clipboard at all, as on a page that is not served securely: either way
 * nothing was copied, and the one who asked is told so (the owner's decision
 * of 9 October 2026). No other way of copying is tried.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// The owner approves the words with the pull request (the answer to Q6 of the plan).
const CODE_NOT_COPIED =
  'The code could not be copied. The browser may have refused access to the clipboard. Select the code and copy it with the keyboard.';

// ── Code block (FR-ED-03) ───────────────────────────────────────────────────

// The languages, and the rule that holds the attribute to them, are src/lib/editor/code-languages.ts, which the
// Markdown draft export reads too. Exported from here as before.
export { codeLanguage };

function CodeBlockView({ node, updateAttributes, editor, decorations, getPos }: NodeViewProps) {
  const editable = useContext(Editable);
  const id = useId();
  const [copied, setCopied] = useState<'no' | 'yes' | 'refused'>('no');
  const language = codeLanguage(node.attrs.language);
  // "No language set" is plain text, the language of a new block: the name then says "code block" alone.
  const place = useBlockPlace(editor, getPos, 'codeBlock');
  const shownLanguage = language === 'plaintext' ? null : (LANGUAGES[language] ?? null);

  async function copy() {
    if (!(await copyText(node.textContent))) return setCopied('refused');
    setCopied('yes');
    // The statement of a refusal stays until the next press; this one goes.
    setTimeout(() => setCopied((now) => (now === 'yes' ? 'no' : now)), 2000);
  }

  return (
    <NodeViewWrapper className="ekd-code">
      <BlockControls editor={editor} className="ekd-code-header">
        <Select
          id={id}
          label="Code language"
          labelHidden
          aria-label={codeBlockName('Code language', shownLanguage, place)}
          size="small"
          value={language}
          disabled={!editable}
          onChange={(event) => updateAttributes({ language: event.target.value })}
        >
          {Object.entries(LANGUAGES).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </Select>
        <Button
          variant="quiet"
          onClick={copy}
          aria-label={copied === 'yes' ? undefined : codeBlockName('Copy', shownLanguage, place)}
        >
          {copied === 'yes' ? 'Copied' : 'Copy'}
        </Button>
        {/* A refusal is said where it is seen as well as heard: the button does not say it. */}
        <span role="status" className={copied === 'refused' ? undefined : 'sr-only'}>
          {copied === 'yes' ? 'Code copied' : copied === 'refused' ? CODE_NOT_COPIED : ''}
        </span>
        {/* D183 as D193 reduces it: a block whose grammar threw is shown
            without its colours, and the header says so for as long as it is,
            to every reader of the block, whether or not it can be edited. A
            statement that stands, and no announcement: it is read with the
            header when the block is come to, and says nothing while the code
            is typed. The colours plugin marks such a block (code-colours.ts). */}
        {decorations.some((each) => (each.spec as { codeColoursFailed?: boolean }).codeColoursFailed) ? (
          <span>{CODE_NOT_COLOURED}</span>
        ) : null}
      </BlockControls>
      {/* FR-ED-03: "Code blocks shall not be subject to spell-checking". */}
      <pre spellCheck={false} className={styles.code}>
        <NodeViewContent<'code'> as="code" className={`hljs language-${language}`} />
      </pre>
    </NodeViewWrapper>
  );
}

// ── Callout (FR-ED-04) ──────────────────────────────────────────────────────

export const CALLOUTS = {
  note: { label: 'Note', Icon: StickyNoteIcon },
  warning: { label: 'Warning', Icon: TriangleAlertIcon },
  tip: { label: 'Tip', Icon: LightbulbIcon },
} as const;
type CalloutType = keyof typeof CALLOUTS;

export const calloutType = (given: unknown): CalloutType =>
  typeof given === 'string' && Object.hasOwn(CALLOUTS, given) ? (given as CalloutType) : 'note';

function CalloutView({ node, updateAttributes, editor }: NodeViewProps) {
  const editable = useContext(Editable);
  const name = useId();
  const type = calloutType(node.attrs.type);
  const { label, Icon } = CALLOUTS[type];
  return (
    <NodeViewWrapper
      as="aside"
      className="callout"
      data-type={type}
      data-icon=""
      role="note"
      aria-label={label}
    >
      <span className="callout-icon" contentEditable={false}>
        <Icon />
      </span>
      <div className="callout-body">
        <NodeViewContent />
        {editable ? (
          <BlockControls editor={editor} className={styles.controls}>
            <RadioGroup
              legend="Callout type"
              name={name}
              value={type}
              onChange={(value) => updateAttributes({ type: calloutType(value) })}
              options={Object.entries(CALLOUTS).map(([value, each]) => ({ value, label: each.label }))}
            />
          </BlockControls>
        ) : null}
      </div>
    </NodeViewWrapper>
  );
}

const Callout = Node.create({
  name: 'callout',
  group: 'block',
  // FR-ED-04: the body takes the marks a paragraph takes.
  content: 'paragraph+',
  defining: true,
  addAttributes() {
    return {
      type: {
        default: 'note',
        parseHTML: (element) => calloutType(element.getAttribute('data-type')),
        renderHTML: (attributes) => ({ 'data-type': calloutType(attributes.type) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'aside.callout' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const attributes = {
      class: 'callout',
      role: 'note',
      'aria-label': CALLOUTS[calloutType(node.attrs.type)].label,
    };
    return ['aside', mergeAttributes(HTMLAttributes, attributes), ['div', { class: 'callout-body' }, 0]];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },
});

// ── Table of contents (FR-ED-06) ────────────────────────────────────────────

// The contents box and its menu (./contents.tsx) are named and empty in the same words as the block.
export const TOC_TITLE = 'Table of contents';
export const tocEmpty = (editable: boolean) =>
  editable
    ? 'No headings yet. This list shows each heading of the document. Add a heading to the document to list it here.'
    : 'No headings yet. This list shows each heading of the document.';

/**
 * Takes a person to a heading from a list of them: the cursor and the focus into it, or the focus on it where the
 * document cannot be edited, and the heading to the top of the view, clear of the bars (./status-room.ts). The way
 * back is offered first (register D662; ./way-back.tsx), so that the place left can be read.
 */
export function goToHeading(
  editor: Editor,
  { pos, text }: { pos: number; text: string },
  from: {
    keyboard: boolean;
    /** What was followed, as it stands now, given the heading gone to. */
    link: (to: HTMLElement) => HTMLElement | null;
    /** It is not part of the text, and does not move as the page is scrolled. */
    outside?: boolean;
  },
): HTMLElement | null {
  const to = editor.view.nodeDOM(pos) as HTMLElement | null;
  if (!to) return null;
  sayFollowing(editor, {
    keyboard: from.keyboard,
    link: () => from.link(to),
    outside: from.outside,
    target: () => to,
    landed: { heading: { pos, text } },
  });
  // The focus moves before the page does. While it is in the row under the title, where the contents menu stands,
  // the room kept for that row is let go (./editor.module.css), and the heading would be scrolled to under it.
  if (editor.isEditable) {
    editor.commands.setTextSelection(pos + 1);
    editor.view.focus();
  }
  const heading = editor.view.nodeDOM(pos) as HTMLElement | null;
  // A reader's focus goes to the heading: it takes a tabindex of -1, which adds no stop to the Tab order, and keeps
  // it, so that the focus can come back to it (from the notice of the way back, on Escape).
  if (heading && !editor.isEditable) {
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }
  // Without motion of its own: the browser's, which follows the reader's setting.
  heading?.scrollIntoView({ block: 'start' });
  return heading;
}

const TOC_DEPTHS = [
  { value: '1', label: 'Level 1' },
  { value: '2', label: 'Levels 1–2' },
  { value: '3', label: 'Levels 1–3' },
];

export const tocDepth = (given: unknown): 1 | 2 | 3 =>
  Number(given) === 1 ? 1 : Number(given) === 2 ? 2 : 3;

function TableOfContentsView({ node, updateAttributes, editor }: NodeViewProps) {
  const editable = useContext(Editable);
  const name = useId();
  const depth = tocDepth(node.attrs.depth);
  // FR-ED-06: "from all heading blocks present in the document at the time of
  // rendering", and again at every change, another client's included.
  const headings = useEditorState({
    editor,
    selector: ({ editor: current }) => headingsOf(current.state.doc),
  });
  // A heading without text would be a link without a name: it is listed once it has one (./heading-ids.ts).
  const entries = headings.filter(({ level }) => level <= depth);

  function go(event: React.MouseEvent, pos: number, text: string) {
    event.preventDefault();
    const link = event.currentTarget as HTMLElement;
    const list = link.closest('nav');
    goToHeading(
      editor,
      { pos, text },
      {
        // A click that no pointer made (Enter on the link, a screen reader's) counts no press.
        keyboard: event.detail === 0,
        // Found again by the heading it names: the rows are drawn anew as headings are added above, and the
        // heading's identifier is renumbered with them.
        link: (to) =>
          to.isConnected && list?.isConnected
            ? list.querySelector<HTMLElement>(`a[href="#${CSS.escape(to.id)}"]`)
            : link.isConnected
              ? link
              : null,
      },
    );
  }

  return (
    <NodeViewWrapper as="nav" className="ekd-toc" aria-label={TOC_TITLE} contentEditable={false}>
      <p className="ekd-toc-title">{TOC_TITLE}</p>
      {entries.length > 0 ? (
        <ol className="ekd-toc-list">
          {entries.map(({ level, text, pos, id }, index) => (
            <li key={`${index}-${pos}`} data-level={level}>
              <a href={`#${id}`} onClick={(event) => go(event, pos, text)}>
                {text}
              </a>
            </li>
          ))}
        </ol>
      ) : (
        <p>{tocEmpty(editable)}</p>
      )}
      {editable ? (
        <BlockControls editor={editor} className={styles.controls}>
          <RadioGroup
            legend="Headings listed"
            name={name}
            value={String(depth)}
            onChange={(value) => updateAttributes({ depth: tocDepth(value) })}
            options={TOC_DEPTHS}
          />
        </BlockControls>
      ) : null}
    </NodeViewWrapper>
  );
}

const TableOfContents = Node.create({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  addAttributes() {
    return {
      depth: {
        default: 3,
        parseHTML: (element) => tocDepth(element.getAttribute('data-depth')),
        renderHTML: (attributes) => ({ 'data-depth': tocDepth(attributes.depth) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'nav.ekd-toc' }];
  },
  renderHTML({ HTMLAttributes }) {
    const attributes = { class: 'ekd-toc', 'aria-label': TOC_TITLE };
    return ['nav', mergeAttributes(HTMLAttributes, attributes), ['p', { class: 'ekd-toc-title' }, TOC_TITLE]];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TableOfContentsView);
  },
});

// ── Page break (FR-ED-07) ───────────────────────────────────────────────────

const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML() {
    return [{ tag: 'div.ekd-page-break' }];
  },
  renderHTML() {
    return ['div', { class: 'ekd-page-break' }, 'Page break'];
  },
});

// ── Table, with its caption (FR-ED-09) ──────────────────────────────────────

// The nine operations, in the order of the requirement. The ninth is named
// by what it does now (Expression Guidelines, functional register).
export const TABLE_ACTIONS = [
  ['addRowBefore', 'Add row above'],
  ['addRowAfter', 'Add row below'],
  ['addColumnBefore', 'Add column left'],
  ['addColumnAfter', 'Add column right'],
  ['deleteRow', 'Delete row'],
  ['deleteColumn', 'Delete column'],
  ['mergeCells', 'Merge cells'],
  ['splitCell', 'Split cell'],
  ['toggleHeaderRow', 'Add header row'],
] as const;

// The borders of the chosen cells (the /4 adoption, row v4-table-lines): after the nine, in the menu and in the
// table's toolbar alike. The fourth gives a cell the table's own rules again.
export const BORDER_ACTIONS = [
  ['all', 'All borders'],
  ['outside', 'Outside borders'],
  ['none', 'No borders'],
  ['default', 'Table’s own borders'],
] as const;
export type BorderAction = (typeof BORDER_ACTIONS)[number][0];

/** Whether the first row of the table of a block is a row of header cells. */
export const hasHeaderRow = (block: PMNode) =>
  block.firstChild?.firstChild?.firstChild?.type.name === 'tableHeader';

/**
 * What each of the nine actions allows now for the table of the block at `pos`, where that table is the innermost
 * table round the selection; null where it is not. An action of a table's menu or toolbar never reaches another
 * table: not the one this table stands in, and not one in a cell of this table, which has its own (R32). The
 * library's commands act on the innermost table round the selection, so that is the one table whose controls offer
 * them.
 *
 * The caption of a table is in no cell of it. So from the caption of a table that stands in a cell, the innermost
 * table is the one round that cell, and it is that table's controls that answer, for the row and the column of the
 * cell; the controls of the caption's own table offer none of the nine, as they do from the caption of a table that
 * stands in no cell.
 *
 * Worked out once for each state of the editor and each table: the table's menu and the table's toolbar both ask at
 * every change, and the nine trials of the commands are what a key in a large table would otherwise pay twice for.
 */
export function tableActionsAllowed(current: Editor, pos: number | undefined): boolean[] | null {
  let known = allowedIn.get(current.state);
  if (!known) allowedIn.set(current.state, (known = new Map()));
  if (!known.has(pos)) known.set(pos, actionsAllowed(current, pos));
  return known.get(pos)!;
}
const allowedIn = new WeakMap<EditorState, Map<number | undefined, boolean[] | null>>();

function actionsAllowed(current: Editor, pos: number | undefined): boolean[] | null {
  const { $from } = current.state.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.spec.tableRole !== 'table') depth -= 1;
  // The block of a table is the node round it.
  if (pos === undefined || depth < 2 || $from.before(depth - 1) !== pos) return null;
  const table = $from.node(depth);
  const can = current.can();
  const rows = table.childCount;
  const columns = table.firstChild?.childCount ?? 0;
  // R32: the cells left to the outermost table round this one, and how
  // many an action adds at most: a row its columns, a column its rows, a
  // split the squares of the cell but one.
  const room = tableRoom($from).cells;
  const grid = TableMap.get(table);
  const cell = $from.node(Math.min($from.depth, depth + 2)).attrs;
  const adds = (command: string) =>
    command.startsWith('addRow')
      ? grid.width
      : command.startsWith('addColumn')
        ? grid.height
        : command === 'splitCell'
          ? (Number(cell.colspan) || 1) * (Number(cell.rowspan) || 1) - 1
          : 0;
  return TABLE_ACTIONS.map(
    ([command]) =>
      can[command]() &&
      // The bound of the schema: a row or a column past it would be no table at all.
      !(command.startsWith('addRow') && rows >= TABLE_MOST) &&
      !(command.startsWith('addColumn') && columns >= TABLE_MOST) &&
      adds(command) <= room,
  );
}

/** Runs one of the nine, or sets the borders, and gives the text the focus: one transaction, one step of undo. */
export function runTableAction(
  editor: Editor,
  action: (typeof TABLE_ACTIONS)[number][0] | BorderAction,
): void {
  const chain = editor.chain().focus();
  if (TABLE_ACTIONS.some(([command]) => command === action)) {
    chain[action as (typeof TABLE_ACTIONS)[number][0]]().run();
  } else {
    chain.setCellBorders(action as BorderAction).run();
  }
}

/** The Table menu: the nine, then the four of borders, which the selection allows whenever it is in this table. */
function tableMenuItems(editor: Editor, allowed: boolean[] | null, headerRow: boolean) {
  return [
    ...TABLE_ACTIONS.map(([command, label], index) => ({
      label: command === 'toggleHeaderRow' && headerRow ? 'Remove header row' : label,
      disabled: !allowed?.[index],
      separatorBefore: index === 4 || index === 6 || index === 8,
      onSelect: () => {
        if (allowed?.[index]) runTableAction(editor, command);
      },
    })),
    ...BORDER_ACTIONS.map(([action, label], index) => ({
      label,
      disabled: !allowed,
      separatorBefore: index === 0,
      onSelect: () => {
        if (allowed) runTableAction(editor, action);
      },
    })),
  ];
}

function TableBlockView({ node, editor, getPos }: NodeViewProps) {
  const editable = useContext(Editable);
  // What the selection allows, where the table of this block is the innermost table round it.
  const allowed = useEditorState({
    editor,
    selector: ({ editor: current }) => tableActionsAllowed(current, getPos()),
  });
  const headerRow = hasHeaderRow(node);
  // NFR-IC-19: a table with a caption is named by it, and so is its menu, so
  // that two tables, and above all a table in a cell of another, are told
  // apart by more than their place. The caption stands in the element that
  // holds the content of the block and is no child of the figure, so the
  // browser does not name the figure by it. Without a caption both are named
  // as before.
  const caption = node.lastChild?.type.name === 'tableCaption' ? node.lastChild.textContent.trim() : '';
  // The lines the table draws, as its `renderHTML` writes them: none for the defaults.
  const frame = tableFrame(node.attrs.frame);
  const lineStyle = tableLineStyle(node.attrs.lineStyle);
  return (
    <NodeViewWrapper
      as="figure"
      // `ekd-table` is the block's name for the design package, as `renderHTML` draws it: its rules are the package's.
      className="ekd-table"
      data-frame={frame === 'both' ? undefined : frame}
      data-line-style={lineStyle === 'solid' ? undefined : lineStyle}
      aria-label={caption || undefined}
    >
      {editable ? (
        <BlockControls editor={editor} className={styles.controls}>
          <MenuButton
            label="Table"
            // The name begins with the word on the button (WCAG 2.5.3).
            aria-label={caption ? `Table: ${caption}` : undefined}
            items={tableMenuItems(editor, allowed, headerRow)}
          />
        </BlockControls>
      ) : null}
      <NodeViewContent />
    </NodeViewWrapper>
  );
}

// The lines of a table (the /4 adoption, row v4-table-lines): its own rules at its head and foot (`frame`), and the
// style of every line it draws, its rules and its cells' borders (`lineStyle`). The schema went out first, with no
// control (row v4-rollout-two-releases); the table's toolbar sets them (./table-toolbar.tsx, `setTableLines`).
export const TABLE_FRAMES = ['both', 'top', 'bottom', 'none'] as const;
export const TABLE_LINE_STYLES = ['solid', 'dashed', 'dotted', 'double'] as const;
export type TableFrame = (typeof TABLE_FRAMES)[number];
export type TableLineStyle = (typeof TABLE_LINE_STYLES)[number];
/** What a table draws: a stored value, or the default where none is stored. */
export const tableFrame = (given: unknown) => (oneOf(TABLE_FRAMES, given) ?? 'both') as TableFrame;
export const tableLineStyle = (given: unknown) =>
  (oneOf(TABLE_LINE_STYLES, given) ?? 'solid') as TableLineStyle;
// What a table stores: the defaults as none, as `textAlign` stores left, so that a table written before this
// release and one of this release are stored alike, and nothing is written onto an old table to say so.
const storedFrame = (given: unknown) => (tableFrame(given) === 'both' ? null : tableFrame(given));
const storedLineStyle = (given: unknown) =>
  tableLineStyle(given) === 'solid' ? null : tableLineStyle(given);

/** The table and its caption, as one block: "an optional caption field rendered below the table". */
const TableBlock = Node.create({
  name: 'tableBlock',
  group: 'block',
  content: 'table tableCaption',
  isolating: true,
  addAttributes() {
    return {
      frame: {
        default: null,
        parseHTML: (element) => storedFrame(element.getAttribute('data-frame')),
        renderHTML: ({ frame }) => (storedFrame(frame) ? { 'data-frame': storedFrame(frame) } : {}),
      },
      lineStyle: {
        default: null,
        parseHTML: (element) => storedLineStyle(element.getAttribute('data-line-style')),
        renderHTML: ({ lineStyle }) =>
          storedLineStyle(lineStyle) ? { 'data-line-style': storedLineStyle(lineStyle) } : {},
      },
    };
  },
  parseHTML() {
    return [{ tag: 'figure.ekd-table' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes({ class: 'ekd-table' }, HTMLAttributes), 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TableBlockView);
  },
});

/** Build phases, FR-ED-09: "the caption is plain text below the table". So it takes no mark. */
const TableCaption = Node.create({
  name: 'tableCaption',
  content: 'text*',
  marks: '',
  isolating: true,
  parseHTML() {
    return [{ tag: 'figcaption.ekd-table-caption' }];
  },
  renderHTML({ HTMLAttributes }) {
    // With its language, where it has one (./languages.ts).
    return ['figcaption', mergeAttributes({ class: 'ekd-table-caption' }, HTMLAttributes), 0];
  },
});

// ── The settings of a table (FR-ED-09, register D647; the /4 adoption, row v4-table-lines) ─────────────────────────
//
// Its frame and the style of its lines, the borders of the chosen cells, the height of a row and the width of a
// column. Each command is one transaction, so one step of undo, and each reads the document and the selection as they
// are when it runs, so a change another writer made to the same table a moment before is kept: only the attribute it
// sets is written, and it is written on the node where it now stands. A drag of a row's or a column's border writes
// once, when the drag ends. A document that cannot be edited is offered none of them (`mayApply` refuses a change
// that is written all the same).

/** The least a row is set to by a drag or a field, in CSS pixels: /4's. */
export const ROW_HEIGHT_LEAST = 20;
/** The least a column is set to by a drag or a field, in CSS pixels: /4's `cellMinWidth`. */
export const COLUMN_WIDTH_LEAST = 48;

/**
 * The table's view, whose least width keeps each column without a width at the floor a cell has in the design
 * package (3em, "the least a column is squeezed to before the wrapper scrolls"), and not at 48px. A column given a
 * width makes the table's layout fixed (Domico), which shares what is left among the others and does not heed a
 * cell's own least width: at 320px with text at 200%, a 200px column left the others 48px, a word a line high
 * (reviewer A of slice A4, A3). With the floor the table is wider, and its wrapper scrolls, as a table does there
 * (WCAG 1.4.10).
 *
 * The floor is written as the library writes its own, a whole number of pixels (`min-width: Npx`), which is all an
 * inline style of the editor may hold (the allow-list in editor.spec.ts). Only a table with some columns given a
 * width and some not: with none given its layout is automatic and heeds the cell's 3em itself, and with all given
 * the library sets a width and no least width.
 * ponytail: 3em is read from the table's font size when the table changes or enters the page, so a text size changed
 * later is caught at the table's next change; a watch on the font size if that ever matters.
 */
/** Each table's view by its wrapper, for a drag, which draws the table itself, to have it drawn again at its end. */
const TABLE_VIEWS = new WeakMap<HTMLElement, FlooredTableView>();

export class FlooredTableView extends TableView {
  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args);
    TABLE_VIEWS.set(this.dom, this);
    this.floor();
  }

  override update(node: PMNode) {
    // The same table drawn again, with no change to it: what is drawn stands, a column's drag included. Tiptap's
    // React binding sets the editor's options at a render of the page, which updates the view with no transaction,
    // and the library's update draws every column from the document: a drag went back to the width written, until
    // the pointer moved again (CI run 50619108460).
    if (node === this.node) return true;
    if (!super.update(node)) return false;
    this.floor();
    return true;
  }

  /** The columns and the table drawn as the document has them, whatever was drawn before (a drag's drawing). */
  redraw() {
    updateColumns(this.node, this.colgroup, this.table, this.cellMinWidth);
    this.floor();
  }

  private floor() {
    let given = 0;
    let open = 0;
    let col = this.colgroup.firstElementChild as HTMLElement | null;
    this.node.firstChild?.forEach((cell) => {
      const widths = cell.attrs.colwidth as (number | null)[] | null;
      for (let j = 0; j < (cell.attrs.colspan as number); j += 1) {
        const width = widths?.[j];
        if (width) given += width;
        else {
          open += 1;
          // The library gives a column that loses its width a least width and leaves the width it had: an undo, an
          // emptied Size field or another writer's change took it away and it was still drawn (reviewer A, C1).
          col?.style.removeProperty('width');
        }
        col = col?.nextElementSibling as HTMLElement | null;
      }
    });
    if (!this.table.style.minWidth || !given || !open) return;
    // Not yet in the page, the table has no font size: again once it is.
    if (!this.table.isConnected) {
      requestAnimationFrame(() => this.table.isConnected && this.floor());
      return;
    }
    const em = parseFloat(getComputedStyle(this.table).fontSize) || 0;
    const least = Math.max(COLUMN_WIDTH_LEAST, Math.ceil(3 * em));
    this.table.style.minWidth = `${given + open * least}px`;
  }
}

/** The innermost table block round the selection, the caption counted as inside it; null outside one. */
export function tableBlockAround(state: EditorState): { pos: number; node: PMNode } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'tableBlock')
      return { pos: $from.before(depth), node: $from.node(depth) };
  }
  return null;
}

/** The chosen cells' rectangle of the innermost table round the selection: a cell selection's, or the cursor's cell. */
function chosenCells(state: EditorState) {
  try {
    return selectedRect(state);
  } catch {
    // The selection is in no cell (prosemirror-tables throws).
    return null;
  }
}

const SIDES = 'trbl';

/** The rows of the chosen cells: each one's position and node. */
export function chosenRows(state: EditorState): { pos: number; node: PMNode }[] {
  const rect = chosenCells(state);
  if (!rect) return [];
  const rows: { pos: number; node: PMNode }[] = [];
  rect.table.forEach((row, offset, index) => {
    if (index >= rect.top && index < rect.bottom) rows.push({ pos: rect.tableStart + offset, node: row });
  });
  return rows;
}

/** Columns of one table, from `left` up to `right`: the chosen cells' rectangle, or a dragged edge's column. */
type Columns = { map: TableMap; table: PMNode; tableStart: number; left: number; right: number };

/**
 * The widths the columns would be given: each cell of those columns (one that spans several counted once), with its
 * widths after the change.
 */
function columnWidths({ map, table, tableStart, left, right }: Columns, width: number | null) {
  const changed = new Map<number, number[]>();
  for (let column = left; column < right; column += 1) {
    for (let row = 0; row < map.height; row += 1) {
      const at = map.map[row * map.width + column]!;
      const cell = table.nodeAt(at);
      if (!cell) continue;
      const span = Number(cell.attrs.colspan) || 1;
      const widths =
        changed.get(at) ??
        (Array.isArray(cell.attrs.colwidth)
          ? [...(cell.attrs.colwidth as number[])]
          : Array<number>(span).fill(0));
      // 0 is a column without a width of its own, as the library writes one.
      widths[column - map.colCount(at)] = width ?? 0;
      changed.set(at, widths);
    }
  }
  return [...changed].map(([at, widths]) => ({
    pos: tableStart + at,
    node: table.nodeAt(at)!,
    colwidth: widths.some(Boolean) ? widths : null,
  }));
}

/** The width of the first chosen column, or null where it has none of its own. */
export function chosenColumnWidth(state: EditorState): number | null {
  const rect = chosenCells(state);
  if (!rect) return null;
  const at = rect.map.map[rect.top * rect.map.width + rect.left]!;
  const widths = rect.table.nodeAt(at)?.attrs.colwidth as unknown;
  const width = Array.isArray(widths) ? widths[rect.left - rect.map.colCount(at)] : 0;
  return typeof width === 'number' && width > 0 ? width : null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tableSettings: {
      /** The frame of the table round the selection, the style of its lines, or both. */
      setTableLines: (change: { frame?: TableFrame; lineStyle?: TableLineStyle }) => ReturnType;
      /** The borders of the chosen cells: all four sides, those on the outline of the choice added, none, or the table's own again. */
      setCellBorders: (action: BorderAction) => ReturnType;
      /** The height of the chosen rows, in CSS pixels; null for the height their text needs. */
      setRowHeight: (height: number | null) => ReturnType;
      /** The width of the chosen columns, in CSS pixels; null for a share of the table's width. */
      setColumnWidth: (width: number | null) => ReturnType;
    };
  }
}

/** Whether a number may be stored as a row's height or a column's width, by a field or a drag. */
export const sizeAllowed = (given: number | null, least: number, most: number) =>
  given === null || (Number.isInteger(given) && given >= least && given <= most);

/** A size a drag reaches, made one that may be stored: whole pixels, within the bounds (the rules refuse any other). */
export const draggedSize = (given: number, least: number, most: number) =>
  Math.min(most, Math.max(least, Math.round(given)));

// The one place a row's height is written, and the one place a column's width is: by the field and by the drag alike.
function writeRowHeight(tr: Transaction, rows: { pos: number; node: PMNode }[], height: number | null) {
  for (const { pos, node } of rows) {
    if (node.attrs.height !== height) tr.setNodeMarkup(pos, undefined, { ...node.attrs, height });
  }
  return tr;
}
function writeColumnWidth(tr: Transaction, cells: ReturnType<typeof columnWidths>) {
  for (const { pos, node, colwidth } of cells) {
    if (JSON.stringify(node.attrs.colwidth) !== JSON.stringify(colwidth)) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, colwidth });
    }
  }
  return tr;
}

/**
 * The end of a drag of the lower edge of the row at `pos`, from the height it was drawn at to the one it reached:
 * that height written, made one that may be stored, unless the drag ends where it began.
 */
export function rowDragged(tr: Transaction, pos: number, from: number, to: number): Transaction {
  const node = tr.doc.nodeAt(pos);
  const height = draggedSize(to, ROW_HEIGHT_LEAST, HEIGHT_MOST);
  if (node?.type.name !== 'tableRow' || height === draggedSize(from, ROW_HEIGHT_LEAST, HEIGHT_MOST))
    return tr;
  return writeRowHeight(tr, [{ pos, node }], height);
}

/**
 * The end of a drag of the right edge of the cell at `pos` (prosemirror-tables' handle), from the width its last
 * column was drawn at to the one it reached: that column's width written in every row, made one that may be stored,
 * unless the drag ends where it began.
 */
export function columnDragged(tr: Transaction, pos: number, from: number, to: number): Transaction {
  const cell = tr.doc.nodeAt(pos);
  if (!cell || !['tableCell', 'tableHeader'].includes(cell.type.name)) return tr;
  const width = draggedSize(to, COLUMN_WIDTH_LEAST, WIDTH_MOST);
  if (width === draggedSize(from, COLUMN_WIDTH_LEAST, WIDTH_MOST)) return tr;
  const $cell = tr.doc.resolve(pos);
  const table = $cell.node(-1);
  const map = TableMap.get(table);
  const tableStart = $cell.start(-1);
  const column = map.colCount(pos - tableStart) + (Number(cell.attrs.colspan) || 1) - 1;
  return writeColumnWidth(
    tr,
    columnWidths({ map, table, tableStart, left: column, right: column + 1 }, width),
  );
}

/**
 * The commands, the drag of a row's border, and the states of a table that Domico draws: `data-table-current` on the
 * block that holds the cursor, `data-caption-empty` on a caption with no text, and, in a document that is only read,
 * the scroller of each table made a region that the keyboard can reach and named by its caption.
 */
const TableSettings = Extension.create({
  name: 'tableSettings',
  addCommands() {
    return {
      setTableLines:
        (change) =>
        ({ state, tr, dispatch }) => {
          const block = tableBlockAround(state);
          if (!block) return false;
          // A value outside the lists is refused, as an out-of-range size is, and not taken as the default.
          if (change.frame !== undefined && !TABLE_FRAMES.includes(change.frame)) return false;
          if (change.lineStyle !== undefined && !TABLE_LINE_STYLES.includes(change.lineStyle)) return false;
          const frame = storedFrame(change.frame ?? block.node.attrs.frame);
          const lineStyle = storedLineStyle(change.lineStyle ?? block.node.attrs.lineStyle);
          if (frame === block.node.attrs.frame && lineStyle === block.node.attrs.lineStyle) return true;
          dispatch?.(tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, frame, lineStyle }));
          return true;
        },
      setCellBorders:
        (action) =>
        ({ state, tr, dispatch }) => {
          const rect = chosenCells(state);
          if (!rect || !BORDER_ACTIONS.some(([known]) => known === action)) return false;
          const { map, table, tableStart } = rect;
          for (const at of map.cellsInRect(rect)) {
            const cell = table.nodeAt(at);
            if (!cell) continue;
            const place = map.findCell(at);
            let borders: string | null;
            if (action === 'all') borders = SIDES;
            else if (action === 'none') borders = '';
            else if (action === 'default') borders = null;
            else {
              // The sides on the outline of the choice, added to the cell's own.
              const own = new Set(typeof cell.attrs.borders === 'string' ? [...cell.attrs.borders] : []);
              if (place.top === rect.top) own.add('t');
              if (place.right === rect.right) own.add('r');
              if (place.bottom === rect.bottom) own.add('b');
              if (place.left === rect.left) own.add('l');
              borders = [...SIDES].filter((side) => own.has(side)).join('');
            }
            if (cell.attrs.borders !== borders) {
              tr.setNodeMarkup(tableStart + at, undefined, { ...cell.attrs, borders });
            }
          }
          if (tr.docChanged) dispatch?.(tr);
          return true;
        },
      setRowHeight:
        (height) =>
        ({ state, tr, dispatch }) => {
          const rows = chosenRows(state);
          if (!rows.length || !sizeAllowed(height, ROW_HEIGHT_LEAST, HEIGHT_MOST)) return false;
          if (writeRowHeight(tr, rows, height).docChanged) dispatch?.(tr);
          return true;
        },
      setColumnWidth:
        (width) =>
        ({ state, tr, dispatch }) => {
          const rect = chosenCells(state);
          if (!rect || !sizeAllowed(width, COLUMN_WIDTH_LEAST, WIDTH_MOST)) return false;
          if (writeColumnWidth(tr, columnWidths(rect, width)).docChanged) dispatch?.(tr);
          return true;
        },
    };
  },
  addProseMirrorPlugins() {
    return [tableStates(() => this.editor.isEditable), bordersDragged()];
  },
});

/** What a screen reader is told a table's scroller is, where its caption is empty. */
const TABLE_REGION = 'Table';

/**
 * The states of a table that Domico draws and only the editor knows (`@ekdotico/domico`, "The states of a table").
 * Kept with the document, so that a key costs nothing in a table of 10,000 cells: a change marks again only the
 * captions it touches, and the table that holds the cursor is marked again only when it is another table. A document
 * that is only read is marked whole at each change, since its captions name its scrollers by their place.
 */
export function tableStates(editable: () => boolean): Plugin {
  // `writing` is null until the editor first says whether it is written in (the view does not stand at the start).
  type Marks = { set: DecorationSet; writing: boolean | null; current: number | null };
  const key = new PluginKey<Marks>('tableStates');
  const captionMark = (pos: number, caption: PMNode, id?: string) =>
    Decoration.node(
      pos,
      pos + caption.nodeSize,
      { ...(caption.content.size === 0 ? { 'data-caption-empty': '' } : {}), ...(id ? { id } : {}) },
      { caption: true },
    );
  const currentMark = ({ pos, node }: { pos: number; node: PMNode }) =>
    Decoration.node(pos, pos + node.nodeSize, { 'data-table-current': '' }, { current: true });
  const whole = (state: EditorState, writing: boolean): Marks => {
    const found: Decoration[] = [];
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'tableBlock') return node.isBlock && !node.isTextblock;
      const table = node.firstChild;
      const caption = node.lastChild;
      if (!table || caption?.type.name !== 'tableCaption') return true;
      const captionAt = pos + node.nodeSize - 1 - caption.nodeSize;
      const empty = caption.content.size === 0;
      const id = `table-caption-${captionAt}`;
      if (empty || !writing) found.push(captionMark(captionAt, caption, writing || empty ? undefined : id));
      // A table that is only read is scrolled by the keyboard as well as the pointer: its scroller is a stop of the
      // Tab order, a region, and named by the caption (D4's review B9; the README of Domico, "What the editor owes a
      // table that is only read"). In a document being written the caret moves through the cells and scrolls it.
      if (!writing) {
        found.push(
          Decoration.node(pos + 1, pos + 1 + table.nodeSize, {
            tabindex: '0',
            role: 'region',
            ...(empty ? { 'aria-label': TABLE_REGION } : { 'aria-labelledby': id }),
          }),
        );
      }
      // Tables in its cells.
      return true;
    });
    const around = writing ? tableBlockAround(state) : null;
    if (around) found.push(currentMark(around));
    return { set: DecorationSet.create(state.doc, found), writing, current: around?.pos ?? null };
  };
  // For a change of editing that came with no transaction (Tiptap's `setEditable`), until the next one.
  let fallback: { state: EditorState; writing: boolean; set: DecorationSet } | null = null;
  return new Plugin<Marks>({
    key,
    state: {
      init: () => ({ set: DecorationSet.empty, writing: null, current: null }),
      apply(tr, last, _before, state) {
        const writing = editable();
        if (writing !== last.writing || (!writing && tr.docChanged)) return whole(state, writing);
        if (!writing) return last;
        let { set } = last;
        if (tr.docChanged) {
          set = set.map(tr.mapping, state.doc);
          // The captions in what each step changed, where it stands in the document now.
          tr.mapping.maps.forEach((map, index) => {
            const later = tr.mapping.slice(index + 1);
            map.forEach((_oldStart, _oldEnd, start, end) => {
              state.doc.nodesBetween(later.map(start, -1), later.map(end, 1), (node, pos) => {
                if (node.type.name !== 'tableCaption') return !node.isTextblock;
                set = set.remove(set.find(pos, pos + node.nodeSize, (spec) => spec.caption === true));
                if (node.content.size === 0) set = set.add(state.doc, [captionMark(pos, node)]);
                return false;
              });
            });
          });
        }
        const around = tableBlockAround(state);
        const now = around?.pos ?? null;
        const was = last.current === null ? null : tr.mapping.mapResult(last.current, 1);
        const kept = was && !was.deleted ? was.pos : null;
        const marked = now !== null && set.find(now, now, (spec) => spec.current === true).length > 0;
        if (now !== kept || (now !== null && !marked)) {
          set = set.remove(set.find(undefined, undefined, (spec) => spec.current === true));
          if (around) set = set.add(state.doc, [currentMark(around)]);
        }
        return { set, writing, current: now };
      },
    },
    props: {
      decorations(state) {
        const marks = key.getState(state);
        const writing = editable();
        if (marks && marks.writing === writing) return marks.set;
        if (fallback?.state !== state || fallback.writing !== writing) {
          fallback = { state, writing, set: whole(state, writing).set };
        }
        return fallback.set;
      },
    },
  });
}

/** How near the lower border of a row the pointer is taken to be on it, in CSS pixels: /4's. */
const BORDER_REACH = 5;
/** Beside the pointer, over a border that can be dragged and while a row is dragged. Hidden from a screen reader: the field of the table's toolbar says the same. */
export const RESIZE_HINTS = { row: 'Drag to resize row', column: 'Drag to resize column' } as const;
export const resizeHintOf = (pixels: number) => `${pixels} px`;

/**
 * A row's lower border, dragged, sets the row's height (/4's `rowResizing`); a column's right border, dragged, sets
 * the column's width (/4's, by prosemirror-tables' `columnResizing`, which finds the border and marks it, and whose
 * own drag this one takes the place of); and over any border that can be dragged a hint beside the pointer says so.
 * The row under the pointer carries `data-row-resize` and the editor `data-row-resizing` while a row is dragged,
 * which Domico draws. What a drag draws is not a change to the document: it is written once, when the button is let
 * go, through the commands' own writing (`rowDragged`, `columnDragged`), as one step to undo. Escape, a button lost
 * outside the window, the window's blur or a cancelled pointer end it with nothing written.
 *
 * The row or the cell is found again from its element at each move and after each change, since a change from the
 * other writer arrives as one replace of the whole document, which no position outlasts; one whose element has gone
 * ends the drag. A drag is a pointer's: the field of the table's toolbar sets a size without one (WCAG 2.5.7).
 */
function bordersDragged(): Plugin {
  let hint: HTMLElement | null = null;
  const showHint = (text: string | null, x = 0, y = 0) => {
    if (!text) {
      hint?.remove();
      hint = null;
      return;
    }
    if (!hint) {
      hint = document.createElement('div');
      hint.setAttribute('aria-hidden', 'true');
      hint.className = styles.resizeHint ?? '';
      document.body.append(hint);
    }
    hint.textContent = text;
    hint.style.left = `${x + 14}px`;
    hint.style.top = `${y + 14}px`;
  };
  // Where the row or cell of an element stands in the document now; null where it is no longer in this editor.
  const placeOf = (view: EditorView, element: Element, types: string[]) => {
    if (!element.isConnected || !view.dom.contains(element)) return null;
    try {
      const pos = view.posAtDOM(element, 0) - 1;
      const name = view.state.doc.nodeAt(pos)?.type.name;
      return name && types.includes(name) ? pos : null;
    } catch {
      return null;
    }
  };
  const ROW = ['tableRow'];
  const CELL = ['tableCell', 'tableHeader'];
  // A middle press taken on a column's or a row's edge writes nothing, its release included. On Linux, Chromium
  // pastes the primary selection (whatever was last chosen, anywhere) when the middle button is let go: as a `paste`
  // event to the element that holds the cursor, after the release. The platform's press moves the cursor to itself
  // first; a press cancelled here leaves it where it was, so the paste would go where nobody pressed (CI pasted
  // "Before " into a cell). That one paste is refused, and the release cancelled: armed by the press, and taken away
  // a task after the release, at the next key (so that a paste by the keyboard is never refused), at the next press
  // of any button, when the window loses the focus, or when the editor goes. One set at a time: a press that arms
  // finds none, since the next press takes it away. The press that arms has passed the window by then, so its own
  // listener for the next press is not run for it.
  // Refused by cancelling it alone: ProseMirror leaves a cancelled event to others (`eventBelongsToView`), and a
  // field's own paste is its default. The release is cancelled as well, though nothing a Mac shows comes of it:
  // Linux has passed only the two together (run 50615848018), and the refusal alone has never met the real paste.
  // The ceiling: where the release never reaches the page (a window manager's or a pen's grab), a paste made with no
  // key and no press in the page (the browser's Edit menu, a voice or a clipboard manager's paste, a touch keyboard's
  // paste button) is refused once, in the whole window, until the next key, press or loss of focus (reviewers A and
  // B of slice A4).
  let pasteArmed: (() => void) | null = null;
  const pasteNothing = (view: EditorView) => {
    if (pasteArmed) return;
    const win = view.dom.ownerDocument.defaultView ?? window;
    const refuse = (event: Event) => event.preventDefault();
    const released = (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      win.setTimeout(disarm);
    };
    const disarm = () => {
      win.removeEventListener('paste', refuse, true);
      win.removeEventListener('mouseup', released, true);
      win.removeEventListener('mousedown', disarm, true);
      win.removeEventListener('keydown', disarm, true);
      win.removeEventListener('blur', disarm);
      if (pasteArmed === disarm) pasteArmed = null;
    };
    win.addEventListener('paste', refuse, true);
    win.addEventListener('mouseup', released, true);
    win.addEventListener('mousedown', disarm, true);
    win.addEventListener('keydown', disarm, true);
    win.addEventListener('blur', disarm);
    pasteArmed = disarm;
  };
  // The row whose lower border is under the pointer: its element and its place in the document.
  const rowAt = (view: EditorView, event: MouseEvent) => {
    const cell = (event.target as Element | null)?.closest?.('td, th');
    if (!cell || !view.dom.contains(cell)) return null;
    const row = cell.closest('tr');
    if (!row || Math.abs(event.clientY - cell.getBoundingClientRect().bottom) > BORDER_REACH) return null;
    const pos = placeOf(view, row, ROW);
    return pos === null ? null : { row, pos };
  };
  type Drawn = { pos: number; height: number | null; dragging: boolean } | null;
  const key = new PluginKey<Drawn>('rowResizing');

  // The drag under way: what to do after a change to the document, and how it ends.
  let drag: { refresh: () => void; stop: (write: boolean, quietly?: boolean) => void } | null = null;
  /** Follows the pointer until the button is let go (`ended(true)`) or the drag is given up (`ended(false)`). */
  const follow = (
    view: EditorView,
    {
      moved,
      refresh,
      ended,
    }: { moved: (event: MouseEvent) => void; refresh: () => void; ended: (write: boolean) => void },
  ) => {
    const win = view.dom.ownerDocument.defaultView ?? window;
    // A move with the button no longer down is a release the window did not hear.
    const move = (event: MouseEvent) => (event.buttons & 1 ? moved(event) : stop(false));
    const up = () => stop(true);
    const cancel = () => stop(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      stop(false);
    };
    const stop = (write: boolean, quietly = false) => {
      win.removeEventListener('mousemove', move);
      win.removeEventListener('mouseup', up);
      win.removeEventListener('keydown', escape, true);
      win.removeEventListener('blur', cancel);
      win.removeEventListener('pointercancel', cancel);
      drag = null;
      showHint(null);
      // A view that is being destroyed is told nothing.
      if (!quietly) ended(write);
    };
    win.addEventListener('mousemove', move);
    win.addEventListener('mouseup', up);
    win.addEventListener('keydown', escape, true);
    win.addEventListener('blur', cancel);
    win.addEventListener('pointercancel', cancel);
    drag = { refresh, stop };
  };

  const dragRow = (view: EditorView, event: MouseEvent, row: HTMLTableRowElement, at: number) => {
    const startY = event.clientY;
    const startHeight = Math.round(row.getBoundingClientRect().height);
    let height = startHeight;
    const draw = (pos: number) =>
      view.dispatch(
        view.state.tr.setMeta(key, { pos, height, dragging: true }).setMeta('addToHistory', false),
      );
    draw(at);
    follow(view, {
      moved(moved) {
        const pos = placeOf(view, row, ROW);
        if (pos === null) return drag?.stop(false);
        height = draggedSize(startHeight + moved.clientY - startY, ROW_HEIGHT_LEAST, HEIGHT_MOST);
        draw(pos);
        showHint(resizeHintOf(height), moved.clientX, moved.clientY);
      },
      refresh() {
        const pos = placeOf(view, row, ROW);
        if (pos === null) drag?.stop(false);
        else if (pos !== key.getState(view.state)?.pos) draw(pos);
      },
      ended(write) {
        const pos = placeOf(view, row, ROW);
        const tr = view.state.tr.setMeta(key, null);
        if (write && pos !== null && view.editable) rowDragged(tr, pos, startHeight, height);
        view.dispatch(tr);
      },
    });
  };

  const dragColumn = (view: EditorView, event: MouseEvent, at: number) => {
    const element = view.nodeDOM(at);
    const node = view.state.doc.nodeAt(at);
    if (!(element instanceof HTMLElement) || !node) return false;
    const startX = event.clientX;
    // The width its last column is drawn at: its own, or its share of what the cell's other columns leave.
    const span = Number(node.attrs.colspan) || 1;
    const widths = Array.isArray(node.attrs.colwidth) ? (node.attrs.colwidth as number[]) : [];
    const startWidth =
      widths[span - 1] ||
      (element.offsetWidth - widths.reduce((sum, each) => sum + (each || 0), 0)) /
        Math.max(1, span - widths.filter(Boolean).length);
    let width = startWidth;
    // prosemirror-tables keeps its mark on the border while its state says a drag runs, and moves it with nothing else.
    const mark = (pos: number) => {
      if (columnResizingPluginKey.getState(view.state)?.activeHandle !== pos) {
        view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setHandle: pos }));
      }
      view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setDragging: { startX, startWidth } }));
    };
    // The column drawn at the width of the drag, as the library's own drag draws it; at its end the table's view
    // draws the whole table again.
    const draw = (pos: number, drawn: number) => {
      const $cell = view.state.doc.resolve(pos);
      const table = $cell.node(-1);
      const dom = element.closest('table');
      const colgroup = dom?.querySelector(':scope > colgroup');
      if (!dom || !(colgroup instanceof HTMLTableColElement)) return;
      const column =
        TableMap.get(table).colCount(pos - $cell.start(-1)) +
        (Number($cell.nodeAfter?.attrs.colspan) || 1) -
        1;
      updateColumnsOnResize(table, colgroup, dom, COLUMN_WIDTH_LEAST, column, drawn);
    };
    mark(at);
    draw(at, width);
    follow(view, {
      moved(moved) {
        const pos = placeOf(view, element, CELL);
        if (pos === null) return drag?.stop(false);
        width = draggedSize(startWidth + moved.clientX - startX, COLUMN_WIDTH_LEAST, WIDTH_MOST);
        draw(pos, width);
        showHint(RESIZE_HINTS.column, moved.clientX, moved.clientY);
      },
      refresh() {
        const pos = placeOf(view, element, CELL);
        if (pos === null) return drag?.stop(false);
        if (columnResizingPluginKey.getState(view.state)?.activeHandle !== pos) mark(pos);
        draw(pos, width);
      },
      ended(write) {
        const pos = placeOf(view, element, CELL);
        const tr = view.state.tr.setMeta(columnResizingPluginKey, { setHandle: pos ?? -1 });
        if (write && pos !== null && view.editable) columnDragged(tr, pos, startWidth, width);
        view.dispatch(tr);
        if (pos === null) return;
        // The table drawn as the document has it, written or not: a drag that ends with nothing written leaves no
        // change for the view to draw, and the drawing of the drag stood (reviewer B of slice A4, S-3).
        const wrap = (element.closest('table') as HTMLElement | null)?.parentElement;
        if (wrap) TABLE_VIEWS.get(wrap)?.redraw();
      },
    });
    return true;
  };

  const plugin: Plugin<Drawn> = new Plugin<Drawn>({
    key,
    state: {
      init: () => null,
      apply: (tr, drawn) => {
        const next = tr.getMeta(key) as Drawn | undefined;
        if (next !== undefined) return next;
        return drawn && { ...drawn, pos: tr.mapping.map(drawn.pos) };
      },
    },
    props: {
      attributes: (state): Record<string, string> =>
        key.getState(state)?.dragging ? { 'data-row-resizing': '' } : {},
      decorations(state) {
        const drawn = key.getState(state);
        const row = drawn && state.doc.nodeAt(drawn.pos);
        if (!drawn || row?.type.name !== 'tableRow') return null;
        const attrs: Record<string, string> = { 'data-row-resize': '' };
        if (drawn.height) attrs.style = `height: ${drawn.height}px`;
        return DecorationSet.create(state.doc, [Decoration.node(drawn.pos, drawn.pos + row.nodeSize, attrs)]);
      },
      handleDOMEvents: {
        mousemove(view, event) {
          if (drag || !view.editable) return false;
          const over = rowAt(view, event);
          const marked = key.getState(view.state)?.pos ?? null;
          if ((over?.pos ?? null) !== marked) {
            view.dispatch(
              view.state.tr
                .setMeta(key, over ? { pos: over.pos, height: null, dragging: false } : null)
                .setMeta('addToHistory', false),
            );
          }
          // After `columnResizing` has seen the same move and marked a column's border, or not.
          queueMicrotask(() => {
            if (drag) return;
            const column = view.dom.classList.contains('resize-cursor');
            showHint(
              over ? RESIZE_HINTS.row : column ? RESIZE_HINTS.column : null,
              event.clientX,
              event.clientY,
            );
          });
          return false;
        },
        mouseleave(view) {
          if (drag) return false;
          showHint(null);
          if (key.getState(view.state))
            view.dispatch(view.state.tr.setMeta(key, null).setMeta('addToHistory', false));
          return false;
        },
        // Before `columnResizing`'s own (this plugin stands first, tests/unit/table-settings.test.ts). On a column's
        // edge every press is taken here, whatever its button, and only the main button's starts a drag: the
        // library's own drag, which writes widths the rules refuse and is lost to the other writer's changes, starts
        // on any button (its handler reads none), and a middle or right press, or a pen's barrel button, wiped the
        // width (reviewer B of slice A4, M-1). Where the editor cannot be written in, the library's drag does not
        // start either.
        mousedown(view, event) {
          if (!view.editable || drag) return false;
          const column = columnResizingPluginKey.getState(view.state);
          if (column && column.activeHandle > -1 && !column.dragging) {
            if (event.button === 0) dragColumn(view, event, column.activeHandle);
            // Not the browser's either: a middle press would start its scrolling there. A right press keeps its context
            // menu.
            if (event.button !== 2) event.preventDefault();
            if (event.button === 1) pasteNothing(view);
            return true;
          }
          if (event.button !== 0 && event.button !== 1) return false;
          const over = rowAt(view, event);
          if (!over) {
            showHint(null);
            return false;
          }
          event.preventDefault();
          // A middle press on a row's edge writes nothing either: cancelled, it leaves the cursor where it was, and
          // Linux's paste at its release would put words there, where nobody pressed.
          if (event.button === 1) {
            pasteNothing(view);
            return true;
          }
          dragRow(view, event, over.row, over.pos);
          return true;
        },
      },
    },
    view: () => ({
      // After this change has been drawn: a dispatch of its own is not made in the middle of another.
      update(view, before) {
        if (!drag || view.state.doc === before.doc) return;
        const under = drag;
        queueMicrotask(() => {
          if (drag === under && !view.isDestroyed) under.refresh();
        });
      },
      // A view destroyed during a drag, or with a paste refused, lets go of the window, and is sent nothing.
      destroy() {
        drag?.stop(false, true);
        pasteArmed?.();
        showHint(null);
      },
    }),
  });
  return plugin;
}

// ── Image (FR-ED-08) ────────────────────────────────────────────────────────

/**
 * The image block, as the schema has it and no more: the identifier of an
 * uploaded image, the alt text, the caption, and the width. THERE IS NO
 * ADDRESS in it, under any name (NFR-SE-06 A01): the one thing an image block
 * can name is the row of an image uploaded to this application, and the
 * server answers a link only for an image of the document the block stands
 * in (src/lib/images/node.ts; docs/plan/slice-19.md).
 *
 * What is HTML here is the clipboard's. An `img` that a page supplies is no
 * node of this schema, so pasted content that refers to an image at another
 * address is inserted without it (FR-ED-08). The block's own `figure` is read
 * back, with the four attributes under the rules below: a page that writes
 * one by hand can name an identifier, which opens nothing the server does not
 * check.
 *
 * The view, the controls and the upload are ./images.tsx's. The `documentId`
 * option is the document the block stands in, which is where its link is asked
 * for; where there is none the block shows that its image is not available.
 */
const ImageBlock = Node.create<{ documentId: string | null; unreferencedDays: number }>({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: false,
  addOptions() {
    return { documentId: null, unreferencedDays: 30 };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageBlockView);
  },
  addAttributes() {
    return {
      id: { default: null, parseHTML: (element) => element.getAttribute('data-image-id') },
      alt: { default: '', parseHTML: (element) => element.getAttribute('data-alt') },
      caption: { default: '', parseHTML: (element) => element.getAttribute('data-caption') },
      width: {
        default: IMAGE_WIDTH_MOST,
        parseHTML: (element) => {
          const given = element.getAttribute('data-width');
          return given !== null && /^[0-9]{1,3}$/.test(given) ? Number(given) : null;
        },
      },
    };
  },
  parseHTML() {
    return [{ tag: 'figure.ekd-image' }];
  },
  renderHTML({ node }) {
    // The identifier and the words, and no address: nothing here is loaded by a browser.
    return [
      'figure',
      {
        class: 'ekd-image',
        'data-image-id': String(node.attrs.id ?? ''),
        'data-alt': String(node.attrs.alt ?? ''),
        'data-caption': String(node.attrs.caption ?? ''),
        'data-width': String(node.attrs.width ?? ''),
      },
    ];
  },
});

// ── What an attribute may hold ──────────────────────────────────────────────

// The bounds are this file's: the Docs give none (reported for the register).
// Those of a table, and of the tables in its cells, are ./table-bounds.ts.
/** The most cells one cell may span, each way. */
export const SPAN_MOST = 100;
export { TABLE_MOST };
/** The widest column a cell may ask for, in CSS pixels. */
export const WIDTH_MOST = 2000;
/** The highest number an ordered list may start at. */
export const START_MOST = 9999;
export const LIST_TYPES: readonly unknown[] = ['1', 'a', 'A', 'i', 'I'];
export const CELL_ALIGNMENTS: readonly unknown[] = ['left', 'center', 'right'];

/** A whole number from `least` to `most`, or `otherwise`. A number written as text is not one. */
const whole = (given: unknown, least: number, most: number, otherwise: number): number =>
  typeof given === 'number' && Number.isInteger(given) && given >= least && given <= most ? given : otherwise;

type Rule = (given: unknown, attributes: Record<string, unknown>) => unknown;

const span: Rule = (given) => whole(given, 1, SPAN_MOST, 1);
const CELL: Record<string, Rule> = {
  colspan: span,
  rowspan: span,
  // Null, or one width for each column the cell spans, 0 for a column without one.
  colwidth: (given, attributes) =>
    Array.isArray(given) &&
    given.length === span(attributes.colspan, attributes) &&
    given.every((width) => whole(width, 0, WIDTH_MOST, -1) === width)
      ? [...given]
      : null,
  align: (given) => (CELL_ALIGNMENTS.includes(given) ? given : null),
  // The sides of the cell that carry a border, in the order top, right, bottom, left ("" for none); null keeps
  // the table's own rules (row v4-table-lines).
  borders: (given) => (typeof given === 'string' && /^t?r?b?l?$/.test(given) ? given : null),
};

/** A cell's attributes as the library gives them, and the sides of it that carry a border: `data-borders`. */
function borderedCell(this: { parent?: (() => Attributes) | null }): Attributes {
  return {
    ...this.parent?.(),
    borders: {
      default: null,
      parseHTML: (element) => CELL.borders!(element.getAttribute('data-borders'), {}),
      renderHTML: ({ borders }) => (typeof borders === 'string' ? { 'data-borders': borders } : {}),
    },
  };
}

/** The tallest a row may be set, in CSS pixels. */
export const HEIGHT_MOST = 2000;

/** A paragraph's or a heading's layout (./text-style.ts), each a name from its list and none otherwise; and its language (./languages.ts). */
const LAYOUT: Record<string, Rule> = {
  // Left is the default, and is stored as none.
  textAlign: (given) => (oneOf(TEXT_ALIGNMENTS, given) === 'left' ? null : oneOf(TEXT_ALIGNMENTS, given)),
  lineSpacing: (given) => oneOf(LINE_SPACINGS, given),
  spaceAfter: (given) => oneOf(SPACES_AFTER, given),
  indent: (given) => oneOf(INDENTS, given),
  firstLine: (given) => oneOf(FIRST_LINES, given),
};

/**
 * Every attribute of the schema, by node or mark, and what it may hold.
 * tests/unit/editor-schema.test.ts fails where the schema has an attribute
 * that is not here, so an upgrade of the library cannot add one unseen.
 */
export const ATTRIBUTE_RULES: Record<string, Record<string, Rule>> = {
  paragraph: { ...LAYOUT, lang: languageTag },
  heading: { level: (given) => whole(given, 1, 3, 1), ...LAYOUT, lang: languageTag },
  tableCaption: { lang: languageTag },
  tableBlock: { frame: storedFrame, lineStyle: storedLineStyle },
  // A row's height in pixels; null is the height its text needs.
  tableRow: { height: (given) => whole(given, 1, HEIGHT_MOST, 0) || null },
  // The marks of ./text-style.ts: each a name from its list, and none otherwise.
  textTone: { tone: (given) => oneOf(TEXT_TONES, given) },
  textFont: { font: (given) => oneOf(FONT_FACES, given) },
  textSize: { size: (given) => oneOf(FONT_SIZES, given) },
  // Yellow is the highlight without a tone, and is stored as none.
  highlight: {
    tone: (given) => (oneOf(HIGHLIGHT_TONES, given) === 'yellow' ? null : oneOf(HIGHLIGHT_TONES, given)),
  },
  orderedList: {
    start: (given) => whole(given, 1, START_MOST, 1),
    type: (given) => (LIST_TYPES.includes(given) ? given : null),
  },
  codeBlock: { language: codeLanguage },
  callout: { type: calloutType },
  tableOfContents: { depth: tocDepth },
  tableCell: CELL,
  tableHeader: CELL,
  link: { href: linkAddress },
  // FR-ED-08: each held to the rule the server keeps (src/lib/images/node.ts), and to its default otherwise.
  image: {
    id: (given) => (typeof given === 'string' && imageAttributeAllowed('id', given) ? given : null),
    alt: (given) => (typeof given === 'string' && imageAttributeAllowed('alt', given) ? given : ''),
    caption: (given) => (typeof given === 'string' && imageAttributeAllowed('caption', given) ? given : ''),
    width: (given) =>
      typeof given === 'number' && imageAttributeAllowed('width', given) ? given : IMAGE_WIDTH_MOST,
  },
  // FR-ED-05: the marker and the entry each hold an identifier of the form the server keeps (src/lib/footnotes/node.ts).
  [MARKER]: { id: (given) => (isFootnoteId(given) ? given : null) },
  [ENTRY]: { id: (given) => (isFootnoteId(given) ? given : null) },
};

const count = (given: unknown): number => (typeof given === 'number' ? given : 1);

/**
 * The widest row of a table, in columns, as the table library counts it
 * (prosemirror-tables, `findWidth`): the columns its own cells span, and those
 * of every cell above that reaches down into it.
 */
function widest(rows: readonly PMNode[]): number {
  let most = 0;
  // The cells that reach into the row at hand: how many rows further, and how wide.
  let reaching: [further: number, columns: number][] = [];
  for (const row of rows) {
    let width = reaching.reduce((sum, [, columns]) => sum + columns, 0);
    const next = reaching.flatMap(([further, columns]) =>
      further > 1 ? [[further - 1, columns] as [number, number]] : [],
    );
    row.forEach((cell) => {
      width += count(cell.attrs.colspan);
      if (count(cell.attrs.rowspan) > 1)
        next.push([count(cell.attrs.rowspan) - 1, count(cell.attrs.colspan)]);
    });
    most = Math.max(most, width);
    reaching = next;
  }
  return most;
}

/** A row with the spans of its cells changed, or the row itself where `change` changes none. */
function respan(row: PMNode, change: (cell: PMNode) => Record<string, number> | null): PMNode {
  let changed = false;
  const cells: PMNode[] = [];
  row.forEach((cell) => {
    const spans = change(cell);
    if (spans) changed = true;
    // Made by the type, so that the widths follow the span (`CELL.colwidth`).
    cells.push(
      spans ? madeOf(cell.type.create({ ...cell.attrs, ...spans }, cell.content, cell.marks), cell) : cell,
    );
  });
  return changed ? madeOf(row.copy(Fragment.from(cells)), row) : row;
}

/**
 * The rows of a table with its GRID inside the bound, and not its cells alone
 * (the second review of pull request 20). A hundred rows of a hundred cells
 * that each span a hundred columns and a hundred rows pass every rule of a
 * cell, and are a grid of ten thousand columns in which every square is
 * claimed ten thousand times: the table library records each claim, and the
 * tab that opens the document stops answering.
 *
 * So, as an attribute outside its rule becomes the default: a cell that
 * reaches below the last row spans one row; and where a row, with the cells
 * that reach down into it, is then still wider than `TABLE_MOST` columns,
 * every cell of the table spans one row and one column. What is left is at
 * most `TABLE_MOST` each way, which is laid out and answers.
 */
export function closeGrid(table: Fragment): Fragment {
  const rows: PMNode[] = [];
  table.forEach((row, _, at) =>
    rows.push(
      respan(row, (cell) => (count(cell.attrs.rowspan) > table.childCount - at ? { rowspan: 1 } : null)),
    ),
  );
  if (widest(rows) <= TABLE_MOST) return Fragment.from(rows);
  return Fragment.from(
    rows.map((row) =>
      respan(row, (cell) =>
        count(cell.attrs.colspan) > 1 || count(cell.attrs.rowspan) > 1 ? { colspan: 1, rowspan: 1 } : null,
      ),
    ),
  );
}

/** The schemas that have left something out of what they were asked to make, since last asked (`holdBinding`). */
const MENDED = new WeakSet<Schema>();

/**
 * Has the schema apply the rules wherever it makes a node or a mark: from a
 * change of another client, from a paste, from a command, from JSON. The
 * library has no place to say this, so the functions through which it makes
 * them are wrapped. The test of this file's rules fails if an upgrade moves one.
 *
 * - The attributes: the one function through which each type computes them
 *   (`NodeType.computeAttrs`, which prosemirror-model 1.25.12 does not
 *   declare, and `MarkType.create`).
 * - The grid of a table, and the tables in its cells: the three functions
 *   that make a node of the type (`closeGrid`; `closeNested` of
 *   ./table-bounds.ts).
 * - What another client sent (`Schema.node`, `Schema.text`, `Schema.mark`,
 *   which are how the collaboration binding makes everything): a node whose
 *   content does not fit is made WITHOUT the children that do not fit, and
 *   with what it must have, and is not refused. The binding deletes from the
 *   shared document whatever the schema refuses to make, so a refusal here
 *   deleted the whole node for everyone, for one thing in it that should not
 *   be there: a member's table, for a paragraph another client put under it
 *   (the second review of pull request 20). A node or a mark of no type, and
 *   text that is not text, are nothing.
 */
export function closeSchema(schema: Schema): Schema {
  const table = schema.nodes.table;
  if (table) {
    for (const make of ['create', 'createChecked', 'createAndFill'] as const) {
      const inner = table[make].bind(table) as NodeType['create'];
      table[make] = ((attrs, content, marks) => {
        const grid = closeGrid(Fragment.from(content));
        // R32: the tables in its cells, inside the bounds they share with it.
        // What that leaves out is taken out of the shared document, as below.
        const rows = closeNested(grid);
        if (rows !== grid) MENDED.add(schema);
        return inner(attrs, rows, marks);
      }) as NodeType['create'];
    }
  }
  const text = schema.text.bind(schema);
  schema.node = ((type, attrs, content, marks) => {
    const made = typeof type === 'string' ? schema.nodes[type] : type;
    const given = Fragment.from(content);
    if (made?.validContent(given)) return made.create(attrs, given, marks);
    MENDED.add(schema);
    if (!made) return null;
    // The children the content of the type takes, in their order; a mark it does not take is left off.
    //
    // IN THEIR ORDER, so that of 101 rows it is the last that goes, and of two
    // tables in a block the second, whoever put which there: a row put at the
    // top of a full table costs the row at the bottom. Leaving out the newest
    // instead was looked at (the third review, 12 October 2026) and cannot be
    // done: a shared document holds no time. A struct has the number of its
    // client and that client's own count, which orders the changes of one
    // client and says nothing between two; and both are chosen by whoever
    // sends the struct, a client of a new number counting from 0, or from any
    // number at all. Every browser would agree on such an order, and a member
    // who wished could make any row "the oldest". The order of the document
    // is the one thing every browser holds alike that says where a thing is.
    const kept: PMNode[] = [];
    let match = made.contentMatch;
    given.forEach((child) => {
      const next = match.matchType(child.type);
      if (!next) return;
      kept.push(child.mark(made.allowedMarks(child.marks)));
      match = next;
    });
    return made.createAndFill(attrs, kept, marks);
  }) as Schema['node'];
  schema.mark = ((type, attrs) => {
    const made = typeof type === 'string' ? schema.marks[type] : type;
    if (made) return made.create(attrs);
    MENDED.add(schema);
    return null;
  }) as Schema['mark'];
  schema.text = ((words, marks) => {
    const known = marks?.filter(Boolean);
    if (typeof words !== 'string' || known?.length !== marks?.length) MENDED.add(schema);
    return typeof words === 'string' ? text(words, known) : null;
  }) as Schema['text'];

  const closed = (name: string, spec: Record<string, { default?: unknown }>, made: Record<string, unknown>) =>
    Object.fromEntries(
      Object.keys(spec).map((key) => {
        const rule = ATTRIBUTE_RULES[name]?.[key];
        // An attribute without a rule holds its default and nothing else.
        return [key, rule ? rule(made[key], made) : (spec[key]!.default ?? null)];
      }),
    );
  for (const type of Object.values(schema.nodes)) {
    const spec = type.spec.attrs;
    if (!spec || Object.keys(spec).length === 0) continue;
    const inner = type as unknown as { computeAttrs(given: unknown): Record<string, unknown> };
    const compute = inner.computeAttrs.bind(type);
    inner.computeAttrs = (given) => (given ? closed(type.name, spec, compute(given)) : compute(given));
  }
  for (const type of Object.values(schema.marks)) {
    const spec = type.spec.attrs;
    if (!spec || Object.keys(spec).length === 0) continue;
    const create = type.create.bind(type);
    type.create = (given = null) => (given ? create(closed(type.name, spec, create(given).attrs)) : create());
  }
  return schema;
}

/**
 * FR-ED-18: whether a transaction may be applied. One that changes the
 * document is applied only while the document can be edited, whichever control
 * or command made it: a dialog or a menu that was open when the connection was
 * lost changes nothing. A change that arrives from the collaboration binding
 * is another client's, or the undoing of one's own, and always passes.
 */
export function mayApply(transaction: Transaction, editable: boolean): boolean {
  const binding = transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined;
  return !transaction.docChanged || editable || binding?.isChangeOrigin === true;
}

// The origin of a mending of the shared document. Not one the undo manager
// tracks: what is mended is no one's change to undo.
const MEND = 'mend';

/**
 * Where, among what stands directly in the shared document, there is something
 * the document cannot hold: text, a node of no type, a row or a cell without
 * its table. Chosen as `closeSchema` chooses among the children of a node: in
 * their order, each that the content does not take after those before it.
 */
function strays(shared: Y.XmlFragment, schema: Schema): number[] {
  const found: number[] = [];
  let match = schema.topNodeType.contentMatch;
  shared.toArray().forEach((child, at) => {
    // Text and a hook have no name.
    const name = (child as { nodeName?: unknown }).nodeName;
    const next = typeof name === 'string' && schema.nodes[name] ? match.matchType(schema.nodes[name]) : null;
    if (next) match = next;
    else found.push(at);
  });
  return found;
}

/**
 * An element of the shared document, told from text by what it carries and
 * not by its class: were a second copy of Yjs ever loaded, `instanceof` would
 * take every element for text, and `leftOut` would then take out every child
 * of a parent that holds no text.
 */
const isElement = (child: unknown): child is Y.XmlElement =>
  typeof (child as { nodeName?: unknown }).nodeName === 'string';

/**
 * What stands in the shared document and not in the text the binding has just
 * built of it: the children the schema left out (`closeSchema`), each with the
 * element it stands in and its place there, in the order of the document.
 *
 * WHY THEY ARE FOUND HERE, AND NOT BY THE LIBRARY'S COMPARISON (the owner's
 * decision of 13 October 2026; measured for the re-review of pull request 35).
 * The comparison lines the children of an element up from both ends, and what
 * is between the first and the last that differ it deletes and puts in again.
 * So where children that go stood between children that stay, those that stay
 * were written again by every browser that mended: of ten paragraphs of a
 * quotation with a row between each two, mended by two browsers at once, four
 * were there twice and four were gone, and what a third writer was typing in
 * one of them was lost. Taken out one by one, each as the element it is, two
 * browsers delete the same and nothing that stays is touched; and what is
 * left lines up one to one for the comparison, which then has only to add.
 *
 * An element STAYS where the node the binding made of it (`mapping`) is in the
 * node made of the element it stands in; or a node that a rule made again of
 * that one is (`firstOf` of ./table-bounds.ts: a row whose cells span less, a
 * cell out of which a table was left). What is in an element that goes is not
 * looked at. Text stays wherever the node holds text: what is wrong in it is
 * the comparison's to write, in place.
 */
function leftOut(
  shared: Y.XmlFragment,
  mapping: Map<unknown, unknown>,
): [parent: Y.XmlFragment, at: number][] {
  const going: [Y.XmlFragment, number][] = [];
  const visit = (parent: Y.XmlElement, node: PMNode): void => {
    const stay = new Map<unknown, PMNode>();
    node.forEach((child) => stay.set(firstOf(child), child));
    parent.toArray().forEach((child, at) => {
      if (!isElement(child)) {
        if (!node.inlineContent) going.push([parent, at]);
      } else if (stay.has(mapping.get(child))) visit(child, stay.get(mapping.get(child))!);
      else going.push([parent, at]);
    });
  };
  // What stands directly in the document is asked of no node; and what cannot
  // stand there is gone before the text is built (`strays`).
  for (const child of shared.toArray()) {
    const made = mapping.get(child);
    if (isElement(child) && made) visit(child, made as PMNode);
  }
  return going;
}

/** Deletes children from the shared document they stand in. They are given in the order of the document. */
function takeOut(blocks: readonly (readonly [parent: Y.XmlFragment, at: number, ...unknown[]])[]): void {
  blocks[0]?.[0].doc!.transact(() => {
    // From the last, so that no place moves before it is used; and those
    // that stand side by side in one deletion, since each deletion counts
    // its way to its place.
    let end = blocks.length;
    for (let at = blocks.length - 1; at >= 0; at -= 1) {
      const [parent, place] = blocks[at]!;
      const before = blocks[at - 1];
      if (before && before[0] === parent && before[1] === place - 1) continue;
      parent.delete(place, end - at);
      end = at;
    }
  }, MEND);
}

/**
 * Holds the collaboration binding to two things, at the three functions
 * through which the shared document and the text of the editor meet
 * (`ProsemirrorBinding` of @tiptap/y-tiptap 3.0.9: `_forceRerender` at the
 * start, `_observeFunction` at each change of the shared document,
 * `_prosemirrorChanged` at each change of the text).
 *
 * A DOCUMENT THAT CANNOT BE BUILT DOES NOT TAKE THE PAGE DOWN. The binding
 * builds the whole text from the shared document by recursion, and the editor
 * lays it out, so a document can be one that a browser cannot build: quotes
 * nested ten thousand deep are enough (the second review of pull request 20).
 * The fault is caught here, `unshown` is told once, and from then on the
 * binding does nothing: above all it writes nothing back, since the text it
 * holds is no longer the document's.
 *
 * WHAT THE SCHEMA LEFT OUT IS TAKEN OUT OF THE SHARED DOCUMENT, and nothing
 * else is (`closeSchema`; `strays` for what stands directly in the document,
 * which the schema is not asked about). The binding counts places in the text by the shared
 * document, so the two must hold the same. What was not made is deleted, each
 * as the element it is (`leftOut`), and then the library's own comparison
 * writes what the making added: the paragraph of a cell left with nothing, an
 * attribute that had no value. One change, which is not this member's, and is
 * in no history of undo.
 *
 * ONLY A BROWSER THAT CAN EDIT THE DOCUMENT WRITES TO IT (the review of pull
 * request 34). A mending is a change to the shared document, and one made
 * where the document cannot be edited is sent to a server that takes nothing
 * from that connection: it reaches no one, and the page says "Syncing" for
 * good. So where the text cannot be edited nothing is mended. The text is
 * still made without what the schema leaves out, which no one types into
 * there. And what was not mended is mended when the text can be edited again,
 * the connection having come back or the read-only state ended: the function
 * this returns is called at each change of the view, and then makes the text
 * again from the shared document and mends it, once, before this member types
 * anything into it.
 *
 * NO MENDING THAT WOULD PASS 5 MB IS WRITTEN (register D180, the browser's
 * half): `unrepairable` is told, once, and the tab is read-only, with nothing
 * written, rather than sending what the server would refuse. Nor one the
 * server would refuse for the shape of the document (`shapeOf`): where the
 * filled text is past a limit of the document, it opens to deletions alone
 * instead, and the mending is written once deletions bring it back under.
 *
 * A READER'S BROWSER DOES NOT COME HERE (`followShared`; register D185, D190).
 * A browser that holds no role that edits is built without this binding,
 * which writes to the shared document in more places than the mending: it
 * makes the text of a copy of the document, and shows that.
 */
// `MAX_STATE_BYTES` of src/lib/collab/state.ts, a module of the server:
// tests/unit/editor-schema.test.ts holds the two together.
export const DOCUMENT_BYTES_MOST = 5 * 1024 * 1024;
export function holdBinding(
  view: EditorView,
  unshown: () => void,
  unrepairable: () => void = () => {},
): () => void {
  const { binding } = ySyncPluginKey.getState(view.state) as { binding: ProsemirrorBinding };
  const { schema } = view.state;
  // What stands in for a view in the tests has no such property, and can edit.
  const writes = () => (view as { editable?: boolean }).editable !== false;
  /** Takes what stands directly in the shared document where it cannot. True where there was any. */
  const unstray = () => {
    const stray = strays(binding.type, schema);
    if (stray.length > 0 && writes()) {
      binding.doc.transact(() => {
        for (const at of stray.reverse()) binding.type.delete(at, 1);
      }, MEND);
    }
    return stray.length > 0;
  };
  /**
   * Takes out of the shared document what the building left out, and then
   * puts in what it added: on `doc`, the shared document or a copy of it whose
   * elements are found by the items they are.
   */
  const repair = (doc: Y.Doc, going: readonly [parent: Y.XmlFragment, at: number][]) => {
    const type = doc === binding.doc ? binding.type : doc.getXmlFragment(FRAGMENT_NAME);
    const same = (parent: Y.XmlFragment) =>
      doc === binding.doc
        ? parent
        : parent._item
          ? (((Y.getItem(doc.store, parent._item.id) as Y.Item).content as Y.ContentType)
              .type as Y.XmlFragment)
          : type;
    // A mapping of its own: the binding's says each node is the one it made,
    // which is what the comparison must not take on trust here.
    const fresh = { mapping: new Map(), isOMark: new Map() };
    doc.transact(() => {
      takeOut(going.map(([parent, at]) => [same(parent), at] as const));
      updateYFragment(doc, type, view.state.doc, fresh);
    }, MEND);
  };
  /**
   * One change, and only where it leaves the document inside 5 MB (D180): a
   * repair can be far larger than what made it needed (D170), and a server
   * that refused it would hold this tab, which changed nothing. It is made on
   * a copy first and measured as the server measures a document: where it
   * would pass, nothing is written, and the tab is read-only (`unrepairable`).
   */
  //
  // NOR ONE THAT THE SERVER WOULD REFUSE FOR THE SHAPE OF A DOCUMENT (the
  // review of pull request 42). Emptying an element is never refused (D180),
  // so a client can empty a quote or a table's block in a document at a limit;
  // the filling that every browser then writes would pass the limit, be
  // refused, and hold every tab on opening, with no one left to delete. The
  // copy is asked as the server asks (`shapeOf`). Where it would be refused,
  // nothing is written and the tab is not held: the text, filled, is past the
  // limit, so it opens to deletions alone with the statement of the limit
  // (`overLimits`, `limitRefusal` of ./block-limits.ts). Each change of the
  // writer's is then written as a mending of the whole text, asked again
  // (`shaped`): nothing until the deletions bring it back under, and then the
  // deletions and the filling together. Where the text is past no limit, the
  // refusal is of a rule this browser cannot answer, and the tab is read-only
  // as for 5 MB.
  const mend = () => {
    const going = leftOut(binding.type, binding.mapping);
    const copy = new Y.Doc();
    try {
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(binding.doc));
      repair(copy, going);
      const fits = Y.encodeStateAsUpdate(copy).byteLength <= DOCUMENT_BYTES_MOST;
      const refused =
        fits && shapeOf(binding.doc, Y.encodeStateAsUpdate(copy, Y.encodeStateVector(binding.doc))) !== null;
      shaped = refused && overLimits(view.state.doc).length > 0;
      if (shaped) return;
      if (!fits || refused) {
        unrepaired = true;
        unrepairable();
        return;
      }
    } finally {
      copy.destroy();
    }
    repair(binding.doc, going);
  };
  // Whether the last mending was not written because the server would refuse it, the text being past a limit.
  let shaped = false;
  let failed = false;
  // Whether a mending was left unwritten because the text could not be edited.
  let owed = false;
  // Whether a mending was not written because it would take the document past
  // 5 MB (D180). Held for as long as the tab is open: the tab is read-only,
  // and reloading it tries again.
  let unrepaired = false;
  const held =
    <Given extends unknown[]>(run: (...given: Given) => void, builds: boolean) =>
    (...given: Given) => {
      if (failed) return;
      try {
        if (builds) {
          // Before the text is built, and not after as below: the library
          // makes the document itself without asking the schema, so what
          // stands directly in it where it cannot is not left out. A row is
          // put into a table that the shared document does not hold, and the
          // next thing this member types writes that table over the row, as
          // this member's change; and text is a fault of the building, which
          // closed the document in every tab.
          //
          // WHERE THIS TAB CANNOT WRITE what stands there stays, and the text
          // is NOT built from it, for any stray: the library would build an
          // element there and could delete it from the shared document, a
          // write from a tab that may not write (the review of pull request 74).
          // Where the connection was lost, the tab keeps the text it has, and
          // builds once it can write (the function returned below), or at the
          // next change once another browser has taken it out. Where a repair
          // past 5 MB made it read-only for good, it would show a text that no
          // longer changes and say nothing: it is a document this browser
          // cannot show without a repair it may not write, which is not shown
          // (FR-ED-16; the second review of pull request 74).
          if (unstray() && !writes()) {
            if (unrepaired) {
              failed = true;
              unshown();
              return;
            }
            owed = true;
            return;
          }
          // What the making above left out is not what the building leaves out.
          MENDED.delete(schema);
        }
        run(...given);
        if (builds && MENDED.delete(schema)) {
          if (writes() && !unrepaired) mend();
          else owed = true;
        }
      } catch {
        failed = true;
        unshown();
      }
    };
  binding._forceRerender = held(binding._forceRerender.bind(binding), true);
  binding._observeFunction = held(binding._observeFunction as (...given: unknown[]) => void, true);
  const changed = held(binding._prosemirrorChanged.bind(binding), false);
  // Where the repair was not written, nothing of the text is: it holds what
  // the shared document does not. Where the server would have refused it,
  // the text, deletions alone, is written with it once the server would not.
  const remend = held(mend, false);
  binding._prosemirrorChanged = (...given) => {
    // Where the text cannot be edited, nothing is written back: the plugin of
    // the binding calls this at each change of the view, and what it writes
    // here skips the checks of `mend` (5 MB, the shape of the document). The
    // text is made again from the shared document, and mended with them, when
    // it can be edited (the function returned below).
    if (!writes()) {
      owed = true;
      return undefined;
    }
    return unrepaired ? undefined : shaped ? remend() : changed(...given);
  };
  return () => {
    if (!owed || !writes() || failed || unrepaired) return;
    owed = false;
    // The whole text again, from the shared document: what was left out of
    // it is left out again, and this time it is mended. Once the change of
    // the view that this is called in is done, and not inside it.
    setTimeout(() => binding._forceRerender(), 0);
  };
}

/**
 * The text of what the schema can show of a shared document, for a browser
 * that cannot edit it (register D185, D190; docs/plan/reader-view.md). It is
 * made of a COPY of the document: the library deletes from the document it is
 * given whatever fails to build, and a reader's browser writes nothing to the
 * shared one. What stands directly in the copy where it cannot (`strays`) is
 * taken out of the copy first, as an editor's browser takes it out of the
 * shared document, and then the text is made by the library's own function
 * over the closed schema (`closeSchema`). So a reader is shown what an editor
 * will show once it has mended. A document left with nothing is the schema's
 * empty one. A fault of the making (quotes nested ten thousand deep) is thrown.
 */
export function shownOf(shared: Y.Doc, schema: Schema): PMNode {
  const copy = shownCopy(shared, schema);
  try {
    return copy.show();
  } finally {
    copy.stop();
  }
}

// The origin of what is applied to the copy from the shared document: anything else written to it is this browser's own.
const FED = 'fed';

/**
 * The copy that `shownOf` makes the text of, kept between texts so that it is
 * made once and then fed each update of the shared document (a copy of a 5 MB
 * document costs a tenth of a second, which a writer who types makes many
 * times a second). It is kept only while it is the shared document: where
 * taking out what stands where it cannot, or the library's own making, wrote
 * anything to it (a deletion that the shared document does not hold), it is
 * put away, and the next text is made of a new copy, so that it never drifts.
 * `held` is the copy, for the tests. `stop` puts it away.
 */
export function shownCopy(shared: Y.Doc, schema: Schema) {
  let copy: Y.Doc | undefined;
  const feed = (update: Uint8Array) => {
    if (copy) Y.applyUpdate(copy, update, FED);
  };
  const drop = () => {
    shared.off('update', feed);
    copy?.destroy();
    copy = undefined;
  };
  return {
    held: () => copy,
    stop: drop,
    show(): PMNode {
      if (!copy) {
        copy = new Y.Doc();
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(shared), FED);
        shared.on('update', feed);
      }
      const made = copy;
      let written = false;
      const note = (_update: Uint8Array, origin: unknown) => {
        if (origin !== FED) written = true;
      };
      made.on('update', note);
      try {
        const fragment = made.getXmlFragment(FRAGMENT_NAME);
        for (const at of strays(fragment, schema).reverse()) fragment.delete(at, 1);
        const root = yXmlFragmentToProseMirrorRootNode(fragment, schema);
        const whole = root.type.createAndFill(null, root.content);
        if (!whole) throw new Error('editor: the document cannot be made whole');
        return whole;
      } catch (fault) {
        written = true;
        throw fault;
      } finally {
        made.off('update', note);
        if (written) drop();
      }
    },
  };
}

/**
 * What a change of the text that the shared document made is marked with: the
 * meta of the binding, which the filters of `Closed` read as what arrives and
 * not as the writer's own change, and no history of undo.
 */
export const arrives = (tr: Transaction) =>
  tr.setMeta('addToHistory', false).setMeta(ySyncPluginKey, { isChangeOrigin: true });

/**
 * The change that makes the text of `view` equal `next`: one replace from the first difference to the last, or
 * the whole text where that cannot be made. What `followShared` does at each showing.
 */
export function showText(view: EditorView, next: PMNode) {
  const start = view.state.doc.content.findDiffStart(next.content);
  if (start === null) return;
  try {
    let { a, b } = view.state.doc.content.findDiffEnd(next.content)!;
    const overlap = start - Math.min(a, b);
    if (overlap > 0) {
      a += overlap;
      b += overlap;
    }
    view.dispatch(arrives(view.state.tr.replace(start, a, next.slice(start, b))));
  } catch {
    // Not made by the smallest change: the whole text is, below.
  }
  if (!view.state.doc.eq(next)) {
    view.dispatch(arrives(view.state.tr.replaceWith(0, view.state.doc.content.size, next.content)));
  }
}

/**
 * Shows the text of the shared document in `view`, now and after each change
 * of the document, whoever made it: the way a reader's browser follows an
 * editor, and follows the repair when one is written. Nothing is written to
 * the shared document, which is only read. Returns the function that stops it.
 *
 * The change to the view is the smallest that makes the text equal, so that a
 * selection in a part that did not change stays where it is. It carries the
 * meta of the binding (`arrives`). A text that cannot be made is told to
 * `unshown`, once, and nothing more is shown.
 *
 * AT MOST ONE TEXT IN `max(100 ms, 4 times what the last cost)`, the first at
 * once and the last after the rest (a reviewer measured a tenth of a second
 * for a document of 5 MB, and separate messages of the socket are not one
 * moment): a writer who types eight times a second does not take the page of a
 * reader.
 */
export function followShared(view: EditorView, document: Y.Doc, unshown: () => void): () => void {
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = Number.NEGATIVE_INFINITY;
  let cost = 0;
  const copy = shownCopy(document, view.state.schema);
  const run = () => {
    let next: PMNode;
    try {
      next = copy.show();
    } catch {
      over = true;
      copy.stop();
      unshown();
      return;
    }
    showText(view, next);
  };
  const show = () => {
    timer = undefined;
    if (over) return;
    last = Date.now();
    const began = performance.now();
    run();
    cost = performance.now() - began;
  };
  const changed = () => {
    if (timer !== undefined || over) return;
    timer = setTimeout(show, Math.max(0, last + Math.max(100, 4 * cost) - Date.now()));
  };
  document.on('update', changed);
  show();
  return () => {
    over = true;
    clearTimeout(timer);
    document.off('update', changed);
    copy.stop();
  };
}

/** The editor of a reader: the text follows the shared document and is never written to it (`followShared`). */
// What stops the following of each editor. Not the extension's storage, which an extension shares
// between the editors made of it (a second editor made of the same extensions would take the first's).
const FOLLOWING = new WeakMap<object, () => void>();
const ReaderView = Extension.create<{ document: Y.Doc; unshown: () => void }>({
  name: 'readerView',
  addOptions() {
    // Given by `extensions`.
    return { document: undefined as unknown as Y.Doc, unshown: () => {} };
  },
  onCreate() {
    FOLLOWING.get(this.editor)?.();
    FOLLOWING.set(this.editor, followShared(this.editor.view, this.options.document, this.options.unshown));
  },
  onDestroy() {
    FOLLOWING.get(this.editor)?.();
    FOLLOWING.delete(this.editor);
  },
});

/**
 * Tab and Shift+Tab into a cell that holds a table (R32). The library selects
 * all that the cell it moves to holds, so that the next letter replaces it,
 * as in a sheet. Where that is a table, the selection ran from its first cell
 * to its caption and the text after it, and one letter left a table of one
 * cell (the review of pull request 28). There the selection becomes a cursor,
 * and nothing is selected for a letter to replace.
 *
 * The cursor goes to the start of the first text that is the cell's own, and
 * not to the first text in the cell, which is in the table it holds: Tab then
 * moves on through the table the writer is moving through, and is not taken
 * into the inner one, where Tab in the last cell adds a row. A cell that
 * holds a table and no text of its own has no such place, and there the
 * cursor goes to the first text in the cell.
 */
function settleInCell(editor: Editor): void {
  const { selection, tr } = editor.state;
  if (selection.empty || !(selection instanceof TextSelection)) return;
  const { $from } = selection;
  const cell = (node: PMNode) => /^(header_)?cell$/.test(String(node.type.spec.tableRole));
  let depth = $from.sharedDepth(selection.to);
  while (depth > 0 && !cell($from.node(depth))) depth -= 1;
  if (depth === 0 || tablesIn($from.node(depth)).levels === 0) return;
  const start = $from.start(depth);
  let own = -1;
  $from.node(depth).forEach((child, offset) => {
    if (own < 0 && child.isTextblock) own = start + offset + 1;
  });
  editor.view.dispatch(
    tr
      .setSelection(own < 0 ? Selection.near(tr.doc.resolve(start), 1) : TextSelection.create(tr.doc, own))
      .scrollIntoView(),
  );
}

/**
 * An arrow key out of a table that begins or ends a cell (R32; the re-review
 * of pull request 28, WCAG 2.1.1). True where the key was taken.
 *
 * A cell that holds a table and nothing after it has no text of its own to
 * put the cursor in, and the arrow keys step from a table to the nearest
 * text, which is in the next cell: so no key reached the place beside the
 * table, and nothing could be written there. Such a cell is made by another
 * client or a stored document; a table from the palette or a paste is
 * followed by a paragraph. Nothing is added for it, since every browser would
 * add its own. The key puts the library's own cursor between blocks there
 * instead, which is a selection and no content: the first letter typed at it
 * makes the paragraph, as this writer's change.
 *
 * Approved by the owner on 13 October 2026 (new behaviour of four keys; reported with the pull
 * request). As at the top of a document, where the arrow up from a table that
 * begins it gives the same cursor before the table:
 *
 * - Down in the caption of a table in a cell, and Right at the end of that
 *   caption, where no text follows the table in the cell: the cursor after
 *   the table, in the cell.
 * - Up in the first line of a cell of the first row of a table in a cell, and
 *   Left at the start of its first cell, where no text is before the table in
 *   the cell: the cursor before the table, in the cell.
 *
 * "No text" is the library's own rule for where its cursor may stand
 * (`GapCursor.valid`): at the edge of the cell, or against another table, and
 * never against a paragraph, where the keys stay the table library's and go
 * to that paragraph. Asked before the table library's own arrows, which would
 * take the key.
 */
function besideTable(editor: Editor, direction: 'up' | 'down' | 'left' | 'right'): boolean {
  const { selection, tr } = editor.state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const { $head } = selection;
  const role = (node: PMNode | null | undefined) => String(node?.type.spec.tableRole);
  const forward = direction === 'down' || direction === 'right';
  // The innermost block of a table round the cursor that stands in a cell.
  let depth = $head.depth - 1;
  while (
    depth > 1 &&
    !(role($head.node(depth).firstChild) === 'table' && /cell$/.test(role($head.node(depth - 1))))
  )
    depth -= 1;
  if (depth <= 1) return false;
  if (forward) {
    // In the caption, which is the last line of the block.
    if ($head.depth !== depth + 1 || role($head.parent) === 'table') return false;
  } else {
    // In the first row of the table, at the first text of a cell; for Left, of the first cell.
    for (let inner = depth; inner < $head.depth; inner += 1) {
      const row = inner === depth + 2;
      if ($head.index(inner) > 0 && !(row && direction === 'up')) return false;
    }
    if (role($head.node(depth + 1)) !== 'table') return false;
  }
  if (!editor.view.endOfTextblock(direction)) return false;
  const $beside = tr.doc.resolve(forward ? $head.after(depth) : $head.before(depth));
  if (!(GapCursor as unknown as { valid($pos: typeof $beside): boolean }).valid($beside)) return false;
  editor.view.dispatch(tr.setSelection(new GapCursor($beside)).scrollIntoView());
  return true;
}

const Closed = Extension.create<{ noRoom: (words: string | null) => void }>({
  name: 'closed',
  addOptions() {
    return { noRoom: () => {} };
  },
  onBeforeCreate() {
    closeSchema(this.editor.schema);
  },
  addProseMirrorPlugins() {
    // Whether the words of a refusal stand. `noRoom` is given the words at
    // each refusal, so that a second one is heard as the first was, and null
    // when the document next changes, whoever changes it: the refusal was of
    // one change to the document as it then was (the re-review of pull request
    // 28: the words outlived their cause, through another client's change and
    // the writer's own undo, which arrives as the binding's).
    let said = false;
    return [
      new Plugin({
        filterTransaction: (transaction, state) => {
          if (!mayApply(transaction, this.editor.isEditable)) return false;
          const refusal = limitRefusal(transaction, state.doc);
          const held = refusal === null;
          // NFR-IC-19 (WCAG 3.3.1, 4.1.3): a change that is not made is said
          // to be so. Of this writer's own asking only: not what the binding
          // brings, and not what a plugin appends, which is the table
          // library's repair, tried again at every key and asked for by no one.
          const asked =
            transaction.docChanged &&
            !transaction.getMeta(ySyncPluginKey) &&
            transaction.getMeta('appendedTransaction') === undefined;
          if (!held && asked) {
            said = true;
            this.options.noRoom(refusal);
          } else if (held && transaction.docChanged && said) {
            said = false;
            this.options.noRoom(null);
          }
          return held;
        },
        // R32: a table that a paste or a drop of this writer's leaves at the
        // end of a cell is followed by an empty paragraph, as one from the
        // palette is (./slash-palette.tsx), and in the same step of undo. So
        // is a table that already ended its cell, where the paste changed
        // anything inside that table (`tablesEndingCells` says why). Never
        // for a cell as another client or a stored document made it, in whose
        // table this writer pasted nothing: that would be an addition every
        // browser writes for itself.
        appendTransaction: (transactions, before, state) => {
          const pasted = transactions.some(
            (each) => each.docChanged && (each.getMeta('paste') || each.getMeta('uiEvent') === 'drop'),
          );
          const ends = pasted ? tablesEndingCells(before.doc, state.doc) : [];
          if (ends.length === 0) return null;
          const { tr } = state;
          // From the last, so that no place moves before it is used.
          for (const at of ends.reverse()) tr.insert(at, state.schema.nodes.paragraph!.create());
          return tr;
        },
      }),
    ];
  },
});

/**
 * What tells a writer of the slash palette (FR-ED-10): the owner's sentence
 * of 12 October 2026, word for word, in the description of the text
 * (./editor.tsx). A screen reader reads the description after the role of the
 * region, so it begins with the instruction itself; the prompt below is
 * another sentence (R31).
 */
export const SLASH_HINT = 'Type / for a list of blocks.';

/**
 * The prompt of an empty document, for a sighted writer: the owner's decision
 * R31 of 12 October 2026, word for word.
 */
const EMPTY_PROMPT = 'Write here, or type / for a list of blocks.';

/**
 * The prompt of an empty document: one whose only block is an empty
 * paragraph, while it can be edited. It is drawn by the design package's rule
 * for `data-placeholder` and by nothing of the application's.
 *
 * It is a decoration, so it is no content: not in the document, not sent to
 * another client, not copied. It is an element of its own, hidden from a
 * screen reader, and not the attribute on the paragraph: the description of
 * the text gives the instruction already, and a screen reader would read it
 * twice, the second time as the first line of the document (NFR-IC-19).
 * From 0.29.0 the package's rule gives the text it generates an empty
 * alternative text, which takes it out of what is read, but only where the
 * browser parses one (`content: … / ""`). Elsewhere generated text cannot be
 * hidden, so the element and its `aria-hidden` stay.
 */
const EmptyPrompt = Extension.create({
  name: 'emptyPrompt',
  addProseMirrorPlugins() {
    const { editor } = this;
    const prompt = (view: EditorView) => {
      const element = view.dom.ownerDocument.createElement('span');
      element.setAttribute('aria-hidden', 'true');
      element.setAttribute('data-placeholder', EMPTY_PROMPT);
      return element;
    };
    return [
      new Plugin({
        props: {
          decorations({ doc }) {
            const only = doc.firstChild;
            const empty = doc.childCount === 1 && only?.type.name === 'paragraph' && !only.content.size;
            return empty && editor.isEditable
              ? DecorationSet.create(doc, [Decoration.widget(1, prompt, { key: 'empty-prompt' })])
              : null;
          },
        },
      }),
    ];
  },
});

// ── The whole schema ────────────────────────────────────────────────────────

// The code block extension asks for a lowlight instance; its plugin, the one
// that would use it, is left out below.
const lowlight = createLowlight(common);

/**
 * The extensions of the editor, bound to the document of one connection.
 * `unshown` is told, once, that the document cannot be built here (`holdBinding`).
 * `noRoom` is given the words each time a change of the writer's is refused for the bounds of a
 * table or a limit of the document, and null when the next one is not (`Closed`).
 * `unrepairable` is told, once, that a mending was not written because it would pass 5 MB.
 * `reads` is true for a browser that cannot edit the document: it has no binding to the shared
 * document, and shows what the schema can show of it, writing nothing (`followShared`).
 * `awareness` is where the cursors of the others are read from (FR-ED-17; ./cursors.ts); with
 * none, or for a browser that reads, none is drawn.
 */
export function extensions(
  document: Y.Doc,
  unshown: () => void = () => {},
  noRoom: (words: string | null) => void = () => {},
  unrepairable: () => void = () => {},
  reads = false,
  awareness: Awareness | null = null,
  images: {
    documentId: string;
    unreferencedDays: number;
    report: (words: string | null) => void;
    announce: (words: string) => void;
  } | null = null,
) {
  return [
    StarterKit.configure({
      // Replaced by the headings of ./heading-levels.ts, which draw one level lower.
      heading: false,
      // The document that takes the list of footnotes after its blocks, and the paragraph kept at its end
      // that goes before that list, are ./footnotes.ts's.
      document: false,
      trailingNode: false,
      // The lowlight block below replaces it.
      codeBlock: false,
      // FR-ED-16: undo and redo are the collaboration extension's, over Yjs.
      undoRedo: false,
      // Replaced by the link below.
      link: false,
    }),
    HeadingLevels,
    // Where the kit's own stood, which is before the table's repair in the order of the plugins.
    TrailingParagraph,
    Link.extend({
      // The address and nothing else. The library's mark also stores `target`,
      // `rel`, `class` and `title`, each of which another client could set to
      // anything; here they are the same for every link, from the options.
      addAttributes() {
        return { href: { default: null, parseHTML: (element) => element.getAttribute('href') } };
      },
    }).configure({
      // FR-ED-02 asks for the mark. Turning typed or pasted text into a link,
      // and following one from the text being edited, are asked for nowhere.
      autolink: false,
      linkOnPaste: false,
      openOnClick: false,
      // Where a link is read from HTML and where it is rendered: an address
      // that is not allowed is no link in the first, and an empty `href` in
      // the second, which is how one that arrived over Yjs is drawn.
      isAllowedUri: (address) => linkAddress(address) !== null,
      // A document reaches other people: a page it links to is told nothing
      // of this one, and is given no handle on its window.
      HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
    }),
    // The highlight with its tone, the layout of a paragraph or heading, the text's tone, face and size
    // (./text-style.ts); and the language of a block (./languages.ts). The schema alone: no control sets them.
    ...TEXT_STYLE_EXTENSIONS,
    Languages,
    // The commands of the layout menus of the formatting toolbar: alignment, spacing, indent, font and size.
    TextLayoutCommands,
    Subscript,
    Superscript,
    CodeBlockLowlight.extend({
      addNodeView() {
        return ReactNodeViewRenderer(CodeBlockView);
      },
      // The library's plugin colours every block in full at each change; the
      // colours near the view replace it (D193, code-colours.ts). Its other
      // plugins stay.
      addProseMirrorPlugins() {
        const others = (this.parent?.() ?? []).filter(
          (plugin) => !(plugin as unknown as { key: string }).key.startsWith('lowlight$'),
        );
        return [...others, codeColours(codeLanguage)];
      },
    }).configure({ lowlight, defaultLanguage: 'plaintext' }),
    Callout,
    TableOfContents,
    // The id on each heading that an entry of a contents list links to.
    HeadingIds,
    PageBreak,
    // A table stands only inside its block, with its caption. Bounded, so
    // that no table a client sends is too large to lay out (`TABLE_MOST`): a
    // row or a cell past the bound is not content of this schema, and is left
    // out as a node without a type is (`closeSchema`).
    Table.extend({
      group: '',
      content: `tableRow{1,${TABLE_MOST}}`,
      // The library's keys, and after its Tab and Shift+Tab, `settleInCell`.
      addKeyboardShortcuts() {
        const keys = this.parent?.() ?? {};
        const settled =
          (key: 'Tab' | 'Shift-Tab'): NonNullable<(typeof keys)[string]> =>
          (props) => {
            const taken = keys[key]?.(props) ?? false;
            if (taken) settleInCell(this.editor);
            return taken;
          };
        return {
          ...keys,
          Tab: settled('Tab'),
          'Shift-Tab': settled('Shift-Tab'),
          // Out of a table that begins or ends a cell (`besideTable`).
          ArrowDown: () => besideTable(this.editor, 'down'),
          ArrowRight: () => besideTable(this.editor, 'right'),
          ArrowUp: () => besideTable(this.editor, 'up'),
          ArrowLeft: () => besideTable(this.editor, 'left'),
        };
      },
      // A column's width by dragging its border (/4's; register D647): prosemirror-tables' `columnResizing`, which
      // acts only while the document can be edited. The least width is /4's.
    }).configure({ resizable: true, cellMinWidth: COLUMN_WIDTH_LEAST, View: FlooredTableView }),
    TableRow.extend({
      content: `(tableCell | tableHeader){0,${TABLE_MOST}}`,
      // A row's height (row v4-table-lines), drawn as the widths of the columns are, in a `style`
      // attribute, which the policy of the page allows (src/lib/csp.ts, `style-src-attr`), and as
      // `data-height`. Only `data-height` is read back: a `style` height is what any page or
      // spreadsheet puts on a row, and nothing in this release could clear one a paste set. Null is the
      // height its text needs.
      addAttributes() {
        return {
          height: {
            default: null,
            parseHTML: (element) => {
              const given = element.getAttribute('data-height');
              return given !== null && /^\d{1,4}$/.test(given)
                ? whole(Number(given), 1, HEIGHT_MOST, 0) || null
                : null;
            },
            renderHTML: ({ height }) =>
              height ? { 'data-height': String(height), style: `height: ${height}px` } : {},
          },
        };
      },
    }),
    TableHeader.extend({ addAttributes: borderedCell }),
    TableCell.extend({ addAttributes: borderedCell }),
    TableBlock,
    TableCaption,
    TableSettings,
    ImageBlock.configure({
      documentId: images?.documentId ?? null,
      unreferencedDays: images?.unreferencedDays ?? 30,
    }),
    // FR-ED-08: the file picker and the drop. A browser that cannot edit has neither.
    ...(reads || !images ? [] : [ImageUpload.configure(images)]),
    // FR-ED-05: the footnotes (the document, the marker, the list and the entry), and the rule that keeps the list.
    Footnotes,
    Placeholder.configure({
      showOnlyCurrent: false,
      placeholder: ({ node }) =>
        node.type.name === 'tableCaption' ? 'Caption' : node.type.name === ENTRY ? ENTRY_PROMPT : '',
    }),
    EmptyPrompt,
    // A browser that cannot edit is built without the binding (`followShared`).
    reads
      ? ReaderView.configure({ document, unshown })
      : Collaboration.extend({
          addProseMirrorPlugins() {
            const plugins = this.parent?.() ?? [];
            // The binding is held before its plugin starts it, as the library
            // itself reaches the plugin of undo: by the function that starts it.
            const sync = plugins.find((plugin) => plugin.spec.key === ySyncPluginKey);
            const start = sync?.spec.view;
            if (!sync || !start) throw new Error('editor: the collaboration binding was not found');
            sync.spec.view = (view) => {
              const settle = holdBinding(view, unshown, unrepairable);
              const made = start(view);
              // At each change of the view, the one that makes the text editable
              // among them: what was owed to the shared document is mended then.
              return {
                ...made,
                update: (...given) => {
                  made.update?.(...given);
                  settle();
                },
              };
            };
            // The cursor after a change that arrives, or an undo, where the shared document says it stands.
            return [...plugins, keptCursor()];
          },
          // The library's keys, and what each one did said to the region that is heard (./spoken.ts).
          addKeyboardShortcuts() {
            const keys = this.parent?.() ?? {};
            const said = (key: string, words: string) => () => {
              const done = keys[key]?.({ editor: this.editor }) ?? false;
              if (done) {
                this.editor.view.dom.dispatchEvent(new CustomEvent(HISTORY_DONE, { detail: words }));
              }
              return done;
            };
            return {
              ...keys,
              'Mod-z': said('Mod-z', UNDONE),
              'Mod-y': said('Mod-y', REDONE),
              'Shift-Mod-z': said('Shift-Mod-z', REDONE),
            };
          },
        }).configure({ document, field: FRAGMENT_NAME }),
    // FR-ED-17: the cursors of the others need the binding above, so a browser that cannot edit has none (S14-1).
    ...(reads || !awareness ? [] : [Cursors.configure({ awareness })]),
    ...(reads ? [] : [UnreadSelection]),
    Closed.configure({ noRoom }),
    Shortcuts,
    TabStop,
    MarkdownInput,
    SlashPalette,
  ];
}
