import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Source pins for the narrow widths. No phone project exists in the end-to-end suite. The row under the title is
// /4's wrapping row at every width, and under 760px each of its lines starts at the text's edge (the owner's choice,
// 11 December 2026, which keeps the edge of the narrow-widths walk, N-4, and not its one control to a line). The
// room round the text on a phone is the design package's sheet (it replaces N-2's padding).
const sheet = readFileSync('src/app/(app)/documents/[id]/editor.module.css', 'utf8');
const page = readFileSync('src/app/(app)/documents/[id]/page.tsx', 'utf8');

describe('the document page at narrow widths', () => {
  // A package Cluster sets `align-items` by its own selector, which outranked an app class (the first N-4 miss).
  it("has a row of the app's own box, which wraps and ends its controls at the end edge", () => {
    expect(page).toMatch(/<div className=\{editor\.working\}/);
    expect(page).not.toMatch(/<Cluster/);
    const row = /\n\.working \{([^}]*)\}/.exec(sheet)?.[1] ?? '';
    expect(row).toMatch(/display: flex;/);
    expect(row).toMatch(/flex-wrap: wrap;/);
    expect(row).toMatch(/align-items: center;/);
    expect(row).toMatch(/min-block-size: var\(--sp-8\);/);
    const end = /\n\.workingEnd \{([^}]*)\}/.exec(sheet)?.[1] ?? '';
    expect(end).toMatch(/flex-wrap: wrap;/);
    expect(end).toMatch(/margin-inline-start: auto;/);
  });

  it("starts each line of the row at the text's edge on a phone", () => {
    expect(sheet).toMatch(
      /@media screen and \(max-width: 759px\) \{\s*\.workingEnd \{\s*justify-content: flex-start;\s*margin-inline-start: var\(--sp-0\);\s*\}\s*\}/,
    );
    // Whichever control begins a line has what is seen of it on the edge, by the package's own `edge`; and the gap
    // gives the second back what it gave up beside the first.
    const dir = 'src/app/(app)/documents/[id]/';
    expect(readFileSync(`${dir}sharing-link.tsx`, 'utf8')).toMatch(
      /<ButtonLink variant="quiet" edge="start"/,
    );
    expect(readFileSync(`${dir}export-draft.tsx`, 'utf8')).toMatch(
      /<Button\s+variant="quiet"\s+edge="start"/,
    );
    expect(sheet).toContain('gap: var(--sp-3) calc(var(--sp-3) * 2 + 1px);');
  });

  // The writer's measure is the reader's: the Insert control's room hangs in the sheet's margin.
  it('keeps the Insert room, in the margin of the sheet as far as there is one', () => {
    expect(sheet).toMatch(/\.writable \{\s*padding-inline-end: var\(--sp-8\);/);
    // As far as the sheet's own inset, which is 16px on a phone.
    expect(sheet).toContain('margin-inline-end: calc(-1 * min(var(--sp-8), var(--ekd-sheet-inset)));');
  });

  // Up to 459px the package wraps the toolbar itself (0.52.0), so the app's scroller starts above that.
  it('scrolls the toolbar sideways from 460px to 767px, and leaves W-8 alone above it (N-3)', () => {
    const sheet = readFileSync('src/app/(app)/documents/[id]/editor.module.css', 'utf8');
    const tsx = readFileSync('src/app/(app)/documents/[id]/selection-toolbar.tsx', 'utf8');
    expect(sheet).toMatch(/\.toolbarScroll,\s*\.toolbarTrack \{\s*display: contents;/);
    const phone =
      /@media \(min-width: 459\.02px\) and \(max-width: 767\.98px\) \{\s*\.toolbarScroll \{([^}]*)\}/.exec(
        sheet,
      )?.[1] ?? '';
    expect(phone).toMatch(/overflow-x: auto/);
    expect(phone).toMatch(/mask-image: linear-gradient/);
    expect(sheet).toMatch(/inline-size: max-content;\s*max-inline-size: 100%;/);
    expect(tsx).toMatch(
      /styles\.toolbarScroll[\s\S]*styles\.toolbarTrack[\s\S]*<Toolbar label="Formatting" floating>/,
    );
  });
});
