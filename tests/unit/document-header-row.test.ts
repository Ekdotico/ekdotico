import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = 'src/app/(app)/documents/[id]/';
const page = readFileSync(`${dir}page.tsx`, 'utf8');
const sharing = readFileSync(`${dir}sharing-link.tsx`, 'utf8');
const exportDraft = readFileSync(`${dir}export-draft.tsx`, 'utf8');
const editor = readFileSync(`${dir}editor.tsx`, 'utf8');

describe('the document header row (/4 adoption A3)', () => {
  it('draws Sharing as a quiet ButtonLink and Export as a quiet Button, with the labels unchanged', () => {
    expect(sharing).toMatch(
      /<ButtonLink variant="quiet" edge="start" icon=\{UsersIcon\} href=\{`\/documents\/\$\{documentId\}\/sharing`\}>\s*Sharing\s*<\/ButtonLink>/,
    );
    expect(exportDraft).toMatch(/<Button\s+variant="quiet"/);
    expect(exportDraft).toContain("const LABEL = 'Export as Markdown';");
  });

  it('keeps the order title, mark, people, Sharing, Export, then the status line (D646)', () => {
    const order = [
      '<DocumentTitle',
      'id={EXPORT_SAYS}',
      // Where the contents menu is drawn: first in the row, as on /4 (D1062).
      'id={CONTENTS_SLOT}',
      '<Tooltip content={NOT_RECORDED_EXPLANATION}>',
      'id={PEOPLE_SLOT}',
      '<SharingLink',
      '<ExportDraft',
      'id={STATUS_SLOT}',
      '<DocumentView',
    ].map((s) => page.indexOf(s));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  // The row stays over the text as it scrolls: a fault inside it would grow it over what a person is reading.
  it('says what the export says above the row, and not in it', () => {
    expect(exportDraft).toContain('createPortal(said, says)');
    // Found once this has been drawn (a snapshot is read again after it is committed), and drawn nowhere before it is
    // found: found while drawing, on a page reached inside the application, it was not yet there, and the region was
    // drawn in the row and then again, in its place, at the first press.
    expect(exportDraft).toMatch(
      /useSyncExternalStore\(\s*never,\s*\(\) => document\.getElementById\(EXPORT_SAYS\),\s*\(\) => null,\s*\)/,
    );
    expect(exportDraft).toContain('{says ? createPortal(said, says) : null}');
  });

  it('puts the sync status in its place in the status line', () => {
    expect(editor).toContain('document.getElementById(STATUS_SLOT)');
  });
});
