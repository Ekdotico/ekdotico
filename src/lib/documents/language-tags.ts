// The languages a writer may mark (D658): the list the editor's schema keeps for a block
// (src/app/(app)/documents/[id]/languages.ts), the route accepts for a document (./language.ts), and the database holds
// the column to (the migration `document_language`). A module of its own and of nothing else, since the editor that
// reads it runs in the browser, where the database client cannot be built.

/** The languages a writer may choose, by BCP 47 tag: English, Greek, French, German, Italian, Spanish (D658). */
export const LANGUAGE_TAGS = ['en', 'el', 'fr', 'de', 'it', 'es'] as const;
export type LanguageTag = (typeof LANGUAGE_TAGS)[number];

/** The tag where it is one of the list, and null otherwise. */
export const languageTag = (given: unknown): LanguageTag | null =>
  typeof given === 'string' && (LANGUAGE_TAGS as readonly string[]).includes(given)
    ? (given as LanguageTag)
    : null;
