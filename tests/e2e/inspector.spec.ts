// The settings box and focus on the line (slice A6 of the /4 adoption; register D652, D661), against the real
// collaboration server, which this file starts and stops, so it waits for the last of the files that start one
// (playwright.config.ts). The words are written out here and not taken from the code under test. No width of a font
// and no key of one system's is asserted: the box's place is read from what is drawn, and the keys are Tab, Enter and
// Escape.
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as Y from 'yjs';
import { expect, test } from './fixtures.ts';
import { newPerson, signUp, type Person } from './account.ts';
import { connectAs, startCollab, stopCollab } from './collab.ts';
import { FRAGMENT_NAME } from '../../src/lib/collab/protocol.ts';
import { accept, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const box = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const show = (page: Page) => page.getByRole('button', { name: 'Show inspector' });
const hide = (page: Page) => page.getByRole('button', { name: 'Hide inspector' });
const status = (page: Page, words: string | RegExp) => page.getByRole('button', { name: words });

// The sheet is as wide as the design package makes it, which leaves the desk beside it too narrow for the box
// until the window is about 1650px wide; 1920px has room, and opens the box of itself (from 1600px).
const WIDE = 1920;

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

/** Puts a mark on the editor and on its element: a remount of either would make new ones, with no mark. */
async function mark(page: Page) {
  await text(page).evaluate((element) => {
    const held = element as unknown as { __kept?: boolean; editor: { __kept?: boolean } };
    held.__kept = true;
    held.editor.__kept = true;
  });
}
async function marked(page: Page) {
  return text(page).evaluate((element) => {
    const held = element as unknown as { __kept?: boolean; editor: { __kept?: boolean } };
    return held.__kept === true && held.editor.__kept === true;
  });
}

async function withTable(page: Page) {
  await text(page).click();
  await page.keyboard.type('Before the table.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  for (const row of [1, 2, 3]) {
    for (const column of ['a', 'b', 'c']) {
      await page.keyboard.type(`${column}${row}`);
      if (!(row === 3 && column === 'c')) await page.keyboard.press('Tab');
    }
  }
  await expect(text(page).locator('td')).toHaveCount(9);
}

test('the box opens and folds beside the sheet from 1100px, and the editor is never made again', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await text(page).click();
  await page.keyboard.type('Words that stay.');
  await mark(page);

  // Open of itself in a window this wide; the button is named for what it does.
  await expect(box(page)).toBeVisible();
  await expect(hide(page)).toBeVisible();
  await expect(box(page).getByRole('heading', { level: 2, name: 'Document' })).toBeVisible();
  // Beside the sheet, never over it.
  const sheet = (await page.locator('[data-sheet]').boundingBox())!;
  const drawn = (await box(page).boundingBox())!;
  expect(drawn.x).toBeGreaterThanOrEqual(sheet.x + sheet.width);
  expect(await marked(page)).toBe(true);

  await hide(page).click();
  await expect(box(page)).toHaveCount(0);
  await expect(show(page)).toBeFocused();
  expect(await marked(page)).toBe(true);
  await ensureOpen(page);
  await expect(box(page)).toBeVisible();

  // Across the breakpoint and back: under it nothing of the box is drawn, over it the box is as it was. Over 1100px
  // but with no room beside the sheet, the button is there and the box is not open, whatever was kept for the
  // docked one (the next test is that form).
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(box(page)).toHaveCount(0);
  await expect(show(page)).toBeVisible();
  expect(await marked(page)).toBe(true);
  await page.setViewportSize({ width: 1099, height: 900 });
  await expect(box(page)).toHaveCount(0);
  // The button stands in the row under the title instead, and opens the same settings in a dialog (the tests below).
  await expect(show(page)).toBeVisible();
  await expect(
    page.locator('[data-working-row]').getByRole('button', { name: 'Show inspector' }),
  ).toBeVisible();
  expect(await marked(page)).toBe(true);
  await page.setViewportSize({ width: 760, height: 900 });
  expect(await marked(page)).toBe(true);
  await page.setViewportSize({ width: WIDE, height: 900 });
  await expect(box(page)).toBeVisible();
  expect(await marked(page)).toBe(true);

  // The text is still the same editor's, and still writes.
  await text(page).click();
  await page.keyboard.type(' More.');
  await expect(text(page)).toContainText('More.');
  expect(await marked(page)).toBe(true);
});

test('where the desk is too narrow the box opens over the margin, only when asked, clear of the text', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 900 });
  await enter(page);
  await opened(page);
  await text(page).click();
  await page.keyboard.type('Words that stay.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a1');
  await expect(status(page, 'In sync')).toBeVisible();

  // Closed on every load, whatever was kept for the docked form, and the button is there from 1100px.
  await page.evaluate(() => window.localStorage.setItem('ekd:inspector', 'open'));
  await page.reload();
  await expect(text(page)).toBeVisible();
  await expect(show(page)).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await mark(page);

  // It never opens of itself on a table: the cursor in one leaves it closed.
  await text(page).locator('td').first().click();
  await expect(box(page)).toHaveCount(0);

  // Opened, at every width in question it is over the margin and clear of the text's measure, moves nothing, and
  // keeps the sheet as wide as it was (read from what is drawn, never from a width of a font).
  const sheetBefore = (await page.locator('[data-sheet]').boundingBox())!;
  const textBefore = (await text(page).boundingBox())!;
  await show(page).click();
  await expect(box(page)).toBeVisible();
  await expect(box(page).getByRole('heading', { level: 2, name: 'Table' })).toBeVisible();
  expect(await box(page).getByRole('separator').count()).toBe(0);
  const clearOfText = async (note: string) => {
    for (const width of [1100, 1280, 1366, 1440, 1536]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(box(page)).toBeVisible();
      const drawn = (await box(page).boundingBox())!;
      const measure = (await text(page).boundingBox())!;
      expect(
        drawn.x,
        `${note}, ${width}: the box starts after the text's measure ends`,
      ).toBeGreaterThanOrEqual(measure.x + measure.width);
      expect(drawn.x + drawn.width, `${note}, ${width}: the box is inside the window`).toBeLessThanOrEqual(
        width,
      );
      expect(await marked(page)).toBe(true);
    }
  };
  await clearOfText('footnotes shown');
  // In a window 720px high the box ends above the bar at the foot (or scrolls inside itself), as it does at 900.
  await page.setViewportSize({ width: 1280, height: 720 });
  const foot = (await status(page, 'In sync').boundingBox())!;
  const tall = (await box(page).boundingBox())!;
  expect(tall.y + tall.height).toBeLessThanOrEqual(foot.y);
  // Footnotes hidden: the notes go and the text keeps its width, so the box still covers the margin alone.
  await text(page).locator('p').first().click();
  await box(page).getByRole('radio', { name: 'Hidden' }).check({ force: true });
  await clearOfText('footnotes hidden');
  await box(page).getByRole('radio', { name: 'Shown' }).check({ force: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  const sheetAfter = (await page.locator('[data-sheet]').boundingBox())!;
  const textAfter = (await text(page).boundingBox())!;
  expect(sheetAfter.width).toBe(sheetBefore.width);
  expect(textAfter.x).toBe(textBefore.x);
  expect(textAfter.width).toBe(textBefore.width);

  // Not a dialog: the text takes the keyboard while it is open, and the box stays.
  expect(await page.locator('aside[aria-label="Inspector"]').getAttribute('aria-modal')).toBeNull();
  await text(page).locator('td').first().click();
  await page.keyboard.type('b');
  await expect(text(page)).toContainText('b');
  await expect(box(page)).toBeVisible();

  // Escape from the button closes it, and the focus is on the button.
  await show(page).or(hide(page)).focus();
  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveCount(0);
  await expect(show(page)).toBeFocused();

  // The button opens it and closes it again.
  await show(page).click();
  await expect(box(page)).toBeVisible();
  await hide(page).click();
  await expect(box(page)).toHaveCount(0);

  // Opened over the margin, then docked by a wider window, then narrow again: it is not open again by itself.
  await show(page).click();
  await expect(box(page)).toBeVisible();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(show(page)).toBeVisible();
  await expect(box(page)).toHaveCount(0);

  // Focus is never left under it: where it goes to what the box covers, the box closes.
  await show(page).click();
  await expect(box(page)).toBeVisible();
  await page.getByRole('button', { name: 'Find', exact: true }).focus();
  await expect(box(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeFocused();
  expect(await marked(page)).toBe(true);

  // Back where there is room: docked again, as it was kept (open), and still the same editor.
  await page.setViewportSize({ width: WIDE, height: 900 });
  await expect(box(page)).toBeVisible();
  expect(await marked(page)).toBe(true);
});

test('the box has a name, takes Tab after the text, and Escape in it returns to the text', async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await ensureOpen(page);
  const radio = box(page).getByRole('radio', { name: 'Loose' });
  await radio.focus();
  await page.keyboard.press('Escape');
  await expect(text(page)).toBeFocused();
  // The toggle comes after the text in the Tab order, and the box after the toggle.
  const order = await page.evaluate(() => {
    const textbox = document.querySelector('[role="textbox"][aria-label="Document text"]')!;
    const aside = document.querySelector('aside[aria-label="Inspector"]')!;
    return !!(textbox.compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
});

test('the separator has a value from the start, that of the width drawn, and takes the arrows, Home and End', async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await ensureOpen(page);
  const bar = page.getByRole('separator', { name: 'Resize inspector' });
  await expect(bar).toHaveAttribute('aria-valuenow', '15');
  // Its greatest value is what the desk lets be drawn, and not more.
  const sheet = (await page.locator('[data-sheet]').boundingBox())!;
  const desk = (WIDE - sheet.width) / 2;
  const most = Number(await bar.getAttribute('aria-valuemax'));
  expect(most * 16).toBeLessThanOrEqual(desk);
  expect(most).toBeGreaterThanOrEqual(12);
  await bar.focus();
  await page.keyboard.press('Home');
  await expect(bar).toHaveAttribute('aria-valuenow', '12');
  await page.keyboard.press('ArrowLeft');
  await expect(bar).toHaveAttribute('aria-valuenow', '13');
  await page.keyboard.press('End');
  await expect(bar).toHaveAttribute('aria-valuenow', String(most));
  // What is said is what is drawn.
  const drawn = (await box(page).boundingBox())!;
  expect(drawn.width).toBeLessThanOrEqual(desk);
});

test('the reading settings are kept in this browser, written to the page, and never to the document', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await text(page).click();
  await page.keyboard.type('A line to read.');
  await expect(status(page, 'In sync')).toBeVisible();
  await ensureOpen(page);
  const before = await text(page).evaluate((element) =>
    (element as unknown as { editor: { getJSON(): unknown } }).editor.getJSON(),
  );

  await box(page).getByRole('radio', { name: 'Loose' }).check({ force: true });
  await box(page).getByRole('radio', { name: 'Large' }).check({ force: true });
  await box(page).getByRole('radio', { name: 'Hidden' }).check({ force: true });
  const root = () =>
    page.evaluate(() => ({
      leading: document.documentElement.style.getPropertyValue('--ekd-leading-scale'),
      size: document.documentElement.style.getPropertyValue('--ekd-text-scale'),
      notes: document.documentElement.hasAttribute('data-notes-hidden'),
      kept: [
        localStorage.getItem('ekd:reading:leading'),
        localStorage.getItem('ekd:reading:size'),
        localStorage.getItem('ekd:reading:notes'),
      ],
    }));
  expect(await root()).toEqual({
    leading: '1.194',
    size: '1.15',
    notes: true,
    kept: ['loose', 'large', 'hidden'],
  });
  // A print is the document and not this reader's screen.
  await page.emulateMedia({ media: 'print' });
  expect((await root()).leading === '1.194' && (await root()).size === '1.15').toBe(true);
  expect(
    await page.evaluate(() => [
      getComputedStyle(document.documentElement).getPropertyValue('--ekd-leading-scale').trim(),
      getComputedStyle(document.documentElement).getPropertyValue('--ekd-text-scale').trim(),
    ]),
  ).toEqual(['1', '1']);
  await page.emulateMedia({ media: 'screen' });
  // The document is what it was, and nothing was sent.
  expect(
    await text(page).evaluate((element) =>
      (element as unknown as { editor: { getJSON(): unknown } }).editor.getJSON(),
    ),
  ).toEqual(before);

  // Held under 1100px, where the box is not drawn, and after the page is read again.
  await page.reload();
  await expect(text(page)).toBeVisible();
  expect(await root()).toEqual({
    leading: '1.194',
    size: '1.15',
    notes: true,
    kept: ['loose', 'large', 'hidden'],
  });
  await page.setViewportSize({ width: 800, height: 900 });
  expect((await root()).leading).toBe('1.194');

  // And taken off the page when the document is left.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Documents' }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await root()).toMatchObject({ leading: '', size: '', notes: false });
});

test('a table’s settings are the table menu’s, and a press in the box leaves the cursor in the text', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await withTable(page);
  await mark(page);
  await expect(box(page).getByRole('heading', { level: 2, name: 'Table' })).toBeVisible();
  for (const name of [
    'Add row above',
    'Add row below',
    'Add column left',
    'Add column right',
    'Delete row',
    'Delete column',
    'Merge cells',
    'Split cell',
    'Add header row',
    'All borders',
    'Outside borders',
    'No borders',
    'Table’s own borders',
  ]) {
    await expect(box(page).getByRole('button', { name })).toBeVisible();
  }

  await box(page).getByRole('button', { name: 'Add row below' }).click();
  await expect(text(page).locator('tr')).toHaveCount(4);
  await expect(text(page)).toBeFocused();
  await box(page).getByRole('button', { name: 'Add header row' }).click();
  await expect(box(page).getByRole('button', { name: 'Remove header row' })).toBeVisible();
  await expect(text(page).locator('th')).not.toHaveCount(0);

  await box(page).getByRole('radio', { name: 'Top', exact: true }).first().check({ force: true });
  await expect(text(page).locator('figure').first()).toHaveAttribute('data-frame', 'top');
  await box(page).getByRole('radio', { name: 'Dashed' }).check({ force: true });
  await expect(text(page).locator('figure').first()).toHaveAttribute('data-line-style', 'dashed');

  expect(await marked(page)).toBe(true);

  // Out of the table: the box says what the page is again.
  await text(page).locator('p').first().click();
  await expect(box(page).getByRole('heading', { level: 2, name: 'Document' })).toBeVisible();
  expect(await marked(page)).toBe(true);
});

test('an image’s settings are written by the box and by its own controls alike', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  const id = /\/documents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
  const other = await connectAs(page.context(), id);
  try {
    const made = new Y.XmlElement('image');
    made.setAttribute('id', 'cabcdefghijklmnopqrstuvwx');
    made.setAttribute('alt', 'Old words');
    other.provider.document.getXmlFragment(FRAGMENT_NAME).insert(0, [made]);
  } finally {
    other.close();
  }
  await expect(text(page).locator('figure.ekd-image')).toBeVisible();
  await mark(page);
  await text(page).evaluate((element) => {
    const { editor } = element as unknown as {
      editor: {
        state: { doc: { descendants(f: (n: { type: { name: string } }, p: number) => void): void } };
        commands: { setNodeSelection(p: number): boolean };
      };
    };
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    editor.commands.setNodeSelection(at);
  });
  // The box was folded; a chosen image opens it, as a table with the cursor does.
  await expect(box(page).getByRole('heading', { level: 2, name: 'Image' })).toBeVisible();
  const alt = box(page).getByRole('textbox', { name: 'Alt text' });
  await expect(alt).toHaveValue('Old words');
  await alt.fill('A harbour at dusk');
  await box(page).getByRole('textbox', { name: 'Caption (optional)' }).fill('The harbour');
  // The block's own field shows what the box wrote.
  await expect(text(page).getByRole('textbox', { name: /Alt text/ })).toHaveValue('A harbour at dusk');
  await expect(text(page).locator('figcaption')).toHaveText('The harbour');
  expect(await marked(page)).toBe(true);
});

test('a person who may only read has the reading settings and nothing that writes', async ({
  page,
  browser,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  const id = await shareNew(page);
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await text(page).click();
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a1');
  await expect(status(page, 'In sync')).toBeVisible();
  await page.goto(`/documents/${id}/sharing`);
  const viewer = newPerson();
  const context = await browser.newContext({ viewport: { width: WIDE, height: 900 } });
  try {
    const theirs = await context.newPage();
    await enter(theirs, viewer);
    await invite(page, [viewer.email], 'Viewer');
    await accept(theirs, viewer.email, id);
    await expect(status(theirs, 'In sync')).toBeVisible();
    await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
    await ensureOpen(theirs);
    await expect(box(theirs).getByRole('heading', { level: 2, name: 'Document' })).toBeVisible();
    // The reading settings, and not the switch that answers typing.
    for (const legend of ['Line spacing', 'Text size', 'Footnotes in the margin']) {
      await expect(box(theirs).getByRole('group', { name: legend })).toBeVisible();
    }
    await expect(box(theirs).getByRole('group', { name: 'Focus on the line' })).toHaveCount(0);
    // A click in the table does not give them its settings.
    await text(theirs).locator('td').first().click();
    await expect(box(theirs).getByRole('heading', { level: 2, name: 'Table' })).toHaveCount(0);
    await expect(box(theirs).getByRole('button')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('focus on the line: the text steps back while one types, and the way back is one', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await text(page).click();
  await page.keyboard.type('First block.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second block.');
  await expect(text(page)).toHaveAttribute('data-line-focus', '');
  const colour = (index: number) =>
    text(page)
      .locator('p')
      .nth(index)
      .evaluate((p) => getComputedStyle(p).color);
  expect(await colour(0)).not.toBe(await colour(1));
  await expect(text(page).locator('[data-line]')).toHaveCount(1);
  // Escape is the way back, and a move of the pointer is another.
  await page.keyboard.press('Escape');
  await expect(text(page)).not.toHaveAttribute('data-line-focus', '');
  await page.keyboard.type('!');
  await expect(text(page)).toHaveAttribute('data-line-focus', '');
  await page.mouse.move(700, 400);
  await page.mouse.move(760, 460);
  await expect(text(page)).not.toHaveAttribute('data-line-focus', '');

  // Off in the settings: it does not come at all.
  await ensureOpen(page);
  await box(page).getByRole('radio', { name: 'Off' }).check({ force: true });
  await text(page).click();
  await page.keyboard.type('Quiet.');
  await expect(text(page)).not.toHaveAttribute('data-line-focus', '');
});

test('at 320px the box is not drawn, its button is in the row, and the page does not scroll sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await enter(page);
  await opened(page);
  await expect(box(page)).toHaveCount(0);
  await expect(show(page)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
});

// ── Under 1100px: the same button in the row under the title, and the same sections in the package's dialog ──
// (the Open Questions answer of 22 December 2026, row v4a6-readings-narrow)

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Inspector' });

test('under 1100px the button opens the reading settings in a dialog, kept after a reload, and focus returns', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1000, height: 800 });
  await enter(page);
  await opened(page);
  await text(page).click();
  await page.keyboard.type('A line to read.');
  await expect(status(page, 'In sync')).toBeVisible();
  const before = await text(page).evaluate((element) =>
    (element as unknown as { editor: { getJSON(): unknown } }).editor.getJSON(),
  );
  const scale = () =>
    page.evaluate(() => document.documentElement.style.getPropertyValue('--ekd-text-scale'));

  for (const width of [1000, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(show(page)).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await show(page).click();
    await expect(dialog(page)).toBeVisible();
    // The sections of the box, under the dialog's title: the four reading settings, whatever the margin's width.
    await expect(dialog(page).getByRole('heading', { level: 2, name: 'Inspector' })).toBeVisible();
    await expect(dialog(page).getByRole('heading', { level: 3, name: 'Document' })).toBeVisible();
    for (const legend of ['Line spacing', 'Text size', 'Footnotes in the margin', 'Focus on the line']) {
      await expect(dialog(page).getByRole('group', { name: legend })).toBeVisible();
    }
    // No resize strip in it.
    await expect(page.getByRole('separator', { name: 'Resize inspector' })).toHaveCount(0);
    const large = width === 1000;
    await dialog(page)
      .getByRole('radio', { name: large ? 'Large' : 'Small' })
      .check({ force: true });
    expect(await scale()).toBe(large ? '1.15' : '0.9');
    // Escape closes it, and the focus is on the button that opened it.
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(show(page)).toBeFocused();
    // The button of the dialog's own, named for what the box's button says when it is open.
    await show(page).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Hide inspector' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(show(page)).toBeFocused();
  }
  // Kept in this browser as the box keeps it, and the document is what it was.
  expect(
    await page.evaluate(() => [
      localStorage.getItem('ekd:reading:size'),
      localStorage.getItem('ekd:inspector'),
    ]),
  ).toEqual(['small', null]);
  expect(
    await text(page).evaluate((element) =>
      (element as unknown as { editor: { getJSON(): unknown } }).editor.getJSON(),
    ),
  ).toEqual(before);
  await page.reload();
  await expect(text(page)).toBeVisible();
  expect(await scale()).toBe('0.9');
  await show(page).click();
  await expect(dialog(page).getByRole('radio', { name: 'Small' })).toBeChecked();
});

test('a table action pressed in the dialog acts on the cell the cursor was in, and the selection survives', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1000, height: 800 });
  await enter(page);
  await opened(page);
  await withTable(page);
  await text(page).locator('td', { hasText: 'b2' }).click();
  await show(page).click();
  await expect(dialog(page).getByRole('heading', { level: 3, name: 'Table' })).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Add row below' }).click();
  await expect(text(page).locator('tr')).toHaveCount(4);
  // The new row is under the row of b2, and above the row of a3.
  const rows = await text(page)
    .locator('tr')
    .evaluateAll((all) => all.map((row) => row.textContent?.trim() ?? ''));
  expect(rows.map((row) => row.includes('b2'))).toEqual([false, true, false, false]);
  expect(rows[2]).toBe('');
  expect(rows[3]).toContain('a3');
  // The dialog is still open, and its way out puts the focus on the button.
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(show(page)).toBeFocused();
  // The cursor is where it was in the text (the text is not focused: Tab or a press returns to it).
  const inB2 = await text(page).evaluate((element) => {
    const editor = (
      element as unknown as {
        editor: { state: { selection: { $from: { parent: { textContent: string } } } } };
      }
    ).editor;
    return editor.state.selection.$from.parent.textContent;
  });
  expect(inB2).toBe('b2');
});

test('a person who may only read has the reading settings alone in the dialog', async ({ page, browser }) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  const id = await shareNew(page);
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await text(page).click();
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a1');
  await expect(status(page, 'In sync')).toBeVisible();
  await page.goto(`/documents/${id}/sharing`);
  const viewer = newPerson();
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  try {
    const theirs = await context.newPage();
    await enter(theirs, viewer);
    await invite(page, [viewer.email], 'Viewer');
    await accept(theirs, viewer.email, id);
    await expect(status(theirs, 'In sync')).toBeVisible();
    await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
    await text(theirs).locator('td').first().click();
    await show(theirs).click();
    await expect(dialog(theirs).getByRole('heading', { level: 3, name: 'Document' })).toBeVisible();
    for (const legend of ['Line spacing', 'Text size', 'Footnotes in the margin']) {
      await expect(dialog(theirs).getByRole('group', { name: legend })).toBeVisible();
    }
    await expect(dialog(theirs).getByRole('group', { name: 'Focus on the line' })).toHaveCount(0);
    await expect(dialog(theirs).getByRole('heading', { name: 'Table' })).toHaveCount(0);
    // Only the dialog's own way out is a button in it.
    await expect(dialog(theirs).getByRole('button')).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test('crossing 1100px with the dialog open closes it and leaves nothing open or trapped', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1000, height: 800 });
  await enter(page);
  await opened(page);
  // To the over-the-margin form, and to the docked one.
  for (const width of [1280, WIDE]) {
    await page.setViewportSize({ width: 1000, height: 800 });
    await show(page).click();
    await expect(dialog(page)).toBeVisible();
    await page.setViewportSize({ width, height: 900 });
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // The box is as it is at that width (this page was loaded narrow, so it is folded): the button is its own.
    await expect(box(page)).toHaveCount(0);
    await expect(show(page)).toBeVisible();
    await expect(
      page.locator('[data-working-row]').getByRole('button', { name: 'Show inspector' }),
    ).toHaveCount(0);
    // Nothing is inert: the text takes a click and writes.
    await text(page).click();
    await page.keyboard.type('x');
    await expect(text(page)).toContainText('x');
  }
});

test('the row under the title keeps Sharing, Export, Find and the inspector in reach at 320 and 375px', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  for (const width of [320, 375, 768, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    await opened(page);
    const row = page.locator('[data-working-row]');
    for (const name of ['Sharing', /^Export/, 'Find', 'Show inspector']) {
      const control = row.getByRole(typeof name === 'string' && name === 'Sharing' ? 'link' : 'button', {
        name,
      });
      await expect(control, `${width}: ${String(name)}`).toBeVisible();
      const at = (await control.boundingBox())!;
      expect(at.x, `${width}: ${String(name)} starts inside the window`).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width, `${width}: ${String(name)} ends inside the window`).toBeLessThanOrEqual(width);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      `${width}: no sideways scroll`,
    ).toBe(true);
    // And it opens at each.
    await row.getByRole('button', { name: 'Show inspector' }).click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Documents' }).click();
    await expect(page).toHaveURL(/\/$/);
  }
});

test('axe finds nothing on the open dialog, in either scheme', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1000, height: 800 });
  await enter(page);
  await opened(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await show(page).click();
    await expect(dialog(page)).toBeVisible();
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

test('the box’s choice of open or folded is the browser’s own', async ({ page }) => {
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await ensureOpen(page);
  await expect(box(page)).toBeVisible();
  await page.reload();
  await expect(box(page)).toBeVisible();
  await hide(page).click();
  await page.reload();
  await expect(box(page)).toHaveCount(0);
});
