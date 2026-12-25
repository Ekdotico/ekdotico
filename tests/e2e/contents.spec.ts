// The contents box and its menu (register D1062, as the prototype /4 draws them), against the real collaboration
// server, which this file starts and stops, so it waits for the last of the files that start one
// (playwright.config.ts). The words are written out here and not taken from the code under test. No width of a font is
// asserted: places are read from what is drawn.
import type { Browser, Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures.ts';
import { newPerson, signUp, type Person } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { accept, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

// The desk left of the sheet has room for the box at 1920px, and none at 1280px.
const WIDE = 1920;
const NARROW = 1280;
const EMPTY = 'No headings yet. This list shows each heading of the document.';
const EMPTY_WRITER = `${EMPTY} Add a heading to the document to list it here.`;

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const box = (page: Page) => page.locator('[data-contents="box"]');
const row = (page: Page) => page.locator('[data-working-row]');
const menuButton = (page: Page) => row(page).getByRole('button', { name: 'Table of contents', exact: true });
const items = (page: Page) => page.getByRole('menuitemradio');
const show = (page: Page) => page.getByRole('button', { name: 'Show table of contents' });
const hide = (page: Page) => page.getByRole('button', { name: 'Hide table of contents' });
const entry = (page: Page, name: string) => box(page).getByRole('link', { name, exact: true });
const current = (page: Page) => box(page).locator('[aria-current="location"]');
const inText = (page: Page, name: string) => text(page).getByRole('heading', { name, exact: true });
const goBack = (page: Page) => page.locator('[data-way-back]').getByRole('button', { name: 'Go back' });
const status = (page: Page, words: string | RegExp) => page.getByRole('button', { name: words });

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

type Editing = {
  editor: {
    state: {
      doc: {
        descendants(
          f: (n: { type: { name: string }; textContent: string; nodeSize: number }, p: number) => void,
        ): void;
      };
      selection: { $from: { parent: { textContent: string }; parentOffset: number } };
    };
    commands: {
      setContent(html: string): boolean;
      insertContentAt(at: number, content: unknown): boolean;
      deleteRange(range: { from: number; to: number }): boolean;
      command(
        f: (props: {
          tr: { delete(a: number, b: number): void; insert(a: number, n: unknown): void };
        }) => boolean,
      ): boolean;
    };
    getJSON(): unknown;
  };
};

const lines = (count: number, words = 'A line of the section.') => `<p>${words}</p>`.repeat(count);
/** Five headings; "Sample" has one line, and so is passed over where the page alone says where the reader is. */
const FIVE = [
  `<h1>Aim</h1>${lines(20)}`,
  `<h2>Method</h2>${lines(20)}`,
  `<h3>Sample</h3>${lines(1)}`,
  `<h2>Analysis</h2>${lines(20)}`,
  `<h1>End</h1>${lines(2)}`,
].join('');

const write = async (page: Page, html: string) => {
  await text(page).evaluate((element, content) => {
    (element as unknown as Editing).editor.commands.setContent(content);
  }, html);
  await expect(status(page, 'In sync')).toBeVisible();
};

/** What one writer does to the heading with these words. */
async function toHeading(page: Page, words: string, what: 'rename' | 'move-first' | 'remove') {
  await text(page).evaluate(
    (element, [name, how]) => {
      const { editor } = element as unknown as Editing;
      let at = -1;
      let node: { nodeSize: number } | undefined;
      editor.state.doc.descendants((each, pos) => {
        if (each.type.name === 'heading' && each.textContent === name) [at, node] = [pos, each];
      });
      if (!node) throw new Error(`no heading ${name}`);
      const end = at + node.nodeSize;
      if (how === 'rename') editor.commands.insertContentAt(end - 1, ', revised');
      else if (how === 'remove') editor.commands.deleteRange({ from: at, to: end });
      else
        editor.commands.command(({ tr }) => {
          tr.delete(at, end);
          tr.insert(0, node);
          return true;
        });
    },
    [words, what] as const,
  );
}

const cursor = (page: Page) =>
  text(page).evaluate((element) => {
    const { $from } = (element as unknown as Editing).editor.state.selection;
    return [$from.parent.textContent, $from.parentOffset];
  });

/** The heading is in the window and nothing stands over it: not the top bar, not the row under the title. */
async function clear(heading: Locator) {
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      heading.evaluate((element) => {
        const at = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(at.left + 4, at.top + 2));
      }),
    )
    .toBe(true);
}

const scrolled = (page: Page) => page.evaluate(() => window.scrollY);

/**
 * Presses where the control is drawn, as a person does. A click of the runner scrolls a control in the stuck row
 * into view first, which moves the page before anything is pressed.
 */
async function press(control: Locator) {
  await expect(control).toBeVisible();
  const at = (await control.boundingBox())!;
  await control.page().mouse.click(at.x + at.width / 2, at.y + at.height / 2);
}

test('the box lists the headings beside the sheet, marks the section, and a press goes to it', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);

  // Open of itself in a window this wide, a navigation by name, with its empty state and no menu in the row.
  await expect(box(page)).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Table of contents' })).toHaveCount(1);
  await expect(box(page).getByRole('heading', { level: 2, name: 'Table of contents' })).toBeVisible();
  await expect(box(page)).toContainText(EMPTY_WRITER);
  await expect(menuButton(page)).toHaveCount(0);

  await write(page, FIVE);
  await expect(box(page).getByRole('link')).toHaveText([
    '§1Aim',
    '§1.1Method',
    '§1.1.1Sample',
    '§1.2Analysis',
    '§2End',
  ]);
  // Left of the sheet, never over it.
  const sheet = (await page.locator('[data-sheet]').boundingBox())!;
  const drawn = (await box(page).boundingBox())!;
  expect(drawn.x + drawn.width).toBeLessThanOrEqual(sheet.x);
  // The button is inside the box's column, beside the heading and over no rule of the box.
  const button = (await hide(page).boundingBox())!;
  const title = (await box(page).getByRole('heading', { level: 2 }).boundingBox())!;
  expect(title.x + title.width).toBeLessThanOrEqual(button.x);
  expect(button.x + button.width).toBeLessThan(drawn.x + drawn.width);
  // Each level is set further in, and each entry is a target of 40px.
  const words = async (name: string) => (await entry(page, name).locator('bdi').boundingBox())!.x;
  expect(await words('Method')).toBeGreaterThan(await words('Aim'));
  expect(await words('Sample')).toBeGreaterThan(await words('Method'));
  expect((await entry(page, 'Aim').boundingBox())!.height).toBeGreaterThanOrEqual(40);

  const before = await text(page).evaluate((element) => (element as unknown as Editing).editor.getJSON());

  // The cursor's section is the one marked.
  await text(page).locator('p').first().click();
  await expect(current(page)).toHaveText('§1Aim');
  const left = { cursor: await cursor(page), scroll: await scrolled(page) };

  // A press goes to the heading, with the cursor in it, clear of the bars; the way back is offered.
  await entry(page, 'Method').click();
  await clear(inText(page, 'Method'));
  await expect(text(page)).toBeFocused();
  expect(await cursor(page)).toEqual(['Method', 0]);
  await expect(current(page)).toHaveText('§1.1Method');
  await expect(current(page)).toHaveCount(1);
  await goBack(page).click();
  await expect.poll(async () => Math.abs((await scrolled(page)) - left.scroll)).toBeLessThanOrEqual(2);
  expect(await cursor(page)).toEqual(left.cursor);

  // A section of one line, just gone to, stays the one marked, until the page is moved.
  await entry(page, 'Sample').focus();
  await page.keyboard.press('Enter');
  await clear(inText(page, 'Sample'));
  await expect(current(page)).toHaveText('§1.1.1Sample');
  await page.waitForTimeout(300);
  await expect(current(page)).toHaveText('§1.1.1Sample');
  // By the keyboard the entry has the focus again after the way back.
  await page.keyboard.press('Alt+F10');
  await expect(goBack(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(entry(page, 'Sample')).toBeFocused();

  // Scrolled, it is the section under the top third of the window.
  await inText(page, 'Analysis').evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await expect(current(page)).toHaveText('§1.2Analysis');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(current(page)).toHaveText('§1Aim');

  // Escape in the box returns to the text, and the box comes after the text in the Tab order.
  await entry(page, 'End').focus();
  await page.keyboard.press('Escape');
  await expect(text(page)).toBeFocused();
  expect(
    await page.evaluate(() =>
      Boolean(
        document
          .querySelector('[role="textbox"][aria-label="Document text"]')!
          .compareDocumentPosition(document.querySelector('[data-contents="box"]')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ),
  ).toBe(true);

  // Nothing of it is written to the document.
  expect(await text(page).evaluate((element) => (element as unknown as Editing).editor.getJSON())).toEqual(
    before,
  );

  // A long list scrolls under its heading, which stays, and ends inside the box.
  await write(page, Array.from({ length: 40 }, (_, at) => `<h1>Part ${at + 1}</h1>`).join(''));
  await entry(page, 'Part 40').focus();
  // Within a pixel: a list's scroll stops on whole pixels.
  await expect(entry(page, 'Part 40')).toBeInViewport({ ratio: 0.95 });
  const last = (await entry(page, 'Part 40').boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(drawn.y + drawn.height + 1);
  expect(
    Math.abs((await box(page).getByRole('heading', { level: 2 }).boundingBox())!.y - title.y),
  ).toBeLessThan(2);

  // Folded, the menu takes its place in the row; the choice is kept in this browser.
  await hide(page).click();
  await expect(box(page)).toHaveCount(0);
  await expect(show(page)).toBeFocused();
  await expect(show(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton(page)).toBeVisible();
  await page.reload();
  await expect(show(page)).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await show(page).click();
  await expect(box(page)).toBeVisible();
  await expect(menuButton(page)).toHaveCount(0);
  await page.reload();
  await expect(box(page)).toBeVisible();
});

test('the box keeps a space from the sheet, and gives way to the menu where it cannot', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await write(page, FIVE);
  // The sheet is 64ch wide, so one window leaves a different desk beside it on different machines. The rule is
  // therefore asked of the desk as the page draws it: the box stands from 15rem of it, and the menu under that.
  const shown: boolean[] = [];
  for (const width of [1366, 1600, 1760, WIDE]) {
    await page.setViewportSize({ width, height: 900 });
    const desk = (await page.locator('[data-sheet]').boundingBox())!.x;
    const room = desk >= 15 * 16;
    shown.push(room);
    if (!room) {
      await expect(menuButton(page)).toBeVisible();
      await expect(box(page)).toHaveCount(0);
      continue;
    }
    await expect(box(page)).toBeVisible();
    // Polled: the box is sized after the window has changed. It keeps its space from the sheet and its 12rem.
    await expect
      .poll(() =>
        box(page).evaluate((element) => {
          const sheet = document.querySelector('[data-sheet]')!.getBoundingClientRect();
          const gap = sheet.left - element.getBoundingClientRect().right;
          const content = parseFloat(getComputedStyle(element).width);
          return gap >= 16 && content >= 12 * 16 ? 'kept' : `gap ${gap}, width ${content}`;
        }),
      )
      .toBe('kept');
    const drawn = (await box(page).boundingBox())!;
    const button = (await hide(page).boundingBox())!;
    expect(button.x + button.width).toBeLessThan(drawn.x + drawn.width);
  }
  // Both sides of the rule were met: 1366 is well under it anywhere, and 1760 and up well over.
  expect([shown[0], shown[2], shown[3]]).toEqual([false, true, true]);
});

test('with no room beside the sheet, the menu in the row holds the same list', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: NARROW, height: 720 });
  await enter(page);
  await opened(page);
  // No box, no button for it, and no menu while there is nothing to list.
  await expect(menuButton(page)).toHaveCount(0);
  await write(page, FIVE);
  await expect(menuButton(page)).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await expect(show(page)).toHaveCount(0);
  const mark = (await row(page).getByText('Not recorded').boundingBox())!;
  expect((await menuButton(page).boundingBox())!.x).toBeLessThan(mark.x);

  // Pressed with the page scrolled, so that the row stands under the top bar: the heading lands below it.
  await inText(page, 'Analysis').locator('xpath=following-sibling::p[10]').click();
  const left = { cursor: await cursor(page), scroll: await scrolled(page) };
  await press(menuButton(page));
  await expect(items(page)).toHaveText(['§1 Aim', '§1.1 Method', '§1.1.1 Sample', '§1.2 Analysis', '§2 End']);
  await expect(items(page).and(page.locator('[aria-checked="true"]'))).toHaveText('§1.2 Analysis');
  await press(items(page).filter({ hasText: 'Method' }));
  await clear(inText(page, 'Method'));
  await expect(text(page)).toBeFocused();
  expect(await cursor(page)).toEqual(['Method', 0]);
  await goBack(page).click();
  await expect.poll(async () => Math.abs((await scrolled(page)) - left.scroll)).toBeLessThanOrEqual(2);
  expect(await cursor(page)).toEqual(left.cursor);
  await expect(text(page)).toBeFocused();

  // By the keyboard: Enter opens on the section held, the arrows move, Escape closes to the button.
  await menuButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(items(page).filter({ hasText: 'Analysis' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menuButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await clear(inText(page, 'Sample'));
  await expect(text(page)).toBeFocused();
});

/** A second person, invited to the document the page has open, in a browser of their own. */
async function second(browser: Browser, page: Page, id: string, role: 'Editor' | 'Viewer') {
  await page.goto(`/documents/${id}/sharing`);
  const person = newPerson();
  const context = await browser.newContext({ viewport: { width: WIDE, height: 900 } });
  const theirs = await context.newPage();
  await enter(theirs, person);
  await invite(page, [person.email], role);
  await accept(theirs, person.email, id);
  await expect(status(theirs, 'In sync')).toBeVisible();
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  return { context, theirs };
}

test('another writer’s headings come and go, and this writer’s cursor and focus stay', async ({
  page,
  browser,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  const id = await shareNew(page);
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await write(page, '<h1>Aim</h1><p>one</p><h1>Method</h1><p>two</p><h1>End</h1><p>three</p>');
  const { context, theirs } = await second(browser, page, id, 'Editor');
  try {
    // The paragraph is wider than its word, so a press at its middle puts the cursor after the last letter.
    await text(page).getByText('two').click();
    await expect(current(page)).toHaveText('§2Method');
    await expect.poll(() => cursor(page)).toEqual(['two', 3]);
    const held = await cursor(page);
    const links = box(page).getByRole('link');

    // The focus is on an entry, and stays with its heading as others are added above, renamed, moved and removed.
    await entry(page, 'Method').focus();
    const focused = () =>
      page.evaluate(() => document.activeElement?.querySelector('bdi')?.textContent ?? null);

    await text(theirs).evaluate((element) => {
      (element as unknown as Editing).editor.commands.insertContentAt(0, '<h1>Before all</h1>');
    });
    await expect(links).toHaveText(['§1Before all', '§2Aim', '§3Method', '§4End']);
    expect(await focused()).toBe('Method');
    await expect(current(page)).toHaveText('§3Method');

    await toHeading(theirs, 'Method', 'rename');
    await expect(links).toHaveText(['§1Before all', '§2Aim', '§3Method, revised', '§4End']);
    expect(await focused()).toBe('Method, revised');

    await toHeading(theirs, 'End', 'move-first');
    await expect(links.first()).toHaveText('§1End');
    expect(await focused()).toBe('Method, revised');

    await toHeading(theirs, 'Before all', 'remove');
    await expect(links).toHaveText(['§1End', '§2Aim', '§3Method, revised']);
    expect(await focused()).toBe('Method, revised');
    expect(await cursor(page)).toEqual(held);

    // With the focus in the text, their change moves neither it nor the cursor: what is typed lands where it was.
    await text(page).focus();
    await toHeading(theirs, 'Aim', 'rename');
    await expect(entry(page, 'Aim, revised')).toBeVisible();
    await expect(text(page)).toBeFocused();
    await page.keyboard.type('X');
    await expect(text(page).getByText('twoX')).toBeVisible();

    // The open menu too: the item with the focus goes on naming its heading.
    await page.setViewportSize({ width: NARROW, height: 900 });
    await menuButton(page).click();
    await items(page).filter({ hasText: 'Aim' }).focus();
    await text(theirs).evaluate((element) => {
      (element as unknown as Editing).editor.commands.insertContentAt(0, '<h1>Newest</h1>');
    });
    await expect(items(page)).toHaveCount(4);
    await expect(items(page).filter({ hasText: 'Aim' })).toBeFocused();
  } finally {
    await context.close();
  }
});

test('a person who may only read goes to a heading from the box and from the menu', async ({
  page,
  browser,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  const id = await shareNew(page);
  await page.goto(`/documents/${id}`);
  await expect(status(page, 'In sync')).toBeVisible();
  await write(page, FIVE);
  const { context, theirs } = await second(browser, page, id, 'Viewer');
  try {
    await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
    await expect(box(theirs).getByRole('link')).toHaveCount(5);
    await expect(current(theirs)).toHaveText('§1Aim');

    // Escape in the box returns to the text, which a reader's editor cannot focus by its own command.
    await entry(theirs, 'Aim').focus();
    await theirs.keyboard.press('Escape');
    await expect(text(theirs)).toBeFocused();
    expect(await scrolled(theirs)).toBeLessThanOrEqual(2);

    await entry(theirs, 'Analysis').click();
    await clear(inText(theirs, 'Analysis'));
    await expect(inText(theirs, 'Analysis')).toBeFocused();
    await expect(current(theirs)).toHaveText('§1.2Analysis');
    await goBack(theirs).click();
    await expect(entry(theirs, 'Analysis')).toBeFocused();
    await expect.poll(() => scrolled(theirs)).toBeLessThanOrEqual(2);

    await theirs.setViewportSize({ width: NARROW, height: 720 });
    await inText(theirs, 'Method').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await menuButton(theirs).click();
    await items(theirs).filter({ hasText: 'Analysis' }).click();
    await clear(inText(theirs, 'Analysis'));
    await expect(inText(theirs, 'Analysis')).toBeFocused();
    await goBack(theirs).click();
    await expect(menuButton(theirs)).toBeFocused();

    // With no heading left, a reader is not told to add one.
    await theirs.setViewportSize({ width: WIDE, height: 900 });
    await write(page, '<p>Nothing here has a heading.</p>');
    await expect(box(theirs).getByText(EMPTY, { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('nothing is lost at 320px or with text at 200%, forced colours keep the mark, and axe finds nothing', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: WIDE, height: 900 });
  await enter(page);
  await opened(page);
  await write(
    page,
    `<h1>Aim</h1>${lines(3)}<h2>A very long heading that has to wrap in a narrow column, twice over</h2>${lines(30)}`,
  );

  const axe = async (note: string) => {
    await page.waitForFunction(() => document.getAnimations().every((each) => each.playState !== 'running'));
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      violations.map((each) => `${each.id}: ${each.nodes.map((node) => node.target.join(' ')).join(', ')}`),
      note,
    ).toEqual([]);
  };
  await expect(current(page)).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await axe(`box, ${scheme}`);
  }

  // The current entry is marked by a rule as well as by colour, which forced colours take away.
  await page.emulateMedia({ forcedColors: 'active' });
  expect(
    await current(page).evaluate((element) => {
      const rule = getComputedStyle(element, '::before');
      return [rule.borderInlineStartStyle, rule.borderInlineStartWidth];
    }),
  ).toEqual(['solid', '2px']);
  await page.emulateMedia({ forcedColors: 'none' });

  const inWindow = async (locator: Locator, width: number) => {
    await expect(locator).toBeVisible();
    const at = (await locator.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(width);
  };
  const noSideways = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

  // The browser's own text size, which moves the breakpoints written in rem as well as the letters.
  const cdp = await page.context().newCDPSession(page);
  const textSize = (standard: number) => cdp.send('Page.setFontSizes', { fontSizes: { standard } });
  for (const [width, size] of [
    [320, 16],
    [NARROW, 32],
    [WIDE, 32],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await textSize(size);
    await inWindow(menuButton(page), width);
    await menuButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(items(page)).toHaveCount(2);
    for (const each of await items(page).all()) await inWindow(each, width);
    expect(await noSideways(), `${width} with text at ${size}px`).toBe(true);
    await page.keyboard.press('Escape');
  }
  await textSize(16);

  await page.setViewportSize({ width: 320, height: 800 });
  await menuButton(page).click();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await axe(`menu, ${scheme}`);
  }
});
