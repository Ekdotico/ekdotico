// Find and replace in the editor (FR-ED-13, FR-ED-50; slice A9 of the /4 adoption), against the real collaboration
// server, which this file starts and stops: the bar and its keys, the options, replace and its one undo, a pattern
// that cannot be run and one that would run for seconds, another writer, a document that is for reading, and a
// window of 320 pixels with the text at 200%. The words are written out here and not taken from the code under test.
import AxeBuilder from '@axe-core/playwright';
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

/**
 * The keys of find and of replace, on the platform the page takes itself to be on (`navigator.platform`, which is
 * what the application and Domico read): taken from the text, left to the browser from the page's other controls, and
 * taken again from inside the bar, where find selects its field and replace goes to "Replace with"; and Escape goes to
 * the text. `code` is the physical key of each chord: F for find, and F (Cmd and Alt) or H (Ctrl) for replace.
 */
async function keysOf(page: Page, keys: { find: string; replace: string; replaceCode: string }) {
  await enter(page);
  await opened(page, ['Some words']);
  // Whether the page's own handler took the keydown of `code`, as the window sees it after the text has had it.
  // The listener is in place before the key is pressed (the page's script and the browser's input do not keep an order
  // between them), and the answer is read after.
  const prevented = async (code: string) => {
    await page.evaluate((wanted) => {
      const w = window as unknown as { taken: Promise<boolean> };
      w.taken = new Promise<boolean>((resolve) => {
        const heard = (event: KeyboardEvent) => {
          if (event.code !== wanted) return;
          window.removeEventListener('keydown', heard);
          resolve(event.defaultPrevented);
        };
        window.addEventListener('keydown', heard);
      });
    }, code);
    return () => page.evaluate(() => (window as unknown as { taken: Promise<boolean> }).taken);
  };
  // From the text: taken.
  await text(page).click();
  const inText = await prevented('KeyF');
  await page.keyboard.press(keys.find);
  expect(await inText()).toBe(true);
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);

  // From the page, away from the text: the browser's own find is left alone.
  await page.getByRole('button', { name: 'Find', exact: true }).focus();
  const away = await prevented('KeyF');
  await page.keyboard.press(keys.find);
  expect(await away()).toBe(false);
  await expect(bar(page)).toHaveCount(0);

  // And from the bar itself: taken, so that the browser's own find never opens over it (the owner's decision of 20
  // December): the key selects the field of the words looked for, and the key for replace opens the row and goes to it.
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill('words');
  const inBar = await prevented('KeyF');
  await page.keyboard.press(keys.find);
  expect(await inBar()).toBe(true);
  await expect(field(page)).toBeFocused();
  expect(
    await field(page).evaluate((input: HTMLInputElement) => input.selectionEnd! - input.selectionStart!),
  ).toBe(5);
  const replaceInBar = await prevented(keys.replaceCode);
  await page.keyboard.press(keys.replace);
  expect(await replaceInBar()).toBe(true);
  await expect(replaceField(page)).toBeFocused();

  // Escape goes to the text, however the bar was opened, and not back to the button.
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(text(page)).toBeFocused();
}

test('takes its keys from the browser from the text and from the bar, and not from the page', async ({
  page,
}) => {
  test.slow();
  await keysOf(page, { find: FIND, replace: REPLACE, replaceCode: apple ? 'KeyF' : 'KeyH' });
});

// The other platform's keys, on this machine: the page is made to take itself for a Windows or a Linux one, which is
// what it reads (`navigator.platform`), so that a Mac catches a key of the other platform that the test or the
// application has wrong (Ctrl and H: the physical key is H, not F).
test('takes its keys, as Ctrl and F and Ctrl and H, where the platform is Windows or Linux', async ({
  browser,
}) => {
  test.slow();
  const context = await browser.newContext();
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Linux x86_64' });
  });
  const page = await context.newPage();
  try {
    await keysOf(page, { find: 'Control+f', replace: 'Control+h', replaceCode: 'KeyH' });
  } finally {
    await context.close();
  }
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

test('Replace all of 9,000 results is done in under two seconds, and one undo takes it back', async ({
  page,
}) => {
  // Written to the shared document, in one transaction of it; the editor's own, a step for each match, took 9 s.
  test.setTimeout(240_000);
  await enter(page);
  const lines = Array.from({ length: 180 }, () => 'cat '.repeat(50).trim());
  await opened(page, ['Start']);
  const id = /\/documents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
  await write(page, id, lines);
  await expect(text(page).locator('p')).toHaveCount(181);
  await text(page).click();
  await page.keyboard.press(REPLACE);
  await field(page).fill('cat');
  await expect(count(page)).toHaveText(/of 9,?000$/);
  await replaceField(page).fill('dog');
  const button = await bar(page).getByRole('button', { name: 'Replace all' }).elementHandle();
  const took = await page.evaluate(
    (replaceAll) =>
      new Promise<number>((resolve) => {
        const said = document.querySelector('[data-heard="find"]')!;
        const started = performance.now();
        new MutationObserver(() => {
          if (/^Replaced 9,000 results\.$/.test(said.textContent ?? '')) resolve(performance.now() - started);
        }).observe(said, { childList: true, characterData: true, subtree: true });
        (replaceAll as HTMLElement).click();
      }),
    button,
  );
  console.log(`Replace all of 9,000 results: ${Math.round(took)} ms from the click to the sentence`);
  expect(took).toBeLessThan(2000);
  await expect(text(page).locator('p').nth(1)).toHaveText('dog '.repeat(50).trim());
  await text(page).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page).locator('p').nth(1)).toHaveText('cat '.repeat(50).trim());
});

test('Replace all keeps what another writer did between two of its matches before the two met, and one undo gives back only your own', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const id = await opened(page, ['cat one two three cat four five cat']);
  const other = await connectAs(page.context(), id);
  try {
    // The other writer, offline: a copy of the document that the server has not heard from. It takes out "two",
    // writes "NEW" there, and makes "five" bold, while Replace all runs here.
    const away = new Y.Doc();
    Y.applyUpdate(away, Y.encodeStateAsUpdate(other.provider.document));
    const words = (away.getXmlFragment(FRAGMENT_NAME).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    words.delete(8, 3);
    words.insert(8, 'NEW');
    words.format(27, 4, { bold: {} });
    await text(page).click();
    await page.keyboard.press(REPLACE);
    await field(page).fill('cat');
    await expect(count(page)).toHaveText('1 of 3');
    await replaceField(page).fill('dog');
    await bar(page).getByRole('button', { name: 'Replace all' }).click();
    await expect(text(page).locator('p').first()).toHaveText('dog one two three dog four five dog');
    // The two meet.
    Y.applyUpdate(
      other.provider.document,
      Y.encodeStateAsUpdate(away, Y.encodeStateVector(other.provider.document)),
    );
    await expect(text(page).locator('p').first()).toHaveText('dog one NEW three dog four five dog');
    await expect(text(page).locator('p').first().locator('strong')).toHaveText('five');
    const theirs = (other.provider.document.getXmlFragment(FRAGMENT_NAME).get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlText;
    expect(theirs.toDelta()).toEqual([
      { insert: 'dog one NEW three dog four ' },
      { insert: 'five', attributes: { bold: {} } },
      { insert: ' dog' },
    ]);
    // One undo takes back the replacements and none of the other writer's words.
    await text(page).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(text(page).locator('p').first()).toHaveText('cat one NEW three cat four five cat');
    await expect(text(page).locator('p').first().locator('strong')).toHaveText('five');
  } finally {
    other.close();
  }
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

const scopeMenu = (page: Page) => bar(page).getByRole('combobox', { name: 'In', exact: true });
const choose = async (page: Page, choice: string) => {
  await scopeMenu(page).click();
  await bar(page).getByRole('option', { name: choice, exact: true }).click();
  await expect(scopeMenu(page)).toHaveText(choice);
};

/** A document with a word to find in a heading, the body text, a table's cell, its caption and a footnote. */
async function everyPart(page: Page): Promise<string> {
  const id = await opened(page, ['Start.']);
  const made = (
    name: string,
    attributes: Record<string, unknown>,
    ...children: (Y.XmlElement | Y.XmlText)[]
  ) => {
    const element = new Y.XmlElement(name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value as string);
    element.insert(0, children);
    return element;
  };
  const words = (line: string) => {
    const made = new Y.XmlText();
    made.insert(0, line);
    return made;
  };
  const note = '0123456789abcdef01234567';
  const other = await connectAs(page.context(), id);
  try {
    const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
    fragment.insert(fragment.length, [
      made('heading', { level: 2 }, words('needle heading')),
      made('paragraph', {}, words('needle body needle'), made('footnoteReference', { id: note })),
      made(
        'tableBlock',
        {},
        made(
          'table',
          {},
          made('tableRow', {}, made('tableCell', {}, made('paragraph', {}, words('needle cell')))),
        ),
        made('tableCaption', {}, words('needle caption')),
      ),
      made('footnotes', {}, made('footnote', { id: note }, words('needle note'))),
    ]);
    await expect(text(page)).toContainText('needle note');
  } finally {
    other.close();
  }
  return id;
}

test('where to search: a menu of six choices, which the count, the steps and Replace all keep to, and which a closed bar keeps', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await everyPart(page);
  await text(page).locator('p').first().click();
  await page.keyboard.press(REPLACE);
  await field(page).fill('needle');
  await expect(count(page)).toHaveText(/ of 6$/);
  await bar(page).getByRole('button', { name: 'More search options' }).click();
  await expect(scopeMenu(page)).toHaveText('Everywhere');
  // "In" alone says little, so a screen reader hears it inside a group named by the button that opened it.
  await expect(
    bar(page).getByRole('group', { name: 'More search options' }).getByRole('combobox', { name: 'In' }),
  ).toBeVisible();
  await scopeMenu(page).click();
  await expect(bar(page).getByRole('listbox', { name: 'In' }).getByRole('option')).toHaveText([
    'Everywhere',
    'Body text',
    'Headings',
    'Tables',
    'Captions',
    'Footnotes',
  ]);
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    const found = await new AxeBuilder({ page }).include('[role="search"]').analyze();
    expect(found.violations.map((each) => `${colorScheme}: ${each.id}`)).toEqual([]);
  }
  // Escape shuts the list and not the bar.
  await page.keyboard.press('Escape');
  await expect(bar(page).getByRole('listbox', { name: 'In' })).toBeHidden();
  await expect(bar(page)).toBeVisible();

  for (const [choice, total] of [
    ['Body text', 2],
    ['Headings', 1],
    ['Tables', 1],
    ['Captions', 1],
    ['Footnotes', 1],
    ['Everywhere', 6],
  ] as const) {
    await choose(page, choice);
    await expect(count(page)).toHaveText(new RegExp(`( of ${total}|^${total} results?)$`));
    await expect(marks(page)).toHaveCount(total);
  }

  // By the keyboard alone: from Everywhere, one down is Body text.
  await scopeMenu(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(scopeMenu(page)).toHaveText('Body text');
  await expect(scopeMenu(page)).toBeFocused();
  await expect(heard(page)).toHaveText('2 results');

  // Next and Previous go round the two of the body and no other.
  await field(page).focus();
  const places = new Set<string>();
  for (let step = 0; step < 4; step++) {
    await page.keyboard.press('Enter');
    await expect(heard(page)).toHaveText(/ of 2$/);
    places.add(
      await text(page)
        .locator('[data-find="current"]')
        .evaluate((m) => m.closest('p')!.textContent!),
    );
  }
  expect([...places]).toEqual(['needle body needle1']);

  await replaceField(page).fill('pin');
  await bar(page).getByRole('button', { name: 'Replace all' }).click();
  await expect(text(page)).toContainText('pin body pin');
  await expect(count(page)).toHaveText('No results');
  for (const kept of ['needle heading', 'needle cell', 'needle caption', 'needle note']) {
    await expect(text(page)).toContainText(kept);
  }

  // The choice stays when the bar is closed and opened again, as in /4.
  await bar(page).getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page)).toContainText('needle body needle');
  await expect(text(page)).not.toContainText('pin');
  await page.keyboard.press(FIND);
  await expect(scopeMenu(page)).toHaveText('Body text');
});

test('where to search with another writer in the same paragraph: the results stay in the chosen part', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const id = await everyPart(page);
  await text(page).locator('p').first().click();
  await page.keyboard.press(REPLACE);
  await field(page).fill('needle');
  await bar(page).getByRole('button', { name: 'More search options' }).click();
  await choose(page, 'Body text');
  await expect(count(page)).toHaveText(/ of 2$/);
  const other = await connectAs(page.context(), id);
  try {
    const blocks = other.provider.document.getXmlFragment(FRAGMENT_NAME).toArray() as Y.XmlElement[];
    const wordsOf = (start: string) =>
      blocks
        .map((block) => (block.length > 0 ? block.get(0) : null))
        .find((child) => child instanceof Y.XmlText && child.toString().startsWith(start)) as Y.XmlText;
    await expect(count(page)).toHaveText('1 of 2');
    // One between the two results of the body, and one in the heading above it, which is another part. Both go in
    // one update, so that two neighbouring blocks change in one change, as they can where the server reads both of a
    // writer's updates in one turn. The person's result was not touched: it stays current, and nothing is said.
    other.provider.document.transact(() => {
      wordsOf('needle body').insert(7, 'needle ');
      wordsOf('needle heading').insert(0, 'needle ');
    });
    await expect(text(page)).toContainText('needle needle body needle');
    await expect(text(page)).toContainText('needle needle heading');
    await expect(count(page)).toHaveText('1 of 3');
    await expect(marks(page)).toHaveCount(3);
    await expect(bar(page).getByText(LOST)).toHaveCount(0);
    await replaceField(page).fill('pin');
    await bar(page).getByRole('button', { name: 'Replace all' }).click();
    await expect(text(page)).toContainText('pin pin body pin');
    await expect(text(page)).toContainText('needle needle heading');
    await expect.poll(() => wordsOf('pin').toString()).toBe('pin pin body pin');
  } finally {
    other.close();
  }
});

/** The text of the last paragraph that another client holds, which it types into. */
const tailOf = (other: Awaited<ReturnType<typeof connectAs>>) => {
  const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
  return (fragment.get(fragment.length - 1) as Y.XmlElement).get(0) as Y.XmlText;
};

const LOST = 'Someone else changed the result you were on. Go to the next or previous result, then replace.';

test('another writer removes the word you are at in the change that types in the heading above: it is said, and the rest stay', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const id = await opened(page, ['cat one', 'cat two', 'far away']);
  await caretAt(page, 1, 'start');
  await page.keyboard.press(REPLACE);
  await field(page).fill('cat');
  await expect(count(page)).toHaveText('2 of 2');
  await replaceField(page).fill('dog');
  const other = await connectAs(page.context(), id);
  try {
    const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
    const wordsOf = (block: number) => (fragment.get(block) as Y.XmlElement).get(0) as Y.XmlText;
    other.provider.document.transact(() => {
      wordsOf(0).insert(0, 'a ');
      wordsOf(1).delete(0, 3);
    });
    await expect(text(page)).toContainText('a cat one');
    await expect(count(page)).toHaveText('1 result');
    await expect(text(page).locator('[data-find="current"]')).toHaveCount(0);
    await expect(bar(page).getByText(LOST)).toBeVisible();
    await replaceField(page).press('Enter');
    await expect(text(page).getByText('dog')).toHaveCount(0);
  } finally {
    other.close();
  }
});

test('another writer typing far away: the results and the count stay, and Replace writes at every press', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const lines = [
    ...Array.from({ length: 8 }, (_, i) => `The porch ${i}.`),
    ...Array.from({ length: 30 }, () => 'Nothing to find in this line of the house.'),
    'The far end:',
  ];
  const id = await opened(page, lines);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(REPLACE);
  await field(page).fill('porch');
  await expect(count(page)).toHaveText('1 of 8');
  await replaceField(page).fill('dog');
  const other = await connectAs(page.context(), id);
  try {
    const tail = tailOf(other);
    // The page looks every 10 ms for a moment with no mark and no result: the other writer's every key reaches the page
    // as ONE replace of the whole text (`@tiptap/y-tiptap`), which a map by steps reads as every place deleted.
    await page.evaluate(() => {
      const seen = { samples: 0, empty: 0 };
      (window as unknown as { seen: typeof seen }).seen = seen;
      setInterval(() => {
        seen.samples += 1;
        const said = document.querySelector('[role="search"] [id$="-count"]')?.textContent ?? '';
        if (!document.querySelector('[data-find]') || said === 'No results') seen.empty += 1;
      }, 10);
    });
    for (let i = 0; i < 16; i++) {
      other.provider.document.transact(() => tail.insert(tail.length, 'x'));
      await page.waitForTimeout(110);
      // Replace, as a person presses it with the other writer typing: every press writes one result.
      if (i % 4 === 1) await replaceField(page).press('Enter');
    }
    const seen = await page.evaluate(
      () => (window as unknown as { seen: { samples: number; empty: number } }).seen,
    );
    expect(seen.samples).toBeGreaterThan(100);
    expect(seen.empty, 'samples with no mark or no result').toBe(0);
    await expect(text(page).getByText('The dog', { exact: false })).toHaveCount(4);
    await expect(count(page)).toHaveText(/ of 4$/);
  } finally {
    other.close();
  }
});

test('another writer takes out the paragraph of the result you are at, and the next begins with the same word: it is lost, said, and not written over', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const id = await opened(page, ['cat one', 'cat two', 'far away']);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(REPLACE);
  await field(page).fill('cat');
  await expect(count(page)).toHaveText('1 of 2');
  await replaceField(page).fill('dog');
  const other = await connectAs(page.context(), id);
  try {
    other.provider.document.getXmlFragment(FRAGMENT_NAME).delete(0, 1);
    await expect(text(page).locator('p')).toHaveCount(2);
    // The result is the one in the paragraph that is gone: it is lost, not moved to the next paragraph's word.
    await expect(text(page).locator('[data-find="current"]')).toHaveCount(0);
    await expect(bar(page).getByText(LOST)).toBeVisible();
    await replaceField(page).press('Enter');
    await expect(text(page).getByText('dog')).toHaveCount(0);
    await expect(text(page)).toContainText('cat two');
    await expect(bar(page).getByText(LOST)).toBeVisible();
  } finally {
    other.close();
  }
});

test('another writer changes the result you are at: none is current, it is said, and nothing is replaced until you step to one', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const lines = [
    'porch one',
    'two porch',
    'a porch, three',
    ...Array.from({ length: 40 }, () => 'Nothing to find in this line of the house.'),
    'The far end.',
  ];
  const id = await opened(page, lines);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(REPLACE);
  await field(page).fill('porch');
  await expect(count(page)).toHaveText('1 of 3');
  await replaceField(page).fill('dog');
  const other = await connectAs(page.context(), id);
  try {
    // An X inside the result the person is at.
    const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
    const first = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    other.provider.document.transact(() => first.insert(2, 'X'));
    await expect(text(page)).toContainText('poXrch one');
    // No result is current, and no other is made current in its place: not one the person has not been shown.
    await expect(count(page)).toHaveText('2 results');
    await expect(text(page).locator('[data-find="current"]')).toHaveCount(0);
    await expect(bar(page).getByText(LOST)).toBeVisible();
    // Replace writes nothing and says why.
    await replaceField(page).press('Enter');
    await expect(text(page).getByText('dog')).toHaveCount(0);
    await expect(bar(page).getByText(LOST)).toBeVisible();
    // To step to a result is to choose it.
    await bar(page).getByRole('button', { name: 'Next result' }).click();
    await expect(count(page)).toHaveText('1 of 2');
    await expect(bar(page).getByText(LOST)).toHaveCount(0);
    await replaceField(page).press('Enter');
    await expect(text(page)).toContainText('dog');
    await expect(count(page)).toHaveText('1 of 1');
  } finally {
    other.close();
  }
});

test('Replace with no result current goes to the nearest and writes nothing; the next press replaces it', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await opened(page, ['porch one', 'two porch', 'a porch, three', 'Nothing else here.']);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(REPLACE);
  await field(page).fill('porch');
  await replaceField(page).fill('dog');
  await expect(count(page)).toHaveText('1 of 3');
  // The person's own letter in the result they are at: none is current, and nothing is said of anyone else.
  await caretAt(page, 0, 'start');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('X');
  await expect(count(page)).toHaveText('2 results');
  // What the live region is made to say, as it changes: the sentence must come once.
  await page.evaluate(() => {
    const region = document.querySelector('[role="search"] [data-heard="find"]')!;
    const log: string[] = [];
    (window as unknown as { said: string[] }).said = log;
    let last = region.textContent ?? '';
    new MutationObserver(() => {
      const now = region.textContent ?? '';
      if (now !== last) log.push(now);
      last = now;
    }).observe(region, { childList: true, characterData: true, subtree: true });
  });
  // Pressed with the pointer: in Safari that leaves the focus on the page, so it goes back into the bar.
  await bar(page).getByRole('button', { name: 'Replace', exact: true }).click();
  // The press shows the result nearest where the person was, says which, and writes nothing.
  const SHOWN = '1 of 2. Nothing was replaced. Press Replace again to replace this result.';
  await expect(count(page)).toHaveText('1 of 2');
  await expect(heard(page)).toHaveText(SHOWN);
  await expect(bar(page).locator('p', { hasText: SHOWN })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  await page.waitForTimeout(1000);
  expect(
    (await page.evaluate(() => (window as unknown as { said: string[] }).said)).filter((x) => x === SHOWN),
  ).toHaveLength(1);
  await expect(text(page).locator('[data-find="current"]')).toHaveCount(1);
  await expect(text(page).getByText('dog')).toHaveCount(0);
  await expect(bar(page).getByText('Someone else')).toHaveCount(0);
  // The next press replaces the result that was shown.
  await replaceField(page).press('Enter');
  await expect(text(page)).toContainText('two dog');
  await expect(text(page)).toContainText('a porch, three');
});

test('another writer moves the result you are at far down: it is brought back into sight, with no focus change and nothing said; typing elsewhere does not pull you back', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const lines = [
    'The porch one.',
    ...Array.from({ length: 40 }, () => 'Nothing to find in this long line of the house, and no more.'),
    'The far end.',
  ];
  const id = await opened(page, lines);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(FIND);
  await expect(field(page)).toHaveAttribute('placeholder', 'Find');
  await field(page).fill('porch');
  await expect(count(page)).toHaveText('1 of 1');
  await expect(text(page).locator('[data-find="current"]')).toBeInViewport();
  const said = await heard(page).textContent();
  const other = await connectAs(page.context(), id);
  try {
    const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
    // The first paragraph is moved to the end: the result is the same words, far below what is on the screen.
    other.provider.document.transact(() => {
      const first = fragment.get(0) as Y.XmlElement;
      const copy = first.clone();
      fragment.delete(0, 1);
      fragment.insert(fragment.length, [copy]);
    });
    await expect(text(page).locator('p').last()).toHaveText('The porch one.');
    await expect(count(page)).toHaveText('1 of 1');
    await expect(text(page).locator('[data-find="current"]')).toBeInViewport();
    await expect(field(page)).toBeFocused();
    expect(await heard(page).textContent()).toBe(said);
    // The person scrolls away from it: one more key of the other writer does not bring them back.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(text(page).locator('[data-find="current"]')).not.toBeInViewport();
    const tail = tailOf(other);
    other.provider.document.transact(() => tail.insert(tail.length, 'x'));
    await page.waitForTimeout(600);
    await expect(text(page).locator('[data-find="current"]')).not.toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    other.close();
  }
});

test('the count of a query typed within a second of a replacement is said, and the replacement’s own is not', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await opened(page, ['cat one', 'cat two', 'dog three']);
  await text(page).click();
  await page.keyboard.press(REPLACE);
  await field(page).fill('cat');
  await replaceField(page).fill('dog');
  await expect(count(page)).toHaveText(/of 2$/);
  await bar(page).getByRole('button', { name: 'Replace all' }).click();
  // The count of the new text is the replacement's own, and stays unsaid; a query typed within the second that
  // follows is the person's, and its count is said (late, if need be), not dropped with the other.
  await field(page).fill('dog');
  await expect(heard(page)).toHaveText('3 results', { timeout: 5000 });
});

test('your own typing in the result you are at is never blamed on someone else, alone in the document', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await opened(page, ['porch one', 'two porch', 'a porch, three', 'Nothing else here.']);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(FIND);
  await field(page).fill('porch');
  await expect(count(page)).toHaveText('1 of 3');
  // A letter typed into the result the person is at, with the bar open.
  await caretAt(page, 0, 'start');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('X');
  await expect(text(page)).toContainText('poXrch one');
  await expect(count(page)).toHaveText('2 results');
  await page.waitForTimeout(1200);
  await expect(text(page).locator('[data-find="current"]')).toHaveCount(0);
  await expect(bar(page).getByText('Someone else')).toHaveCount(0);
  await expect(heard(page)).not.toContainText('Someone else');
  // And the letter taken out again.
  await page.keyboard.press('Backspace');
  await expect(text(page)).toContainText('porch one');
  await expect(count(page)).toHaveText('3 results');
  await page.waitForTimeout(1200);
  await expect(bar(page).getByText('Someone else')).toHaveCount(0);
  await expect(heard(page)).not.toContainText('Someone else');
  // A result that the person's typing makes where there was none.
  await field(page).fill('quartz');
  await expect(count(page)).toHaveText('No results');
  await caretAt(page, 3, 'end');
  await page.keyboard.type(' quartz');
  await expect(count(page)).toHaveText('1 result');
  await page.waitForTimeout(1200);
  await expect(bar(page).getByText('Someone else')).toHaveCount(0);
  await expect(heard(page)).not.toContainText('Someone else');
});

test('another writer’s two edits far apart, with the result you are at between them: it stays, and nothing is said', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  const id = await opened(page, ['porch one', 'porch two', 'porch three', 'porch four', 'porch five']);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(REPLACE);
  await field(page).fill('porch');
  await expect(count(page)).toHaveText('1 of 5');
  const next = bar(page).getByRole('button', { name: 'Next result' });
  await next.click();
  await next.click();
  await expect(count(page)).toHaveText('3 of 5');
  await replaceField(page).fill('dog');
  const other = await connectAs(page.context(), id);
  try {
    await page.evaluate(() => {
      const seen = { samples: 0, nothing: 0, said: 0 };
      (window as unknown as { seen: typeof seen }).seen = seen;
      setInterval(() => {
        seen.samples += 1;
        const bar = document.querySelector('[role="search"]');
        const said = bar?.querySelector('[id$="-count"]')?.textContent ?? '';
        // The count with no place in it, or none at all, or the sentence of a result taken: the person has lost their place.
        if (/results?$/.test(said) || said === 'No results') seen.nothing += 1;
        if (bar?.textContent?.includes('Someone else')) seen.said += 1;
      }, 10);
    });
    const fragment = other.provider.document.getXmlFragment(FRAGMENT_NAME);
    const inside = (n: number) => (fragment.get(n) as Y.XmlElement).get(0) as Y.XmlText;
    // The first paragraph and the last are both changed, in one transaction, and the three between are not.
    other.provider.document.transact(() => {
      const first = inside(0);
      first.delete(0, first.length);
      first.insert(0, 'a first line');
      const last = inside(4);
      last.delete(0, last.length);
      last.insert(0, 'a last line');
    });
    await expect(text(page)).toContainText('a last line');
    await expect(count(page)).toHaveText('2 of 3');
    await page.waitForTimeout(600);
    const seen = await page.evaluate(
      () => (window as unknown as { seen: { samples: number; nothing: number; said: number } }).seen,
    );
    expect(seen.samples).toBeGreaterThan(30);
    expect(seen.nothing, 'samples with the place lost').toBe(0);
    expect(seen.said, 'samples with the sentence of a result taken').toBe(0);
    await expect(count(page)).toHaveText('2 of 3');
    await expect(text(page).locator('[data-find="current"]')).toHaveText('porch');
    await replaceField(page).press('Enter');
    await expect(text(page)).toContainText('dog three');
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
  // The reader's text takes the focus back (a view that cannot be edited ignores `focus()`, so it is the text's own).
  await expect(bar(theirs)).toHaveCount(0);
  await expect(text(theirs)).toBeFocused();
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
  expect(boxes.map((b) => b.name)).toContain('In');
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
  // The list of where to search opens whole inside the window's width.
  await bar(page).getByRole('combobox', { name: 'In' }).tap();
  const list = (await bar(page).getByRole('listbox', { name: 'In' }).boundingBox())!;
  expect(list.x).toBeGreaterThanOrEqual(-0.5);
  expect(list.x + list.width).toBeLessThanOrEqual(320.5);
  await expectNoSidewaysScroll(page);
  await context.close();
});

test('a window of 320 by 256 pixels, which is a page at 400% zoom: the bar stands clear of the status line, every control can be reached, and no result is under the bar', async ({
  browser,
  browserName,
}) => {
  test.slow();
  const context = await browser.newContext({
    viewport: { width: 320, height: 256 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await enter(page);
  await opened(page, [
    ...Array.from({ length: 6 }, (_, i) => `Line ${i}: the porch, and the rest of a line of the house.`),
    ...Array.from({ length: 30 }, () => 'Nothing to find in this line of the house.'),
    'The last porch at the end.',
    ...Array.from({ length: 30 }, () => 'Nothing to find in this line of the house.'),
  ]);
  await caretAt(page, 0, 'start');
  await page.keyboard.press(FIND);
  await field(page).fill('porch');
  await expect(count(page)).toHaveText(/ of 7$/);

  const geometry = () =>
    page.evaluate(() => {
      const box = (element: Element | null) => {
        const r = element?.getBoundingClientRect();
        return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null;
      };
      return {
        bar: box(document.querySelector('[role="search"]')),
        line: box(document.getElementById('status-line')),
        current: box(document.querySelector('[data-find="current"]')),
        height: window.innerHeight,
      };
    });

  // The bar is wholly above the status line, and wholly in the window (WCAG 2.4.11).
  const at = await geometry();
  expect(at.bar!.top).toBeGreaterThanOrEqual(0);
  expect(at.line).not.toBeNull();
  expect(at.bar!.bottom).toBeLessThanOrEqual(at.line!.top + 0.5);

  // The controls that a short window keeps behind "More search options", and replace behind its own button.
  await bar(page).getByRole('button', { name: 'More search options' }).click();
  for (const name of ['Match case', 'Whole words', 'Regular expression', 'Show replace']) {
    await expect(bar(page).getByRole('button', { name })).toHaveCount(1);
  }
  await bar(page).getByRole('button', { name: 'Show replace' }).click();
  await expect(replaceField(page)).toBeVisible();

  // Every control, as the Tab key reaches it, is wholly visible: in the bar's own window, which scrolls, and not under another box.
  // From the first (the bar scrolled back to its start, as a person's scroll or the app's own focus does).
  await bar(page).evaluate((element) => element.scrollTo(0, 0));
  await field(page).focus();
  const reached: string[] = [];
  for (let i = 0; i < 24; i++) {
    // The browser scrolls a focused control into the bar a frame or two after the key, in some engines.
    await page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
    const seen = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      const root = document.querySelector('[role="search"]') as HTMLElement;
      if (!root.contains(element)) return null;
      const r = element.getBoundingClientRect();
      const b = root.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return {
        name: element.getAttribute('aria-label') ?? element.id,
        inside: r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 && r.left >= -0.5 && r.right <= 320.5,
        where: JSON.stringify({ r, b, scrolled: root.scrollTop, width: window.innerWidth }),
        clear: hit === element || element.contains(hit),
      };
    });
    if (!seen) break;
    expect(seen.inside, `${seen.name} is inside the bar ${seen.where}`).toBe(true);
    expect(seen.clear, `${seen.name} is not under another box`).toBe(true);
    reached.push(seen.name);
    await page.keyboard.press('Tab');
  }
  // The field, the two moves, "More search options", Close, the four options, where to search, the replace field and
  // its two buttons. Safari's Tab skips buttons unless a person has asked otherwise (Option and Tab reaches them):
  // there, the two fields.
  expect(reached.length).toBeGreaterThanOrEqual(browserName === 'webkit' ? 2 : 13);
  if (browserName !== 'webkit') expect(reached).toContain('In');

  // Where to search opens inside the window, and its last choice is reached by the keyboard. Then back to everywhere.
  const menu = bar(page).getByRole('combobox', { name: 'In' });
  await menu.focus();
  await page.keyboard.press('End');
  await expect(bar(page).getByRole('option', { name: 'Footnotes' })).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Enter');
  await expect(menu).toHaveText('Footnotes');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveText('Everywhere');

  const room = await geometry();
  expect(room.bar!.bottom).toBeLessThanOrEqual(room.line!.top + 0.5);

  // No result is under the bar or the status line, at any step.
  await field(page).focus();
  for (let step = 0; step < 8; step++) {
    await expect
      .poll(async () => {
        const g = await geometry();
        if (!g.current) return 'none';
        const clear = g.current.top >= g.bar!.bottom - 0.5 && g.current.bottom <= g.line!.top + 0.5;
        return clear ? 'clear' : `covered ${JSON.stringify(g)}`;
      })
      .toBe('clear');
    await page.keyboard.press('Enter');
  }
  await context.close();
});
