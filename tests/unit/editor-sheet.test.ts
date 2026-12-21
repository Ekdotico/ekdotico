import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = 'src/app/(app)/documents/[id]/';
const css = readFileSync(`${dir}editor.module.css`, 'utf8');
const page = readFileSync(`${dir}page.tsx`, 'utf8');
const title = readFileSync(`${dir}document-title.tsx`, 'utf8');
const editor = readFileSync(`${dir}editor.tsx`, 'utf8');
const pages = readFileSync('src/app/pages.module.css', 'utf8');
const shell = readFileSync('src/app/(app)/shell.module.css', 'utf8');
const line = readFileSync(`${dir}status-line.module.css`, 'utf8');

describe('the document sheet (/4 adoption A3)', () => {
  it("is the design package's sheet and title, and the app draws no sheet of its own", () => {
    expect(page).toContain('<div className="ekd-sheet" data-sheet="">');
    expect(title).toContain("const TITLE = 'ekd-document-title';");
    expect(css).not.toMatch(/\.sheet\b/);
    // The app may read the sheet's inset, to place against it. It sets one thing of the sheet's: the end margin
    // the package offers an application for notes (its one optional property), once, for the margin view.
    expect(css + pages).not.toMatch(/\.ekd-|--ekd-sheet(?!-margin\b)[\w-]*\s*:/);
    expect((css + pages).match(/--ekd-sheet-margin\s*:/g)).toHaveLength(1);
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
      /@media screen and \(min-width: 759\.02px\) and \(min-height: 30rem\) \{\s*\.working \{\s*position: sticky;/,
    );
    expect(css.match(/position: sticky/g)).toHaveLength(1);
  });

  // The package places its menus and lists between the elements marked `data-page-bar`. A row so marked sent the
  // account's menu below it, away from its button; /4 opens that menu and the list of blocks over the row.
  it("is not one of the bars the package's menus are placed between", () => {
    expect(page).toContain('<div className={editor.working} data-working-row="">');
    expect(page.match(/data-page-bar=""/g)).toHaveLength(1);
  });

  // Over the text, on the sheet's ground to the sheet's edges; and a control of it does not move the page.
  it('draws the stuck row over the text, and keeps its own controls from scrolling it', () => {
    const stuck =
      /@media screen and \(min-width: 759\.02px\) and \(min-height: 30rem\) \{([\s\S]*?)\n\}/.exec(
        css,
      )?.[1] ?? '';
    expect(stuck).toMatch(/z-index: 15;/);
    expect(stuck).toMatch(
      /inset-block-start: calc\(var\(--topbar-h\) - 1px\);\s*background: var\(--bg-surface\);/,
    );
    expect(stuck).toMatch(
      /\.working::before \{[^}]*inset-inline: calc\(-1 \* var\(--ekd-sheet-inset\)\);\s*background: var\(--bg-surface\);/,
    );
    // A pseudo-element with no `content` is not drawn: with `content: none` the stuck row's ground stopped at the
    // text's edge, and the text passed beside it in the sheet's margins.
    expect(stuck).toMatch(/\.working::before \{\s*content: '';\s*position: absolute;/);
    expect(stuck).toMatch(
      /:global\(html\):has\(\.working:focus-within\) \{\s*scroll-padding-block-start: var\(--topbar-h\) !important;/,
    );
  });

  // A collaborator's name hangs past the text: the sheet does not cut it, and the page does not widen.
  it("clips what runs past the side at the page's box, never at the sheet", () => {
    expect(pages).toMatch(
      /@media print, \(max-width: 1099px\) \{\s*\.page:has\(> \[data-sheet\]\) \{\s*overflow-x: clip;\s*\}\s*\}/,
    );
    expect(pages.match(/overflow(-x)?: clip/g)).toHaveLength(1);
  });

  // The package changes the sheet's form at 759px and 1099px, and what is placed against it changes with it.
  it("changes at the sheet's widths, and gives the bar's and the line's parts their own face again", () => {
    expect(css).toMatch(
      /@media screen and \(max-width: 759px\) \{\s*:global\(body\):has\(\.within\) \{\s*background: var\(--bg-surface\);/,
    );
    expect(pages).toMatch(
      /@media print, \(max-width: 759px\) \{\s*\.page:has\(> \[data-sheet\]\) \{\s*padding: var\(--sp-0\);/,
    );
    for (const each of [shell, line]) {
      expect(each).toMatch(/@media \(min-width: 759\.02px\) \{/);
      expect(each).toMatch(/@media \(min-width: 759\.02px\) and \(max-width: 1099px\) \{/);
    }
    expect(shell).toMatch(
      /:where\(\.top\[data-document\] \.bar > \*\) \{\s*font-family: var\(--font-sans\);/,
    );
    expect(line).toMatch(/:where\(\.inner > \*\) \{\s*font-family: var\(--font-sans\);/);
  });

  it('prints the mark and neither the controls nor the hint', () => {
    expect(css).toMatch(
      /\.working > \.people,\s*\.working > \.workingEnd,\s*\.hint,\s*\.reader,\s*\.tip,\s*\.wayBack,\s*\.picker,\s*\.toolbar,\s*\.controls,\s*\.resizeHint \{\s*display: none;/,
    );
  });
});
