import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = 'src/app/(app)/documents/[id]/';
const page = readFileSync(`${dir}page.tsx`, 'utf8');
const exportDraft = readFileSync(`${dir}export-draft.tsx`, 'utf8');
const editor = readFileSync(`${dir}editor.tsx`, 'utf8');

describe('the document header row (modernisation A2)', () => {
  it('draws Sharing as a quiet ButtonLink and Export as a quiet Button, with the labels unchanged', () => {
    expect(page).toMatch(
      /<ButtonLink variant="quiet" href=\{`\/documents\/\$\{document\.id\}\/sharing`\}>\s*Sharing\s*<\/ButtonLink>/,
    );
    expect(exportDraft).toMatch(/<Button\s+variant="quiet"/);
    expect(exportDraft).toContain("const LABEL = 'Export as Markdown';");
  });

  it('keeps the order title, Sharing, Export, people, then the status line (D646)', () => {
    // The title is its own line, the controls one row under it. The row is the app's own box (`titleRow`), a
    // column below 768px only (narrow-widths walk N-4); the one row from 768px up is what the pin guards.
    expect(page).toMatch(
      /<Stack gap=\{3\}>\s*\{\/\*[^]*?<DocumentTitle[^]*?<div className=\{styles\.titleRow\}>/,
    );
    const order = [
      '<DocumentTitle',
      'href={`/documents/${document.id}/sharing`}',
      '<ExportDraft',
      'id={PEOPLE_SLOT}',
      'id={STATUS_SLOT}',
    ].map((s) => page.indexOf(s));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('puts the sync status in its place in the status line', () => {
    expect(editor).toContain('document.getElementById(STATUS_SLOT)');
  });
});
