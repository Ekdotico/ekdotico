// Languages (slice A10 of the /4 adoption; register D658, D657, and the answer to Q106): the inspector's Language
// section, the language of the document kept on the server and told to the other tabs, the language of a block, and the
// browser's spelling check as a reading setting. Against the real collaboration server, which this file starts and
// stops, so it waits for the last of the files that start one (playwright.config.ts). The words are written out here and
// not taken from the code under test.
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures.ts';
import { newPerson, signUp, type Person } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { accept, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const box = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const show = (page: Page) => page.getByRole('button', { name: 'Show inspector' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Inspector' });
const status = (page: Page, words: string | RegExp) => page.getByRole('button', { name: words });
const language = (scope: ReturnType<Page['locator']>) => scope.getByRole('region', { name: 'Language' });
const WIDE = 1920;

const GREEK = 'Η γλώσσα του κειμένου είναι η ελληνική.';
const ENGLISH = 'The language of this line is English.';

async function ensureOpen(page: Page) {
  if (await show(page).isVisible()) await show(page).click();
  await expect(box(page)).toBeVisible();
}

async function enter(page: Page, person: Person = newPerson()) {
  await signUp(page, person);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  return person;
}

async function opened(page: Page) {
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await expect(text(page)).toBeVisible();
  await expect(status(page, 'In sync')).toBeVisible();
}

async function choose(scope: ReturnType<Page['locator']>, page: Page, list: string, option: string) {
  await language(scope).getByRole('combobox', { name: list }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

/** Two paragraphs, Greek then English, the Greek one holding a link that opens a new tab. */
async function write(page: Page) {
  await text(page).click();
  await text(page).evaluate(
    (element, [greek, english]) =>
      (
        element as unknown as { editor: { commands: { setContent(html: string, options: unknown): void } } }
      ).editor.commands.setContent(
        `<p>${greek} <a href="https://example.org/">σύνδεσμος</a></p><p>${english}</p>`,
        { emitUpdate: true },
      ),
    [GREEK, ENGLISH],
  );
  await expect(status(page, 'In sync')).toBeVisible();
}

const paragraph = (page: Page, words: string) => text(page).locator('p', { hasText: words });

test('a writer sets the language of the document and of a paragraph, and the browser spelling check', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await write(page);
  await ensureOpen(page);

  // A new document has no language, and says so: the text is marked unknown, not left to inherit the page's English.
  const section = language(box(page));
  await expect(section.getByRole('heading', { level: 3, name: 'Language' })).toBeVisible();
  await expect(section.getByRole('combobox', { name: 'Document language' })).toHaveText(/Not set/);
  await expect(text(page)).toHaveAttribute('lang', '');
  await expect(text(page)).toHaveAttribute('spellcheck', 'true');
  // The title is the document's, in the field of a writer who may rename it as well (Domico 0.56.0).
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveAttribute('lang', '');

  // Greek script is marked Greek where the writer chose nothing; Latin script is left unmarked. Nothing is stored.
  await expect(paragraph(page, GREEK)).toHaveAttribute('lang', 'el');
  await expect(paragraph(page, GREEK)).not.toHaveAttribute('data-lang', /.*/);
  await expect(paragraph(page, ENGLISH)).not.toHaveAttribute('lang', /.*/);
  // The hidden notice of a link in the Greek paragraph is in Greek (the carried item of slice A0).
  const notice = await paragraph(page, GREEK)
    .locator('a')
    .evaluate((link) => getComputedStyle(link, '::after').content);
  expect(notice).toContain('ανοίγει σε νέα καρτέλα');

  // The cursor's paragraph: "Automatic (Greek)" where the script is Greek.
  await paragraph(page, GREEK).click();
  await expect(section.getByRole('combobox', { name: 'This paragraph' })).toHaveText(/Automatic \(Greek\)/);
  await paragraph(page, ENGLISH).click();
  await expect(section.getByRole('combobox', { name: 'This paragraph' })).toHaveText(/^\s*Automatic\s*$/);

  // The writer's choice for the paragraph is kept with it, and wins over what the script says.
  await choose(box(page), page, 'This paragraph', 'French');
  await expect(paragraph(page, ENGLISH)).toHaveAttribute('lang', 'fr');
  await expect(paragraph(page, ENGLISH)).toHaveAttribute('data-lang', 'fr');
  await expect(status(page, 'In sync')).toBeVisible();

  // The document's language, kept on the server.
  await choose(box(page), page, 'Document language', 'English');
  await expect(text(page)).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveAttribute('lang', 'en');
  // The browser's spelling check, kept in this browser.
  await section.getByRole('checkbox', { name: 'Check spelling' }).uncheck();
  await expect(text(page)).toHaveAttribute('spellcheck', 'false');

  await page.reload();
  await expect(status(page, 'In sync')).toBeVisible();
  await ensureOpen(page);
  await expect(text(page)).toHaveAttribute('lang', 'en');
  await expect(text(page)).toHaveAttribute('spellcheck', 'false');
  await expect(language(box(page)).getByRole('combobox', { name: 'Document language' })).toHaveText(
    /English/,
  );
  await expect(language(box(page)).getByRole('checkbox', { name: 'Check spelling' })).not.toBeChecked();
  await expect(paragraph(page, ENGLISH)).toHaveAttribute('lang', 'fr');
  // A Greek paragraph in an English document is still marked Greek.
  await expect(paragraph(page, GREEK)).toHaveAttribute('lang', 'el');

  // Cleared again: back to no language, not to English.
  await choose(box(page), page, 'Document language', 'Not set');
  await expect(text(page)).toHaveAttribute('lang', '');
  await paragraph(page, ENGLISH).click();
  await expect(language(box(page)).getByRole('combobox', { name: 'This paragraph' })).toHaveText(/French/);
  await choose(box(page), page, 'This paragraph', 'Automatic');
  await expect(paragraph(page, ENGLISH)).not.toHaveAttribute('lang', /.*/);
  await expect(paragraph(page, ENGLISH)).not.toHaveAttribute('data-lang', /.*/);
});

test('blocks of differing languages show none as theirs, and "Automatic" then clears them all', async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await write(page);
  await ensureOpen(page);
  await paragraph(page, ENGLISH).click();
  await choose(box(page), page, 'This paragraph', 'French');
  await expect(paragraph(page, ENGLISH)).toHaveAttribute('data-lang', 'fr');

  // Both paragraphs: the Greek one on Automatic, the other French.
  await text(page).evaluate((element) =>
    (element as unknown as { editor: { commands: { selectAll(): void } } }).editor.commands.selectAll(),
  );
  const list = language(box(page)).getByRole('combobox', { name: 'This paragraph' });
  await expect(list).toHaveText('');
  await list.click();
  // No option is theirs; and as their letters differ, "Automatic" names no one language.
  await expect(page.getByRole('option', { selected: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Automatic', exact: true }).click();
  await expect(paragraph(page, ENGLISH)).not.toHaveAttribute('data-lang', /.*/);
  await expect(paragraph(page, GREEK)).not.toHaveAttribute('data-lang', /.*/);
  // The Greek one is read as Greek again by its letters.
  await expect(paragraph(page, GREEK)).toHaveAttribute('lang', 'el');
});

test('another open tab takes the language of the document without a reload, and a reader sees no control', async ({
  page,
  browser,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  const id = await shareNew(page);
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await write(page);

  const viewer = newPerson();
  const context = await browser.newContext({ viewport: { width: WIDE, height: 900 } });
  try {
    const theirs = await context.newPage();
    await enter(theirs, viewer);
    await page.goto(`/documents/${id}/sharing`);
    await invite(page, [viewer.email], 'Viewer');
    await accept(theirs, viewer.email, id);
    await expect(status(theirs, 'In sync')).toBeVisible();
    await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
    await expect(text(theirs)).toHaveAttribute('lang', '');
    // A reader's text carries no spelling setting of its own: nothing to check where nothing is typed.
    await expect(text(theirs)).not.toHaveAttribute('spellcheck', /.*/);

    // The writer's second tab of the same document.
    const second = await page.context().newPage();
    await second.setViewportSize({ width: WIDE, height: 900 });
    await second.goto(`/documents/${id}`);
    await expect(status(second, 'In sync')).toBeVisible();

    await page.goto(`/documents/${id}`);
    await expect(status(page, 'In sync')).toBeVisible();
    await ensureOpen(page);
    await choose(box(page), page, 'Document language', 'Greek');
    await expect(text(page)).toHaveAttribute('lang', 'el');

    // Told by the server, and read again under each account's own rights: no reload by hand.
    await expect(text(second)).toHaveAttribute('lang', 'el');
    await expect(text(theirs)).toHaveAttribute('lang', 'el');
    // In a Greek document the Greek paragraph needs no mark of its own.
    await expect(paragraph(theirs, GREEK)).not.toHaveAttribute('lang', /.*/);

    await ensureOpen(theirs);
    await expect(box(theirs).getByRole('heading', { level: 2, name: 'Document' })).toBeVisible();
    await expect(language(box(theirs))).toHaveCount(0);
    await expect(box(theirs).getByRole('combobox')).toHaveCount(0);
    await second.close();
  } finally {
    await context.close();
  }
});

test('an Editor who may not rename the document sees its language as words, and still sets a paragraph’s', async ({
  page,
  browser,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  const id = await shareNew(page);
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await write(page);

  const editor = newPerson();
  const context = await browser.newContext({ viewport: { width: WIDE, height: 900 } });
  try {
    const theirs = await context.newPage();
    await enter(theirs, editor);
    await page.goto(`/documents/${id}/sharing`);
    // An Editor, who by default may not rename the document (FR-ED-44), and so may not set its language.
    await invite(page, [editor.email], 'Editor');
    await accept(theirs, editor.email, id);
    await expect(status(theirs, 'In sync')).toBeVisible();
    await expect(text(theirs)).not.toHaveAttribute('aria-readonly', 'true');
    await page.goto(`/documents/${id}`);
    await expect(status(page, 'In sync')).toBeVisible();
    await ensureOpen(theirs);
    const section = language(box(theirs));
    // Shown as the title is shown to them: words, and no control that would fail on a press.
    // A group named by its label, holding the value as text: the package's read-only field, drawn as the lists beside it.
    const shown = section.getByRole('group', { name: 'Document language' });
    await expect(shown).toHaveText('Document languageNot set');
    await expect(shown.locator('input, select, textarea, button, a[href], [tabindex], [role]')).toHaveCount(
      0,
    );
    await expect(section.getByRole('combobox', { name: 'Document language' })).toHaveCount(0);
    await expect(section.getByRole('textbox', { name: 'Document language' })).toHaveCount(0);
    await expect(section.getByRole('term')).toHaveCount(0);
    // Drawn as the read-only field is: a dashed boundary, as tall as the lists beside it.
    await expect(shown.getByText('Not set', { exact: true })).toHaveCSS('border-top-style', 'dashed');
    await expect(section.getByRole('checkbox', { name: 'Check spelling' })).toBeVisible();

    // The language of a paragraph is part of the text, which they edit.
    await paragraph(theirs, ENGLISH).click();
    await choose(box(theirs), theirs, 'This paragraph', 'German');
    await expect(paragraph(theirs, ENGLISH)).toHaveAttribute('lang', 'de');
    await expect(paragraph(page, ENGLISH)).toHaveAttribute('lang', 'de');

    // The Owner sets the document's language: the Editor's words follow, without a reload.
    await ensureOpen(page);
    await choose(box(page), page, 'Document language', 'French');
    await expect(text(theirs)).toHaveAttribute('lang', 'fr');
    await expect(section.getByRole('group', { name: 'Document language' })).toHaveText(
      'Document languageFrench',
    );
  } finally {
    await context.close();
  }
});

test('under 1100px the dialog holds the same Language section, and axe finds nothing on it in either scheme', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1000, height: 800 });
  await enter(page);
  await opened(page);
  await write(page);
  await paragraph(page, GREEK).click();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await show(page).click();
    await expect(dialog(page)).toBeVisible();
    const section = language(dialog(page));
    await expect(section.getByRole('heading', { level: 4, name: 'Language' })).toBeVisible();
    await expect(section.getByRole('combobox', { name: 'Document language' })).toBeVisible();
    await expect(section.getByRole('combobox', { name: 'This paragraph' })).toHaveText(/Automatic \(Greek\)/);
    await expect(section.getByRole('checkbox', { name: 'Check spelling' })).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((each) => each.playState !== 'running'));
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      violations.map((each) => `${each.id}: ${each.nodes.map((node) => node.target.join(' ')).join(', ')}`),
      scheme,
    ).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  }
});
