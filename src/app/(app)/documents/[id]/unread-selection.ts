// A selection the editor has not read yet is read before the text is drawn again (FR-ED-02).
//
// A key such as Shift+ArrowLeft moves the browser's selection at once, and the browser says so (`selectionchange`) in a
// later task: some milliseconds, and longer on a busy machine. Until then the editor's state holds the cursor from
// before the key. Whatever draws the text again in that time writes the state's cursor over the browser's selection
// (`selectionToDOM`, from `updateStateInner` of prosemirror-view 1.42.6), so what the person chose is gone and the
// toolbar never opens. The focus on the line does it, whose timer is set at the first letter and can run after the
// last key (./line-focus.ts); so do another person's cursor and another person's change.
//
// So the editor reads the browser's selection first, as it would have a moment later:
// - before a transaction that changes neither the text nor the selection (here);
// - before one that sets the selection the state holds already (here). A press in the text moves the browser's cursor in
//   the same way. Select-all where everything was chosen before the press then changed nothing for the library, which
//   wrote nothing to the browser, and the press, read after it, took the choice away;
// - 20 ms after the text takes the focus (here), when the library compares the two and writes its own where they differ;
// - before a message of the server's is applied (`DocumentConnection.onArrival`; ./editor.tsx). It is done there and not
//   as the shared document begins to change: what the editor then wrote to the shared document would be part of
//   the change that arrived, which this tab does not send (src/lib/collab/client.ts, `changed`).
// A change this person makes is not touched: it was made for the selection it holds.
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** The part of the library's observer that is used here. It is not in the library's types. */
interface Observer {
  flush(): void;
  pendingRecords(): unknown[];
}

/** Reads the browser's selection now, as the library does at `selectionchange`. */
export function readSelection(view: EditorView): void {
  // While an input method composes, the browser's selection is the input method's.
  if (view.isDestroyed || view.composing) return;
  const { domObserver } = view as unknown as { domObserver: Observer };
  // The browser has typed into the text and the library has not read it: reading now would change the text under
  // whoever called. To ask takes the records from the library's own observer, so they are read as soon as it would have.
  if (domObserver.pendingRecords().length > 0) {
    queueMicrotask(() => domObserver.flush());
    return;
  }
  domObserver.flush();
}

export const UnreadSelection = Extension.create({
  name: 'unreadSelection',
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        handleDOMEvents: {
          // Set before the library sets its own for the same moment, so it runs before it. prosemirror-view 1.42.9 no
          // longer writes over a selection there: this goes when the application is on it.
          focus(view) {
            setTimeout(() => readSelection(view), 20);
            return false;
          },
        },
      },
    }),
  ],
  dispatchTransaction({ transaction, next }) {
    const { view } = this.editor;
    // `focus` is Tiptap's word that the text took the focus, sent before the library has noted it: a browser that puts
    // the cursor at the start on focus is put right by the library, once it has.
    // What the library itself reads is never the selection the state holds, so reading here does not call itself.
    if (
      !transaction.docChanged &&
      (!transaction.selectionSet || transaction.selection.eq(view.state.selection)) &&
      !transaction.storedMarksSet &&
      !transaction.getMeta('focus')
    ) {
      const before = view.state;
      readSelection(view);
      // The transaction was made from the state before, and would put that state's cursor back.
      if (!transaction.selectionSet && view.state !== before && view.state.doc === transaction.doc) {
        transaction.setSelection(view.state.selection);
      }
    }
    next(transaction);
  },
});
