import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = 'src/app/(app)/documents/[id]/';
const css = readFileSync(`${dir}editor.module.css`, 'utf8');
const page = readFileSync(`${dir}page.tsx`, 'utf8');
const title = readFileSync(`${dir}document-title.tsx`, 'utf8');
const editor = readFileSync(`${dir}editor.tsx`, 'utf8');
const pages = readFileSync('src/app/pages.module.css', 'utf8');

describe('the document sheet (/4 adoption A3)', () => {
  it("is the design package's sheet and title, and the app draws no sheet of its own", () => {
    expect(page).toContain('<div className="ekd-sheet" data-sheet="">');
    expect(title).toContain("const TITLE = 'ekd-document-title';");
    expect(css).not.toMatch(/\.sheet\b/);
    expect(css + pages).not.toMatch(/\.ekd-|--ekd-sheet/);
  });

  // The sheet's width is 64 characters of the face it sets, so what is drawn in it must be given the interface's.
  it("puts the interface's type back inside the sheet", () => {
    expect(page).toMatch(/data-sheet="">\s*<div className=\{editor\.within\}>/);
    expect(css).toMatch(/\.within \{\s*font-family: var\(--font-sans\);\s*font-size: var\(--fs-base\);/);
  });

  it('stands in the middle of a page that is not held to the column of the other pages', () => {
    expect(pages).toMatch(/\.page:has\(> \[data-sheet\]\) \{\s*max-inline-size: none;/);
    expect(pages).toMatch(/\.page > \[data-sheet\] \{\s*margin-inline: auto;/);
  });

  // W-15. The sheet is the page's element, so the editor listens to it.
  it('takes a press under the text as a press on the text, with no role or tab stop', () => {
    expect(editor).toContain("closest<HTMLElement>('[data-sheet]')");
    expect(editor).toContain('!target.contains(text)');
    expect(editor).toContain('event.clientY < text.getBoundingClientRect().top');
    expect(page).not.toMatch(/data-sheet=""[^>]*(role|tabIndex)=/);
  });

  // WCAG 1.4.10, 2.4.11: three bars would leave a narrow or a low window little of the text.
  it('keeps the row under the top bar only where the window has room for it', () => {
    expect(css).toMatch(
      /@media screen and \(min-width: 760px\) and \(min-height: 30rem\) \{\s*\.working \{\s*position: sticky;/,
    );
    expect(css.match(/position: sticky/g)).toHaveLength(1);
  });

  it('prints the mark and neither the controls nor the hint', () => {
    expect(css).toMatch(
      /\.working > \.people,\s*\.working > \.workingEnd,\s*\.hint,\s*\.reader,\s*\.picker \{\s*display: none;/,
    );
  });
});
