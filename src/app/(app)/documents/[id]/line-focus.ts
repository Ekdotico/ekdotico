// Focus on the line (register D661). While a person types, the block that holds the cursor stays in full ink and
// the rest of the text steps back one tone (./editor.module.css), and a small gilt tick stands in the margin at the
// cursor's line. A move of the pointer, a selection, Escape or the focus leaving the text puts full ink back
// everywhere: one state, one way back. A person may turn it off in the reading settings (./readings.ts).
//
// The state lives in a ProseMirror plugin: the editor's element carries `data-line-focus`, and the block round the
// cursor `data-line` (a decoration, so that the text's own elements are never written by hand). It changes nothing
// of the document and sends nothing to a collaborator.
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { useEffect, useState } from 'react';

export const lineFocusKey = new PluginKey<boolean>('lineFocus');

/** A move of the pointer by less than this is the hand resting, not the reader coming back to the text. */
export const REACH_PX = 4;

export function lineDecoration(state: EditorState): DecorationSet {
  const { $head } = state.selection;
  if (!$head.parent.isTextblock || $head.depth === 0) return DecorationSet.empty;
  const from = $head.before($head.depth);
  return DecorationSet.create(state.doc, [
    Decoration.node(from, from + $head.parent.nodeSize, { 'data-line': '' }),
  ]);
}

/** Whether the cursor is in a table, whose margin is the table's: the tick there would read as a stray mark. */
function inTable(state: EditorState) {
  const { $head } = state.selection;
  for (let depth = $head.depth; depth > 0; depth--) {
    if ($head.node(depth).type.spec.tableRole === 'table') return true;
  }
  return false;
}

/** The plugin: on only after typing, and off at once for a selection. */
export function lineFocusPlugin(): Plugin<boolean> {
  return new Plugin<boolean>({
    key: lineFocusKey,
    state: {
      init: () => false,
      apply: (tr, on) => {
        const meta = tr.getMeta(lineFocusKey) as boolean | undefined;
        // A selection is not writing: full ink, though the focus was asked for before the selection was read
        // (./unread-selection.ts).
        return (meta ?? on) && tr.selection.empty;
      },
    },
    props: {
      attributes: (state): Record<string, string> =>
        lineFocusKey.getState(state) ? { 'data-line-focus': '' } : {},
      decorations: (state) => (lineFocusKey.getState(state) ? lineDecoration(state) : DecorationSet.empty),
    },
  });
}

/** The tick's place, relative to the frame: the cursor's line box, or null while the text is in full ink. */
export interface LineTick {
  top: number;
  height: number;
}

export function useLineFocus(
  editor: Editor | null,
  enabled: boolean,
  frame: HTMLElement | null,
): LineTick | null {
  const [tick, setTick] = useState<LineTick | null>(null);

  // The plugin is registered once for the editor's life, and the switch only turns it on and off by its own state:
  // registering and unregistering it reconfigures the editor's state, which remakes every plugin's view and so
  // clears this person's cursor for the other writers until they next move.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.registerPlugin(lineFocusPlugin());
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(lineFocusKey);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || !enabled) return;
    const view = editor.view;
    const set = (on: boolean) => {
      if ((lineFocusKey.getState(view.state) ?? false) !== on) {
        view.dispatch(view.state.tr.setMeta(lineFocusKey, on));
      }
    };
    let origin: { x: number; y: number } | null = null;
    const onInput = () => {
      // After the input has landed: nothing is written to the text while the browser types into it.
      setTimeout(() => {
        if (!editor.isDestroyed && editor.isFocused && editor.isEditable && view.state.selection.empty)
          set(true);
      }, 0);
    };
    const onMove = (event: PointerEvent) => {
      const at = { x: event.clientX, y: event.clientY };
      if (!lineFocusKey.getState(view.state)) {
        origin = at;
        return;
      }
      origin ??= at;
      if (Math.hypot(at.x - origin.x, at.y - origin.y) > REACH_PX) {
        origin = at;
        set(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') set(false);
    };
    const onBlur = () => set(false);
    view.dom.addEventListener('beforeinput', onInput);
    view.dom.addEventListener('blur', onBlur);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('keydown', onKey, true);

    // The tick follows the cursor's line while the focus is on.
    let raf = 0;
    const place = () => {
      raf = 0;
      if (editor.isDestroyed || !lineFocusKey.getState(view.state) || !frame || inTable(view.state)) {
        setTick(null);
        return;
      }
      try {
        const at = view.coordsAtPos(view.state.selection.head);
        const box = frame.getBoundingClientRect();
        const next = { top: Math.round(at.top - box.top), height: Math.round(at.bottom - at.top) };
        setTick((was) => (was?.top === next.top && was.height === next.height ? was : next));
      } catch {
        setTick(null);
      }
    };
    const schedule = () => {
      raf ||= requestAnimationFrame(place);
    };
    editor.on('transaction', schedule);
    window.addEventListener('resize', schedule);

    return () => {
      cancelAnimationFrame(raf);
      editor.off('transaction', schedule);
      window.removeEventListener('resize', schedule);
      view.dom.removeEventListener('beforeinput', onInput);
      view.dom.removeEventListener('blur', onBlur);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('keydown', onKey, true);
      // Switched off: the text is as it was.
      if (!editor.isDestroyed && lineFocusKey.getState(view.state)) {
        view.dispatch(view.state.tr.setMeta(lineFocusKey, false));
      }
      setTick(null);
    };
  }, [editor, enabled, frame]);

  return tick;
}
