// The top bar of the signed-in pages (D645, D667, D668): what it holds in each state, its names, and the
// rules of its stylesheet that a source can hold. What it measures in a browser is in the end-to-end specs.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useParams: () => ({}),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

const { ShellHeader, NotificationsName } = await import('../../src/app/(app)/shell-header.tsx');
const tsx = readFileSync('src/app/(app)/shell-header.tsx', 'utf8');
const css = readFileSync('src/app/(app)/shell.module.css', 'utf8');

const text = (markup: string) => markup.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, '|');
const items = (feedback: boolean) => {
  const markup = renderToStaticMarkup(createElement(ShellHeader, { feedback, name: 'Eleni Markou' }));
  return [...markup.matchAll(/<button[^>]*role="menuitem"[^>]*>(.*?)<\/button>/gs)].map((each) =>
    text(each[1] ?? '').replace(/\|/g, ''),
  );
};

describe('the account menu', () => {
  it('holds the settings, the appearance and Sign out, in that order', () => {
    expect(items(false)).toEqual(['Account settings', 'Appearance', 'Sign out']);
  });

  it('holds "Send feedback" before Sign out only where the switch is on (FR-AU-60)', () => {
    expect(items(true)).toEqual(['Account settings', 'Appearance', 'Send feedback', 'Sign out']);
  });

  // WCAG 2.5.3: a person who speaks to the page says what they see on the button, which is the avatar's letters, so
  // the name begins with exactly those. A name that is missing reaches the header as an empty one (./layout.tsx):
  // the picture is then blank, and the name says what the button is for.
  it.each([
    ['of two words', 'Eleni Markou', 'EM', 'EM Account: Eleni Markou'],
    ['of one word', 'eleni', 'E', 'E Account: eleni'],
    ['in Greek', 'Μαρία Παπαδοπούλου', 'ΜΠ', 'ΜΠ Account: Μαρία Παπαδοπούλου'],
    // A space at either end is no part of a computed name.
    ['that is empty or missing', '', '', ' Account: '],
    ['of spaces alone', '  ', '', ' Account:   '],
  ])('is opened by a button named for the account, for a name %s', (_, name, letters, label) => {
    const markup = renderToStaticMarkup(createElement(ShellHeader, { feedback: false, name }));
    expect(markup).toContain(`<span class="ekd-avatar-letters">${letters}</span>`);
    expect(markup.match(/<button[^>]*aria-label="([^"]*Account:[^"]*)"/)?.[1]).toBe(label);
  });

  it("hangs the package's one appearance panel from that button, with no trigger of its own", () => {
    expect(tsx.match(/<AppearanceMenu/g)).toHaveLength(1);
    expect(tsx).toMatch(/<AppearanceMenu open=\{appearance\}[^>]*anchorRef=\{account\}/);
    expect(tsx).not.toMatch(/appearance-|ekd-|NavDrawer/);
  });
});

describe('the unread count', () => {
  const name = (unread: number) => text(renderToStaticMarkup(createElement(NotificationsName, { unread })));

  it('stands after the word, as part of the name of the link', () => {
    expect(name(3)).toMatch(/^\|Notifications\|+ \|+3 unread\|+$/);
  });

  it('is not drawn where nothing is unread', () => {
    expect(name(0)).toBe('|Notifications|');
  });
});

describe('what is announced', () => {
  const markup = renderToStaticMarkup(createElement(ShellHeader, { feedback: false, name: 'Eleni Markou' }));

  it('has the region of a sign-out in the page before it speaks, and empty', () => {
    expect(markup).toMatch(/<p aria-live="polite"[^>]*><\/p>/);
    // Not a status role: the pages' own statements hold that alone.
    expect(markup).not.toContain('role="status"');
  });

  it('hides the running head, which repeats the heading of the page', () => {
    expect(markup).toMatch(/data-page-bar=""/);
    expect(tsx).toMatch(/className=\{styles\.head\}[^>]*aria-hidden="true"/);
  });
});

describe('the stylesheet of the bar', () => {
  const rule = (media: string) => css.slice(css.indexOf(media));

  it('folds the words to their icons on a phone and while a person writes, and keeps their names', () => {
    const writing = /\.top\[data-writing\] \.word \{([^}]*)\}/.exec(css)?.[1] ?? '';
    const phone = /\.word \{([^}]*)\}/.exec(rule('@media (max-width: 759.98px)'))?.[1] ?? '';
    for (const body of [writing, phone]) {
      expect(body).toContain('clip-path: inset(50%)');
      expect(body).not.toMatch(/display: none|visibility/);
    }
  });

  it('is sticky, and the token is its whole height, its rule included', () => {
    expect(css).toMatch(/\.top \{\s*position: sticky;/);
    expect(css).toContain('min-block-size: calc(var(--topbar-h) - 1px)');
    expect(readFileSync('src/app/scale.css', 'utf8')).toContain(
      '--topbar-h: calc(52px * var(--scale) + 1px);',
    );
  });

  // WCAG 2.4.11: a fault inside the sticky bar covered focused controls.
  it('states a refused sign-out outside the sticky bar', () => {
    expect(tsx.indexOf('<FormFault')).toBeGreaterThan(tsx.indexOf('</header>'));
  });

  // The sheet's width: 64 characters of the writing serif and its room, which the status line's row states alike.
  it('stands on the sheet’s edges on the page of a document, as the status line does', () => {
    const line = readFileSync('src/app/(app)/documents/[id]/status-line.module.css', 'utf8');
    // Laid out on several lines or one: the same declaration. The end margin is the sheet's own where no document
    // has a margin view (two steps of 32px, its inset).
    const flat = (sheet: string) => sheet.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')');
    for (const width of [
      'max-inline-size: min(calc(64ch + 2 * var(--sp-7) + var(--ekd-sheet-margin, calc(2 * var(--sp-7)))), calc(100% - 2 * var(--sp-6)));',
      'max-inline-size: min(calc(64ch + 2 * var(--sp-8)), calc(100% - 2 * var(--sp-6)));',
    ]) {
      expect(flat(css)).toContain(width);
      expect(flat(line)).toContain(width);
    }
    for (const sheet of [css, line]) {
      expect(sheet).toMatch(/font-family: var\(--font-serif\);\s*font-size: var\(--fs-writing\);/);
    }
  });

  it('stills the fade of the running head for a person who asks for less motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.headRow \{\s*transition: none;/);
  });
});
