// The language of a block of text (the /4 adoption, row v4-languages, decided by the owner on 3 December 2026;
// ported from ui-exploration's src/core/editor/languages.ts, the part that is the schema).
//
// THE SCHEMA ALONE (row v4-rollout-two-releases): a paragraph, a heading or a table's caption keeps a writer's
// choice of language, and draws it as `lang`, so that a screen reader and the browser read the block in it
// (WCAG 3.1.2). Nothing in the interface sets one yet. The document's own language, kept on the server, the
// detection of Greek and the commands are slice A10's.
import { Extension } from '@tiptap/core';

/** The languages a writer may choose, by BCP 47 tag. */
export const LANGUAGE_TAGS = ['en', 'el', 'fr', 'de', 'it', 'es'] as const;

/** The tag where it is one of the list, and null otherwise. */
export const languageTag = (given: unknown): string | null =>
  typeof given === 'string' && (LANGUAGE_TAGS as readonly string[]).includes(given) ? given : null;

/** The blocks that may hold a writer's choice of language. A footnote entry's attributes are held to its identifier on the server. */
export const LANGUAGE_BLOCKS = ['paragraph', 'heading', 'tableCaption'] as const;

export const Languages = Extension.create({
  name: 'languages',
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
});
