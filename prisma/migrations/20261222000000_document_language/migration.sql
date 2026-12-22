-- D658: the language of the whole document, kept with it on the server. No default and no backfill: a
-- document has no language until a writer sets one (NFR-I18-02; the answer to Q106 of 4 December 2026).
ALTER TABLE "Document" ADD COLUMN     "language" TEXT;

-- The six tags a writer may choose (`LANGUAGE_TAGS`, src/app/(app)/documents/[id]/languages.ts), or none.
ALTER TABLE "Document" ADD CONSTRAINT "Document_language_known" CHECK ("language" IS NULL OR "language" IN ('en', 'el', 'fr', 'de', 'it', 'es'));
