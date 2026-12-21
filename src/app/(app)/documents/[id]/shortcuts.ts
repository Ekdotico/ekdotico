// The keyboard shortcuts of the editor (FR-ED-13; in α 0.1.0 every row but the
// comment shortcut, Build phases). After this extension the editor answers to
// the requirement's list and to no other formatting shortcut.
//
// The library already binds most of the list: bold, italic, underline,
// strikethrough, undo, redo, and Tab and Shift+Tab in a list item. Two are
// added here, inline code on the requirement's key and the hyperlink. The
// library's others are taken away (REMOVED). What stays beside the list is
// what a person edits text with and no formatting: Enter, Backspace, Delete,
// the arrows, the platform's own keys for deleting a word or a line and for
// selecting everything, the line break, Tab between the cells of a table,
// and Ctrl+Y, which is redo on Windows.
//
// And, by the owner's decision of 3 December 2026 (an amendment to FR-ED-13),
// Tab writes a tab in a paragraph outside a list and a table (`TabStop` below).
//
// Find and replace (FR-ED-13, FR-ED-50) has three keys: Cmd or Ctrl and F, Cmd, Alt and F on an Apple platform, and
// Ctrl and H elsewhere. They open the bar of ./find-bar.tsx, and are taken from the browser only while the text has
// the focus (`findKeyOf` and the second plugin below).
//
// ProseMirror writes nothing while the document is read-only (FR-ED-18).
import { Extension } from '@tiptap/core';
import { isShortcut } from '@ekdotico/domico/a11y';
import { keydownHandler } from '@tiptap/pm/keymap';
import type { ResolvedPos } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';

/** Sent from the text, and heard by the toolbar, which holds the dialog of a link (./selection-toolbar.tsx). */
export const EDIT_LINK = 'ekdotico-edit-link';

/** The requirement's list, in its order, as the editor names each key. `Mod` is Cmd on Apple platforms and Ctrl elsewhere. */
export const SHORTCUTS = [
  'Mod-b',
  'Mod-i',
  'Mod-u',
  'Mod-Shift-s',
  'Mod-`',
  'Mod-k',
  'Mod-z',
  'Mod-Shift-z',
  'Tab',
  'Shift-Tab',
] as const;

/**
 * The library's shortcuts that are not on the list: the paragraph, the three
 * headings, the two lists, the blockquote, the code block, inline code on its
 * other key, highlight, subscript and superscript.
 * tests/unit/editor-keys.test.ts fails when the library binds one that is
 * neither here nor accounted for.
 */
export const REMOVED = [
  'Mod-Alt-0',
  'Mod-Alt-1',
  'Mod-Alt-2',
  'Mod-Alt-3',
  'Mod-Shift-7',
  'Mod-Shift-8',
  'Mod-Shift-b',
  'Mod-Alt-c',
  'Mod-e',
  'Mod-Shift-h',
  'Mod-,',
  'Mod-.',
] as const;

/** Sent from the text, and heard by the find bar (./find-bar.tsx). `detail` is what the key asks for. */
export const OPEN_FIND = 'ekdotico-open-find';
export type FindKey = 'find' | 'replace';

/**
 * What a key asks of find and replace (FR-ED-13, FR-ED-50): Cmd or Ctrl and F is find; Cmd, Alt and F on an Apple
 * platform and Ctrl and H elsewhere are find with the replace field. Matched as the design package matches a
 * chord (`isShortcut`: the Latin letter where the layout types one, the physical key where it types Greek), and
 * each platform answers to its own chord alone, so Ctrl+H, a Mac's own key for deleting backwards, is left to it.
 */
export function findKeyOf(event: KeyboardEvent): FindKey | null {
  const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  if (isShortcut(event, 'f')) return 'find';
  if (apple && isShortcut(event, 'f', { alt: true })) return 'replace';
  if (!apple && isShortcut(event, 'h')) return 'replace';
  return null;
}

export const Shortcuts = Extension.create({
  name: 'shortcuts',
  addKeyboardShortcuts() {
    return {
      'Mod-`': () => this.editor.isEditable && this.editor.commands.toggleCode(),
      // "Insert or edit hyperlink": on selected text that may carry a link, or
      // with the cursor in one. The key is the editor's in either case, so
      // the browser's own use of it never follows.
      'Mod-k': () => {
        const { editor } = this;
        const text = !editor.state.selection.empty && editor.can().toggleMark('link');
        if (editor.isEditable && (text || editor.isActive('link'))) {
          editor.view.dom.dispatchEvent(new Event(EDIT_LINK, { bubbles: true }));
        }
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    // Matched as the library matches its own, and answered before it: the
    // editor then does nothing with the key, and the key is not taken from
    // the browser either.
    const removed = keydownHandler(Object.fromEntries(REMOVED.map((chord) => [chord, () => true])));
    return [
      new Plugin({ props: { handleDOMEvents: { keydown: (view, event) => removed(view, event) } } }),
      // The three keys of find and replace are taken from the browser only while the text has the focus (FR-ED-13):
      // from a key in a control that stands in the text, from the page's other controls and from the bar, the
      // browser's own find opens. A key during composition is the input method's.
      // A DOM handler and not `handleKeyDown`, which the view does not run while the text cannot be edited, and find
      // is for a reader as much as a writer.
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown: (view, event) => {
              if (event.isComposing) return false;
              const asked = findKeyOf(event);
              if (!asked || event.target !== view.dom) return false;
              event.preventDefault();
              view.dom.dispatchEvent(new CustomEvent<FindKey>(OPEN_FIND, { detail: asked, bubbles: true }));
              return true;
            },
          },
        },
      }),
    ];
  },
});

/** What the description of the text says of Tab, to a person who can edit. Approved by the owner. */
export const TAB_HINT =
  'Tab writes a tab. To move out of the text, press Escape and then Tab. Shift+Tab takes back the tab before the cursor, or moves out of the text when there is none.';

// Held down on the way to another key, as Shift is for Shift+Tab: they end nothing.
const MODIFIERS = new Set(['Alt', 'AltGraph', 'CapsLock', 'Control', 'Meta', 'Shift']);

/** What holds a place more closely: a list item, a table, or neither of the two. */
const holder = ($at: ResolvedPos) => {
  for (let depth = $at.depth - 1; depth > 0; depth -= 1) {
    const { type } = $at.node(depth);
    if (type.name === 'listItem') return 'list';
    if (type.spec.tableRole) return 'table';
  }
  return null;
};

/**
 * Where a tab is written: a paragraph outside a list and a table (FR-ED-13), those of a quotation and a callout
 * among them. A heading, a caption, a footnote's entry and code are no paragraphs, and keep what Tab did before.
 */
const takesTab = ($at: ResolvedPos) => $at.parent.type.name === 'paragraph' && holder($at) === null;

/**
 * Tab writes a tab, and Shift+Tab takes one back. THE WAY OUT (WCAG 2.1.2, no
 * keyboard trap) is Escape and then Tab: after an Escape in the text, the next
 * Tab or Shift+Tab is the browser's, in a list and a table too. Every Escape
 * counts, one that also closed something among them, so that the hint is true
 * each time it is followed. Any other key, a press in the text, and the text
 * losing the focus end it.
 */
export const TabStop = Extension.create({
  name: 'tabStop',
  // Below every other extension: whatever has a use for Tab is asked first.
  priority: 1,
  addProseMirrorPlugins() {
    let leaving = false;
    const stay = () => {
      leaving = false;
      return false;
    };
    const keys = keydownHandler({
      // A list item never takes a tab (FR-ED-13: there Tab indents). It is asked first, so where it comes
      // here the item cannot be indented: the key is taken and does nothing, and the focus stays.
      //
      // Over a selection that begins in a paragraph that takes a tab, over several
      // blocks too, the key is taken as well and writes nothing: a tab would take
      // the selection's place, and leaving the text is Escape's to ask. A thing
      // selected whole keeps what the key did there.
      Tab: (state, dispatch) => {
        const { selection } = state;
        const { $from } = selection;
        if ($from.parent.type.name === 'paragraph' && holder($from) === 'list') return true;
        if (!(selection instanceof TextSelection) || !takesTab($from)) return false;
        if (selection.empty) dispatch?.(state.tr.insertText('\t').scrollIntoView());
        return true;
      },
      // The tab just before the cursor, else the one the block begins with.
      // With none, or over several blocks, the key does what it did before: the
      // focus leaves the text.
      'Shift-Tab': (state, dispatch) => {
        const { $from, $to, empty } = state.selection;
        const block = $from.parent;
        if (!takesTab($from) || !$from.sameParent($to)) return false;
        const before = empty && $from.nodeBefore?.text?.endsWith('\t');
        // Of the first node and not of `textContent`, which passes over a footnote's marker.
        const first = block.firstChild?.text?.startsWith('\t');
        const at = before ? $from.pos - 1 : first ? $from.start() : -1;
        if (at < 0) return false;
        dispatch?.(state.tr.delete(at, at + 1).scrollIntoView());
        return true;
      },
    });
    return [
      new Plugin({
        props: {
          // Asked before every keymap, so the Tab that leaves reaches none.
          handleDOMEvents: {
            keydown: (view, event) => {
              // A key in a control that stands in the text is that control's own.
              if (event.target !== view.dom || event.isComposing || MODIFIERS.has(event.key)) return false;
              const leaves = leaving && event.key === 'Tab';
              leaving = event.key === 'Escape';
              // Taken from the editor and not from the browser, which moves the focus.
              return leaves;
            },
            pointerdown: stay,
            blur: stay,
          },
          // Not a key of a control in the text, such as a link of the contents list.
          handleKeyDown: (view, event) => (!event.target || event.target === view.dom) && keys(view, event),
        },
      }),
    ];
  },
});
