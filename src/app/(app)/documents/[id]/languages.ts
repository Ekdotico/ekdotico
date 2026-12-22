// The language of a block of text and of the document (the /4 adoption, D658; ported from ui-exploration's
// src/core/editor/languages.ts).
//
// A paragraph, a heading or a table's caption keeps a writer's choice of language as its `lang` attribute, drawn
// as `lang` so that a screen reader and the browser read the block in it (WCAG 3.1.2). The document's own language
// is kept on the server (src/lib/documents/language.ts) and handed to the editor, which writes it to the text's root
// as `lang` (WCAG 3.1.1 for the text), with `spellcheck` from the reader's own setting (./readings.ts) where the
// text can be written in: the browser's own checker then takes its dictionary from the marked language (D657).
//
// A document has no language until a writer sets one, and none is assumed (NFR-I18-02; the answer to Q106 of
// 4 December 2026): the root is then marked `lang=""`, the language unknown, so that the text does not take the
// interface's English from the page. A block left on "Automatic" (no `lang` of its own) whose letters are mainly
// Greek is drawn as Greek, by a decoration that is never stored; any other block is left unmarked and reads in the
// document's language, if it has one. /4 marks Latin text English instead; production assumes no English. A block
// that mixes the two scripts is judged, as in /4, by which has more letters. Only the blocks a change touched are
// looked at again.
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Mapping, StepMap } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { LANGUAGE_TAGS, languageTag, type LanguageTag } from '../../../../lib/documents/language-tags.ts';

export { LANGUAGE_TAGS, languageTag, type LanguageTag };

/** The languages' names, in the order they are offered. */
export const LANGUAGE_NAMES: Record<LanguageTag, string> = {
  en: 'English',
  el: 'Greek',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  es: 'Spanish',
};

/** The blocks that may hold a writer's choice of language. A footnote entry's attributes are held to its identifier on the server. */
export const LANGUAGE_BLOCKS = ['paragraph', 'heading', 'tableCaption'] as const;

/** Whether a block may hold a writer's choice of language. */
export const holdsLanguage = (node: PMNode) =>
  (LANGUAGE_BLOCKS as readonly string[]).includes(node.type.name);

// Greek and Coptic, and Greek Extended (polytonic). Combining accents count for neither script.
const GREEK = /[Ͱ-Ͽἀ-῿]/gu;
const LATIN = /[A-Za-zÀ-ɏ]/gu;

/**
 * What "Automatic" finds in a block's text: Greek where Greek letters outnumber Latin ones, and otherwise
 * nothing, so that the block reads in the document's language. Latin letters do not mean English.
 */
export function detectLanguage(text: string): 'el' | null {
  const greek = text.match(GREEK)?.length ?? 0;
  const latin = text.match(LATIN)?.length ?? 0;
  return greek > latin ? 'el' : null;
}

/** What the editor is told from outside the document: its language, and whether the browser checks spelling. */
export interface LanguageSettings {
  /** The document's language, or null where none is set. */
  language: LanguageTag | null;
  /** `spellcheck` on the text's root, or null to write none (a text that cannot be written in). */
  spellcheck: boolean | null;
}

type State = { decorations: DecorationSet; language: LanguageTag | null };
const key = new PluginKey<State>('languages');

/** The `lang` a block is drawn with by detection, or null where it has its own or reads in the document's. */
function detected(node: PMNode, language: LanguageTag | null): string | null {
  // Only a block that can hold a language is marked: never a code block, whose text is not read for one (and can be
  // long enough that reading it at every key is a cost).
  if (!holdsLanguage(node) || languageTag(node.attrs.lang)) return null;
  const found = detectLanguage(node.textContent);
  return found && found !== language ? found : null;
}

function decorate(doc: PMNode, from: number, to: number, language: LanguageTag | null): Decoration[] {
  const found: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const lang = detected(node, language);
    if (lang) found.push(Decoration.node(pos, pos + node.nodeSize, { lang }));
    return false;
  });
  return found;
}

const whole = (doc: PMNode, language: LanguageTag | null): State => ({
  language,
  decorations: DecorationSet.create(doc, decorate(doc, 0, doc.content.size, language)),
});

/**
 * The decorations after a transaction: all again for a new document language, else the blocks that changed alone.
 * What changed is found by comparing the two documents, not from the transaction's steps: the binding to the shared
 * document applies another writer's change as one replace of the whole text, in which every block that did not
 * change is the same node as before. Comparing skips those by identity, and only the window between the first and
 * the last difference is read again, for a local key and a collaborator's alike. A change of a block's attributes
 * alone is a difference too: a writer's choice for a block takes the place of what detection drew there.
 */
export function nextLanguages(tr: Transaction, was: State, language: LanguageTag | null): State {
  if (language !== was.language) return whole(tr.doc, language);
  if (!tr.docChanged) return was;
  const before = tr.before.content;
  const start = before.findDiffStart(tr.doc.content);
  if (start === null) return was;
  let { a: endA, b: endB } = before.findDiffEnd(tr.doc.content)!;
  // Where the text repeats at the edge of a change, the ends found from the back can pass the start.
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  let decorations = was.decorations.map(
    new Mapping([new StepMap([start, endA - start, endB - start])]),
    tr.doc,
  );
  // The whole textblocks at either end of the window.
  let low = start;
  let high = endB;
  tr.doc.nodesBetween(start, endB, (node, pos) => {
    if (!node.isTextblock) return true;
    low = Math.min(low, pos);
    high = Math.max(high, pos + node.nodeSize);
    return false;
  });
  // Only the blocks inside: `find` also gives the block that starts where this one ends.
  decorations = decorations.remove(
    decorations.find(low, high).filter((each) => each.from >= low && each.to <= high),
  );
  decorations = decorations.add(tr.doc, decorate(tr.doc, low, high, language));
  return { language, decorations };
}

/**
 * The blocks that may hold a language under every range of the selection, each once and in order: a choice of
 * cells is a range for each cell, of which `from` and `to` alone name one.
 */
export function languageBlocks(state: EditorState): { pos: number; node: PMNode }[] {
  const found: { pos: number; node: PMNode }[] = [];
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!holdsLanguage(node)) return true;
      if (!found.some((each) => each.pos === pos)) found.push({ pos, node });
      // A paragraph, a heading or a caption holds text and no block: nothing to look into.
      return false;
    });
  }
  return found.sort((a, b) => a.pos - b.pos);
}

/** The decorations a state draws: for the tests, which compare them with a whole marking. */
export const languageDecorations = (state: EditorState) => key.getState(state)?.decorations;

declare module '@tiptap/core' {
  interface Storage {
    languages: LanguageSettings;
  }
  interface Commands<ReturnType> {
    languages: {
      /** The document's language and the spelling check, as the page holds them. Changes nothing in the document. */
      setDocumentLanguage: (settings: LanguageSettings) => ReturnType;
      /** A writer's choice of language for the blocks of the selection that can hold one; null is "Automatic". */
      setBlockLanguage: (tag: LanguageTag | null) => ReturnType;
    };
  }
}

export const Languages = Extension.create<Record<string, never>, LanguageSettings>({
  name: 'languages',
  addStorage() {
    return { language: null, spellcheck: null };
  },
  addGlobalAttributes() {
    return [
      {
        types: [...LANGUAGE_BLOCKS],
        attributes: {
          lang: {
            default: null,
            parseHTML: (element) => languageTag(element.getAttribute('data-lang')),
            // `lang` for the reader; `data-lang` so that HTML read back keeps the choice.
            renderHTML: (attributes) => {
              const tag = languageTag(attributes.lang);
              return tag ? { 'data-lang': tag, lang: tag } : {};
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setDocumentLanguage:
        (settings) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            this.storage.language = languageTag(settings.language);
            this.storage.spellcheck = settings.spellcheck;
            // No step: the plugin reads the storage, and the root's attributes are drawn again.
            tr.setMeta(key, true);
          }
          return true;
        },
      setBlockLanguage:
        (tag) =>
        ({ tr, state, dispatch }) => {
          // A value outside the list is refused, and nothing is written: it is not "Automatic".
          const chosen = languageTag(tag);
          if (tag !== null && !chosen) return false;
          const found = languageBlocks(state);
          if (dispatch) {
            for (const { pos, node } of found) {
              // One attribute of the block and nothing else of it: a writer typing in it keeps their words.
              if (languageTag(node.attrs.lang) !== chosen) tr.setNodeAttribute(pos, 'lang', chosen);
            }
          }
          return found.length > 0;
        },
    };
  },
  addProseMirrorPlugins() {
    const settings = this.storage;
    return [
      new Plugin<State>({
        key,
        state: {
          init: (_config, state: EditorState) => whole(state.doc, settings.language),
          apply: (tr, was) => nextLanguages(tr, was, settings.language),
        },
        props: {
          decorations: (state) => key.getState(state)?.decorations,
          // "" is an unknown language: the text does not take the page's English (NFR-I18-02).
          attributes: (): Record<string, string> => ({
            lang: settings.language ?? '',
            ...(settings.spellcheck === null ? {} : { spellcheck: String(settings.spellcheck) }),
          }),
        },
      }),
    ];
  },
});
