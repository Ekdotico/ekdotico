// Find and replace in the editor (FR-ED-13, FR-ED-50; slice A9 of the /4 adoption), against the real collaboration
// server, which this file starts and stops: the bar and its keys, the options, replace and its one undo, a pattern
// that cannot be run and one that would run for seconds, another writer, a document that is for reading, and a
// window of 320 pixels with the text at 200%. The words are written out here and not taken from the code under test.
import type { Browser, Page } from '@playwright/test';
import * as Y from 'yjs';
import { expect, test } from './fixtures.ts';
import { expectNoSidewaysScroll, mailFor, newPerson, signUp, type Person } from './account.ts';
import { FRAGMENT_NAME } from '../../src/lib/collab/protocol.ts';
import { connectAs, startCollab, stopCollab } from './collab.ts';
import { accept, invite, INVITATION_LINK, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const bar = (page: Page) => page.getByRole('search', { name: 'Find in document' });
const field = (page: Page) => bar(page).getByRole('textbox', { name: 'Find', exact: true });
const replaceField = (page: Page) => bar(page).getByRole('textbox', { name: 'Replace with' });
const count = (page: Page) => bar(page).locator('[id$="-count"]');
const heard = (page: Page) => bar(page).locator('[data-heard="find"]');
const marks = (page: Page) => text(page).locator('[data-find]');
const apple = process.platform === 'darwin';
const FIND = 'ControlOrMeta+f';
const REPLACE = apple ? 'Meta+Alt+f' : 'Control+h';

async function enter(page: Page, person: Person = newPerson()) {
  await signUp(page, person);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  return person;
}

/** A new document, open, and written in: each of `lines` is a paragraph. */
async function opened(page: Page, lines: string[]): Promise<string> {
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await expect(text(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();
  const id = /\/documents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
  await write(page, id, lines);
  return id;
}

/** What another client writes at the head of the document: the page shows it. */
const written = (line: string) => {
  const made = new Y.XmlText();
  made.insert(0, line);
  const block = new Y.XmlElement('paragraph');
  block.insert(0, [made]);
  return block;
};
async function write(page: Page, id: string, lines: string[]) {
  const other = await connectAs(page.context(), id);
  try {
    other.provider.document.getXmlFragment(FRAGMENT_NAME).insert(0, lines.map(written));
    await expect(text(page)).toContainText(lines[0]!.slice(0, 20));
  } finally {
    other.close();
  }
}

/**
 * The caret at the very start or the very end of paragraph `n`, by a click at a place that is the same on every
 * system: not a key (Home, End and Control+Home mean other things on other platforms), and not the middle of the
 * text, where a click lands on another word where the fonts differ.
 */
async function caretAt(page: Page, n: number, where: 'start' | 'end') {
  const block = text(page).locator('p').nth(n);
  const box = (await block.boundingBox())!;
  await block.click({ position: { x: where === 'start' ? 1 : box.width - 2, y: 8 } });
  // The editor reads the browser's selection when the browser says it has changed, a moment after the click, and not
  // at all once the focus has left it. A person's next key is far later than that; the test's is not.
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50))),
      ),
  );
}

test('opens from the text by its keys, tells the current result by more than colour, steps, and Escape gives the text back', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await opened(page, ['One cat, two Cats, three cat.', 'Last: cat']);
  await caretAt(page, 0, 'start');
  await expect(bar(page)).toHaveCount(0);

  await page.keyboard.press(FIND);
  await expect(bar(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('cat');
  await expect(count(page)).toHaveText('1 of 4');
  // The matches are marks in the text; the current one carries its own mark and an outline, which colour does not carry.
  await expect(marks(page)).toHaveCount(4);
  await expect(text(page).locator('[data-find="current"]')).toHaveCount(1);
  const outline = await text(page)
    .locator('[data-find="current"]')
    .evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).toBe('solid');
  const other = await text(page)
    .locator('[data-find="match"]')
    .first()
    .evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(other).toBe('none');
  // Said once the typing has stopped, and not at every key.
  await expect(heard(page)).toHaveText('4 results');

  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('2 of 4');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('1 of 4');
  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('4 of 4');
  await expect(heard(page)).toHaveText('4 of 4');

  // The current result is in sight, clear of the bar.
  const current = await text(page).locator('[data-find="current"]').boundingBox();
  const barBox = (await bar(page).boundingBox())!;
  expect(current!.y + current!.height).toBeGreaterThan(0);
  expect(current!.y).toBeGreaterThan(barBox.y + barBox.height - 1);

  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(marks(page)).toHaveCount(0);
  await expect(text(page)).toBeFocused();
  // The caret stands on the result the person was at.
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('cat');
});

// The rule of /4: the current result is the first at or after the caret, and the first of all where none is after it.
for (const [where, paragraph, expected] of [
  ['the start of the text', [0, 'start'], '1 of 3'],
  ['the end of the first paragraph', [0, 'end'], '2 of 3'],
  ['the start of the last paragraph', [2, 'start'], '3 of 3'],
  ['the end of the text', [2, 'end'], '1 of 3'],
] as const) {
  test(`the first result is the first at or after the caret, going round to the first: from ${where}`, async ({
    page,
  }) => {
    test.slow();
    await enter(page);
    await opened(page, ['A cat', 'Another cat', 'The last cat']);
    await caretAt(page, paragraph[0], paragraph[1]);
    await page.keyboard.press(FIND);
    await page.keyboard.type('cat');
    await expect(count(page)).toHaveText(expected);
  });
}

test('takes its keys from the browser only while the text has the focus', async ({ page }) => {
  test.slow();
  await enter(page);
  await opened(page, ['Some words']);
  // Whether the page's own handler took the letter's keydown, as the window sees it after the text has had it.
  // The listener is in place before the key is pressed (the page's script and the browser's input do not keep an order
  // between them), and the answer is read after.
  const prevented = async () => {
    await page.evaluate(() => {
      const w = window as unknown as { taken: Promise<boolean> };
      w.taken = new Promise<boolean>((resolve) => {
        const heard = (event: KeyboardEvent) => {
          if (event.code !== 'KeyF') return;
          window.removeEventListener('keydown', heard);
          resolve(event.defaultPrevented);
        };
        window.addEventListener('keydown', heard);
      });
    });
    return () => page.evaluate(() => (window as unknown as { taken: Promise<boolean> }).taken);
  };
  // From the text: taken.
  await text(page).click();
  const inText = await prevented();
  await page.keyboard.press(FIND);
  expect(await inText()).toBe(true);
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);

  // From the page, away from the text: the browser's own find is left alone.
  await page.getByRole('button', { name: 'Find', exact: true }).focus();
  const away = await prevented();
  await page.keyboard.press(FIND);
  expect(await away()).toBe(false);
  await expect(bar(page)).toHaveCount(0);

  // And from the bar itself: also left alone.
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(field(page)).toBeFocused();
  const inBar = await prevented();
  await page.keyboard.press(FIND);
  expect(await inBar()).toBe(false);

  // Escape returns the focus to the button that opened the bar.
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeFocused();
});

test('the options: match case, whole words, accents, a regular expression', async ({ page }) => {
  test.slow();
  await enter(page);
  await opened(page, ['Cat cat concat', 'Λόγος λογος ΛΟΓΟΣ', 'a1 b22 c333']);
  await text(page).click();
  await page.keyboard.press(FIND);
  await page.keyboard.type('cat');
  await expect(count(page)).toHaveText(/ of 3$/);
  await bar(page).getByRole('button', { name: 'Match case' }).click();
  await expect(count(page)).toHaveText(/ of 2$/);
  await bar(page).getByRole('button', { name: 'Match case' }).click();
  await bar(page).getByRole('button', { name: 'Whole words' }).click();
  await expect(count(page)).toHaveText(/ of 2$/);

  await field(page).fill('λογος');
  await expect(count(page)).toHaveText(/ of 2$/);
  await bar(page).getByRole('button', { name: 'More search options' }).click();
  await bar(page).getByRole('checkbox', { name: 'Ignore accents' }).check();
  await expect(count(page)).toHaveText(/ of 3$/);

  await bar(page).getByRole('button', { name: 'Whole words' }).click();
  await bar(page).getByRole('button', { name: 'Regular expression' }).click();
  await field(page).fill('\\d{2,}');
  await expect(count(page)).toHaveText(/ of 2$/);
  await expect(marks(page)).toHaveCount(2);
});

test('replaces one result, then all, and one undo takes back each', async ({ page }) => {
  test.slow();
  await enter(page);
  await opened(page, ['red fish, blue fish', 'one fish']);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(REPLACE);
  // With nothing yet to look for, the focus is in the field of the words; the field to replace with stands beside it.
  await expect(field(page)).toBeFocused();
  await expect(replaceField(page)).toBeVisible();
  await field(page).fill('fish');
  await expect(count(page)).toHaveText('1 of 3');
  await replaceField(page).fill('cat');
  await bar(page).getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(text(page)).toContainText('red cat, blue fish');
  await expect(count(page)).toHaveText(/of 2$/);
  await expect(heard(page)).toHaveText('Replaced 1 result.');
  // Two writes within the undo history's grouping time are one step, so the second waits.
  await page.waitForTimeout(1000);

  await bar(page).getByRole('button', { name: 'Replace all' }).click();
  await expect(text(page)).toContainText('red cat, blue cat');
  await expect(text(page)).toContainText('one cat');
  await expect(count(page)).toHaveText('No results');
  await expect(heard(page)).toHaveText('Replaced 2 results.');
  // Nothing is left to replace, so the buttons are off and the focus stays in the bar.
  await expect(bar(page).getByRole('button', { name: 'Replace all' })).toBeDisabled();
  await expect(replaceField(page)).toBeFocused();

  // One undo takes back the replacement of all, and the next the first.
  await text(page).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page)).toContainText('red cat, blue fish');
  await expect(text(page)).toContainText('one fish');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page)).toContainText('red fish, blue fish');
});

test('a pattern that cannot be parsed says what is wrong and what to do', async ({ page }) => {
  test.slow();
  await enter(page);
  await opened(page, ['some (text) here']);
  await text(page).click();
  await page.keyboard.press(FIND);
  await bar(page).getByRole('button', { name: 'More search options' }).click();
  await bar(page).getByRole('button', { name: 'Regular expression' }).click();
  await field(page).fill('(text');
  const words =
    'A bracket in the pattern has no partner. Add the missing bracket, or put a backslash before it to search for the bracket itself.';
  const shown = bar(page).locator('p', { hasText: words });
  await expect(shown).toBeVisible();
  await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(field(page)).toHaveAccessibleDescription(new RegExp(words.slice(0, 40)));
  await expect(marks(page)).toHaveCount(0);
  await expect(heard(page)).toHaveText(words);
  await field(page).fill('\\(text\\)');
  await expect(shown).toHaveCount(0);
  await expect(count(page)).toHaveText('1 of 1');
});

test('a pattern that would run for seconds, on a document of 200 KB, does not freeze the page, and typing stays quick', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await enter(page);
  // 200 KB of one letter in blocks of 1000, ending in another: `(a+)+$` is the pattern that a backtracking engine never finishes.
  const lines = Array.from({ length: 200 }, (_, i) => `${'a'.repeat(999)}${i === 199 ? 'b' : ' '}`);
  await opened(page, ['Start']);
  const id = /\/documents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
  await write(page, id, lines);
  await expect(text(page)).toContainText('aaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  await text(page).click();
  await page.keyboard.press(FIND);
  await bar(page).getByRole('button', { name: 'More search options' }).click();
  await bar(page).getByRole('button', { name: 'Regular expression' }).click();

  // Frames of the page while the search runs: the longest task, as the browser reports it.
  await page.evaluate(() => {
    const w = window as unknown as { longest: number; frames: number[] };
    w.longest = 0;
    w.frames = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.longest = Math.max(w.longest, entry.duration);
    }).observe({ entryTypes: ['longtask'] });
  });
  await field(page).click();
  const started = Date.now();
  await page.keyboard.type('(a+)+$');
  // Either the search ran to its end, or it stopped at its bound and said so: never a page that does not answer.
  await expect
    .poll(async () => bar(page).innerText(), { timeout: 20_000 })
    .toMatch(/No results|The search stopped before the end of the document/);
  const took = Date.now() - started;
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest);
  console.log(
    `pathological pattern on 200 KB: ${(await bar(page).innerText()).includes('No results') ? 'ran to its end' : 'stopped at its bound'}, answered ${took} ms after the first key; longest task ${Math.round(longest)} ms`,
  );
  expect(longest).toBeLessThan(1000);

  // A pattern whose work grows with the text and its own length: the search stops at its bound and says so.
  const begun = Date.now();
  await field(page).fill('(a?){60}a{60}');
  await expect(bar(page)).toContainText('The search stopped before the end of the document', {
    timeout: 20_000,
  });
  console.log(`pattern past the bound on 200 KB: stopped and said so after ${Date.now() - begun} ms`);
  expect(await page.evaluate(() => (window as unknown as { longest: number }).longest)).toBeLessThan(1000);

  // Typing in the field of the same document: from the key to the next frame, for a word and for a pattern.
  const measure = async (query: string, regex: boolean) => {
    await field(page).fill('');
    const regexOn =
      (await bar(page).getByRole('button', { name: 'Regular expression' }).getAttribute('aria-pressed')) ===
      'true';
    if (regexOn !== regex) await bar(page).getByRole('button', { name: 'Regular expression' }).click();
    await field(page).focus();
    const times: number[] = [];
    for (const key of query) {
      const begun = await page.evaluate(() => performance.now());
      await page.keyboard.press(key === ' ' ? 'Space' : key);
      const frame = await page.evaluate(
        (from) =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - from))),
          ),
        begun,
      );
      times.push(frame);
    }
    times.sort((a, b) => a - b);
    const at = (q: number) => Math.round(times[Math.min(times.length - 1, Math.floor(q * times.length))]!);
    console.log(
      `typing "${query}"${regex ? ' as a pattern' : ''} on 200 KB: median ${at(0.5)} ms, 90th ${at(0.9)} ms, most ${at(1)} ms`,
    );
    return at(0.9);
  };
  expect(await measure('aaaa aaaa', false)).toBeLessThan(250);
  expect(await measure('a+a+a', true)).toBeLessThan(500);
});

test('another writer: the count follows their text, and a replacement writes what is there and nothing else', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const id = await opened(page, ['a cat here']);
  await text(page).click();
  await page.keyboard.press(REPLACE);
  await field(page).fill('cat');
  await expect(count(page)).toHaveText('1 of 1');
  const other = await connectAs(page.context(), id);
  try {
    const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
    fragment.insert(0, [written('cat cat from another')]);
    await expect(count(page)).toHaveText(/of 3$/);
    await replaceField(page).fill('dog');
    await bar(page).getByRole('button', { name: 'Replace all' }).click();
    await expect(text(page)).toContainText('dog dog from another');
    await expect(text(page)).toContainText('a dog here');
    await expect(count(page)).toHaveText('No results');
    // And what the other writer sees is the written text, not the marks.
    expect(other.provider.document.getXmlFragment(FRAGMENT_NAME).toString().includes('data-find')).toBe(
      false,
    );
  } finally {
    other.close();
  }
});

/** A Viewer's page of a new document of an owner's, with the owner's page. */
async function readerOf(page: Page, browser: Browser, lines: string[]) {
  await enter(page);
  const id = await shareNew(page);
  const viewer = newPerson();
  const context = await browser.newContext();
  const theirs = await context.newPage();
  await enter(theirs, viewer);
  await invite(page, [viewer.email], 'Viewer');
  await expect(page.getByText('2 of 10 people')).toBeVisible();
  await mailFor(viewer.email, INVITATION_LINK);
  await accept(theirs, viewer.email, id);
  await expect(theirs.getByRole('button', { name: 'In sync' })).toBeVisible();
  await page.goto(`/documents/${id}`);
  await expect(text(page)).toBeVisible();
  await write(page, id, lines);
  await expect(text(theirs)).toContainText(lines[0]!);
  return { theirs, context };
}

test('a document for reading: find works, and replace is not offered, and says so', async ({
  page,
  browser,
}) => {
  test.slow();
  const { theirs, context } = await readerOf(page, browser, ['read the cat', 'a cat again']);
  await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
  await caretAt(theirs, 0, 'start');
  await theirs.keyboard.press(FIND);
  await expect(bar(theirs)).toBeVisible();
  await theirs.keyboard.type('cat');
  await expect(count(theirs)).toHaveText('1 of 2');
  await theirs.keyboard.press('Enter');
  await expect(count(theirs)).toHaveText('2 of 2');
  await expect(bar(theirs).getByRole('button', { name: 'Show replace' })).toHaveCount(0);
  await expect(bar(theirs).getByRole('button', { name: 'Replace all' })).toHaveCount(0);
  await expect(replaceField(theirs)).toHaveCount(0);
  // Asked for by its key, it says why it is not there.
  await theirs.keyboard.press('Escape');
  await caretAt(theirs, 0, 'start');
  await theirs.keyboard.press(REPLACE);
  await expect(
    bar(theirs).getByText('You cannot change the text of this document, so replace is not offered.'),
  ).toBeVisible();
  await expect(replaceField(theirs)).toHaveCount(0);
  await theirs.keyboard.press('Escape');
  await expect(text(theirs)).not.toContainText('dog');
  await context.close();
});

test('a window of 320 pixels with the text at 200%: nothing runs off the page, and the controls reach 44 pixels on touch', async ({
  browser,
}) => {
  test.slow();
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await enter(page);
  await opened(page, ['A cat, another cat, the last cat.']);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await text(page).click();
  await page
    .getByRole('button', { name: 'Find', exact: true })
    .first()
    .tap()
    .catch(() => undefined);
  if ((await bar(page).count()) === 0) await page.keyboard.press(FIND);
  await expect(bar(page)).toBeVisible();
  await field(page).fill('cat');
  await bar(page).getByRole('button', { name: 'More search options' }).tap();
  await bar(page).getByRole('button', { name: 'Show replace' }).tap();
  await expect(count(page)).toHaveText(/ of 3$/);

  // Every control is whole inside the window, and none is smaller than 44 pixels each way.
  const boxes = await bar(page)
    .locator('button, input:not([type=checkbox])')
    .evaluateAll((elements) =>
      elements
        .filter((element) => (element as HTMLElement).offsetParent !== null)
        .map((element) => {
          const b = element.getBoundingClientRect();
          return {
            name: element.getAttribute('aria-label') ?? element.getAttribute('id') ?? element.tagName,
            left: b.left,
            right: b.right,
            width: b.width,
            height: b.height,
          };
        }),
    );
  expect(boxes.length).toBeGreaterThan(6);
  for (const b of boxes) {
    expect(b.left, b.name).toBeGreaterThanOrEqual(-0.5);
    expect(b.right, b.name).toBeLessThanOrEqual(320.5);
    expect(Math.min(b.width, b.height), b.name).toBeGreaterThanOrEqual(43.5);
  }
  const barBox = (await bar(page).boundingBox())!;
  expect(barBox.x).toBeGreaterThanOrEqual(0);
  expect(barBox.x + barBox.width).toBeLessThanOrEqual(320.5);
  // The bar does not take the whole window: the text under it can still be reached by scrolling.
  expect(barBox.height).toBeLessThan(640 * 0.8);
  await expectNoSidewaysScroll(page);
  await context.close();
});
