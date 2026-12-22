// The three layout menus of the formatting toolbar (slice B1 of the /4 adoption; row v4-text-layout): Font and size,
// Alignment, and Paragraph spacing and indent. Against the real collaboration server, which this file starts and stops,
// so it waits for the last of the files that start one (playwright.config.ts). The words are written out here and not
// taken from the code under test. The keys are Tab, Enter, Escape and the arrows: no key of one system's is asserted.
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures.ts';
import { expectNoSidewaysScroll, newPerson, signUp } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' });
const tool = (page: Page, name: string) => toolbar(page).getByRole('button', { name, exact: true });
const panel = (page: Page, name: string) => toolbar(page).getByRole('dialog', { name });

async function opened(page: Page, ...paragraphs: string[]) {
  await signUp(page, newPerson());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await expect(text(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();
  await text(page).click();
  for (const [index, words] of paragraphs.entries()) {
    if (index > 0) await page.keyboard.press('Enter');
    await page.keyboard.type(words);
  }
}

/** Everything chosen, as a keyboard choice, with the text keeping the focus. */
async function chooseAll(page: Page) {
  await text(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(toolbar(page)).toBeVisible();
}

test('the Alignment menu opens under a button that says so, sets every paragraph chosen, and closes by Escape', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'First paragraph.', 'Second paragraph.');
  await chooseAll(page);

  const button = tool(page, 'Alignment');
  await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page, 'Alignment')).toBeVisible();
  await expect(button).toHaveAttribute('aria-controls', (await panel(page, 'Alignment').getAttribute('id'))!);
  // The press kept the selection in the text.
  await expect(text(page)).toBeFocused();

  // Nothing is chosen where no paragraph has an alignment of its own: left is the default, and is chosen.
  const bar = panel(page, 'Alignment').getByRole('group', { name: 'Alignment' });
  await expect(bar.getByRole('radio', { name: 'Align left' })).toBeChecked();
  await bar.getByRole('radio', { name: 'Centre' }).locator('xpath=ancestor::label').click();
  await expect(text(page).locator('p[data-align="center"]')).toHaveCount(2);
  await expect(bar.getByRole('radio', { name: 'Centre' })).toBeChecked();
  // The text kept the focus through the choice.
  await expect(text(page)).toBeFocused();

  // Back to the default: left is stored as none.
  await bar.getByRole('radio', { name: 'Align left' }).locator('xpath=ancestor::label').click();
  await expect(text(page).locator('p[data-align]')).toHaveCount(0);

  // Escape from inside the panel closes it and gives the button the focus.
  await page.keyboard.press('Alt+F10');
  await expect(toolbar(page).locator(':focus')).toHaveCount(1);
  await button.focus();
  // The button that opened the panel shuts it, and opens it again.
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Alignment')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Alignment')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('radio').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page, 'Alignment')).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
});

test('one menu is open at a time; a press outside closes it, and Escape from the text closes it and keeps the text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'Words to lay out.');
  await chooseAll(page);

  await tool(page, 'Alignment').click();
  await expect(panel(page, 'Alignment')).toBeVisible();
  await tool(page, 'Font and size').click();
  await expect(panel(page, 'Font and size')).toBeVisible();
  await expect(panel(page, 'Alignment')).toHaveCount(0);
  await expect(toolbar(page).locator('[data-toolbar-panel]')).toHaveCount(1);

  // A press on a tool of the row is a press inside it: the menu stays.
  await tool(page, 'Bold').click();
  await expect(panel(page, 'Font and size')).toBeVisible();

  // Escape with the focus in the text closes the menu and leaves the selection and the focus where they are.
  await page.keyboard.press('Escape');
  await expect(panel(page, 'Font and size')).toHaveCount(0);
  await expect(text(page)).toBeFocused();
  await expect(toolbar(page)).toBeVisible();

  // A press outside the row closes it.
  await tool(page, 'Paragraph spacing and indent').click();
  await expect(panel(page, 'Paragraph spacing and indent')).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(panel(page, 'Paragraph spacing and indent')).toHaveCount(0);
  // The menu is shut when the row comes back, not left open behind it.
  await chooseAll(page);
  await expect(tool(page, 'Paragraph spacing and indent')).toHaveAttribute('aria-expanded', 'false');
  await expect(toolbar(page).locator('[data-toolbar-panel]')).toHaveCount(0);
});

test('the Font and size menu sets the face and the size of the chosen words, and each is cleared back to none', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'Plain words and more words.');
  await text(page).click();
  await page.keyboard.press('Home');
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('Shift+ArrowRight');
  await expect(toolbar(page)).toBeVisible();

  await tool(page, 'Font and size').click();
  const menu = panel(page, 'Font and size');
  await menu.getByRole('radio', { name: 'Mono' }).locator('xpath=ancestor::label').click();
  await menu.getByRole('radio', { name: 'Larger' }).locator('xpath=ancestor::label').click();
  const run = text(page).locator('span[data-text-font][data-font="mono"]');
  await expect(run).toHaveText('Plain');
  await expect(text(page).locator('span[data-text-size][data-size="larger"]')).toHaveText('Plain');
  await expect(menu.getByRole('radio', { name: 'Mono' })).toBeChecked();
  await expect(menu.getByRole('radio', { name: 'Larger' })).toBeChecked();

  // The text outside the choice has neither, and a choice of both reads as mixed: no option is chosen.
  await text(page).click();
  await page.keyboard.press('Home');
  for (let step = 0; step < 11; step += 1) await page.keyboard.press('Shift+ArrowRight');
  await expect(toolbar(page)).toBeVisible();
  // A press in the text shut the menu: it is opened again.
  await expect(menu).toHaveCount(0);
  await tool(page, 'Font and size').click();
  await expect(menu.getByRole('radio', { checked: true })).toHaveCount(0);

  // Cleared: the serif and the default size.
  await menu.getByRole('radio', { name: 'Serif' }).locator('xpath=ancestor::label').click();
  await menu.getByRole('radio', { name: 'Default size' }).locator('xpath=ancestor::label').click();
  await expect(text(page).locator('[data-text-font], [data-text-size]')).toHaveCount(0);
  await expect(menu.getByRole('radio', { name: 'Serif' })).toBeChecked();
});

test('Font and size draws what it sets: a Sans run in another face, a Larger run at 1.45 of the text', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'Plain words and more words.');
  // "Plain", chosen through the editor: no key of one system's.
  await text(page).evaluate((element) =>
    (
      element as unknown as {
        editor: { chain(): { focus(): { setTextSelection(range: object): { run(): boolean } } } };
      }
    ).editor
      .chain()
      .focus()
      .setTextSelection({ from: 1, to: 6 })
      .run(),
  );
  await expect(toolbar(page)).toBeVisible();
  await tool(page, 'Font and size').click();
  const menu = panel(page, 'Font and size');
  await menu.getByRole('radio', { name: 'Sans' }).locator('xpath=ancestor::label').click();
  await menu.getByRole('radio', { name: 'Larger' }).locator('xpath=ancestor::label').click();
  const sans = text(page).locator('span[data-text-font][data-font="sans"]');
  const larger = text(page).locator('span[data-text-size][data-size="larger"]');
  await expect(sans).toHaveText('Plain');
  await expect(larger).toHaveText('Plain');

  // Drawn by Domico 0.56.0: the face and the size the paragraph round the run does not have.
  const round = await text(page)
    .locator('p')
    .first()
    .evaluate((p) => ({
      family: getComputedStyle(p).fontFamily,
      size: parseFloat(getComputedStyle(p).fontSize),
    }));
  expect(await sans.evaluate((run) => getComputedStyle(run).fontFamily)).not.toBe(round.family);
  const size = await larger.evaluate((run) => parseFloat(getComputedStyle(run).fontSize));
  expect(size / round.size).toBeCloseTo(1.45, 2);
});

test('the Paragraph menu sets spacing, space after, indent and first-line indent, steps the indent and says it', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'One.', 'Two.');
  await chooseAll(page);
  await tool(page, 'Paragraph spacing and indent').click();
  const menu = panel(page, 'Paragraph spacing and indent');

  await menu.getByRole('radio', { name: 'Double' }).locator('xpath=ancestor::label').click();
  await menu.getByRole('radio', { name: 'Extra space after' }).locator('xpath=ancestor::label').click();
  await expect(text(page).locator('p[data-spacing="double"][data-after="extra"]')).toHaveCount(2);

  const more = menu.getByRole('button', { name: 'Increase indent' });
  const less = menu.getByRole('button', { name: 'Decrease indent' });
  await expect(less).toHaveAttribute('aria-disabled', 'true');
  await more.click();
  await more.click();
  await expect(text(page).locator('p[data-indent="2"]')).toHaveCount(2);
  await expect(menu.getByText('2 steps in')).toBeAttached();
  await more.click();
  await more.click();
  await expect(text(page).locator('p[data-indent="4"]')).toHaveCount(2);
  await expect(more).toHaveAttribute('aria-disabled', 'true');
  await less.click();
  await expect(text(page).locator('p[data-indent="3"]')).toHaveCount(2);

  const first = menu.getByRole('button', { name: 'First-line indent' });
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(text(page).locator('p[data-first-line="indent"]')).toHaveCount(2);
  await first.click();
  await expect(text(page).locator('p[data-first-line]')).toHaveCount(0);

  // Cleared back to none.
  await menu.getByRole('radio', { name: 'Default spacing' }).locator('xpath=ancestor::label').click();
  await menu.getByRole('radio', { name: 'Default space after' }).locator('xpath=ancestor::label').click();
  for (let press = 0; press < 3; press += 1) await less.click();
  await expect(text(page).locator('p[data-spacing], p[data-after], p[data-indent]')).toHaveCount(0);
});

test('the first-line indent button is mixed over paragraphs that differ, and a press sets all of them', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'One.', 'Two.');

  // Indent the first paragraph only.
  await text(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('Shift+End');
  await expect(toolbar(page)).toBeVisible();
  const menuButton = tool(page, 'Paragraph spacing and indent');
  await menuButton.click();
  const menu = panel(page, 'Paragraph spacing and indent');
  const first = menu.getByRole('button', { name: 'First-line indent' });
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await first.click();
  await expect(text(page).locator('p[data-first-line="indent"]')).toHaveCount(1);

  // Both chosen: one has it and one has not, which a screen reader is told as mixed and not as off.
  // By the keyboard: the row stands over the text now, and a click on the text would land on it.
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  if ((await menuButton.getAttribute('aria-expanded')) !== 'true') await menuButton.click();
  await expect(first).toHaveAttribute('aria-pressed', 'mixed');
  // The name stays the same: the state is told by the pressed value and no new word.
  await expect(menu.getByRole('button', { name: 'First-line indent' })).toHaveCount(1);

  // A press sets it on all of them, and the next press clears all of it.
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(text(page).locator('p[data-first-line="indent"]')).toHaveCount(2);
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await expect(text(page).locator('p[data-first-line]')).toHaveCount(0);
});

test('the menu buttons carry their own chevron and take the open wash only while their panel is open', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'One.');
  await chooseAll(page);
  const button = tool(page, 'Alignment');
  // The chevron is the package's, drawn after the face and hidden from a screen reader; the name is the label alone.
  const chevron = button.locator('svg').last();
  await expect(chevron).toHaveAttribute('aria-hidden', 'true');
  await expect(button).toHaveAttribute('data-chevron', /.*/);
  const closed = await button.evaluate((each) => getComputedStyle(each).backgroundColor);
  await button.click();
  await page.mouse.move(0, 0);
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => button.evaluate((each) => getComputedStyle(each).backgroundColor)).not.toBe(closed);
  await button.click();
  await page.mouse.move(0, 0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => button.evaluate((each) => getComputedStyle(each).backgroundColor)).toBe(closed);
});

test('a heading takes the layout, and print keeps it and shows no menu', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'A paragraph.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('## A heading');
  await page.keyboard.press('Shift+Home');
  await expect(toolbar(page)).toBeVisible();
  await tool(page, 'Alignment').click();
  await panel(page, 'Alignment')
    .getByRole('radio', { name: 'Justify' })
    .locator('xpath=ancestor::label')
    .click();
  await expect(text(page).locator('h3[data-align="justify"]')).toHaveText('A heading');
  await page.keyboard.press('Escape');

  await page.emulateMedia({ media: 'print' });
  await expect(toolbar(page)).toBeHidden();
  expect(
    await text(page)
      .locator('h3')
      .evaluate((node) => getComputedStyle(node).textAlign),
  ).toBe('justify');
  await page.emulateMedia({ media: 'screen' });
});

test('under 760px the menus stand in the category Text, which opens with the keyboard and holds a panel at 320px', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 375, height: 812 });
  await opened(page, 'Words to lay out in a narrow window.');
  await chooseAll(page);
  await expect(tool(page, 'Text')).toBeVisible();
  await expect(tool(page, 'Alignment')).toBeHidden();

  await page.keyboard.press('Alt+F10');
  await expect(tool(page, 'Emphasis')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'Text')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tool(page, 'Font and size')).toBeFocused();
  // Highlight and Text colour (slice B2) stand between Font and size and Alignment.
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'Highlight')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'Text colour')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'Alignment')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Alignment')).toBeVisible();

  // Tab goes into the panel; the arrows choose within it and leave the row's alone; Escape returns to the button.
  await page.keyboard.press('Tab');
  const bar = panel(page, 'Alignment').getByRole('group', { name: 'Alignment' });
  await expect(bar.getByRole('radio', { name: 'Align left' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('radio', { name: 'Centre' })).toBeChecked();
  await expect(text(page).locator('p[data-align="center"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(panel(page, 'Alignment')).toHaveCount(0);
  await expect(tool(page, 'Alignment')).toBeFocused();

  // Every menu's panel stays inside the window at 320px, and the page does not scroll sideways.
  await page.setViewportSize({ width: 320, height: 700 });
  for (const name of ['Font and size', 'Alignment', 'Paragraph spacing and indent']) {
    await tool(page, name).click();
    const box = (await panel(page, name).boundingBox())!;
    expect(box.x, name).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, name).toBeLessThanOrEqual(320.5);
    // Whole in the window's height too: not cut off by its foot, where the row is low in the window.
    expect(box.y, name).toBeGreaterThanOrEqual(-0.5);
    expect(box.y + box.height, name).toBeLessThanOrEqual(700.5);
    await expectNoSidewaysScroll(page);
    await tool(page, name).click();
    await expect(panel(page, name)).toHaveCount(0);
  }

  // Back leaves the category and a panel opened in it goes with it.
  await tool(page, 'Font and size').click();
  await expect(panel(page, 'Font and size')).toBeVisible();
  await tool(page, 'Back').click();
  await expect(panel(page, 'Font and size')).toHaveCount(0);
  await expect(tool(page, 'Text')).toBeVisible();
});

test('a menu open has no fault that a scan finds', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, 'Words to scan.');
  await chooseAll(page);
  for (const name of ['Font and size', 'Alignment', 'Paragraph spacing and indent']) {
    await tool(page, name).click();
    await expect(panel(page, name)).toBeVisible();
    // Past the panel's fade-in: a scan of a half-faded panel reads a contrast that is not the resting one.
    await expect(panel(page, name)).toHaveCSS('opacity', '1');
    const found = await new AxeBuilder({ page }).include('[role="toolbar"]').analyze();
    expect(found.violations.map((each) => `${name}: ${each.id}`)).toEqual([]);
  }
});
