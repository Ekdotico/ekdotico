// The toolbar on the selection, for the nine marks of FR-ED-02 (the owner's
// decision E3 of 8 October 2026). Every control is the design package's; what
// the package leaves to the application is here: where the toolbar is placed,
// when it is shown (once the person stops selecting: at the release of the
// pointer, or at once for the keyboard), the key that reaches it and the key
// that leaves it
// (`@ekdotico/domico`, "The toolbar and the toggle button").
'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { CellSelection } from '@tiptap/pm/tables';
import {
  Button,
  Cluster,
  Dialog,
  FormFault,
  Kbd,
  Stack,
  TextField,
  ToggleButton,
  Toolbar,
  Tooltip,
} from '@ekdotico/domico/components';
import { shortcutAria } from '@ekdotico/domico/a11y';
import {
  BallpenIcon,
  CaseSensitiveIcon,
  EllipsisIcon,
  BoldIcon,
  CodeIcon,
  ItalicIcon,
  LinkIcon,
  PaletteIcon,
  StrikethroughIcon,
  SubscriptIcon,
  SuperscriptIcon,
  UnderlineIcon,
} from '@ekdotico/domico/icons';
import { linkAddress } from '../../../../lib/editor/link.ts';
import { toolbarSide } from '../../../../lib/editor/toolbar-side.ts';
import styles from './editor.module.css';
import { Editable } from './extensions.tsx';
import { EDIT_LINK, type SHORTCUTS } from './shortcuts.ts';
import { SCROLL_THRESHOLD } from './status-room.ts';
import {
  HIGHLIGHT_LABEL,
  HighlightMenuFace,
  HighlightPanel,
  TEXT_COLOUR_LABEL,
  TextColourMenuFace,
  TextColourPanel,
} from './text-colours.tsx';
import { textColoursAt } from './text-colours.ts';
import { TextMenu, useTextMenus } from './text-menu.tsx';

// The marks of FR-ED-02 that a button turns on and off, by their name in the schema: the name of the
// control, its icon, and the chord ./shortcuts.ts gives it, which the compiler
// holds to that list. A mark with no chord is shown none. The ninth, the highlight, is a menu of colours
// (./text-colours.tsx), which takes the place the toggle had.
const MARKS = {
  bold: { label: 'Bold', Icon: BoldIcon, chord: 'Mod-b' },
  italic: { label: 'Italic', Icon: ItalicIcon, chord: 'Mod-i' },
  underline: { label: 'Underline', Icon: UnderlineIcon, chord: 'Mod-u' },
  strike: { label: 'Strikethrough', Icon: StrikethroughIcon, chord: 'Mod-Shift-s' },
  code: { label: 'Inline code', Icon: CodeIcon, chord: 'Mod-`' },
  superscript: { label: 'Superscript', Icon: SuperscriptIcon, chord: null },
  subscript: { label: 'Subscript', Icon: SubscriptIcon, chord: null },
  // The one mark with a control of its own kind: it opens the dialog of the link.
  link: { label: 'Link', Icon: LinkIcon, chord: 'Mod-k' },
} as const satisfies Record<
  string,
  { label: string; Icon: typeof BoldIcon; chord: (typeof SHORTCUTS)[number] | null }
>;

type MarkName = keyof typeof MARKS;

const MARK_NAMES = Object.keys(MARKS) as MarkName[];

/** A chord of ./shortcuts.ts as the design package takes it: the key, and whether Shift is held with it. */
const keysOf = (chord: string) => ({
  key: chord.slice(chord.lastIndexOf('-') + 1),
  shift: chord.includes('Shift-'),
});

/**
 * A menu of the row (./text-menu.tsx): its name, the words of its button, what the button shows of the selection, and
 * what its panel holds. Both are components, so that each reads the selection for itself.
 */
type TextMenuEntry = {
  name: string;
  label: string;
  Face: (props: { editor: Editor }) => ReactNode;
  Panel: (props: { editor: Editor }) => ReactNode;
};

/**
 * The menus, in the order of /4's row: Font and size, Highlight, Text colour, Alignment, Paragraph spacing and indent.
 * They stand in the category "Text", after Emphasis and before More. A slice that adds a menu adds its entry here, in
 * that order; with none the category is not in the row.
 */
const TEXT_MENUS: readonly TextMenuEntry[] = [];

/**
 * The two menus of the colour of the text and of its highlight (slice B2), in a category of their own, "Colour", after
 * "Text". They are not among the menus above: /4 stands them between Font and size and Alignment, but one category
 * that holds a menu of each kind is what a phone shows a person at a time.
 */
const COLOUR_MENUS: readonly TextMenuEntry[] = [
  { name: 'highlight', label: HIGHLIGHT_LABEL, Face: HighlightMenuFace, Panel: HighlightPanel },
  { name: 'colour', label: TEXT_COLOUR_LABEL, Face: TextColourMenuFace, Panel: TextColourPanel },
];

/** The state of every menu of the row, kept once, so that one is open at a time wherever it stands in the row. */
const MenuState = createContext<ReturnType<typeof useTextMenus> | null>(null);

/** Stands round the row's tools, so that the state goes with the row when it is taken away. */
function TextMenuScope({
  holder,
  children,
}: {
  holder: React.RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  return <MenuState value={useTextMenus(holder)}>{children}</MenuState>;
}

/** The menus of a category, each from its entry. */
function TextMenus({ editor, entries }: { editor: Editor; entries: readonly TextMenuEntry[] }) {
  const menu = useContext(MenuState)!;
  return entries.map(({ name, label, Face, Panel }) => (
    <TextMenu key={name} name={name} label={label} face={<Face editor={editor} />} {...menu(name)}>
      <Panel editor={editor} />
    </TextMenu>
  ));
}

const ADDRESS_ID = 'link-address';
const ADDRESS_HINT = 'An address that begins with https://, http://, or mailto:';
const ADDRESS_RULE =
  'Enter an address that begins with https://, http://, or mailto: (for example, https://example.org).';

/** The address of the link: set, changed, or removed. A text field stands beside a toolbar and never in one. */
function LinkForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const current: unknown = editor.getAttributes('link').href;
  const [refused, setRefused] = useState(0);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // What a person typed, without the space round it: the rule itself mends nothing.
    const typed = new FormData(event.currentTarget).get('address');
    const href = linkAddress(typeof typed === 'string' ? typed.trim() : typed);
    if (!href) return setRefused((count) => count + 1);
    editor.chain().extendMarkRange('link').setLink({ href }).run();
    onDone();
  }

  return (
    <form method="post" noValidate onSubmit={submit}>
      <Stack gap={5}>
        {refused > 0 ? (
          <FormFault
            title="The link was not saved, because its address does not meet the rule."
            headingLevel={3}
            faults={[{ fieldId: ADDRESS_ID, message: ADDRESS_RULE }]}
            focusKey={refused}
          />
        ) : null}
        <TextField
          id={ADDRESS_ID}
          name="address"
          label="Link address"
          hint={ADDRESS_HINT}
          defaultValue={typeof current === 'string' ? current : ''}
          inputMode="url"
          autoComplete="off"
          error={refused > 0 ? ADDRESS_RULE : undefined}
        />
        <Cluster gap={3}>
          <Button variant="primary" type="submit">
            Save
          </Button>
          {typeof current === 'string' ? (
            <Button
              onClick={() => {
                editor.chain().extendMarkRange('link').unsetLink().run();
                onDone();
              }}
            >
              Remove link
            </Button>
          ) : null}
          <Button onClick={onDone}>Cancel</Button>
        </Cluster>
      </Stack>
    </form>
  );
}

/**
 * Shown when text is selected in a document that can be edited, and the focus
 * is in the text, in the toolbar, or in the dialog of a link. It opens when the
 * selecting ends: a selection made with the keyboard opens it at once, and one
 * made with the pointer (a drag, a double or a triple click) opens it when the
 * button is released, wherever that is; while the button is held it is hidden.
 * `surface` is the positioned element the editor stands in.
 *
 * The toolbar never takes the focus by itself, so the selection is not lost
 * when it appears: a pointer press on a control is kept from moving the focus,
 * and the keyboard reaches the row with Alt+F10 (./editor.tsx) and returns
 * with Escape.
 */
export function SelectionToolbar({
  editor,
  surface,
  rowRef,
}: {
  editor: Editor;
  surface: React.RefObject<HTMLDivElement | null>;
  /** The element that holds the toolbar, for the key that moves the focus to it. */
  rowRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [inText, setInText] = useState(editor.isFocused);
  const [inRow, setInRow] = useState(false);
  const [link, setLink] = useState(0);
  const [linking, setLinking] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; below: boolean } | null>(null);
  // FR-ED-18: the dialog of a link does not outlast the editing it belongs to.
  // Its command would change nothing (`mayApply`), so it is closed, and the
  // text takes the focus (./editor.tsx).
  const editable = useContext(Editable);
  if (!editable && linking) setLinking(false);

  const selection = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const { from, to, empty } = current.state.selection;
      // A mark is of text: not of a block selected whole, and not of code.
      const marks = current.isEditable && !empty && current.can().toggleMark('bold');
      const colours = textColoursAt(current);
      return {
        from,
        to,
        // A choice of cells is the table's toolbar's, which stands over the table (./table-toolbar.tsx).
        shown:
          marks &&
          !current.isActive('codeBlock') &&
          !current.isActive('tableCaption') &&
          !(current.state.selection instanceof CellSelection),
        active: MARK_NAMES.filter((name) => current.isActive(name)),
        // The highlight and the text colour are menus (COLOUR_MENUS), not marks of this list; the category that holds
        // them says whether the words have either.
        coloured: colours.tone !== null || colours.highlight !== null,
      };
    },
  });

  useEffect(() => {
    const focus = () => setInText(true);
    // Not on the way into the toolbar, whose controls would go with it.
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

  // Not while a selection is made with the pointer: the toolbar waits for the
  // release, wherever it is, and then stands over the selection as it ends.
  // A press on the toolbar or in the dialog of a link is not in the text, and
  // changes nothing.
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    const text = editor.view.dom;
    const press = (event: PointerEvent) => {
      if (event.button === 0) setSelecting(true);
    };
    const release = () => setSelecting(false);
    text.addEventListener('pointerdown', press);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      text.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [editor]);

  // FR-ED-13: Ctrl or Cmd, and K, pressed in the text, opens the same dialog (./shortcuts.ts).
  useEffect(() => {
    const within = surface.current;
    const edit = () => {
      setLink((count) => count + 1);
      setLinking(true);
    };
    within?.addEventListener(EDIT_LINK, edit);
    return () => within?.removeEventListener(EDIT_LINK, edit);
  }, [surface]);

  const shown = editable && selection.shown && !selecting && (inText || inRow || linking);

  // Above the start of the selection, and inside the surface at any width.
  useLayoutEffect(() => {
    if (!shown) return;
    const put = () => {
      if (!surface.current || !rowRef.current) return;
      const start = editor.view.coordsAtPos(selection.from);
      const box = surface.current.getBoundingClientRect();
      const room = box.width - rowRef.current.offsetWidth;
      const left = Math.max(0, Math.min(start.left - box.left, room));
      // The gap is the row's own margin below (editor.module.css), so the one value serves both sides.
      const gap = parseFloat(getComputedStyle(rowRef.current).marginBlockEnd) || 0;
      // The top bar lies over what is scrolled under it, so the room ends at its foot.
      const roomTop = Math.max(box.top, SCROLL_THRESHOLD.top);
      const side = toolbarSide(start.top - roomTop, rowRef.current.offsetHeight, gap);
      // Below, it stands under the line the selection starts on.
      setPlace({
        top: (side === 'above' ? start.top : start.bottom) - box.top,
        left,
        below: side === 'below',
      });
    };
    put();
    // The text wraps anew at another width, and the selection moves with it.
    window.addEventListener('resize', put);
    // The row's own width changes too, with no render here: the package opens a category, or turns the row from
    // every tool to categories, and a row left where it was would pass the surface's edge.
    const watcher = new ResizeObserver(put);
    if (rowRef.current) watcher.observe(rowRef.current);
    return () => {
      window.removeEventListener('resize', put);
      watcher.disconnect();
    };
  }, [shown, selection.from, selection.to, editor, surface, rowRef]);

  // Above the selection the row stands under "Choose an image" and the hint, so its tooltips open downwards and
  // cover the selection, not them (live walk W-2). The row says it once, to every tool's tooltip.
  const side = place?.below ? 'top' : 'bottom';
  const tool = (name: MarkName) => {
    const { label, Icon, chord } = MARKS[name];
    const keys = chord ? keysOf(chord) : null;
    return (
      <Tooltip
        content={
          keys ? (
            <>
              {label}
              <Kbd shortcut={keys.key} shift={keys.shift} />
            </>
          ) : (
            label
          )
        }
      >
        <ToggleButton
          label={label}
          pressed={selection.active.includes(name)}
          aria-keyshortcuts={keys ? shortcutAria(keys.key, { shift: keys.shift }) : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (name === 'link') {
              setLink((count) => count + 1);
              setLinking(true);
            } else {
              editor.chain().toggleMark(name).run();
              // Inline code takes the row away, since no other mark may stand with it: the text takes the focus
              // that the row had, which would otherwise be dropped to the page.
              if (!editor.can().toggleMark('bold')) editor.view.focus();
            }
          }}
        >
          <Icon />
        </ToggleButton>
      </Tooltip>
    );
  };

  return (
    <>
      {shown ? (
        <div
          ref={rowRef}
          className={place?.below ? `${styles.toolbar} ${styles.toolbarBelow}` : styles.toolbar}
          data-below={place?.below ? '' : undefined}
          style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
          onFocus={() => setInRow(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setInRow(false);
          }}
          onKeyDown={(event) => {
            // Not the Escape that only dismissed a tooltip of the row.
            if (event.key === 'Escape' && !event.defaultPrevented) editor.commands.focus();
          }}
        >
          {/* From 760px of window every tool in this order; under it, a category at a time (the package's
              `categories`; the owner's answers v4a0-phone-toolbar, v4d12-category-width and v4d12-sup-sub). */}
          <TextMenuScope holder={rowRef}>
            <Toolbar
              label="Formatting"
              floating
              tooltipPlacement={side}
              categories={[
                {
                  label: 'Emphasis',
                  icon: <BallpenIcon />,
                  tools: (
                    <>
                      {tool('bold')}
                      {tool('italic')}
                      {tool('underline')}
                      {tool('strike')}
                    </>
                  ),
                },
                ...(TEXT_MENUS.length > 0
                  ? [
                      {
                        label: 'Text',
                        icon: <CaseSensitiveIcon />,
                        tools: <TextMenus editor={editor} entries={TEXT_MENUS} />,
                      },
                    ]
                  : []),
                {
                  label: 'Colour',
                  icon: <PaletteIcon />,
                  // Text with a colour or a highlight, or a mix of them, is a thing that is on in this category.
                  on: selection.coloured,
                  tools: <TextMenus editor={editor} entries={COLOUR_MENUS} />,
                },
                {
                  label: 'More',
                  icon: <EllipsisIcon />,
                  tools: (
                    <>
                      {tool('code')}
                      {tool('superscript')}
                      {tool('subscript')}
                    </>
                  ),
                },
                { tool: tool('link') },
              ]}
            />
          </TextMenuScope>
        </div>
      ) : null}
      <Dialog open={linking} onClose={() => setLinking(false)} title="Link">
        {linking ? <LinkForm key={link} editor={editor} onDone={() => setLinking(false)} /> : null}
      </Dialog>
    </>
  );
}
