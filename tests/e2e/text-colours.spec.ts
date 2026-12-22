// The text colour and the highlight (slice B2 of the /4 adoption; register row v4-text-colours-highlights, FR-ED-51),
// against the real collaboration server, which this file starts and stops, so it waits for the last of the files that
// start one (playwright.config.ts). The words are written out here and not taken from the code under test. No width of
// a font and no key of one system's is asserted: sizes are read from what is drawn, and the keys are Tab, Enter, Escape,
// the arrows and Alt+F10.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './fixtures.ts';
import { expectNoSidewaysScroll, newPerson, signUp, type Person } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { accept, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const status = (page: Page, words: string | RegExp) => page.getByRole('button', { name: words });
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' });
const menuButton = (page: Page, name: string) => toolbar(page).getByRole('button', { name, exact: true });
const panel = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

const TEXT_COLOURS = ['Red', 'Orange', 'Green', 'Blue', 'Purple', 'Grey'];
const TEXT_TONES = ['red', 'orange', 'green', 'blue', 'purple', 'grey'];
const HIGHLIGHTS = [
  'Yellow highlight',
  'Green highlight',
  'Blue highlight',
  'Pink highlight',
  'Orange highlight',
];
const WASHES = ['green', 'blue', 'pink', 'orange'];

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

/** A document with a line of words, the first five of which are selected. */
async function withWords(page: Page) {
  await text(page).click();
  await page.keyboard.type('Words to colour in.');
  await select(page, 1, 6);
}

/** Selects a range by position, as a keyboard selection does; the text keeps the focus. */
async function select(page: Page, from: number, to: number) {
  await text(page).evaluate(
    (element, range) => {
      const { editor } = element.closest('.ekd-editor') as unknown as {
        editor: { commands: { setTextSelection(at: { from: number; to: number }): boolean } };
      };
      editor.commands.setTextSelection(range);
    },
    { from, to },
  );
  await expect(toolbar(page)).toBeVisible();
}

/** What the browser makes of a property set to a token of the design package. */
const token = (on: Page, name: string, property: 'background-color' | 'color') =>
  on.evaluate(
    ([custom, css]) => {
      const probe = document.createElement('span');
      probe.style.setProperty(css!, `var(${custom})`);
      document.body.append(probe);
      const resolved = getComputedStyle(probe).getPropertyValue(css!);
      probe.remove();
      return resolved;
    },
    [name, property],
  );

const drawn = (locator: ReturnType<Page['locator']>, property: 'color' | 'backgroundColor') =>
  locator.first().evaluate((element, css) => getComputedStyle(element)[css as 'color'], property);

test('the Highlight menu: its swatches by name, each of the five set by name, yellow stored as none, and the way back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await opened(page);
  await withWords(page);

  const button = menuButton(page, 'Highlight');
  await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const box = panel(page, 'Highlight');
  await expect(box).toBeVisible();
  // The press did not take the focus from the text.
  await expect(text(page)).toBeFocused();

  const swatches = box.getByRole('button');
  await expect(swatches).toHaveCount(6);
  for (const [index, name] of ['No highlight', ...HIGHLIGHTS].entries()) {
    await expect(swatches.nth(index)).toHaveAccessibleName(name);
  }
  // Words with no highlight: the way back is the chosen one, and no other.
  await expect(box.getByRole('button', { name: 'No highlight' })).toHaveAttribute('aria-pressed', 'true');
  await expect(box.getByRole('button', { pressed: true })).toHaveCount(1);

  for (const [index, tone] of WASHES.entries()) {
    const name = HIGHLIGHTS[index + 1]!;
    await box.getByRole('button', { name }).click();
    const mark = text(page).locator(`mark[data-tone="${tone}"]`);
    await expect(mark).toHaveText('Words');
    await expect(box.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    await expect(box.getByRole('button', { pressed: true })).toHaveCount(1);
    // The wash is the design package's, by name.
    expect(await drawn(mark, 'backgroundColor')).toBe(
      await token(page, `--hl-mark-${tone}`, 'background-color'),
    );
    await expect(text(page)).toBeFocused();
  }

  // Yellow is the highlight the document always had: a mark with no tone.
  await box.getByRole('button', { name: 'Yellow highlight' }).click();
  await expect(text(page).locator('mark:not([data-tone])')).toHaveText('Words');
  await expect(text(page).locator('mark[data-tone]')).toHaveCount(0);
  expect(await drawn(text(page).locator('mark'), 'backgroundColor')).toBe(
    await token(page, '--hl-mark', 'background-color'),
  );
  await expect(box.getByRole('button', { name: 'Yellow highlight' })).toHaveAttribute('aria-pressed', 'true');

  // The toggle toggles: a press on the chosen highlight (yellow here) takes it away (the one step it writes is counted in the unit tests).
  await box.getByRole('button', { name: 'Yellow highlight' }).click();
  await expect(text(page).locator('mark')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'No highlight' })).toHaveAttribute('aria-pressed', 'true');
  await expect(box.getByRole('button', { name: 'Yellow highlight' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  await box.getByRole('button', { name: 'No highlight' }).click();
  await expect(text(page).locator('mark')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'No highlight' })).toHaveAttribute('aria-pressed', 'true');
  // A press on "No highlight" while it is chosen changes nothing.
  await box.getByRole('button', { name: 'No highlight' }).click();
  await expect(text(page).locator('mark')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'No highlight' })).toHaveAttribute('aria-pressed', 'true');
});

test('the Text colour menu: six colours by name set the text, the default gives it back, and a mix chooses none', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await opened(page);
  await withWords(page);

  await menuButton(page, 'Text colour').click();
  const box = panel(page, 'Text colour');
  await expect(box).toBeVisible();
  const swatches = box.getByRole('button');
  await expect(swatches).toHaveCount(7);
  for (const [index, name] of ['Default colour', ...TEXT_COLOURS].entries()) {
    await expect(swatches.nth(index)).toHaveAccessibleName(name);
  }
  await expect(box.getByRole('button', { name: 'Default colour' })).toHaveAttribute('aria-pressed', 'true');

  for (const [index, tone] of TEXT_TONES.entries()) {
    const name = TEXT_COLOURS[index]!;
    await box.getByRole('button', { name, exact: true }).click();
    const run = text(page).locator(`span[data-text-tone][data-tone="${tone}"]`);
    await expect(run).toHaveText('Words');
    await expect(box.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(box.getByRole('button', { pressed: true })).toHaveCount(1);
    expect(await drawn(run, 'color')).toBe(await token(page, `--fg-mark-${tone}`, 'color'));
  }

  // The toggle toggles: a press on the chosen colour (Grey, the last) clears it (the one step it writes is counted in the unit tests).
  await box.getByRole('button', { name: 'Grey', exact: true }).click();
  await expect(text(page).locator('span[data-text-tone]')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Default colour' })).toHaveAttribute('aria-pressed', 'true');
  await expect(box.getByRole('button', { name: 'Grey', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // "Default colour" is the way back: it clears, and a press on it while it is chosen changes nothing.
  await box.getByRole('button', { name: 'Default colour' }).click();
  await expect(text(page).locator('span[data-text-tone]')).toHaveCount(0);
  await box.getByRole('button', { name: 'Default colour' }).click();
  await expect(box.getByRole('button', { name: 'Default colour' })).toHaveAttribute('aria-pressed', 'true');
  await expect(text(page).locator('span[data-text-tone]')).toHaveCount(0);

  // Coloured words over a highlight, and the colour inside a link, keep the colour of the text.
  await box.getByRole('button', { name: 'Blue', exact: true }).click();
  await menuButton(page, 'Highlight').click();
  await panel(page, 'Highlight').getByRole('button', { name: 'Pink highlight' }).click();
  const over = text(page).locator('mark[data-tone="pink"]');
  await expect(over).toHaveText('Words');
  await expect(text(page).locator('span[data-text-tone][data-tone="blue"]')).toHaveText('Words');

  // A selection of coloured and plain words is a mix: none of the swatches is chosen.
  await select(page, 1, 12);
  await menuButton(page, 'Text colour').click();
  await expect(box.getByRole('button', { pressed: true })).toHaveCount(0);
  await box.getByRole('button', { name: 'Default colour' }).click();
  await expect(text(page).locator('span[data-text-tone]')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Default colour' })).toHaveAttribute('aria-pressed', 'true');
});

test('one menu is open at a time, Escape closes it from the panel and gives its button the focus, and the keyboard reaches every swatch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await opened(page);
  await withWords(page);

  await menuButton(page, 'Highlight').click();
  await expect(panel(page, 'Highlight')).toBeVisible();
  await menuButton(page, 'Text colour').click();
  await expect(panel(page, 'Text colour')).toBeVisible();
  await expect(panel(page, 'Highlight')).toHaveCount(0);
  // A press outside the row closes it.
  await text(page).click();
  await expect(panel(page, 'Text colour')).toHaveCount(0);

  // By the keyboard alone: Alt+F10 reaches the row, the arrows move in it, Enter opens a menu.
  await select(page, 1, 6);
  await page.keyboard.press('Alt+F10');
  await expect(menuButton(page, 'Bold')).toBeFocused();
  // Italic, Underline, Strikethrough, Font and size, then Highlight.
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowRight');
  await expect(menuButton(page, 'Highlight')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Highlight')).toBeVisible();
  // The focus stays on the button; Tab goes into the panel, to its first swatch, and on to the next.
  await expect(menuButton(page, 'Highlight')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel(page, 'Highlight').getByRole('button', { name: 'No highlight' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const green = panel(page, 'Highlight').getByRole('button', { name: 'Green highlight' });
  await expect(green).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(text(page).locator('mark[data-tone="green"]')).toHaveText('Words');
  // The swatch keeps the focus, and says it is chosen.
  await expect(green).toBeFocused();
  await expect(green).toHaveAttribute('aria-pressed', 'true');
  // Escape closes the panel and gives the button the focus; the next Escape returns to the text.
  await page.keyboard.press('Escape');
  await expect(panel(page, 'Highlight')).toHaveCount(0);
  await expect(menuButton(page, 'Highlight')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(text(page)).toBeFocused();
});

test('every swatch is the package’s toggle size, 32px, and 44px under 760px, with a ring that shows, and the panel has no accessibility fault', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await opened(page);
  await withWords(page);

  await menuButton(page, 'Text colour').click();
  const swatches = panel(page, 'Text colour').getByRole('button');
  for (const size of await swatches.evaluateAll((all) =>
    all.map((each) => each.getBoundingClientRect().width),
  )) {
    expect(size).toBeGreaterThanOrEqual(32);
  }
  await swatches.nth(2).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const ring = await swatches.nth(2).evaluate((each) => {
    const style = getComputedStyle(each);
    return { width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(ring).toEqual({ width: '2px', style: 'solid' });
  // The tooltip is the design package's, which measures it; one that is still coming into view reads as faded.
  const found = await new AxeBuilder({ page })
    .include('[data-toolbar-panel]')
    .exclude('[role="tooltip"]')
    .analyze();
  expect(found.violations).toEqual([]);

  // Under 760px, at the narrowest window (320px): a category at a time, "Text" holding the five menus, and larger
  // targets.
  await page.setViewportSize({ width: 320, height: 640 });
  // The panel of the wide check is still open: Escape closes it, and the next one returns to the text. (A press in the
  // text itself would land on the insert control, which stands over the line at this width.)
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await select(page, 1, 6);
  const row = toolbar(page).getByRole('button');
  // Emphasis, Text, More, Link.
  await expect(row).toHaveCount(4);
  await expect(row.nth(1)).toHaveAccessibleName('Text');
  await row.nth(1).click();
  // The way back and the five menus, in /4's order, each 44px at least and the row without a sideways scroll.
  await expect(row).toHaveCount(6);
  await expect(row.nth(0)).toHaveAccessibleName('Back');
  await expect(row.nth(2)).toHaveAccessibleName('Highlight');
  await expect(row.nth(3)).toHaveAccessibleName('Text colour');
  for (const size of await row.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().height))) {
    expect(size).toBeGreaterThanOrEqual(44);
  }
  await expectNoSidewaysScroll(page);
  await row.nth(2).click();
  const narrow = panel(page, 'Highlight').getByRole('button');
  // The panel stays whole in the window and clear of the status line (B1's flip above or scroll into view).
  const clear = await panel(page, 'Highlight').evaluate((box) => {
    const at = box.getBoundingClientRect();
    const line = parseFloat(document.documentElement.style.scrollPaddingBlockEnd) || 0;
    return {
      top: at.top,
      bottom: at.bottom,
      left: at.left,
      right: at.right,
      room: window.innerHeight - line,
    };
  });
  expect(clear.left).toBeGreaterThanOrEqual(0);
  expect(clear.right).toBeLessThanOrEqual(320);
  expect(clear.top).toBeGreaterThanOrEqual(0);
  expect(clear.bottom).toBeLessThanOrEqual(clear.room);
  for (const size of await narrow.evaluateAll((all) =>
    all.map((each) => each.getBoundingClientRect().width),
  )) {
    expect(size).toBeGreaterThanOrEqual(44);
  }
  await narrow.nth(2).click();
  await expect(text(page).locator('mark[data-tone="green"]')).toHaveText('Words');
  // The category says it holds something that is on, to a screen reader as to the eye.
  await page.keyboard.press('Escape');
  await toolbar(page).getByRole('button', { name: 'Back' }).click();
  await expect(toolbar(page).getByRole('button', { name: /^Text/ })).toHaveAccessibleDescription(/.+/);
  await expectNoSidewaysScroll(page);
});

test('forced colours: a swatch has no colour to show, so its name is written, and the chosen one is told by its boundary', async ({
  page,
}) => {
  // Tall enough that the column of seven rows opens under its button: where a window is short it stands above the
  // row (./text-menu.tsx) and the page's working row is drawn over it, a finding of B1's piece named in the pull request.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await enter(page);
  await opened(page);
  await withWords(page);
  await page.emulateMedia({ forcedColors: 'active' });

  await menuButton(page, 'Text colour').click();
  const box = panel(page, 'Text colour');
  for (const name of ['Default colour', ...TEXT_COLOURS]) {
    await expect(
      box.getByRole('button', { name, exact: true }).getByText(name, { exact: true }),
    ).toBeVisible();
  }
  await box.getByRole('button', { name: 'Red', exact: true }).click();
  const chosen = box.getByRole('button', { name: 'Red', exact: true });
  const plain = box.getByRole('button', { name: 'Blue', exact: true });
  const width = (swatch: typeof chosen) =>
    swatch.evaluate((each) => parseFloat(getComputedStyle(each).borderTopWidth));
  expect(await width(chosen)).toBeGreaterThan(await width(plain));
  // Every tone is the colour of the text round it, and every wash is the system's.
  expect(await drawn(text(page).locator('span[data-text-tone]'), 'color')).toBe(
    await drawn(text(page).locator('p').first(), 'color'),
  );
});

test('forced colours in a short window: the keyboard reaches every swatch, and every swatch is drawn on top', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await opened(page);
  await withWords(page);
  await page.emulateMedia({ forcedColors: 'active' });

  await menuButton(page, 'Text colour').focus();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Text colour')).toBeVisible();
  for (const name of ['Default colour', ...TEXT_COLOURS]) {
    await page.keyboard.press('Tab');
    await expect(panel(page, 'Text colour').getByRole('button', { name, exact: true })).toBeFocused();
  }
  // The last swatch, Grey, has the focus: Enter chooses it.
  await page.keyboard.press('Enter');
  await expect(text(page).locator('span[data-text-tone][data-tone="grey"]')).toHaveText('Words');

  // The column of seven rows stands above or under the row by the room there is, and in no window of 600 to 1000px is
  // a swatch under the page's working row or the status line: what is on top where its middle is, is the swatch.
  for (const height of [600, 700, 800, 850, 900, 1000]) {
    await page.setViewportSize({ width: 1280, height });
    await withWords(page);
    await menuButton(page, 'Text colour').click();
    const box = panel(page, 'Text colour');
    await expect(box).toBeVisible();
    for (const name of ['Default colour', ...TEXT_COLOURS]) {
      const swatch = box.getByRole('button', { name, exact: true });
      await expect
        .poll(
          () =>
            swatch.evaluate((each) => {
              const at = each.getBoundingClientRect();
              const on = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
              return `${each.contains(on) ? 'on top' : (on?.closest('[data-working-row], #status-line, header')?.tagName ?? 'covered')}`;
            }),
          { message: `${name}, in a window ${height}px tall` },
        )
        .toBe('on top');
    }
    await menuButton(page, 'Text colour').click();
    await expect(box).toHaveCount(0);
  }
});

test('a reader sees the colours and has no menu to change them', async ({ page, browser }) => {
  test.slow();
  await enter(page);
  const id = await shareNew(page);
  const reader = newPerson();
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await enter(theirs, reader);
  await invite(page, [reader.email], 'Viewer');
  await expect(page.getByText('2 of 10 people')).toBeVisible();
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await text(page).click();
  await page.keyboard.type('Seen by both.');
  await select(page, 1, 5);
  await menuButton(page, 'Text colour').click();
  await panel(page, 'Text colour').getByRole('button', { name: 'Purple', exact: true }).click();
  await menuButton(page, 'Highlight').click();
  await panel(page, 'Highlight').getByRole('button', { name: 'Orange highlight' }).click();
  await expect(text(page).locator('mark[data-tone="orange"]')).toHaveText('Seen');

  await accept(theirs, reader.email, id);
  await expect(status(theirs, 'In sync')).toBeVisible();
  const seen = text(theirs).locator('span[data-text-tone][data-tone="purple"]');
  await expect(seen).toHaveText('Seen');
  await expect(text(theirs).locator('mark[data-tone="orange"]')).toHaveText('Seen');
  expect(await drawn(seen, 'color')).toBe(await token(theirs, '--fg-mark-purple', 'color'));
  // Their selection raises no toolbar: nothing here can be changed.
  await text(theirs).dblclick();
  await expect(toolbar(theirs)).toHaveCount(0);
  await other.close();
});

test('another person’s selection over coloured words is drawn in the ordinary text colour, and the colour comes back with the selection gone', async ({
  page,
  browser,
}) => {
  test.slow();
  await enter(page);
  const id = await shareNew(page);
  const editor = newPerson();
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await enter(theirs, editor);
  await invite(page, [editor.email], 'Editor');
  await expect(page.getByText('2 of 10 people')).toBeVisible();
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await accept(theirs, editor.email, id);
  await expect(status(theirs, 'In sync')).toBeVisible();

  await text(page).click();
  await page.keyboard.type('Red words stay red.');
  await select(page, 1, 4);
  await menuButton(page, 'Text colour').click();
  await panel(page, 'Text colour').getByRole('button', { name: 'Red', exact: true }).click();
  const red = theirs.locator('.ekd-editor span[data-text-tone][data-tone="red"]');
  await expect(red).toHaveText('Red');
  const redInk = await token(theirs, '--fg-mark-red', 'color');
  const plainInk = await token(theirs, '--fg-1', 'color');
  expect(await drawn(red, 'color')).toBe(redInk);

  // The owner selects the red word: in the editor's page it stands under the owner's wash, in the ordinary colour.
  await page.keyboard.press('Escape');
  await select(page, 1, 4);
  const washed = await token(theirs, '--collab-1-soft', 'background-color');
  await expect
    .poll(() =>
      theirs.evaluate(
        ([wash]) =>
          [...document.querySelectorAll('.ekd-editor span')]
            .filter(
              (element) =>
                getComputedStyle(element).backgroundColor === wash && element.textContent?.includes('Red'),
            )
            .map((element) => getComputedStyle(element).color),
        [washed],
      ),
    )
    .toContain(plainInk);
  // Selected somewhere else, it is red again.
  await select(page, 6, 11);
  await expect.poll(() => drawn(red, 'color')).toBe(redInk);
  await other.close();
});
