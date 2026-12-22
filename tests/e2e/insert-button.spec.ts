// The Insert control beside the cursor (audit row F05; ui-dc-insert, the owner's sketch): a second way to
// the block palette that the slash opens (FR-ED-10), against the real collaboration server.
import { expect, test, type Locator, type Page } from './fixtures.ts';
import { newPerson, signIn, signUp } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { layoutState } from './layout-state.ts';
import { accept, CONFIRMATION, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

const NAME = 'Insert a block'; // approved, ui-insert-name
const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const palette = (page: Page) => page.getByRole('listbox', { name: 'Blocks' });

async function enter(page: Page, person = newPerson()) {
  await signUp(page, person);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  return person;
}

// FR-ED-10: the space before a slash is an ordinary one; the control types no slash, so a tab needs no space after it.
test('after a tab, where Escape and then Tab lands on the control, it opens the palette and writes nothing', async ({
  page,
}) => {
  await enter(page);
  await shareNew(page);
  // Back from the sharing settings to the page of the document, which shareNew opened first.
  await page.goBack();
  const doc = text(page);
  await expect(doc).toBeVisible();
  const button = page.getByRole('button', { name: NAME });
  const line = () =>
    doc
      .locator(':scope > p')
      .first()
      .evaluate((element) => element.textContent);
  await doc.focus();
  await page.keyboard.type('Words');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeVisible();
  await expect.poll(line).toBe('Words\t');
  // And by the pointer, from right after the tab. Escape closes it, and no slash was written or is left.
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect.poll(line).toBe('Words\t');
  await button.click();
  await expect(palette(page)).toBeVisible();
  await expect.poll(line).toBe('Words\t');
});

test('the control is not seen at rest, appears under the pointer and on focus, and opens the palette that the slash opens', async ({
  page,
}) => {
  await enter(page);
  await shareNew(page);
  // Back from the sharing settings to the page of the document, which shareNew opened first.
  await page.goBack();
  await expect(text(page)).toBeVisible();
  const button = page.getByRole('button', { name: NAME });
  // The box that fades: the tooltip's own element stands between it and the button.
  const wrapper = page.locator('[data-near]');
  await expect(button).toBeVisible();
  // Not seen at rest (the pointer starts far from it), seen under the pointer and on keyboard focus.
  await expect(wrapper).toHaveCSS('opacity', '0');
  await button.hover();
  await expect(wrapper).toHaveCSS('opacity', '1');
  await text(page).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(wrapper).toHaveCSS('opacity', '1');
  // It sits immediately to the right of the cursor, on its line, and covers no text: nothing follows the
  // cursor there. It is gone (hidden, still in the page) where text follows the cursor.
  await page.keyboard.press('Shift+Tab');
  await expect(text(page)).toBeFocused();
  await text(page).pressSequentially('Some words');
  const end = await text(page)
    .locator('p')
    .last()
    .evaluate((paragraph) => {
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const box = range.getBoundingClientRect();
      return { right: box.right, middle: (box.top + box.bottom) / 2 };
    });
  const own = (await button.boundingBox())!;
  expect(own.x).toBeGreaterThanOrEqual(end.right);
  expect(own.x - end.right).toBeLessThan(24);
  expect(Math.abs(own.y + own.height / 2 - end.middle)).toBeLessThan(4);
  await page.keyboard.press('ArrowLeft');
  await expect(button).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(button).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  // Enter opens the palette, with every block, and the text has the focus again for its keys. Closed
  // without a choice it leaves the document as it was: no slash was written, so none is left.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeVisible();
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect(text(page)).toBeFocused();
  await expect(text(page)).toHaveText('');
  // A click does the same, and a choice places the block as the slash's does.
  await text(page).pressSequentially('Words');
  await button.click();
  await expect(palette(page)).toBeVisible();
  await page.getByRole('option', { name: /Heading 1/ }).click();
  await expect(text(page).locator('h2[data-level="1"]')).toHaveCount(1);
});

test('on a very wide screen the box grows with the interface scale, and the plus stays at its middle', async ({
  page,
}) => {
  // 2560px and wider sets --scale: 1.5 (src/app/scale.css, from 1 at 1440px), which enlarges the design package's icons.
  await page.setViewportSize({ width: 2560, height: 1000 });
  await enter(page);
  await shareNew(page);
  await page.goBack();
  const button = page.getByRole('button', { name: NAME });
  await expect(button).toBeVisible();
  const { box, plus } = await button.evaluate((element) => {
    const own = element.getBoundingClientRect();
    const icon = element.querySelector('svg')!.getBoundingClientRect();
    return {
      box: { width: own.width, height: own.height },
      plus: {
        width: icon.width,
        height: icon.height,
        dx: icon.left + icon.width / 2 - (own.left + own.width / 2),
        dy: icon.top + icon.height / 2 - (own.top + own.height / 2),
      },
    };
  });
  // 20 by 20 at 1.5 is 30 by 30, and the icon keeps its own 24 by 24 inside it, square and centred.
  expect(box).toEqual({ width: 30, height: 30 });
  expect(plus.width).toBe(plus.height);
  expect(Math.abs(plus.dx)).toBeLessThan(0.5);
  expect(Math.abs(plus.dy)).toBeLessThan(0.5);
});

test('the control does not move the layout as the cursor moves, and a Viewer has none', async ({
  page,
  browser,
}) => {
  test.slow();
  await enter(page, { ...newPerson(), name: 'Ada Owner' });
  const id = await shareNew(page);
  const cy = { ...newPerson(), name: 'Cy Viewer' };
  const context = await browser.newContext();
  const his = await context.newPage();
  await enter(his, cy);
  await invite(page, [cy.email], 'Viewer');
  await expect(page.getByRole('status')).toContainText(CONFIRMATION(cy.email));
  await accept(his, cy.email, id);
  await his.goto(`/documents/${id}`);
  await expect(his.getByText('You can read this document.')).toBeVisible();
  await expect(his.getByRole('button', { name: NAME })).toHaveCount(0);

  await page.goto(`/documents/${id}`);
  // The page is measured once it has settled: the status in the header and the people beside it change as the
  // connection opens (openNew of editor.spec.ts waits for the same two).
  await expect(text(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();
  await text(page).pressSequentially('One\nTwo\nThree');
  // The page settles after the text is typed: in a failed run the text stood 11.5px lower when first measured
  // than a moment later, with no key pressed in between (run 45086557515). Measure once two reads, 250 ms
  // apart, agree; the arrow keys below are then the only thing that can move it.
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await text(page).boundingBox());
        const same = now === last;
        last = now;
        return same;
      },
      { message: 'the text stands still', intervals: [250], timeout: 10_000 },
    )
    .toBe(true);
  const before = await text(page).boundingBox();
  const stateBefore = await layoutState(text(page));
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  // A failure names what moved: the scroll, the tops, and what stands above the text, before and after.
  expect(
    await text(page).boundingBox(),
    `Before: ${stateBefore}. After: ${await layoutState(text(page))}`,
  ).toEqual(before);
});

// ── The list the Insert button opens, with no slash typed (slice A11) ─────────────────────────────────────────

/** The rows of the open list, as they are drawn: their names, marks and keys, and which is marked. */
const listed = (page: Page) =>
  palette(page)
    .getByRole('option')
    .evaluateAll((rows) => rows.map((row) => row.outerHTML));
/** The name of the marked row: its command, without the slash. */
const marked = (page: Page) =>
  palette(page)
    .locator('[role="option"][aria-selected="true"]')
    .evaluate((row) => /\/([a-z0-9-]+)\s*$/.exec(row.textContent ?? '')![1]!);
/** The preview of the marked row's block, in this page's text only. */
const preview = (page: Page) => text(page).locator('[aria-hidden="true"][data-block]');
const top = (block: Locator) => block.evaluate((element) => element.getBoundingClientRect().top);
/** The cursor at the end of a block, by a click at its right edge: no key of the platform's own (Home, End) is needed. */
async function atEnd(block: Locator) {
  const box = (await block.boundingBox())!;
  await block.click({ position: { x: box.width - 2, y: box.height / 2 } });
}

/** A new document of two paragraphs, "One" and "Two", the cursor at the end of the first, and the page ready. */
async function twoLines(page: Page) {
  await enter(page);
  await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();
  await text(page).pressSequentially('One\nTwo');
  const first = text(page).locator(':scope > p').first();
  // Not the End key: it is the text's own key on Linux but not on this Mac, so a click at the line's end puts the cursor there.
  await atEnd(first);
  return { first, second: text(page).locator(':scope > p').nth(1) };
}

test('the Insert button opens the list the slash opens: the same rows, marks, order and keys, and no slash is typed', async ({
  page,
}) => {
  await enter(page);
  await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await text(page).pressSequentially('Words');
  const button = page.getByRole('button', { name: NAME });

  await button.click();
  await expect(palette(page)).toBeVisible();
  const byButton = await listed(page);
  expect(byButton.length).toBeGreaterThan(8);
  // Nothing was written to open it, and the focus never left the text.
  await expect(text(page)).toHaveText('Words');
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect(text(page)).toHaveText('Words');
  await expect(text(page)).toBeFocused();

  // The slash, after a space, opens the same rows: the same marks, the same order, the same keys.
  await page.keyboard.type(' /');
  await expect(palette(page)).toBeVisible();
  expect(await listed(page)).toEqual(byButton);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(text(page)).toHaveText('Words');

  // The arrows are the list's own, and the letters filter it and are not written.
  await button.click();
  await expect(palette(page)).toBeVisible();
  expect(await marked(page)).toBe('text');
  await page.keyboard.press('ArrowDown');
  expect(await marked(page)).toBe('h1');
  await page.keyboard.press('ArrowUp');
  expect(await marked(page)).toBe('text');
  await page.keyboard.type('h');
  await expect(palette(page).getByRole('option')).toHaveCount(4);
  await expect(text(page)).toHaveText('Words');
  await page.keyboard.press('Backspace');
  await expect(palette(page).getByRole('option')).toHaveCount(byButton.length);
  await page.keyboard.press('Backspace');
  await expect(palette(page)).toBeHidden();
  await expect(text(page)).toHaveText('Words');

  // A choice places the block as the slash's does, and the list closes: it does not open again.
  await button.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(text(page).locator('h2[data-level="1"]')).toHaveCount(1);
  await expect(palette(page)).toBeHidden();
  await expect(text(page)).not.toContainText('/');
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('Title');
  await expect(text(page).locator('h2[data-level="1"]')).toHaveText('Title');
  await expect(palette(page)).toBeHidden();
});

test('the list closes on a click away, on Tab, on a move of the cursor and on a change of the text, and leaves the text as it was', async ({
  page,
}) => {
  await enter(page);
  await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await text(page).pressSequentially('Words');
  const button = page.getByRole('button', { name: NAME });
  for (const close of [
    () => page.getByRole('textbox', { name: 'Title' }).click(),
    () => page.keyboard.press('ArrowLeft'),
    () => page.keyboard.press('Tab'),
  ]) {
    await text(page).click();
    await page.keyboard.press('End');
    await button.click();
    await expect(palette(page)).toBeVisible();
    await close();
    await expect(palette(page)).toBeHidden();
    await expect(text(page)).toContainText(/^Words\t?$/);
    await expect(text(page)).not.toContainText('/');
    // Back to a text with no tab in it.
    await text(page).click();
    await page.keyboard.press('End');
    if ((await text(page).textContent())!.endsWith('\t')) await page.keyboard.press('Backspace');
  }
});

test('on a phone and in a window of 320 pixels the Insert list and its preview fit, and a reader has no button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await enter(page);
  await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await text(page).pressSequentially('Words');
  await page.getByRole('button', { name: NAME }).click();
  await expect(palette(page)).toBeVisible();
  await expect(preview(page)).toHaveCount(1);
  const fit = await page.evaluate(() => ({
    scrolls: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    list: document.querySelector('[role="listbox"]')!.getBoundingClientRect().toJSON(),
    shown: document.querySelector('[aria-hidden="true"][data-block]')!.getBoundingClientRect().toJSON(),
  }));
  expect(fit.scrolls).toBeLessThanOrEqual(0);
  for (const box of [fit.list, fit.shown]) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
  }
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect(preview(page)).toHaveCount(0);
});

test('the preview follows the marked row, is drawn where the block would go, and goes with the list', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const { first, second } = await twoLines(page);
  const button = page.getByRole('button', { name: NAME });
  const scrollHeight = () => page.evaluate(() => document.documentElement.scrollHeight);
  const before = { first: await top(first), second: await top(second), height: await scrollHeight() };
  const box = await text(page).boundingBox();

  await button.click();
  await expect(palette(page)).toBeVisible();
  // One preview, after the cursor's block, of the marked row; hidden from a screen reader, not text.
  await expect(preview(page)).toHaveCount(1);
  expect(await marked(page)).toBe('text');
  await expect(preview(page)).toHaveAttribute('data-block', 'text');
  await expect(preview(page)).toHaveAttribute('contenteditable', 'false');
  await expect(preview(page)).toHaveText('');
  await expect(text(page)).toHaveText('OneTwo');
  expect(await preview(page).evaluate((element) => getComputedStyle(element).pointerEvents)).toBe('none');
  const placed = await preview(page).evaluate((element) => ({
    after: element.previousElementSibling?.textContent,
    before: element.nextElementSibling?.textContent,
    height: element.getBoundingClientRect().height,
    border: getComputedStyle(element).borderTopStyle,
  }));
  expect(placed.after).toBe('One');
  expect(placed.before).toBe('Two');
  expect(placed.border).toBe('dashed');
  // What was measured: the text above the preview does not move, the text below it moves by the preview's height
  // and comes back, and the text region's own top and width stand.
  expect(await top(first)).toBe(before.first);
  const moved = (await top(second)) - before.second;
  expect(moved).toBeGreaterThanOrEqual(placed.height);
  expect((await text(page).boundingBox())!.x).toBe(box!.x);
  expect((await text(page).boundingBox())!.y).toBe(box!.y);
  testInfo.annotations.push({
    type: 'measured',
    description: `The text below moved ${moved}px while the preview of the text row (${placed.height}px) was drawn; the page grew ${(await scrollHeight()) - before.height}px; the text above moved ${(await top(first)) - before.first}px`,
  });

  // Every row in turn: the block drawn is the marked row's, and the document is the same text throughout.
  const names = (await listed(page)).length;
  for (let row = 1; row < names; row++) {
    await page.keyboard.press('ArrowDown');
    await expect(preview(page)).toHaveCount(1);
    await expect(preview(page)).toHaveAttribute('data-block', await marked(page));
    await expect(text(page)).toHaveText('OneTwo');
    expect(await top(first)).toBe(before.first);
  }

  // Gone with the list, however it closes: Escape, a choice, a click away, no row, and the cursor moving.
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect(preview(page)).toHaveCount(0);
  expect(await top(second)).toBe(before.second);
  expect(await scrollHeight()).toBe(before.height);

  await button.click();
  await expect(preview(page)).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(text(page).locator('h2[data-level="1"]')).toHaveCount(1);
  await expect(palette(page)).toBeHidden();
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page).locator('h2[data-level="1"]')).toHaveCount(0);

  await atEnd(first);
  await button.click();
  await expect(preview(page)).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Title' }).click();
  await expect(palette(page)).toBeHidden();
  await expect(preview(page)).toHaveCount(0);

  // The cursor is put elsewhere first: a click on the place it already holds is no move, and the control stays hidden.
  await atEnd(second);
  await atEnd(first);
  await button.click();
  await expect(preview(page)).toHaveCount(1);
  await page.keyboard.type('z');
  await expect(page.getByText('No block matches. Delete a letter to see more.').first()).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.press('Backspace');
  await expect(preview(page)).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(palette(page)).toBeHidden();
  await expect(preview(page)).toHaveCount(0);
});

test('opening the list, and moving through it, scrolls nothing: the window and the cursor stay where they were', async ({
  page,
}, info) => {
  info.setTimeout(120_000);
  await enter(page);
  await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();
  const lines = Array.from({ length: 45 }, (_, line) => `Line ${line + 1}`);
  await text(page).pressSequentially(lines.join('\n'));
  const button = page.getByRole('button', { name: NAME });
  const where = (line: number) =>
    page.evaluate((nth) => {
      const paragraph = document.querySelectorAll('[aria-label="Document text"] > p')[nth]!;
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      return { scrollY: window.scrollY, caret: range.getBoundingClientRect().top };
    }, line);
  const stands: string[] = [];
  // A line high in the window, one in the middle and one low, each from a different scroll: the browser's
  // own scroll to a caret (WebKit's, at some openings) would show in all three.
  for (const [line, place] of [
    [10, 'high'],
    [24, 'middle'],
    [38, 'low'],
    [24, 'middle again'],
    [10, 'high again'],
  ] as const) {
    const paragraph = text(page).locator(':scope > p').nth(line);
    await paragraph.scrollIntoViewIfNeeded();
    // The cursor at the end of the line: a click at its start, and the arrow key once for each letter.
    await paragraph.click({ position: { x: 1, y: 8 } });
    for (let letter = 0; letter < (await paragraph.textContent())!.length; letter += 1) {
      await page.keyboard.press('ArrowRight');
    }
    // The press is a pointer's, at the button's middle, once the control stands at the caret's line. The test
    // runner's own `click` would scroll the control into view where it still stood at the last line, and the
    // window would move before the page had opened anything: what is measured here is only what the page does.
    // The control stands at the caret's line once the cursor has moved there (until then it is still at the last one).
    const standing = async () =>
      Math.abs(((await button.boundingBox())?.y ?? Infinity) - (await where(line)).caret) < 20;
    await expect.poll(standing).toBe(true);
    const before = await where(line);
    const at = (await button.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(palette(page)).toBeVisible();
    await expect(preview(page)).toHaveCount(1);
    // After the line the cursor is in, and no other.
    await expect(preview(page).locator('xpath=preceding-sibling::*[1]')).toHaveText(`Line ${line + 1}`);
    // The scroll that a browser makes after a frame or two is still to come: wait for them.
    await page.waitForTimeout(400);
    expect(await where(line), `opened at the ${place} line (${line})`).toEqual(before);
    for (let step = 0; step < 4; step++) {
      await page.keyboard.press('ArrowDown');
      await expect(preview(page)).toHaveCount(1);
      await page.waitForTimeout(100);
      stands.push(`${place} ${line} step ${step + 1}`);
      expect((await where(line)).caret, stands.at(-1)).toBe(before.caret);
      expect((await where(line)).scrollY, stands.at(-1)).toBe(before.scrollY);
    }
    await page.keyboard.press('Escape');
    await expect(palette(page)).toBeHidden();
    expect(await where(line), `closed at the ${place} line`).toEqual(before);
  }
});

test('the page break’s preview keeps the room of its words, empty, so that it is as long as the block it stands for', async ({
  page,
}) => {
  await twoLines(page);
  await page.getByRole('button', { name: NAME }).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.type('page');
  await expect(preview(page)).toHaveAttribute('data-block', 'page-break');
  const room = await preview(page)
    .locator('.ekd-page-break > span')
    .evaluate((span) => span.getBoundingClientRect().width);
  await page.keyboard.press('Enter');
  const words = await text(page)
    .locator('.ekd-page-break')
    .evaluate((block) => {
      const range = document.createRange();
      range.selectNodeContents(block);
      return range.getBoundingClientRect().width;
    });
  expect(words).toBeGreaterThan(30);
  // Within a few pixels: the words are set in the page's own type, the room in a length of its own.
  expect(Math.abs(room - words)).toBeLessThanOrEqual(6);
});

test('opening the list and closing it keeps what the caret carries for the next letter', async ({ page }) => {
  await enter(page);
  await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await text(page).click();
  await page.keyboard.press('ControlOrMeta+b');
  await page.getByRole('button', { name: NAME }).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await page.keyboard.type('bold');
  await expect(text(page).locator('strong')).toHaveText('bold');
});

test('where the person asks for less movement the list opens and nothing of the preview is drawn', async ({
  page,
}) => {
  await twoLines(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: NAME }).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  expect(await marked(page)).toBe('h1');
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('the preview is no one else’s: a second browser sees no preview, no change and no move of its cursor while the list is moved through', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  const id = await shareNew(page);
  await page.goBack();
  await expect(text(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();
  await text(page).pressSequentially('One\nTwo');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');

  // The same account in a second browser, its cursor at the end of the second line.
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto('/sign-in');
  await signIn(other, person);
  await expect(other.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await other.goto(`/documents/${id}`);
  await expect(other.getByRole('button', { name: 'In sync' })).toBeVisible();
  await expect(text(other)).toHaveText('OneTwo');
  await atEnd(text(other).locator(':scope > p').nth(1));
  // Anything that changes in the second page's text, or where its cursor stands, from now on.
  await other.evaluate(() => {
    const region = document.querySelector('[role="textbox"]')!;
    const seen: string[] = [];
    new MutationObserver((records) =>
      records.forEach((record) => {
        // The editor writes the same class on its root again when another writer's cursor moves: not a change.
        const target = record.target as Element;
        if (record.type === 'attributes' && target.getAttribute(record.attributeName!) === record.oldValue)
          return;
        seen.push(`${record.type}:${record.target.nodeName}`);
      }),
    ).observe(region, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
    });
    (window as unknown as { seen: string[] }).seen = seen;
  });
  const standing = () =>
    other.evaluate(() => {
      const selection = getSelection()!;
      return {
        node: selection.anchorNode?.textContent,
        offset: selection.anchorOffset,
        scroll: [window.scrollX, window.scrollY],
        box: document.querySelector('[role="textbox"]')!.getBoundingClientRect().toJSON(),
        seen: (window as unknown as { seen: string[] }).seen.slice(),
        shown: document.querySelectorAll('[data-block]').length,
      };
    });
  const before = await standing();
  expect(before.node).toBe('Two');

  await page.getByRole('button', { name: NAME }).click();
  await expect(palette(page)).toBeVisible();
  await expect(preview(page)).toHaveCount(1);
  for (let row = 0; row < 15; row++) await page.keyboard.press('ArrowDown');
  await page.keyboard.type('h');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  // Long enough for a change to have reached it, if one was sent.
  await page.waitForTimeout(1500);
  expect(await standing()).toEqual(before);

  // And a choice is one change that does reach it, with the block and nothing of the list.
  await page.getByRole('button', { name: NAME }).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(text(page).locator('h2[data-level="1"]')).toHaveCount(1);
  await expect(text(other).locator('h2[data-level="1"]')).toHaveCount(1);
  await expect(other.locator('[data-block]')).toHaveCount(0);
  const after = await standing();
  expect(after.node).toBe('Two');
  expect(after.offset).toBe(before.offset);
  await context.close();
});
