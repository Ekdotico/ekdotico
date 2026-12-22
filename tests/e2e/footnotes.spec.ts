// Footnotes in the editor (FR-ED-05, FR-ED-02, FR-ED-10 to FR-ED-12, FR-ED-16, FR-ED-19, NFR-IC-19;
// docs/plan/slice-20.md), against the real collaboration server, which this file starts and stops.
// The marker is a link in the text, the entries are a list at the end of the document; every number
// is derived from the order of the markers. No automated accessibility checker is a dependency of
// the repository yet (plan row C5), so what is asked here is the roles, the names, the focus and
// the keys, which the checker would read.
import type { Browser } from '@playwright/test';
import { expect, test, type Locator, type Page } from './fixtures.ts';
import { mailFor, newPerson, signIn, signUp, type Person } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { INVITATION_LINK, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

// The fixed texts, written out here and not taken from the code under test.
const FOOTNOTES = 'Footnotes';
/** Lines between a marker and its entry: more than a page, so that the entry is out of view from the marker. */
const LINES = 80;
const marker = (page: Page, number?: number) =>
  number === undefined
    ? text(page).locator('sup a[role="doc-noteref"]')
    : text(page).getByRole('link', { name: `Footnote ${number}`, exact: true });
const entries = (page: Page) => text(page).locator(`section[aria-label="${FOOTNOTES}"] ol > li`);

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const palette = (page: Page) => page.getByRole('listbox', { name: 'Blocks' });
const rows = (page: Page) => palette(page).getByRole('option');
const inSync = (page: Page) => expect(page.getByRole('button', { name: 'In sync' })).toBeVisible();

async function enter(page: Page, person: Person = newPerson()) {
  await signUp(page, person);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  return person;
}
async function openNew(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await expect(text(page)).toBeVisible();
  await inSync(page);
  return /\/documents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
}

/** The footnote of the palette, chosen by keyboard: the marker where the command was, and the cursor in its entry. */
async function addFootnote(page: Page, command = '/footnote') {
  await page.keyboard.type(command);
  await expect(rows(page).first()).toContainText('Footnote');
  await expect(rows(page).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
}

/** The block that holds the cursor in the editor's own state, which is what the next key is answered from. */
const blockWithCursor = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { state: { selection: { $from: { parent: { type: { name: string } } } } } };
    };
    return view.editor.state.selection.$from.parent.type.name;
  });
const cursorAtEdge = (page: Page, edge: 'End' | 'Home') =>
  page.evaluate((key) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        state: {
          selection: {
            empty: boolean;
            $head: { parentOffset: number; parent: { content: { size: number } } };
          };
        };
      };
    };
    const { $head, empty } = view.editor.state.selection;
    return empty && $head.parentOffset === (key === 'End' ? $head.parent.content.size : 0);
  }, edge);
/**
 * The cursor at the end (or the start) of a paragraph, put there by the pointer and the End (or Home) key: the
 * keys for the start of a document differ by platform, and a test that used them would have held the cursor
 * where it was. It is looked for in the editor's state and not in the page's: a change the editor applies in the
 * moment between the pointer's press and the editor's reading of it (another client's cursor, which is what
 * the editor draws) writes the old selection over the new, as ProseMirror does everywhere, and the press is
 * made again. The editor reads a caret moved by End or Home from the page's `selectionchange`, so it is also
 * waited until the editor's cursor is at that edge: an Enter answered before that splits where the press was.
 */
async function toParagraph(page: Page, index: number, edge: 'End' | 'Home' = 'End') {
  const paragraph = text(page).locator('p').nth(index);
  await paragraph.scrollIntoViewIfNeeded();
  await expect(async () => {
    await paragraph.click({ position: { x: 2, y: 2 } });
    await page.keyboard.press(edge);
    expect(await blockWithCursor(page)).toBe('paragraph');
    expect(await cursorAtEdge(page, edge)).toBe(true);
  }).toPass({ intervals: [100, 250, 500] });
}
const toEndOfFirstParagraph = (page: Page, edge: 'End' | 'Home' = 'End') => toParagraph(page, 0, edge);
/** The element that holds the cursor of the page, as the closest list item, or null. */
const entryWithCursor = (page: Page) =>
  page.evaluate(() => {
    const at = document.getSelection()?.anchorNode;
    const element = at instanceof Element ? at : at?.parentElement;
    return element?.closest('section[aria-label="Footnotes"] li')?.textContent ?? null;
  });

// The margin view and the way back (FR-ED-05; register D651, D662; /4 adoption A7).

// The texts the owner approved (register D665; answer v4a7-way-back-words), written out whole.
const AT_FOOTNOTE = (number: number) => `You are at footnote ${number}.`;
const AT_HEADING = (words: string) => `You are at the heading “${words}”.`;
const KEY = 'Alt+F10 moves to Go back.';
const sidenotes = (page: Page) => page.locator('[data-margin] [data-note]');
const notice = (page: Page) => page.locator('[data-way-back]');
const goBack = (page: Page) => notice(page).getByRole('button', { name: 'Go back' });
/** Less than the notice's eight seconds, so that "gone" is not passed by its own time. */
const AT_ONCE = { timeout: 3000 };

/** How far apart, down the window, a sidenote and its marker start. */
async function apart(page: Page, number: number) {
  const note = await sidenotes(page)
    .nth(number - 1)
    .boundingBox();
  const at = await marker(page, number).boundingBox();
  return note && at ? Math.abs(note.y - at.y) : Number.POSITIVE_INFINITY;
}
/** Where the first marker stands, down the window; 0 in the moment another writer's change redraws it. */
const markerTop = async (page: Page) => (await marker(page, 1).boundingBox())?.y ?? 0;
const beside = (page: Page, number: number) => expect.poll(() => apart(page, number)).toBeLessThan(16);

const insert = (page: Page, html: string) =>
  page.evaluate((content) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { chain(): { insertContent(html: string): { run(): boolean } } };
    };
    view.editor.chain().insertContent(content).run();
  }, html);
const linesOfText = Array.from({ length: LINES }, (_, line) => `<p>Line ${line}</p>`).join('');

const selectionNow = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { state: { selection: { anchor: number; head: number } } };
    };
    const { anchor, head } = view.editor.state.selection;
    return [anchor, head];
  });
const scrolled = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** A new document: a claim with its footnote, and more than a page of lines between them. */
async function writeWithFootnote(page: Page, note = 'The source of the claim') {
  await openNew(page);
  await text(page).focus();
  await page.keyboard.type('A claim ');
  await addFootnote(page);
  await page.keyboard.type(note);
  await caret(page, 'end');
  await insert(page, linesOfText);
  await expect(text(page).locator('p', { hasText: `Line ${LINES - 1}` })).toHaveCount(1);
  await caret(page, 'start');
  await expect(entries(page).first()).not.toBeInViewport({ ratio: 1 });
}

/**
 * The cursor at the start or the end of the first paragraph, at the end of the first entry, or just before the first
 * marker, put by the editor.
 */
async function caret(page: Page, at: 'start' | 'end' | 'entry' | 'marker') {
  await page.evaluate((where) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { focus(position: number): boolean };
        state: {
          doc: {
            child(index: number): { nodeSize: number };
            descendants(
              visit: (node: { type: { name: string }; nodeSize: number }, pos: number) => void,
            ): void;
          };
        };
      };
    };
    const { doc } = view.editor.state;
    let position = where === 'start' ? 1 : doc.child(0).nodeSize - 1;
    if (where === 'entry') {
      let found = 0;
      doc.descendants((node, pos) => {
        if (node.type.name === 'footnote') found ||= pos + node.nodeSize - 1;
      });
      position = found;
    }
    if (where === 'marker') {
      let found = 0;
      doc.descendants((node, pos) => {
        if (node.type.name === 'footnoteReference') found ||= pos;
      });
      position = found;
    }
    view.editor.commands.focus(position);
  }, at);
  // The editor focuses and scrolls a frame late, also where the text had the focus: two frames are waited.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(text(page)).toBeFocused();
}

test('the palette puts a footnote in: the marker where the command stood, and the cursor in its entry, which takes marks', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const doc = text(page);
  await doc.focus();
  await page.keyboard.type('A claim that needs a source ');
  await addFootnote(page);

  // The row, its name and its command.
  await expect(doc.getByText('/footnote', { exact: true })).toHaveCount(0);
  // The marker is a superscript link named by its number, which is its visible text.
  await expect(marker(page)).toHaveCount(1);
  await expect(marker(page)).toHaveText('1');
  await expect(marker(page, 1)).toBeVisible();
  await expect(marker(page).locator('xpath=ancestor::sup')).toHaveCount(1);
  // The entry is a list item of a list in a region that is named, read with its number.
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first()).toHaveAttribute('value', '1');
  // The role of an entry is the list item's own: doc-endnote is deprecated in the module, and a list item in a
  // region named Footnotes is read as one entry of a list.
  await expect(entries(page).first()).not.toHaveAttribute('role', /.+/);
  await expect(doc.locator(`section[aria-label="${FOOTNOTES}"]`)).toHaveAttribute('role', 'doc-endnotes');
  // The package's classes (domico 0.38.0, "The document surface"): sup > a.ekd-footnote-ref, section.ekd-footnotes > ol, li.ekd-footnote.
  await expect(marker(page)).toHaveClass('ekd-footnote-ref');
  await expect(
    doc.locator(`section.ekd-footnotes[aria-label="${FOOTNOTES}"] > ol > li.ekd-footnote`),
  ).toHaveCount(1);
  await expect(entries(page).first()).not.toHaveAttribute('data-footnote-target');
  // The marker leads to the entry by its address.
  const target = await entries(page).first().getAttribute('id');
  expect(target).toMatch(/^footnote-[0-9a-f]{24}$/);
  await expect(marker(page)).toHaveAttribute('href', `#${target}`);
  // The cursor is in the entry, and the focus is in the text.
  await expect(doc).toBeFocused();
  expect(await entryWithCursor(page)).toBe('');

  // The marks of FR-ED-02 apply in an entry as they do in a paragraph.
  await page.keyboard.type('See ');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('Smith');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.press('ControlOrMeta+i');
  await page.keyboard.type(' 2024');
  await expect(entries(page).first()).toHaveText('See Smith 2024');
  await expect(entries(page).first().locator('strong')).toHaveText('Smith');
  await expect(entries(page).first().locator('em')).toHaveText(' 2024');
  // Enter makes a line break and no second entry, which would hold the same identifier.
  await page.keyboard.press('Enter');
  await page.keyboard.type('next line');
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first().locator('br')).toHaveCount(1);

  // It is there after the document has been loaded again, with the same number.
  await inSync(page);
  await page.reload();
  await expect(marker(page, 1)).toBeVisible();
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first()).toHaveAttribute('value', '1');
  await expect(entries(page).first().locator('strong')).toHaveText('Smith');
});

test('the alias /fn, and nowhere that a marker cannot stand: a code block, a caption, an entry', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const doc = text(page);
  await doc.focus();
  // In a code block the palette does not open.
  await page.keyboard.type('Intro');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/code');
  await page.keyboard.press('Enter');
  await expect(doc.locator('pre')).toHaveCount(1);
  await page.keyboard.type('a /');
  await expect(palette(page)).toBeHidden();
  // Out of it, by the arrow key, to the paragraph that ends the body: the alias is listed, alone.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('/fn');
  await expect(rows(page)).toHaveText(['†Footnote/footnote']);
  await page.keyboard.press('Enter');
  await expect(marker(page)).toHaveCount(1);
  await expect(entries(page)).toHaveCount(1);
  // In the entry, where the cursor now is, the palette does not open, and the words go in the entry.
  await expect(doc).toBeFocused();
  await page.keyboard.type('words /fn');
  await expect(palette(page)).toBeHidden();
  await expect(entries(page).first()).toHaveText('words /fn');
  await expect(entries(page)).toHaveCount(1);
  await expect(marker(page)).toHaveCount(1);
});

test('a footnote put before the first renumbers both, the list follows the markers, and a marker taken out takes its entry', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const doc = text(page);
  await doc.focus();
  await page.keyboard.type('First paragraph');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second paragraph ');
  await addFootnote(page);
  await page.keyboard.type('Note on the second');
  await expect(marker(page, 1)).toBeVisible();

  // A footnote in the first paragraph, which comes before: it is the first, and the other the second.
  await toEndOfFirstParagraph(page);
  await page.keyboard.type(' ');
  await addFootnote(page, '/fn');
  await page.keyboard.type('Note on the first');
  await expect(marker(page)).toHaveCount(2);
  await expect(doc.locator('p').first().locator('sup a')).toHaveText('1');
  await expect(doc.locator('p').nth(1).locator('sup a')).toHaveText('2');
  await expect(marker(page).first()).toHaveAccessibleName('Footnote 1');
  await expect(marker(page).last()).toHaveAccessibleName('Footnote 2');
  // The list is in the order of the numbers, each entry with its own.
  await expect(entries(page)).toHaveText(['Note on the first', 'Note on the second']);
  expect(await entries(page).evaluateAll((items) => items.map((item) => item.getAttribute('value')))).toEqual(
    ['1', '2'],
  );

  // The first footnote taken out by its marker: the second is the first, and its entry stays the only one.
  await doc.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(marker(page)).toHaveCount(1);
  await expect(marker(page, 1)).toBeVisible();
  await expect(entries(page)).toHaveText(['Note on the second']);
  expect(await entries(page).evaluateAll((items) => items.map((item) => item.getAttribute('value')))).toEqual(
    ['1'],
  );

  // And the last: the list goes with it.
  await doc.locator('p').nth(1).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(marker(page)).toHaveCount(0);
  // The list stays, empty (no list is ever deleted), and is not drawn: no region named Footnotes is on the page.
  await expect(doc.locator(`section[aria-label="${FOOTNOTES}"]`)).toBeHidden();
  await expect(entries(page)).toHaveCount(0);

  // One step of undo brings the marker and the entry back together.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(marker(page, 1)).toBeVisible();
  await expect(entries(page)).toHaveText(['Note on the second']);
});

test('a marker leads to its entry: by a click, and by Tab and Enter from the text', async ({ page }) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const doc = text(page);
  await doc.focus();
  await page.keyboard.type('A claim ');
  await addFootnote(page);
  await page.keyboard.type('The source');
  // Between the claim and the entry, enough text to scroll the page.
  await toEndOfFirstParagraph(page);
  for (let line = 0; line < LINES; line += 1) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(`Line ${line}`);
  }
  await text(page).locator('p').first().scrollIntoViewIfNeeded();
  await expect(entries(page).first()).not.toBeInViewport({ ratio: 1 });

  // A click on the marker: the cursor is in the entry, and the entry is in view.
  await text(page).locator('p').first().scrollIntoViewIfNeeded();
  await expect(entries(page).first()).not.toBeInViewport({ ratio: 1 });
  await marker(page, 1).click();
  // The entry reached carries the package's mark for a moment, and the mark is taken off after it.
  await expect(entries(page).first()).toHaveAttribute('data-footnote-target', '');
  await expect(entries(page).first()).not.toHaveAttribute('data-footnote-target');
  await expect(entries(page).first()).toBeInViewport({ ratio: 1 });
  await expect.poll(() => entryWithCursor(page)).toBe('The source');
  await page.keyboard.type('!');
  await expect(entries(page).first()).toHaveText('The source!');

  // By keyboard alone: Escape and then Tab from the text reaches a marker (the first of the document; S20-12),
  // and Enter follows it.
  await toEndOfFirstParagraph(page, 'Home');
  await expect(entries(page).first()).not.toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(marker(page, 1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(entries(page).first()).toBeInViewport({ ratio: 1 });
  await expect.poll(() => entryWithCursor(page)).toBe('The source!');
  // Nothing was added to the document by Enter: no second entry, no new paragraph.
  await expect(entries(page)).toHaveCount(1);
  await expect(doc.locator('p')).toHaveCount(LINES + 1);
});

// The package gives the marker a target of 24 by 24 CSS pixels, drawn as an out-of-flow ::after centred on the
// number (WCAG 2.5.8). In a document that can be edited that square lay over the words on either side, so what
// is asked is that a click aimed at those words, a few pixels from the number, still puts the caret in the text
// and follows nothing. domico 0.41.0 removed the square (it had taken all four clicks on 0.40.1); the
// measurements are kept in the report of the run.
test('the target of a marker does not take a click aimed at the words beside it, in a document that can be edited', async ({
  page,
}, testInfo) => {
  test.slow();
  await enter(page);
  await openNew(page);
  await text(page).focus();
  await page.keyboard.type('The claim goes ');
  await addFootnote(page);
  await page.keyboard.type('The source');
  await toEndOfFirstParagraph(page);
  await page.keyboard.type(' on after the marker, and then some more words');
  await expect(marker(page, 1)).toBeVisible();

  const box = (await marker(page, 1).boundingBox())!;
  const y = box.y + box.height / 2;
  const measured: string[] = [];
  const stolen: string[] = [];
  for (const [side, edge, sign] of [
    ['left', box.x, -1],
    ['right', box.x + box.width, 1],
  ] as const) {
    for (const distance of [4, 8]) {
      const x = edge + sign * distance;
      // Wait for the mark of an earlier follow to go, so that one click is not read as the one before it.
      await expect(entries(page).first()).not.toHaveAttribute('data-footnote-target');
      const hit = await page.evaluate(
        ([px, py]) => {
          const element = document.elementFromPoint(px!, py!);
          return element
            ? `${element.tagName.toLowerCase()}${element.className ? `.${element.className}` : ''}`
            : 'none';
        },
        [x, y],
      );
      await page.mouse.click(x, y);
      const where = await blockWithCursor(page);
      const marked = await entries(page)
        .first()
        .evaluate((entry) => entry.hasAttribute('data-footnote-target'));
      measured.push(
        `${distance}px ${side} of the number (marker box x ${box.x.toFixed(1)}, width ${box.width.toFixed(1)}): ` +
          `element under the pointer ${hit}; caret in ${where}; entry marked ${marked}`,
      );
      testInfo.annotations.push({ type: `${side} ${distance}px`, description: measured.at(-1)! });
      if (where !== 'paragraph' || marked) stolen.push(measured.at(-1)!);
    }
  }
  // Every point is asked before the test fails, so that the report holds all four measurements.
  expect(stolen, measured.join('\n')).toEqual([]);
});

/**
 * `arrow` where the package draws the arrow of a link, else `none`. Both of these have to hold:
 * the `::after` is generated, because a classless link to a path on the site is given the image wherever it stands;
 * and it has a background image, because the editor's links generate one that holds the new-tab notice alone.
 * It would also say `arrow` of a link to a path in the editable text, with nothing drawn; the editor takes none.
 */
const arrows = (links: Locator) =>
  links.evaluateAll((all) =>
    all.map((each) => {
      const after = getComputedStyle(each, '::after');
      return after.content !== 'none' && after.backgroundImage !== 'none' ? 'arrow' : 'none';
    }),
  );

/** What holds the focus of the page: its name where it has one, else its role or its tag. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    return element?.getAttribute('aria-label') ?? element?.getAttribute('role') ?? element?.tagName ?? null;
  });

// S20-12 (register row; the review of pull request 55). Tab from the text starts at the first focusable element
// in the editor in the order of the document, whatever the place of the caret: what is asked here is that every
// marker is reached by Tab alone, in the order of the document, and the behaviour the owner is to decide on is
// recorded by the second test and not claimed to be "the next marker".
test('Tab reaches every marker in the order of the document, wherever it stands: a paragraph, a list item, a table cell, and Enter follows each', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const doc = text(page);
  await doc.focus();
  await page.keyboard.type('Lead');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/bullet');
  await page.keyboard.press('Enter');
  await page.keyboard.type('item');
  // Two Enters leave the list.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('cell');
  await expect(doc.locator('td')).toHaveCount(9);

  // One marker in each: they are numbered in the order of the document, which is the order they are made here.
  await toEndOfFirstParagraph(page);
  await page.keyboard.type(' ');
  await addFootnote(page);
  await doc.locator('li', { hasText: 'item' }).first().locator('p').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await addFootnote(page);
  await doc.locator('td').first().locator('p').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await addFootnote(page);
  await expect(marker(page)).toHaveCount(3);
  await expect(entries(page)).toHaveCount(3);
  await expect(doc.locator('td').first().locator('sup a')).toHaveText('3');
  await expect(doc.locator('li', { hasText: 'item' }).first().locator('sup a')).toHaveText('2');

  // From the first paragraph: every press of Tab moves on, and the three markers are met in order.
  await toEndOfFirstParagraph(page, 'Home');
  await page.keyboard.press('Escape');
  const met: string[] = [];
  for (let press = 0; press < 12 && !met.includes('Footnote 3'); press += 1) {
    await page.keyboard.press('Tab');
    const now = await focused(page);
    if (now?.startsWith('Footnote ')) met.push(now);
  }
  expect(met).toEqual(['Footnote 1', 'Footnote 2', 'Footnote 3']);

  // Enter on the last, which is in a cell, follows it: the cursor is in its entry, and nothing was added.
  await expect(marker(page, 3)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => entryWithCursor(page)).toBe('');
  await page.keyboard.type('x');
  await expect(entries(page).nth(2)).toHaveText('x');
  await expect(entries(page)).toHaveCount(3);
  await expect(doc.locator('td').first().locator('p')).toHaveCount(1);
});

test('Tab from a caret after the first of two markers reaches the first, not the next (S20-12, recorded and to be decided)', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const doc = text(page);
  await doc.focus();
  await page.keyboard.type('First ');
  await addFootnote(page);
  await page.keyboard.type('Note one');
  await toEndOfFirstParagraph(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second ');
  await addFootnote(page);
  await page.keyboard.type('Note two');
  await expect(marker(page)).toHaveCount(2);
  // The caret is in the second paragraph, after the first marker and before the second.
  await toParagraph(page, 1, 'Home');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  // What the browser does and the page does not change: the first focusable element of the editor. A key of
  // the editor's own that follows the marker after the caret is the owner's to choose (S20-12).
  await expect(marker(page, 1)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(marker(page, 2)).toBeFocused();
});

test('a second browser sees the same numbers and entries, in the order of the markers; two writers add footnotes at once', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  const second = await browser.newContext();
  const other = await second.newPage();
  await other.goto('/sign-in');
  await signIn(other, person);
  await expect(other.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await other.goto(page.url());
  await inSync(other);

  await text(page).focus();
  await page.keyboard.type('Top paragraph');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Middle paragraph ');
  await addFootnote(page);
  await page.keyboard.type('Middle note');
  // The list exists before two writers add to it at once: the first footnote of a document put in by two
  // writers in one moment is another case (docs/plan/slice-20.md, S20-9; tests/unit/footnote-collab.test.ts).
  await expect(text(other).locator('section[aria-label="Footnotes"] li')).toHaveText(['Middle note']);
  await toParagraph(page, 1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Bottom paragraph ');
  await expect(text(other)).toContainText('Bottom paragraph');
  await expect(marker(other)).toHaveCount(1);

  // At once, each in a paragraph of its own: both footnotes, with the numbers of their places.
  await toParagraph(page, 0);
  await page.keyboard.type(' ');
  await toParagraph(other, 2);
  await other.keyboard.type(' ');
  await Promise.all([addFootnote(page), addFootnote(other)]);
  await Promise.all([page.keyboard.type('Top note'), other.keyboard.type('Bottom note')]);
  for (const view of [page, other]) {
    await expect(marker(view)).toHaveCount(3);
    await expect(marker(view)).toHaveText(['1', '2', '3']);
    await expect(entries(view)).toHaveText(['Top note', 'Middle note', 'Bottom note']);
  }
  // Each entry is drawn with the number of its own marker, on both pages alike.
  const numbersOf = (view: Page) =>
    entries(view).evaluateAll((items) =>
      items.map((item) => `${item.getAttribute('value')}:${item.textContent}`),
    );
  await expect
    .poll(async () => JSON.stringify(await numbersOf(page)))
    .toBe(JSON.stringify(await numbersOf(other)));
  expect(await numbersOf(page)).toEqual(['1:Top note', '2:Middle note', '3:Bottom note']);

  // One writer takes the first footnote out: the other sees its entry go, and the rest renumbered.
  await toEndOfFirstParagraph(other);
  await other.keyboard.press('Backspace');
  await expect(marker(page)).toHaveCount(2);
  await expect(marker(page)).toHaveText(['1', '2']);
  await expect(entries(page)).toHaveText(['Middle note', 'Bottom note']);
  expect(await numbersOf(page)).toEqual(['1:Middle note', '2:Bottom note']);
  await second.close();
});

test('a writer who waits in the entry they have just made keeps it while another adds a footnote above, and types into their own (FR-ED-16)', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  const second = await browser.newContext();
  const other = await second.newPage();
  await other.goto('/sign-in');
  await signIn(other, person);
  await expect(other.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await other.goto(page.url());
  await inSync(other);

  await text(page).focus();
  await page.keyboard.type('Top paragraph');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Middle paragraph ');
  await addFootnote(page);
  await page.keyboard.type('Middle note');
  await toParagraph(page, 1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Bottom paragraph ');
  await expect(entries(other)).toHaveText(['Middle note']);
  await expect(text(other)).toContainText('Bottom paragraph');

  // The second writer adds a footnote at the end of the last paragraph, and types nothing yet: their cursor is
  // in their new entry, at its start, for as long as they think.
  await toParagraph(other, 2);
  await other.keyboard.type(' ');
  await addFootnote(other);
  await expect(entries(page)).toHaveCount(2);
  // Meanwhile the first adds one in the first paragraph, whose entry goes first in the list, and it arrives.
  await toParagraph(page, 0);
  await page.keyboard.type(' ');
  await addFootnote(page);
  await expect(marker(other)).toHaveCount(3);
  await expect(entries(other)).toHaveCount(3);
  // Then each types: the words of each go to their own entry.
  await other.keyboard.type('Bottom note');
  await page.keyboard.type('Top note');
  for (const view of [page, other]) {
    await expect(entries(view)).toHaveText(['Top note', 'Middle note', 'Bottom note']);
  }
  await second.close();
});

test('a Viewer reads the footnotes, follows a marker to its entry, and changes nothing', async ({
  page,
  browser,
}) => {
  test.slow();
  await enter(page);
  const id = await shareNew(page);
  const viewer = newPerson();
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await enter(theirs, viewer);
  await invite(page, [viewer.email], 'Viewer');
  const { found: link } = await mailFor(viewer.email, INVITATION_LINK);
  await theirs.goto(new URL(link).pathname);
  await theirs.getByRole('button', { name: 'Accept' }).click();
  await theirs.waitForURL(`**/documents/${id}`);
  await inSync(theirs);

  await page.goto(`/documents/${id}`);
  await text(page).click();
  await page.keyboard.type('Claim ');
  await addFootnote(page);
  await page.keyboard.type('Source');
  await toEndOfFirstParagraph(page);
  for (let line = 0; line < LINES; line += 1) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(`Line ${line}`);
  }

  // A link in a paragraph, put in by the writer: the arrow of the package is drawn in a document that cannot be
  // edited and not in one that can (0.41.0: [contenteditable="true"] and what is in it have none). In both, the
  // link opens a new tab and its name says so, in the words the package generates (0.53.0).
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { chain(): { insertContent(html: string): { run(): boolean } } };
    };
    view.editor.chain().insertContent('<a href="https://example.org/x">linked words</a>').run();
  });
  const written = text(page).locator('p a[href="https://example.org/x"]');
  await expect(written).toHaveCount(1);
  expect(await arrows(written)).toEqual(['none']);
  await expect(written).toHaveAccessibleName('linked words (opens in a new tab)');
  const read = text(theirs).locator('p a[href="https://example.org/x"]');
  await expect(read).toHaveCount(1);
  await expect(text(theirs)).toHaveAttribute('contenteditable', 'false');
  expect(await arrows(read)).toEqual(['arrow']);
  await expect(read).toHaveAccessibleName('linked words (opens in a new tab)');
  // The links of the header carry none.
  const header = await arrows(page.getByRole('banner').getByRole('link'));
  expect(header.length).toBeGreaterThan(0);
  expect(header.every((each) => each === 'none')).toBe(true);

  // The Viewer is shown the marker, with its number, and the entry, with its words.
  await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
  await expect(marker(theirs, 1)).toBeVisible();
  await expect(entries(theirs)).toHaveText(['Source']);
  await expect(entries(theirs).first()).toHaveAttribute('value', '1');
  // The marker is a link, which Tab reaches in a document that cannot be edited, and its entry takes the focus.
  await expect(marker(theirs, 1)).not.toHaveAttribute('tabindex', '-1');
  await expect(entries(theirs).first()).toHaveAttribute('tabindex', '-1');
  await expect(entries(theirs).first()).not.toBeInViewport({ ratio: 1 });
  await marker(theirs, 1).click();
  await expect(entries(theirs).first()).toBeInViewport({ ratio: 1 });
  await expect(entries(theirs).first()).toBeFocused();
  // The entry carries the package's mark for a moment in a document that cannot be edited too, and the
  // focus is still on it once the mark has gone.
  await expect(entries(theirs).first()).toHaveAttribute('data-footnote-target', '');
  await expect(entries(theirs).first()).not.toHaveAttribute('data-footnote-target');
  await expect(entries(theirs).first()).toBeFocused();
  // What the Viewer types goes nowhere, in the entry or in the text.
  await theirs.keyboard.type('written by the Viewer');
  await expect(entries(theirs)).toHaveText(['Source']);
  await expect(text(theirs)).not.toContainText('written by the Viewer');
  // And what the Owner writes in the entry is seen at once.
  await expect(entries(page).first()).toBeVisible();
  await entries(page).first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await expect(entries(theirs)).toHaveText(['Source and more']);
  // A link in an entry draws the arrow as one in a paragraph does (0.54.0), and the marker, which is classed, none.
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { chain(): { insertContent(html: string): { run(): boolean } } };
    };
    view.editor.chain().insertContent('<a href="https://example.org/y">the register</a>').run();
  });
  const cited = entries(theirs).locator('a[href="https://example.org/y"]');
  await expect(cited).toHaveCount(1);
  expect(await arrows(cited)).toEqual(['arrow']);
  expect(await arrows(marker(theirs, 1))).toEqual(['none']);
  await expect(cited).toHaveAccessibleName('the register (opens in a new tab)');
  // In the text that can be edited a link in an entry draws none, as a paragraph's does.
  const owned = entries(page).locator('a[href="https://example.org/y"]');
  await expect(owned).toHaveCount(1);
  expect(await arrows(owned)).toEqual(['none']);

  // The reader has the margin view and the way back as the writer does (register D651, D662).
  await theirs.evaluate(() => window.scrollTo(0, 0));
  await expect(sidenotes(theirs)).toContainText(['Source and more']);
  await beside(theirs, 1);
  await marker(theirs, 1).scrollIntoViewIfNeeded();
  const from = await scrolled(theirs);
  await marker(theirs, 1).click();
  await expect(notice(theirs)).toContainText(AT_FOOTNOTE(1));
  await goBack(theirs).click();
  await expect(notice(theirs)).toHaveCount(0, AT_ONCE);
  await expect.poll(() => scrolled(theirs)).toBeLessThanOrEqual(from + 2);
  // A text that cannot be edited takes no focus: the marker left has it, and the focus is not dropped.
  await expect(marker(theirs, 1)).toBeFocused();
  // Escape on the notice returns the focus to where it was: the reader's entry.
  await theirs.keyboard.press('Enter');
  await expect(entries(theirs).first()).toBeFocused();
  await expect(goBack(theirs)).toBeVisible(); // Drawn a moment after the jump.
  await theirs.keyboard.press('Alt+F10');
  await expect(goBack(theirs)).toBeFocused();
  await theirs.keyboard.press('Escape');
  await expect(notice(theirs)).toHaveCount(0, AT_ONCE);
  await expect(entries(theirs).first()).toBeFocused();
  // And the heading that a link of the contents list led them to, by the pointer and by Enter (WCAG 2.4.3).
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { insertContentAt(position: number, html: string): boolean } };
    };
    // A link inside the section of the heading, and a second heading, past which the first section ends.
    view.editor.commands.insertContentAt(
      0,
      '<nav class="ekd-toc"></nav><h2>The inventory</h2><p><a href="https://example.org/z">inside link</a></p><p>Inside words</p><h2>Elsewhere</h2>',
    );
  });
  const row = theirs
    .getByRole('navigation', { name: 'Table of contents' })
    .getByRole('link', { name: 'The inventory' });
  const heading = text(theirs).getByRole('heading', { name: 'The inventory' });
  for (const follow of [() => row.click(), () => row.press('Enter')]) {
    await follow();
    await expect(heading).toBeFocused();
    await expect(goBack(theirs)).toBeVisible();
    await theirs.keyboard.press('Alt+F10');
    await expect(goBack(theirs)).toBeFocused();
    await theirs.keyboard.press('Escape');
    await expect(notice(theirs)).toHaveCount(0, AT_ONCE);
    await expect(heading).toBeFocused();
  }

  // By the keyboard, a reader's notice says where they are, and goes when their focus leaves the heading's section
  // (answer v4a7-notice-leaves): a Tab to a link inside it leaves it standing, a Tab past it takes it away, and the
  // focus is where Tab put it.
  await row.press('Enter');
  await expect(heading).toBeFocused();
  await expect(notice(theirs)).toContainText(AT_HEADING('The inventory'));
  await expect(heard(theirs)).toHaveText(`${AT_HEADING('The inventory')} ${KEY}`);
  await theirs.keyboard.press('Tab');
  await expect(text(theirs).getByRole('link', { name: /inside link/ })).toBeFocused();
  await theirs.waitForTimeout(500);
  await expect(notice(theirs)).toBeVisible();
  await theirs.keyboard.press('Tab');
  await expect(notice(theirs)).toHaveCount(0, AT_ONCE);
  await expect(heard(theirs)).toHaveText('');
  await expect(text(theirs).locator(':focus')).toHaveCount(1);

  // A press on the text inside the section: the reader's text takes the focus itself, and the place is where
  // the press was. Inside it the notice stands; on a paragraph beyond the section it goes.
  await row.press('Enter');
  await expect(notice(theirs)).toContainText(AT_HEADING('The inventory'));
  await text(theirs).getByText('Inside words', { exact: true }).click();
  await theirs.waitForTimeout(500);
  await expect(notice(theirs)).toBeVisible();
  await text(theirs).getByText('Line 3', { exact: true }).click();
  await expect(notice(theirs)).toHaveCount(0, AT_ONCE);

  // A second jump while the first notice stands is not lost to the first's watching: the section of the last
  // heading holds the marker, and the entry the marker leads to is beyond the section, where the focus lands.
  await theirs
    .getByRole('navigation', { name: 'Table of contents' })
    .getByRole('link', { name: 'Elsewhere' })
    .press('Enter');
  await expect(notice(theirs)).toContainText(AT_HEADING('Elsewhere'));
  await marker(theirs, 1).focus();
  await theirs.waitForTimeout(500);
  await expect(notice(theirs)).toContainText(AT_HEADING('Elsewhere'));
  await marker(theirs, 1).press('Enter');
  await expect(entries(theirs).first()).toBeFocused();
  await expect(notice(theirs)).toContainText(AT_FOOTNOTE(1));
  await expect(heard(theirs)).toHaveText(`${AT_FOOTNOTE(1)} ${KEY}`);
  await theirs.waitForTimeout(500);
  await expect(notice(theirs)).toContainText(AT_FOOTNOTE(1));
  await other.close();
  // The titles of the list of documents carry no arrow either.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  const titles = await arrows(page.getByRole('main').getByRole('link'));
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((each) => each === 'none')).toBe(true);
});

test('from 1100px each footnote stands beside its marker, clear of the one before, out of the accessibility tree', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  await text(page).focus();
  await page.keyboard.type('One ');
  await addFootnote(page);
  await page.keyboard.type('Said once in the tree, and long enough to take more than one line of the margin');
  await caret(page, 'end');
  await page.keyboard.type(' two ');
  await addFootnote(page);
  await page.keyboard.type('The second note');

  await expect(sidenotes(page)).toHaveCount(2);
  await expect(sidenotes(page).nth(1)).toContainText('The second note');
  await beside(page, 1);
  // Both markers are on one line: the second note is pushed down, and stands clear of the first.
  const clear = async () => {
    const [first, second] = await Promise.all([
      sidenotes(page).nth(0).boundingBox(),
      sidenotes(page).nth(1).boundingBox(),
    ]);
    return second!.y - (first!.y + first!.height);
  };
  await expect.poll(clear).toBeGreaterThan(0);
  // And still when another writer makes the first one longer: its height is read again.
  const { context, other } = await joined(browser, page, person);
  const height = (await sidenotes(page).first().boundingBox())!.height;
  await caret(other, 'entry');
  await other.keyboard.type(', and then a good deal more, so that it takes some further lines of the margin');
  await expect
    .poll(async () => (await sidenotes(page).first().boundingBox())!.height)
    .toBeGreaterThan(height + 20);
  await expect.poll(clear).toBeGreaterThan(0);
  await context.close();
  // In the margin: to the right of the text, and inside the window.
  const written = (await text(page).locator('p').first().boundingBox())!;
  const note = (await sidenotes(page).first().boundingBox())!;
  expect(note.x).toBeGreaterThan(written.x + written.width);
  expect(note.x + note.width).toBeLessThanOrEqual(1280);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);

  // A second view for the eye and the pointer: hidden, nothing in it takes the focus, and the words are in the
  // accessibility tree once, in the list at the foot.
  await expect(page.locator('[data-margin]')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('[data-margin] :is(a, button, input, [tabindex])')).toHaveCount(0);
  const tree = await page.locator('body').ariaSnapshot();
  expect(tree.split('Said once in the tree')).toHaveLength(2);

  // Switched off by the root's attribute, the notes go. At 1280px only the inspector's form over the margin fits, so
  // the text keeps its width and the margin stays empty (Open Questions, 22 December 2026).
  const kept = (await text(page).boundingBox())!.width;
  await expect(sidenotes(page).first()).toBeVisible();
  await page.evaluate(() => document.documentElement.setAttribute('data-notes-hidden', ''));
  await expect(sidenotes(page).first()).toBeHidden();
  expect(Math.abs((await text(page).boundingBox())!.width - kept)).toBeLessThanOrEqual(1);
  await page.evaluate(() => document.documentElement.removeAttribute('data-notes-hidden'));
  await expect(sidenotes(page).first()).toBeVisible();
  await beside(page, 1);
  // Where the inspector stands beside the sheet (1700px), the text takes the outer margin; on paper there is none.
  await page.setViewportSize({ width: 1700, height: 800 });
  await expect(sidenotes(page).first()).toBeVisible();
  const narrow = (await text(page).boundingBox())!.width;
  await page.evaluate(() => document.documentElement.setAttribute('data-notes-hidden', ''));
  await expect(sidenotes(page).first()).toBeHidden();
  await expect.poll(async () => (await text(page).boundingBox())!.width).toBeGreaterThan(narrow + 100);
  await page.evaluate(() => document.documentElement.removeAttribute('data-notes-hidden'));
  await expect(sidenotes(page).first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await beside(page, 1);
  await expect(sidenotes(page).first()).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(sidenotes(page).first()).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(sidenotes(page).first()).toBeVisible();

  // Under 1100px nothing of it is drawn, and the entries are where they were.
  for (const width of [1099, 1024, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('[data-margin]'), `at ${width}`).toHaveCount(0);
    await expect(entries(page)).toHaveCount(2);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(sidenotes(page)).toHaveCount(2);
  await beside(page, 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1100);
});

test('a sidenote follows its marker as the writer and another writer type above it', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  await text(page).focus();
  await page.keyboard.type('Top');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A claim ');
  await addFootnote(page);
  await page.keyboard.type('The source');
  await beside(page, 1);
  const before = await markerTop(page);

  await caret(page, 'end');
  for (let line = 0; line < 3; line += 1) await page.keyboard.press('Enter');
  await expect.poll(() => markerTop(page)).toBeGreaterThan(before + 30);
  await beside(page, 1);

  const second = await browser.newContext();
  const other = await second.newPage();
  await other.goto('/sign-in');
  await signIn(other, person);
  await expect(other.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await other.goto(page.url());
  await inSync(other);
  const then = await markerTop(page);
  await caret(other, 'end');
  for (let line = 0; line < 3; line += 1) await other.keyboard.press('Enter');
  await expect.poll(() => markerTop(page)).toBeGreaterThan(then + 30);
  await beside(page, 1);
  // What the other writes in the entry is what the sidenote says.
  await caret(other, 'entry');
  await other.keyboard.type(', revised');
  await expect(sidenotes(page).first()).toContainText('The source, revised');
  await second.close();
});

test('a press on a marker or on its sidenote goes to the entry, and Go back returns the scroll and the selection', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  // A selection, which the way back is to return.
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  // The editor reads the page's selection a moment after the keys.
  await expect.poll(() => selectionNow(page)).toEqual([1, 3]);
  const from = { selection: await selectionNow(page), scroll: await scrolled(page) };

  await page.evaluate(() => {
    const region = document.querySelector('[data-heard="way-back"]')!;
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    new MutationObserver(() => region.textContent && said.push(region.textContent)).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said.length);
  let jumps = 0;

  for (const press of [marker(page, 1), sidenotes(page).first()]) {
    await press.click();
    await expect(entries(page).first()).toBeInViewport({ ratio: 1 });
    await expect.poll(() => entryWithCursor(page)).toBe('The source of the claim');
    await expect(notice(page)).toContainText(AT_FOOTNOTE(1));
    await expect(notice(page)).toContainText(KEY);
    await expect(page.locator('[data-heard="way-back"]')).toHaveText(`${AT_FOOTNOTE(1)} ${KEY}`);
    jumps += 1;
    expect(await said()).toBe(jumps);
    await expect(notice(page).locator('[role="status"], [role="alert"], [aria-live]')).toHaveCount(0);
    await goBack(page).click();
    await expect(notice(page)).toHaveCount(0, AT_ONCE);
    await page.waitForTimeout(400); // Past the moment a region is left empty before it is written.
    expect(await said()).toBe(jumps);
    await expect.poll(() => scrolled(page)).toBeGreaterThanOrEqual(from.scroll - 2);
    expect(await scrolled(page)).toBeLessThanOrEqual(from.scroll + 2);
    expect(await selectionNow(page)).toEqual(from.selection);
    await expect(text(page)).toBeFocused();
  }

  // A press that ended elsewhere makes no click: a later click that had no press keeps the cursor of its time.
  await caret(page, 'start');
  await marker(page, 1).dispatchEvent('mousedown');
  await page.getByRole('banner').dispatchEvent('mouseup');
  await cursorAfter(page, 'Line 3');
  const later = await selectionNow(page);
  await marker(page, 1).dispatchEvent('click', { detail: 1 });
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  expect(await selectionNow(page)).toEqual(later);

  // A press so quick that the link still has the focus at the click, as a tap can be: Go back goes to the text,
  // where what is typed next is written, and not to the link.
  await marker(page, 1).evaluate((link: HTMLElement) => {
    link.focus();
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  });
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(text(page)).toBeFocused();
});

test('the notice goes after eight seconds, stays while pointed at or focused, and waits for a keyboard', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);

  // By the pointer, and left alone.
  await marker(page, 1).click();
  await page.mouse.move(5, 300);
  await expect(notice(page)).toBeVisible();
  await page.waitForTimeout(6000);
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0, { timeout: 4000 });

  // The pointer on it, then the focus: it stays past its time.
  await caret(page, 'start');
  await marker(page, 1).click();
  await notice(page).hover();
  await page.waitForTimeout(9000);
  await expect(notice(page)).toBeVisible();
  await goBack(page).focus();
  await page.mouse.move(5, 300);
  await page.waitForTimeout(9000);
  await expect(goBack(page)).toBeFocused();
  // Escape puts it away, and the focus is in the text again.
  await page.keyboard.press('Escape');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(text(page)).toBeFocused();

  // Said to be under the pointer, which is elsewhere and will not be said to leave: it still goes.
  await caret(page, 'start');
  await page.mouse.move(600, 300);
  await marker(page, 1).click();
  await expect(notice(page)).toBeVisible();
  await page.mouse.move(5, 300);
  await notice(page).dispatchEvent('pointerover');
  await expect(notice(page)).toHaveCount(0, { timeout: 12_000 });

  // Moved from under a still pointer, by a lower window: it goes, whatever the browser says of the pointer.
  const size = page.viewportSize()!;
  await caret(page, 'start');
  await marker(page, 1).click();
  await notice(page).hover();
  await page.setViewportSize({ width: size.width, height: size.height - 240 });
  await expect(notice(page)).toHaveCount(0, { timeout: 12_000 });
  await page.setViewportSize(size);

  // By the keyboard: it does not go by itself, Alt+F10 from the text reaches it, and Enter goes back.
  await caret(page, 'start');
  await page.mouse.move(600, 300);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(marker(page, 1)).toBeFocused();
  // The place left is where the marker is followed from.
  const from = await scrolled(page);
  await page.keyboard.press('Enter');
  await expect(entries(page).first()).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(9000);
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('Alt+F10');
  await expect(goBack(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect.poll(() => scrolled(page)).toBeGreaterThanOrEqual(from - 2);
  expect(await scrolled(page)).toBeLessThanOrEqual(from + 2);
});

test('Cmd or Ctrl with Z after a jump undoes the last edit and does not go back', async ({ page }) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  await caret(page, 'entry');
  await page.waitForTimeout(700); // An undo step of its own.
  await page.keyboard.type(' typed last');
  await caret(page, 'start');
  await marker(page, 1).click();
  await expect(notice(page)).toBeVisible();
  const there = await scrolled(page);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(entries(page).first()).toHaveText('The source of the claim');
  expect(await entryWithCursor(page)).toBe('The source of the claim');
  expect(Math.abs((await scrolled(page)) - there)).toBeLessThan(40);
  await expect(notice(page)).toBeVisible();
});

test('the notice stands clear of the bars in a narrow window and at twice the text size', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  /** How much of a box, by its top and height, the notice lies on. */
  const lies = (box: { y: number; height: number }, on: { y: number; height: number }) =>
    Math.max(0, Math.min(box.y + box.height, on.y + on.height) - Math.max(box.y, on.y));
  /** The line of the cursor, in the window. */
  const cursorLine = () =>
    page.evaluate(() => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: {
          view: { coordsAtPos(position: number): { top: number; bottom: number } };
          state: { selection: { head: number } };
        };
      };
      const { top, bottom } = view.editor.view.coordsAtPos(view.editor.state.selection.head);
      return { y: top, height: bottom - top };
    });
  const textSize = (size: string) =>
    page.evaluate((percent) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`html { font-size: ${percent}; }`);
      document.adoptedStyleSheets = [sheet];
    }, size);
  // Typed into only after the enlarged pass: a longer entry would no longer fit such a window beside the notice.
  for (const [width, height, size, typed] of [
    [320, 640, '200%', false],
    [320, 640, '100%', true],
    [1100, 640, '100%', true],
  ] as const) {
    await page.setViewportSize({ width, height });
    await textSize(size);
    await caret(page, 'start');
    await marker(page, 1).click();
    await expect(notice(page)).toBeVisible();
    const box = (await notice(page).boundingBox())!;
    expect(box.x, size).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, size).toBeLessThanOrEqual(width);
    const bar = (await page.getByRole('banner').boundingBox())!;
    expect(box.y, size).toBeGreaterThanOrEqual(bar.y + bar.height);
    // Over the status line at the foot, not on it.
    const line = (await page.locator('#status-line').boundingBox())!;
    expect(box.y + box.height, size).toBeLessThanOrEqual(line.y);
    await expect(goBack(page)).toBeInViewport({ ratio: 1 });
    // Nor on the entry gone to, nor on the line of the cursor (WCAG 2.4.11), also as more is written there.
    expect(lies(box, (await entries(page).first().boundingBox())!), `${width} ${size}, the entry`).toBe(0);
    expect(lies(box, await cursorLine()), `${width} ${size}, the cursor`).toBe(0);
    if (typed) {
      await page.keyboard.type(' and so on, and on');
      await expect
        .poll(
          async () => lies((await notice(page).boundingBox())!, await cursorLine()),
          `${width} ${size}, typed`,
        )
        .toBe(0);
    }
    await goBack(page).click();
    await expect(notice(page)).toHaveCount(0, AT_ONCE);
  }

  // A long heading's words must not push the key line and Go back out of the box, nor may Alt+F10 put the focus
  // on a Go back that the box has cut out of sight (WCAG 2.2, 2.4.7).
  const long =
    'How the witnesses of the text were gathered, compared and weighed against one another in the preparation of ' +
    'this edition, and what had to be left out';
  await textSize('100%');
  await caret(page, 'end');
  await insert(page, `<nav class="ekd-toc"></nav><h2>${long}</h2>${linesOfText}`);
  await page.setViewportSize({ width: 320, height: 640 });
  await textSize('200%');
  await page.getByRole('navigation', { name: 'Table of contents' }).getByRole('link', { name: long }).focus();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toContainText(AT_HEADING(long));
  await expect(notice(page).getByText(KEY)).toBeInViewport({ ratio: 1 });
  await expect(goBack(page)).toBeInViewport({ ratio: 1 });
  // A phone on its side: the room is less than the notice, and the key brings the button into it.
  await page.setViewportSize({ width: 640, height: 360 });
  await page.keyboard.press('Alt+F10');
  await expect(goBack(page)).toBeFocused();
  await expect(goBack(page)).toBeInViewport({ ratio: 1 });
});

/** A second writer of the same account, on the document the first has open. */
async function joined(browser: Browser, page: Page, person: Person) {
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto('/sign-in');
  await signIn(other, person);
  await expect(other.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await other.goto(page.url());
  await inSync(other);
  return { context, other };
}

/** Where the cursor is, by the block that holds it, which what others write does not change. */
const cursorIn = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        state: { selection: { $anchor: { parent: { textContent: string }; parentOffset: number } } };
      };
    };
    const { $anchor } = view.editor.state.selection;
    return [$anchor.parent.textContent, $anchor.parentOffset];
  });

test('a link of the contents list is followed as a marker is: the notice, and Go back', async ({ page }) => {
  test.slow();
  await enter(page);
  await openNew(page);
  await text(page).focus();
  await page.keyboard.type('Opening');
  await insert(page, `<nav class="ekd-toc"></nav>${linesOfText}<h2>Far heading</h2>${linesOfText}`);
  const link = page
    .getByRole('navigation', { name: 'Table of contents' })
    .getByRole('link', { name: 'Far heading' });
  const heading = text(page).getByRole('heading', { name: 'Far heading' });
  await caret(page, 'end');
  const from = { selection: await selectionNow(page), scroll: await scrolled(page) };

  await link.click();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(notice(page)).toContainText(AT_HEADING('Far heading'));
  await expect(heard(page)).toHaveText(`${AT_HEADING('Far heading')} ${KEY}`);
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect.poll(() => scrolled(page)).toBeLessThanOrEqual(from.scroll + 2);
  expect(await scrolled(page)).toBeGreaterThanOrEqual(from.scroll - 2);
  expect(await selectionNow(page)).toEqual(from.selection);

  // A heading listed before the one followed: the rows are drawn anew, and the link is found by its heading.
  const linkTop = async () => (await link.boundingBox())!.y;
  await link.scrollIntoViewIfNeeded();
  const stood = await linkTop();
  await link.click();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { insertContentAt(position: number, html: string): boolean } };
    };
    view.editor.commands.insertContentAt(0, '<h2>Added above</h2>');
  });
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect.poll(async () => Math.abs((await linkTop()) - stood)).toBeLessThan(3);

  // By the keyboard: the link has the focus again after Go back.
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(text(page)).toBeFocused();
  await expect(goBack(page)).toBeVisible();
  // Past the eight seconds: Enter on a link is no press of a pointer. The pointer is away, where it holds nothing.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(9000);
  await expect(goBack(page)).toBeVisible();
  await page.keyboard.press('Alt+F10');
  await expect(goBack(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});

test('Go back holds while another writer types above, and where the other has deleted the marker', async ({
  page,
  browser,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const person = await enter(page);
  await writeWithFootnote(page);
  const { context, other } = await joined(browser, page, person);

  await caret(page, 'end');
  const left = { cursor: await cursorIn(page), top: await markerTop(page) };
  await marker(page, 1).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { insertContentAt(position: number, html: string): boolean } };
    };
    view.editor.commands.insertContentAt(0, '<p>Typed above</p><p>And again</p>');
  });
  await expect(text(page)).toContainText('And again');
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  // By the marker: it stands where it stood in the window, though two paragraphs went in above it.
  await expect.poll(async () => Math.abs((await markerTop(page)) - left.top)).toBeLessThan(3);
  expect(await cursorIn(page)).toEqual(left.cursor);

  // The marker taken out by the other in between: the page goes to the height it was at, and the cursor to where
  // the marker stood.
  const height = await scrolled(page);
  await marker(page, 1).click();
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: {
          doc: {
            descendants(
              visit: (node: { type: { name: string }; nodeSize: number }, pos: number) => void,
            ): void;
          };
        };
      };
    };
    view.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnoteReference') {
        view.editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
      }
    });
  });
  await expect(marker(page)).toHaveCount(0);
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect.poll(async () => Math.abs((await scrolled(page)) - height)).toBeLessThan(3);
  // One place back: the marker stood before the cursor, and is gone.
  expect(await cursorIn(page)).toEqual([left.cursor[0], Number(left.cursor[1]) - 1]);
  await expect(text(page)).toBeFocused();
  expect(errors).toEqual([]);
  await context.close();
});

const PLACE_GONE = 'The place you left no longer exists.';
const heard = (page: Page) => page.locator('[data-heard="way-back"]');
/** The cursor at the end of the text block that holds exactly these words. */
async function cursorAfter(page: Page, words: string) {
  await page.evaluate((wanted) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { focus(position: number): boolean };
        state: {
          doc: {
            descendants(
              visit: (
                node: { isTextblock: boolean; textContent: string; nodeSize: number },
                pos: number,
              ) => void,
            ): void;
          };
        };
      };
    };
    let at = 0;
    view.editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === wanted) at = pos + node.nodeSize - 1;
    });
    view.editor.commands.focus(at);
  }, words);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
/** Go back where the place is gone: it is said, and what is typed next is not written in the entry. */
async function goBackToNowhere(page: Page, letter = 'Z', meanwhile?: () => Promise<void>) {
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(heard(page)).toHaveText(PLACE_GONE);
  await expect(text(page)).toBeFocused();
  expect(await entryWithCursor(page)).toBeNull();
  await meanwhile?.();
  await page.keyboard.type(letter);
  await expect(text(page).locator('p, h2, h3', { hasText: letter })).toHaveCount(1);
  await expect(heard(page)).toHaveText('');
  await expect(entries(page).first()).toHaveText('The source of the claim');
}

test('Go back where another writer has deleted the paragraph left, or replaced the document', async ({
  page,
  browser,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const person = await enter(page);
  await writeWithFootnote(page);
  const { context, other } = await joined(browser, page, person);

  await cursorAfter(page, 'Line 5');
  await marker(page, 1).click();
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: {
          doc: {
            descendants(visit: (node: { textContent: string; nodeSize: number }, pos: number) => void): void;
          };
        };
      };
    };
    view.editor.state.doc.descendants((node, pos) => {
      if (node.textContent === 'Line 5' && node.nodeSize === 8) {
        view.editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
      }
    });
  });
  await expect(text(page).getByText('Line 5', { exact: true })).toHaveCount(0);
  // What the other writes next does not take the sentence away, which could be before it was heard.
  await goBackToNowhere(page, 'Z', async () => {
    await cursorAfter(other, 'Line 30');
    await other.keyboard.type(' theirs');
    await expect(text(page).getByText('Line 30 theirs', { exact: true })).toHaveCount(1);
    await page.waitForTimeout(400); // Past the moment a region is left empty before it is written.
    await expect(heard(page)).toHaveText(PLACE_GONE);
  });
  // Where the paragraph stood: the start of the one that now follows the one before it.
  await expect(text(page).getByText('ZLine 6', { exact: true })).toHaveCount(1);

  // The last paragraph before the footnotes: what follows where it stood is the list, which is passed over.
  const last = `Line ${LINES - 1}`;
  await cursorAfter(page, last);
  await marker(page, 1).click();
  await other.evaluate((words) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: {
          doc: {
            descendants(visit: (node: { textContent: string; nodeSize: number }, pos: number) => void): void;
          };
        };
      };
    };
    view.editor.state.doc.descendants((node, pos) => {
      if (node.textContent === words && node.nodeSize === words.length + 2) {
        view.editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
      }
    });
  }, last);
  await expect(text(page).getByText(last, { exact: true })).toHaveCount(0);
  await goBackToNowhere(page, 'Q');
  await expect(text(page).getByText(`Line ${LINES - 2}Q`, { exact: true })).toHaveCount(1);

  // The whole body replaced, the footnote's marker and entry kept.
  await cursorAfter(page, 'Line 9');
  await marker(page, 1).click();
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        getJSON(): { content: { type: string; content: { type: string }[] }[] };
        commands: { setContent(content: unknown): boolean };
      };
    };
    const body = view.editor.getJSON().content;
    const mark = body[0]!.content.find((node) => node.type === 'footnoteReference');
    view.editor.commands.setContent({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Replaced' }, mark] },
        body.at(-1),
      ],
    });
  });
  await expect(text(page).getByRole('heading', { name: 'Replaced' })).toBeVisible();
  await goBackToNowhere(page);
  expect(errors).toEqual([]);
  await context.close();
});

test("Go back where this writer's own undo has taken away the paragraph left", async ({ page }) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  await cursorAfter(page, 'Line 5');
  await page.waitForTimeout(700); // An undo step of its own.
  await page.keyboard.press('Enter');
  await page.keyboard.type('Of my own');
  await marker(page, 1).click();
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page).getByText('Of my own')).toHaveCount(0);
  await goBackToNowhere(page);

  // The sentence goes with this writer's next change, and an undo is one.
  await cursorAfter(page, 'Line 7');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Once more');
  await marker(page, 1).click();
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text(page).getByText('Once more')).toHaveCount(0);
  await goBack(page).click();
  await expect(heard(page)).toHaveText(PLACE_GONE);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(heard(page)).toHaveText('');
});

test('a selected block and a selection of cells come back as what they were', async ({ page }) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  await caret(page, 'end');
  await insert(page, '<pre><code>let one = 1</code></pre><table><tr><td>a</td><td>b</td></tr></table>');
  const selected = () =>
    page.evaluate(() => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: { state: { selection: { toJSON(): { type: string } } } };
      };
      return view.editor.state.selection.toJSON();
    });
  for (const kind of ['node', 'cell'] as const) {
    await page.evaluate((what) => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: {
          commands: {
            setNodeSelection(position: number): boolean;
            setCellSelection(cells: { anchorCell: number; headCell: number }): boolean;
          };
          state: {
            doc: { descendants(visit: (node: { type: { name: string } }, pos: number) => void): void };
          };
        };
      };
      const found: Record<string, number[]> = {};
      view.editor.state.doc.descendants((node, pos) => (found[node.type.name] ??= []).push(pos));
      if (what === 'node') view.editor.commands.setNodeSelection(found.codeBlock![0]!);
      else {
        const [anchorCell, headCell] = found.tableCell!;
        view.editor.commands.setCellSelection({ anchorCell: anchorCell!, headCell: headCell! });
      }
    }, kind);
    const before = await selected();
    expect(before.type).toBe(kind);
    await marker(page, 1).click();
    await expect.poll(async () => (await selected()).type).toBe('text');
    await goBack(page).click();
    await expect(notice(page)).toHaveCount(0, AT_ONCE);
    expect(await selected()).toEqual(before);
  }

  // A cursor in the gap before a table that is then taken away: there is no gap left to come back to.
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: {
          insertContentAt(position: number, html: string): boolean;
          setTextSelection(position: number): boolean;
          focus(): boolean;
        };
      };
    };
    view.editor.commands.insertContentAt(0, '<table><tr><td>g</td></tr></table>');
    // The start of the first cell's text: Left from there is the gap before the table.
    view.editor.commands.setTextSelection(4);
    view.editor.commands.focus();
  });
  await expect.poll(async () => (await selected()).type).toBe('text');
  await page.waitForTimeout(100); // Past the frame in which the text takes the focus.
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await selected()).type).toBe('gapcursor');
  await marker(page, 1).click();
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: { doc: { child(index: number): { nodeSize: number } } };
      };
    };
    view.editor.commands.deleteRange({ from: 0, to: view.editor.state.doc.child(0).nodeSize });
  });
  await goBack(page).click();
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(heard(page)).toHaveText(PLACE_GONE);
  expect((await selected()).type).toBe('text');
  expect(await entryWithCursor(page)).toBeNull();
});

test('Alt+F10 goes to the toolbar over a selection and to the controls of a block before the notice', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  await caret(page, 'end');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('cell');
  await caret(page, 'start');
  // By a press, which keeps its notice for eight seconds whatever the cursor does: a notice that a keyboard
  // jump made would go as the cursor is moved away twice, as it is here.
  await marker(page, 1).click();
  await expect(notice(page)).toBeVisible();

  // Over a selection in a paragraph: the formatting toolbar.
  // Made again where the keys came so close upon the focus that the editor put its own caret back.
  await expect(async () => {
    await caret(page, 'start');
    for (let along = 0; along < 3; along += 1) await page.keyboard.press('Shift+ArrowRight');
    await expect(page.getByRole('toolbar')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('Alt+F10');
  await expect(page.locator('[role="toolbar"] :focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(text(page)).toBeFocused();

  // In a block with controls of its own: those.
  await text(page).locator('td').first().click();
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('Alt+F10');
  await expect(text(page)).not.toBeFocused();
  await expect(goBack(page)).not.toBeFocused();
  await page.keyboard.press('Escape');

  // Where neither answers: Go back. By the keyboard now, which keeps the notice until the cursor has left twice.
  await caret(page, 'start');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(marker(page, 1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toBeVisible();
  await caret(page, 'end');
  await page.keyboard.press('Alt+F10');
  await expect(goBack(page)).toBeFocused();
});

// Where the person is, and when the notice goes of itself (/4 adoption A7, follow-up; answers v4a7-way-back-words
// and v4a7-notice-leaves, 15 December 2026).

/** The footnote's marker followed by Tab and Enter from the start of the text: a jump by the keyboard. */
async function jumpByKeyboard(page: Page, number = 1) {
  await caret(page, 'start');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(marker(page, number)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toBeVisible();
  // The editor takes the focus a frame late after the jump, the marker's link having had it: an Alt+F10 pressed
  // within that frame has its focus taken back from Go back (seen once on a loaded machine).
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
/** Time for a notice that is going to go to have gone, which is far less than its eight seconds. */
const settled = (page: Page) => page.waitForTimeout(500);
/**
 * Waits until the editor has read the caret the browser has. The browser moves the caret as the key is answered,
 * and the editor reads it from `selectionchange`, a task later: a key sent in that moment is answered by the editor
 * from the caret before, and one such (an ArrowRight, at the end of an entry) put a gap cursor after the entry
 * (traced in CI). Measured on a bare ProseMirror with the gap-cursor plugin: keys 2 ms apart did it in 22 of 25
 * runs, 5 and 10 ms apart gave a different caret in some, 16 ms and more gave the same each time.
 */
const caretRead = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const { view } = (
          document.querySelector('[role="textbox"]') as unknown as {
            editor: {
              view: {
                domObserver: { currentSelection: { eq(selection: unknown): boolean } };
                domSelectionRange(): unknown;
              };
            };
          }
        ).editor;
        return view.domObserver.currentSelection.eq(view.domSelectionRange());
      }),
    )
    .toBe(true);
/** A key that moves the caret natively, and the wait until the editor has read where it went. */
async function caretKey(page: Page, key: string) {
  await page.keyboard.press(key);
  await caretRead(page);
}

test('the notice says at which footnote the person is, by the number as drawn', async ({ page }) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  // A footnote put before the first makes the first the second. The cursor is put just before the first marker
  // by the editor: a word after the command would run into it (R33), and "A claim" stands at the start.
  await caret(page, 'marker');
  await page.keyboard.type('Before ');
  await addFootnote(page);
  await page.keyboard.type('Earlier source');
  await expect(entries(page)).toHaveText(['Earlier source', 'The source of the claim']);

  for (const [press, number] of [
    [() => marker(page, 2).click(), 2],
    [() => sidenotes(page).nth(1).click(), 2],
    [() => marker(page, 1).click(), 1],
  ] as const) {
    await caret(page, 'start');
    await press();
    await expect(notice(page).locator('p').first()).toHaveText(AT_FOOTNOTE(number));
    await expect(notice(page).locator('p').nth(1)).toHaveText(KEY);
    await expect(heard(page)).toHaveText(`${AT_FOOTNOTE(number)} ${KEY}`);
    await goBack(page).click();
    await expect(notice(page)).toHaveCount(0, AT_ONCE);
  }
});

test('a second jump while the first notice stands is not lost to the first notice going', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  await caret(page, 'marker');
  await page.keyboard.type('Before ');
  await addFootnote(page);
  await page.keyboard.type('Earlier source');
  await expect(entries(page)).toHaveText(['Earlier source', 'The source of the claim']);

  await jumpByKeyboard(page, 1);
  await expect(notice(page)).toContainText(AT_FOOTNOTE(1));
  await expect.poll(() => entryWithCursor(page)).toBe('Earlier source');
  // One move outside the first place, which the jump to the second footnote will make the second.
  await caretKey(page, 'ArrowUp');
  await expect.poll(() => entryWithCursor(page)).toBeNull();
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await marker(page, 2).focus();
  // The focus is no move of the writer's: the first notice still says what it said, so the jump that follows
  // is the one that would have taken it away.
  await expect(notice(page)).toContainText(AT_FOOTNOTE(1));
  await page.keyboard.press('Enter');
  await expect.poll(() => entryWithCursor(page)).toBe('The source of the claim');
  await expect(notice(page)).toContainText(AT_FOOTNOTE(2));
  await expect(heard(page)).toHaveText(`${AT_FOOTNOTE(2)} ${KEY}`);
  await settled(page);
  await expect(notice(page)).toContainText(AT_FOOTNOTE(2));
});

test('after a jump by the keyboard the notice goes once the writer has left the place twice in a row, and not before', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await writeWithFootnote(page);
  const entry = 'The source of the claim';
  await jumpByKeyboard(page);
  await expect.poll(() => entryWithCursor(page)).toBe(entry);

  // Inside the place: typing, moving, selecting.
  await page.keyboard.type(' typed');
  await caretRead(page);
  for (let along = 0; along < 3; along += 1) await caretKey(page, 'ArrowLeft');
  for (let along = 0; along < 2; along += 1) await caretKey(page, 'Shift+ArrowLeft');
  await caretKey(page, 'ArrowRight');
  await expect.poll(() => entryWithCursor(page)).toBe(`${entry} typed`);
  await settled(page);
  await expect(notice(page)).toBeVisible();

  // One move outside does not take it away; a move back inside begins the count again; the second in a row does.
  await caretKey(page, 'ArrowUp');
  await expect.poll(() => entryWithCursor(page)).toBeNull();
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await caretKey(page, 'ArrowDown');
  await expect.poll(() => entryWithCursor(page)).toBe(`${entry} typed`);
  await caretKey(page, 'ArrowUp');
  await expect.poll(() => entryWithCursor(page)).toBeNull();
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await caretKey(page, 'ArrowUp');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  // Without a word, and the focus is where it was.
  await settled(page);
  await expect(heard(page)).toHaveText('');
  await expect(text(page)).toBeFocused();

  // The focus on the notice itself: it does not go under the person, whatever the cursor does.
  await jumpByKeyboard(page);
  await page.keyboard.press('Alt+F10');
  await expect(goBack(page)).toBeFocused();
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { setTextSelection(position: number): boolean } };
    };
    view.editor.commands.setTextSelection(2);
    view.editor.commands.setTextSelection(4);
  });
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await expect(goBack(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(text(page)).toBeFocused();

  // After a press, whatever the cursor does, the eight seconds stand and are not shortened.
  await caret(page, 'start');
  await marker(page, 1).click();
  await expect(notice(page)).toBeVisible();
  await caretKey(page, 'ArrowUp');
  await caretKey(page, 'ArrowUp');
  await expect.poll(() => entryWithCursor(page)).toBeNull();
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await page.mouse.move(5, 300);
  await expect(notice(page)).toHaveCount(0, { timeout: 12_000 });
});

test("another writer's changes do not count towards the notice going, and do not move the place", async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await writeWithFootnote(page);
  const { context, other } = await joined(browser, page, person);
  const entry = 'The source of the claim';
  await jumpByKeyboard(page);
  await expect.poll(() => entryWithCursor(page)).toBe(entry);

  // One move of this writer's own outside the place: the count stands at one, so that a change of another's
  // that was counted would take the notice away at once. Then back inside, which begins the count again.
  // By the editor's command and not by ArrowUp: that stops at a gap cursor before the entry, which another
  // writer's change does not keep (it turns it into a cursor in the next text) today.
  await cursorAfter(page, 'Line 79');
  await expect.poll(() => entryWithCursor(page)).toBeNull();
  await settled(page);
  await expect(notice(page)).toBeVisible();

  // Typing elsewhere, as many times as the notice needs moves to go, and two paragraphs above the entry, which
  // shift every position of the page.
  await cursorAfter(other, 'Line 30');
  await other.keyboard.type(' one two three');
  await expect(text(page).getByText('Line 30 one two three', { exact: true })).toHaveCount(1);
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { insertContentAt(position: number, html: string): boolean } };
    };
    view.editor.commands.insertContentAt(0, '<p>Typed above</p><p>And again</p>');
  });
  await expect(text(page)).toContainText('And again');
  await settled(page);
  await expect(notice(page)).toBeVisible();

  // Back inside the entry, which is still the place after the shift: moves inside it do not count.
  await caret(page, 'entry');
  await expect.poll(() => entryWithCursor(page)).toBe(entry);
  for (let along = 0; along < 3; along += 1) await caretKey(page, 'ArrowLeft');
  await settled(page);
  await expect(notice(page)).toBeVisible();
  // This writer's own moves outside do: one is not enough, the second is. By the command again, since another
  // writer's change follows.
  await cursorAfter(page, 'Line 79');
  await expect.poll(() => entryWithCursor(page)).toBeNull();
  await settled(page);
  await expect(notice(page)).toBeVisible();
  // Another's change between the two is no move of this writer's. The paragraphs put above took the other
  // writer's cursor to their end (the editor's command moves it there), so it is put back where it was typing.
  await cursorAfter(other, 'Line 30 one two three');
  await other.keyboard.type(' four');
  await expect(text(page).getByText('Line 30 one two three four', { exact: true })).toHaveCount(1);
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await cursorAfter(page, 'Line 78');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await context.close();
});

test('a link of the contents list leads to its section, and the notice stays while the cursor is anywhere in it', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  await text(page).focus();
  await page.keyboard.type('Opening');
  await insert(
    page,
    '<nav class="ekd-toc"></nav><h2>The inventory</h2><p>Inv 1</p><p>Inv 2</p><h3>Detail</h3><p>Det 1</p><p>Det 2</p>' +
      '<h2>Next section</h2><p>Next 1</p><p>Next 2</p>',
  );
  await expect(text(page).getByText('Next 2', { exact: true })).toHaveCount(1);
  const { context, other } = await joined(browser, page, person);
  const link = page
    .getByRole('navigation', { name: 'Table of contents' })
    .getByRole('link', { name: 'The inventory' });

  await link.focus();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toContainText(AT_HEADING('The inventory'));
  await expect(heard(page)).toHaveText(`${AT_HEADING('The inventory')} ${KEY}`);
  // Another writer puts paragraphs above the heading: the section is still the heading's.
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { insertContentAt(position: number, html: string): boolean } };
    };
    view.editor.commands.insertContentAt(0, '<p>Typed above</p><p>And again</p>');
  });
  await expect(text(page)).toContainText('And again');

  // Reading on, down to the end of the section and into the heading below the first: nothing leaves.
  for (const words of ['Inv 2', 'Detail', 'Det 1', 'Det 2', 'Inv 1', 'Det 2']) {
    await cursorAfter(page, words);
    await settled(page);
    await expect(notice(page)).toBeVisible();
  }
  // Out of it, back in, out of it: the count began again. Then two moves out in a row, into the next section.
  await cursorAfter(page, 'Opening');
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await cursorAfter(page, 'Inv 1');
  await cursorAfter(page, 'Next 1');
  await settled(page);
  await expect(notice(page)).toBeVisible();
  await cursorAfter(page, 'Next 2');
  await expect(notice(page)).toHaveCount(0, AT_ONCE);
  await expect(heard(page)).toHaveText('');
  await context.close();
});

// A writer types in an entry, and another writer deletes that footnote. The binding cannot put the cursor back in
// an entry that is gone, and its guess took it to the end of the entry before, where the next letter went into a
// footnote that was not the writer's. It goes where the marker stood (the owner's decision of 20 December 2026).
test('a writer typing in an entry whose footnote another writer deletes: the next letter goes where the marker stood', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  const { context, other } = await joined(browser, page, person);
  const words = (said: string) => ({ type: 'text', text: said });
  const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
  const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
  await page.evaluate(
    (body) => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: { commands: { setContent(content: unknown): boolean } };
      };
      view.editor.commands.setContent({ type: 'doc', content: body });
    },
    [
      { type: 'paragraph', content: [words('One '), marker(a), words(' two '), marker(b), words(' three')] },
      { type: 'paragraph', content: [words('Line 1')] },
      {
        type: 'footnotes',
        content: [
          { type: 'footnote', attrs: { id: a }, content: [words('Aa')] },
          { type: 'footnote', attrs: { id: b }, content: [words('Bb')] },
        ],
      },
    ],
  );
  await expect.poll(() => documentOf(other)).toBe(await documentOf(page));
  await cursorAfter(page, 'Bb');
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('x');
  await expect.poll(async () => documentOf(other)).toBe(await documentOf(page));
  await other.evaluate((id) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: {
          doc: {
            descendants(
              visit: (
                node: { type: { name: string }; attrs: { id?: string }; nodeSize: number },
                pos: number,
              ) => void,
            ): void;
          };
        };
      };
    };
    let at = -1;
    view.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnoteReference' && node.attrs.id === id) at = pos;
    });
    view.editor.commands.deleteRange({ from: at, to: at + 1 });
  }, b);
  await expect(entries(page)).toHaveCount(1);
  await page.keyboard.type('Q');
  await caretRead(page);
  await expect.poll(async () => documentOf(other)).toBe(await documentOf(page));
  expect(await landed(page, 'Q')).toEqual(['doc > paragraph: One  two Q three']);
  await context.close();
});

/** The whole document as the editor holds it: the same in both writers once a change has reached the other. */
const documentOf = (page: Page) =>
  page.evaluate(() =>
    JSON.stringify(
      (
        document.querySelector('[role="textbox"]') as unknown as { editor: { getJSON(): unknown } }
      ).editor.getJSON(),
    ),
  );
/** The kind of selection the editor holds, which is what the next key is answered from. */
const selectionKind = (page: Page) =>
  page.evaluate(
    () =>
      (
        document.querySelector('[role="textbox"]') as unknown as {
          editor: { state: { selection: { toJSON(): { type: string } } } };
        }
      ).editor.state.selection.toJSON().type,
  );
/** Each text block that holds the letter, after the kind of block it stands in: where what was typed went. */
const landed = (page: Page, letter: string) =>
  page.evaluate((wanted) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        state: {
          doc: {
            descendants(
              visit: (
                node: { isTextblock: boolean; textContent: string; type: { name: string } },
                pos: number,
                parent: { type: { name: string } } | null,
              ) => void,
            ): void;
          };
        };
      };
    };
    const found: string[] = [];
    view.editor.state.doc.descendants((node, _pos, parent) => {
      if (node.isTextblock && node.textContent.includes(wanted)) {
        found.push(`${parent?.type.name} > ${node.type.name}: ${node.textContent}`);
      }
    });
    return found;
  }, letter);
/** The caret at the start of the first text block with exactly these words, put by the editor. */
async function cursorBefore(page: Page, words: string) {
  await page.evaluate((wanted) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { focus(position: number): boolean };
        state: {
          doc: {
            descendants(
              visit: (node: { isTextblock: boolean; textContent: string }, pos: number) => void,
            ): void;
          };
        };
      };
    };
    let at = -1;
    view.editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && node.textContent === wanted) at = pos + 1;
    });
    view.editor.commands.focus(at);
  }, words);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(text(page)).toBeFocused();
}

// A writer on a gap cursor had it made a text cursor by any change of another writer, anywhere: the binding puts
// a cursor back only as text (src/app/(app)/documents/[id]/kept-cursor.ts). The next letter then went into the
// table's first cell, the paragraph after the image, or the entry. Each place is tried alone first, and where the
// letter goes there is where it must go with another writer typing.
test('a writer on a gap cursor while another writer types: the gap stays, and the next letter goes where it goes alone', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  const { context, other } = await joined(browser, page, person);
  const words = (said: string) => ({ type: 'text', text: said });
  const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });
  const lines = ['Line 1', 'Line 2', 'Line 3'].map((line) => paragraph(words(line)));
  const cell = (said: string) => ({ type: 'tableCell', content: [paragraph(words(said))] });
  const table = {
    type: 'tableBlock',
    content: [
      { type: 'table', content: [{ type: 'tableRow', content: [cell('c1'), cell('c2')] }] },
      { type: 'tableCaption' },
    ],
  };
  const image = { type: 'image', attrs: { id: null, alt: 'A picture', caption: '' } };
  const id = 'a'.repeat(24);
  const note = [
    paragraph(words('One '), { type: 'footnoteReference', attrs: { id } }),
    ...lines,
    { type: 'footnotes', content: [{ type: 'footnote', attrs: { id }, content: [words('Aa')] }] },
  ];
  // Each place, the text the keys that make the gap are pressed from, the keys (above a line, ArrowUp selects the
  // image itself, and ArrowLeft goes on to the gap before it), and where the letter goes with no other writer: a
  // paragraph of its own at the gap, or, beside the entry, the entry's start (N3 of the review of #202).
  const places: [string, unknown[], string, string[], string[]][] = [
    ['before a table that opens the document', [table, ...lines], 'c1', ['ArrowUp'], ['doc > paragraph: Q']],
    [
      'before an image that opens the document',
      [image, ...lines],
      'Line 1',
      ['ArrowUp', 'ArrowLeft'],
      ['doc > paragraph: Q'],
    ],
    ['beside the one-line entry of a footnote', note, 'Aa', ['ArrowUp'], ['footnotes > footnote: QAa']],
  ];
  const setDocument = (content: unknown[]) =>
    page.evaluate((body) => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: { commands: { setContent(content: unknown): boolean } };
      };
      view.editor.commands.setContent({ type: 'doc', content: body });
    }, content);

  for (const [place, content, below, keys, alone] of places) {
    const seen: string[][] = [];
    for (const another of [false, true]) {
      await setDocument(content);
      await expect.poll(() => documentOf(other)).toBe(await documentOf(page));
      await cursorBefore(page, below);
      for (const key of keys) await caretKey(page, key);
      await expect.poll(() => selectionKind(page), place).toBe('gapcursor');
      if (another) {
        await cursorAfter(other, 'Line 3');
        await other.keyboard.type(' zz');
        await expect(text(page).getByText('Line 3 zz', { exact: true })).toHaveCount(1);
        expect(await selectionKind(page), place).toBe('gapcursor');
      }
      // The key is waited for by the caret the editor reads after it, and by the other writer holding the same
      // document.
      await page.keyboard.type('Q');
      await caretRead(page);
      await expect.poll(async () => documentOf(other)).toBe(await documentOf(page));
      seen.push(await landed(page, 'Q'));
    }
    expect(seen, place).toEqual([alone, alone]);
  }

  // Beside the only entry, the other writer deletes its marker: the list is left empty and is not drawn
  // (`applyNotes`), and a gap there would show nothing and take no letter. The letter goes where it goes with no
  // kept cursor, to the end of the last line.
  await setDocument(note);
  await expect.poll(() => documentOf(other)).toBe(await documentOf(page));
  await cursorBefore(page, 'Aa');
  await caretKey(page, 'ArrowUp');
  await expect.poll(() => selectionKind(page)).toBe('gapcursor');
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: {
          doc: {
            descendants(
              visit: (node: { type: { name: string }; nodeSize: number }, pos: number) => void,
            ): void;
          };
        };
      };
    };
    view.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnoteReference') {
        view.editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
      }
    });
  });
  await expect(entries(page)).toHaveCount(0);
  await page.keyboard.type('Q');
  await caretRead(page);
  await expect.poll(async () => documentOf(other)).toBe(await documentOf(page));
  expect(await landed(page, 'Q')).toEqual(['doc > paragraph: Line 3Q']);
  await context.close();
});

// A gap beside an entry: above the first, between two, below the last. A letter typed there went nowhere (N3 of the
// review of #202). It goes into the entry beside the gap, at its start, or at the end of the last entry where the gap
// is below it (the owner's decisions of 20 December 2026). What is pasted, dropped or composed, and "/", go the same
// way; Enter goes into the entry and writes nothing. Pasted or dropped on the gap itself, text split the list in two.
test('a letter, "/", a paste, a drop and a composed letter on a gap beside an entry go into the entry beside it, and Enter goes there too', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const words = (said: string) => ({ type: 'text', text: said });
  const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
  const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
  const body = [
    { type: 'paragraph', content: [words('One '), marker(a), words(' two '), marker(b), words(' three')] },
    { type: 'paragraph', content: [words('Line 1')] },
    {
      type: 'footnotes',
      content: [
        { type: 'footnote', attrs: { id: a }, content: [words('Aa')] },
        { type: 'footnote', attrs: { id: b }, content: [words('Bb')] },
      ],
    },
  ];
  // Each gap: the text the key that makes it is pressed from, the key, and the entry the letter goes into.
  const gaps: [
    string,
    (page: Page, words: string) => Promise<void>,
    string,
    string,
    (put: string) => string,
  ][] = [
    ['above the first entry', cursorBefore, 'Aa', 'ArrowUp', (put) => `${put}Aa`],
    ['between the two', cursorBefore, 'Bb', 'ArrowLeft', (put) => `${put}Bb`],
    ['below the last', cursorAfter, 'Bb', 'ArrowRight', (put) => `Bb${put}`],
  ];
  const ways: [string, string, () => Promise<void>][] = [
    ['typed', 'Q', () => page.keyboard.type('Q')],
    ['a slash', '/', () => page.keyboard.type('/')],
    [
      'dropped',
      'D',
      () =>
        page.evaluate(() => {
          // Dropped where the gap is drawn, as text dragged from another page is.
          const box = document.querySelector('.ProseMirror-gapcursor')!.getBoundingClientRect();
          const at = { clientX: box.left + 2, clientY: box.top + box.height / 2 };
          const data = new DataTransfer();
          data.setData('text/plain', 'D');
          const target = document.elementFromPoint(at.clientX, at.clientY)!;
          target.dispatchEvent(
            new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
          );
          target.dispatchEvent(
            new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
          );
        }),
    ],
    [
      'pasted',
      'P',
      () =>
        page.evaluate(() => {
          const data = new DataTransfer();
          data.setData('text/plain', 'P');
          document
            .querySelector('[role="textbox"]')!
            .dispatchEvent(
              new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
            );
        }),
    ],
  ];
  // Text that comes with no key press, as an input method that commits without composing, dictation or a character
  // picker sends it: it went nowhere in Chromium on main.
  ways.push(['with no key press', 'λ', () => page.keyboard.insertText('λ')]);
  // A composition, as an input method makes one, can be driven only in Chromium.
  if (test.info().project.name === 'chromium') {
    ways.push([
      'composed',
      'é',
      async () => {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.imeSetComposition', { text: 'é', selectionStart: 1, selectionEnd: 1 });
        await cdp.send('Input.insertText', { text: 'é' });
        await cdp.detach();
      },
    ]);
  }
  const setBody = () =>
    page.evaluate((content) => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: { commands: { setContent(content: unknown): boolean } };
      };
      view.editor.commands.setContent({ type: 'doc', content });
    }, body);
  const lists = text(page).locator(`section[aria-label="${FOOTNOTES}"]`);
  for (const [gap, go, from, key, made] of gaps) {
    for (const [way, put, act] of ways) {
      // Below the last entry the gap is drawn under the list, where a drop is outside it and goes nowhere, on main
      // as here.
      if (way === 'dropped' && gap === 'below the last') continue;
      await setBody();
      await go(page, from);
      await caretKey(page, key);
      await expect.poll(() => selectionKind(page), gap).toBe('gapcursor');
      await act();
      await caretRead(page);
      const went = await landed(page, put);
      // A drop goes where the pointer is, which between two entries may be either: into an entry, all the same.
      if (way === 'dropped')
        expect(went, `${way} ${gap}`).toEqual([expect.stringMatching(/^footnotes > footnote: /)]);
      else expect(went, `${way} ${gap}`).toEqual([`footnotes > footnote: ${made(put)}`]);
      // A paste or a drop there split the list in two on main, around a paragraph of its own: one list, both entries.
      await expect(lists, `${way} ${gap}`).toHaveCount(1);
      await expect(entries(page), `${way} ${gap}`).toHaveCount(2);
      // The cursor is in the entry, after what went in; the palette has nothing to offer there.
      expect(await selectionKind(page), `${way} ${gap}`).toBe('text');
      await expect(palette(page), `${way} ${gap}`).toHaveCount(0);
    }
    // Enter: into the entry, at the place a letter would go, and nothing written.
    await setBody();
    const before = await documentOf(page);
    await go(page, from);
    await caretKey(page, key);
    await expect.poll(() => selectionKind(page), gap).toBe('gapcursor');
    await page.keyboard.press('Enter');
    await caretRead(page);
    expect(await documentOf(page), `Enter ${gap}`).toBe(before);
    expect(await selectionKind(page), `Enter ${gap}`).toBe('text');
    // The cursor stands in the entry, where a letter goes: before its words, or after the last entry's.
    const stands = await page.evaluate(() => {
      const { $head } = (
        document.querySelector('[role="textbox"]') as unknown as {
          editor: {
            state: {
              selection: {
                $head: { parent: { type: { name: string }; textContent: string }; parentOffset: number };
              };
            };
          };
        }
      ).editor.state.selection;
      return `${$head.parent.type.name}: ${$head.parent.textContent.slice(0, $head.parentOffset)}|${$head.parent.textContent.slice($head.parentOffset)}`;
    });
    expect(stands, `Enter ${gap}`).toBe(`footnote: ${made('|')}`);
    await page.keyboard.type('E');
    await caretRead(page);
    expect(await landed(page, 'E'), `Enter ${gap}`).toEqual([`footnotes > footnote: ${made('E')}`]);
  }
});

/** The document's blocks in short: a paragraph's words, "table", and the list as `{entry / entry}`, ⏎ a line break. */
function blocksOf(json: string): string {
  type Node = { type: string; text?: string; content?: Node[] };
  const words = (node: Node): string =>
    node.type === 'text'
      ? node.text!
      : node.type === 'hardBreak'
        ? '⏎'
        : (node.content ?? []).map(words).join('');
  return ((JSON.parse(json) as Node).content ?? [])
    .map((block) =>
      block.type === 'footnotes'
        ? `{${(block.content ?? []).map(words).join(' / ')}}`
        : block.type === 'tableBlock'
          ? 'table'
          : words(block),
    )
    .join(' | ');
}

// Copied in the editor and pasted on a gap beside an entry, or inside an entry, a table and two paragraphs give the
// entry their words, a line break between one block and the next, and nothing else (the owner's rule of 20 December
// 2026). Pasted on the gap they split the entry, and the repair took its words or the text took them (the review of
// #206, M-1); on main they split the list around them.
test('a table or two paragraphs copied and pasted on a gap beside an entry, or inside one, give it only their words', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const words = (said: string) => ({ type: 'text', text: said });
  const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
  const paragraph = (said: string) => ({ type: 'paragraph', content: [words(said)] });
  const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
  const body = [
    { type: 'paragraph', content: [words('One '), marker(a), words(' two '), marker(b), words(' three')] },
    paragraph('Para one'),
    paragraph('Para two'),
    {
      type: 'tableBlock',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [paragraph('c1')] },
                { type: 'tableCell', content: [paragraph('c2')] },
              ],
            },
          ],
        },
        { type: 'tableCaption', content: [words('Cap')] },
      ],
    },
    paragraph('Line 1'),
    {
      type: 'footnotes',
      content: [
        { type: 'footnote', attrs: { id: a }, content: [words('Aa')] },
        { type: 'footnote', attrs: { id: b }, content: [words('Bb')] },
      ],
    },
  ];
  const BODY = 'One  two  three | Para one | Para two | table | Line 1';
  // What is copied, and the words it gives an entry.
  const copied: [string, string][] = [
    ['two paragraphs', 'Para one⏎Para two'],
    ['a table', 'c1⏎c2⏎Cap'],
  ];
  // Each place: how the cursor gets there, and the entries' words once `put` has gone in.
  const places: [string, () => Promise<void>, (put: string) => string][] = [
    [
      'the gap above the first entry',
      async () => {
        await cursorBefore(page, 'Aa');
        await caretKey(page, 'ArrowUp');
      },
      (put) => `{${put}Aa / Bb}`,
    ],
    [
      'the gap between the entries',
      async () => {
        await cursorBefore(page, 'Bb');
        await caretKey(page, 'ArrowLeft');
      },
      (put) => `{Aa / ${put}Bb}`,
    ],
    [
      'the gap below the last entry',
      async () => {
        await cursorAfter(page, 'Bb');
        await caretKey(page, 'ArrowRight');
      },
      (put) => `{Aa / Bb${put}}`,
    ],
    [
      'inside an entry',
      async () => {
        await cursorBefore(page, 'Bb');
        await caretKey(page, 'ArrowRight');
      },
      (put) => `{Aa / B${put}b}`,
    ],
  ];
  for (const [what, put] of copied) {
    for (const [place, go, made] of places) {
      await page.evaluate((content) => {
        const view = document.querySelector('[role="textbox"]') as unknown as {
          editor: { commands: { setContent(content: unknown): boolean } };
        };
        view.editor.commands.setContent({ type: 'doc', content });
      }, body);
      // Copied by the editor's own copy, as the keys copy it: the editor writes what the selection holds.
      const data = await page.evaluate((table) => {
        const view = document.querySelector('[role="textbox"]') as unknown as HTMLElement & {
          editor: {
            commands: {
              setNodeSelection(at: number): boolean;
              setTextSelection(range: { from: number; to: number }): boolean;
            };
            state: {
              doc: {
                descendants(
                  visit: (node: { type: { name: string }; textContent: string }, pos: number) => void,
                ): void;
              };
            };
          };
        };
        const at: Record<string, number> = {};
        view.editor.state.doc.descendants((node, pos) => {
          at[node.type.name === 'tableBlock' ? 'table' : node.textContent] ??= pos;
        });
        if (table) view.editor.commands.setNodeSelection(at.table!);
        else view.editor.commands.setTextSelection({ from: at['Para one']! + 1, to: at['Para two']! + 9 });
        const clipboard = new DataTransfer();
        view.dispatchEvent(
          new ClipboardEvent('copy', { clipboardData: clipboard, bubbles: true, cancelable: true }),
        );
        return { html: clipboard.getData('text/html'), plain: clipboard.getData('text/plain') };
      }, what === 'a table');
      expect(data.html, what).not.toBe('');
      await go();
      expect(await selectionKind(page), `${what}, ${place}`).toBe(
        place === 'inside an entry' ? 'text' : 'gapcursor',
      );
      await page.evaluate(({ html, plain }) => {
        const clipboard = new DataTransfer();
        clipboard.setData('text/html', html);
        clipboard.setData('text/plain', plain);
        document
          .querySelector('[role="textbox"]')!
          .dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }),
          );
      }, data);
      await caretRead(page);
      expect(blocksOf(await documentOf(page)), `${what}, ${place}`).toBe(`${BODY} | ${made(put)}`);
    }
  }
});

// Dragged into an entry, words that hold a marker cannot go in whole: nothing is dropped and nothing is taken. Taking
// them deleted the marker, and the repair its footnote (the review of #206, M-2). Plain words move.
test('a drag into an entry: words that hold a marker take nothing, plain words move', async ({ page }) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const words = (said: string) => ({ type: 'text', text: said });
  const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
  const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
  const body = [
    { type: 'paragraph', content: [words('One '), marker(a), words(' two '), marker(b), words(' three')] },
    { type: 'paragraph', content: [words('Line 1')] },
    {
      type: 'footnotes',
      content: [
        { type: 'footnote', attrs: { id: a }, content: [words('Aa')] },
        { type: 'footnote', attrs: { id: b }, content: [words('Bb')] },
      ],
    },
  ];
  const markers = async () => (await documentOf(page)).split('"footnoteReference"').length - 1;
  /**
   * Selects from..to by the editor and drags it, from its first letters to between "B" and "b", by the browser's drag
   * events: the editor takes the dragged selection at `dragstart` and moves it at `drop`. A drag by the pointer does
   * not start in either browser under Playwright, for plain words as for any.
   */
  const drag = (from: number, to: number) =>
    page.evaluate(
      ({ from, to }) => {
        const view = document.querySelector('[role="textbox"]') as unknown as {
          editor: {
            commands: { setTextSelection(range: { from: number; to: number }): boolean };
            state: { doc: { descendants(visit: (node: { text?: string }, pos: number) => void): void } };
            view: { focus(): void; coordsAtPos(pos: number): { left: number; top: number; bottom: number } };
          };
        };
        view.editor.view.focus();
        view.editor.commands.setTextSelection({ from, to });
        let bb = 0;
        view.editor.state.doc.descendants((node, pos) => {
          if (node.text === 'Bb') bb = pos + 1;
        });
        const point = (pos: number, x = 0) => {
          const at = view.editor.view.coordsAtPos(pos);
          return { clientX: at.left + x, clientY: (at.top + at.bottom) / 2 };
        };
        const [start, end] = [point(from + 1, 2), point(bb)];
        const data = new DataTransfer();
        const fire = (type: string, at: { clientX: number; clientY: number }) =>
          document
            .elementFromPoint(at.clientX, at.clientY)!
            .dispatchEvent(
              new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
            );
        fire('dragstart', start);
        fire('dragover', end);
        fire('drop', end);
        fire('dragend', end);
      },
      { from, to },
    );
  await page.evaluate((content) => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { setContent(content: unknown): boolean } };
    };
    view.editor.commands.setContent({ type: 'doc', content });
  }, body);
  // "One [a] t": the words before marker A, A itself, and the first letter after it.
  await drag(1, 8);
  expect(blocksOf(await documentOf(page))).toBe('One  two  three | Line 1 | {Aa / Bb}');
  expect(await markers()).toBe(2);
  // " three", plain words: they leave the paragraph and go into the entry, and both footnotes stand.
  await drag(12, 18);
  await expect
    .poll(async () => blocksOf(await documentOf(page)))
    .toBe('One  two  | Line 1 | {Aa / B threeb}');
  expect(await markers()).toBe(2);
});

// A line break in words dragged out of an entry into an entry, or onto a gap beside one, goes in with them. The
// editor hands a drag's slice to `transformPasted` before `handleDrop`, as it hands a paste, and with the dragged
// words selected in an entry that already gave the words and breaks alone; `inlineOnly` then ran a second time and
// left the break out (the review of #206, after the merge of #204 and #208). Pasted, the same words keep it.
test('a line break in words dragged or pasted from one entry into another goes in with them', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const words = (said: string) => ({ type: 'text', text: said });
  const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
  const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
  // Body 0..27; the list opens at 27; entry A at 28 holds "Aa⏎x" (29..33), entry B at 34 holds "Bb" (35..37).
  const body = [
    { type: 'paragraph', content: [words('One '), marker(a), words(' two '), marker(b), words(' three')] },
    { type: 'paragraph', content: [words('Line 1')] },
    {
      type: 'footnotes',
      content: [
        { type: 'footnote', attrs: { id: a }, content: [words('Aa'), { type: 'hardBreak' }, words('x')] },
        { type: 'footnote', attrs: { id: b }, content: [words('Bb')] },
      ],
    },
  ];
  const BODY = 'One  two  three | Line 1';
  const fresh = () =>
    page.evaluate((content) => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: { commands: { setContent(content: unknown): boolean } };
      };
      view.editor.commands.setContent({ type: 'doc', content });
    }, body);
  /**
   * Selects from..to and drags it, by the browser's drag events, to `into`: a place in an entry's words, or, with
   * `gap`, the gap at `into`, aimed as a person sees the list while dragging: the first pixel row, at the left of the
   * entries' words, that the editor reads as that gap.
   */
  const drag = (from: number, to: number, into: number, gap = false) =>
    page.evaluate(
      ({ from, to, into, gap }) => {
        const view = document.querySelector('[role="textbox"]') as unknown as {
          editor: {
            commands: { setTextSelection(range: { from: number; to: number }): boolean };
            state: { doc: { resolve(pos: number): { parent: { type: { name: string } } } } };
            view: {
              focus(): void;
              coordsAtPos(pos: number): { left: number; top: number; bottom: number };
              posAtCoords(at: { left: number; top: number }): { pos: number } | null;
            };
          };
        };
        const { editor } = view;
        editor.view.focus();
        editor.commands.setTextSelection({ from, to });
        const point = (pos: number, x = 0) => {
          const at = editor.view.coordsAtPos(pos);
          return { clientX: at.left + x, clientY: (at.top + at.bottom) / 2 };
        };
        let end = point(into);
        if (gap) {
          const left = editor.view.coordsAtPos(29).left + 2;
          const [top, bottom] = [
            editor.view.coordsAtPos(29).top - 40,
            editor.view.coordsAtPos(37).bottom + 40,
          ];
          let found: number | null = null;
          for (let y = Math.floor(top); y <= bottom && found === null; y += 1) {
            const at = editor.view.posAtCoords({ left, top: y });
            if (at?.pos === into && editor.state.doc.resolve(at.pos).parent.type.name === 'footnotes')
              found = y;
          }
          if (found === null) throw new Error(`no pixel row reads as the gap at ${into}`);
          end = { clientX: left, clientY: found };
        }
        const start = point(from + 1, 2);
        const data = new DataTransfer();
        const fire = (type: string, at: { clientX: number; clientY: number }) =>
          document
            .elementFromPoint(at.clientX, at.clientY)!
            .dispatchEvent(
              new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
            );
        fire('dragstart', start);
        fire('dragover', end);
        fire('drop', end);
        fire('dragend', end);
      },
      { from, to, into, gap },
    );
  /** Pastes `html` and `plain` at `at`; with `copy`, what the editor's own copy of from..to writes. */
  const paste = (at: number, clip: { html?: string; plain: string; copy?: [number, number] }) =>
    page.evaluate(
      ({ at, clip }) => {
        const view = document.querySelector('[role="textbox"]') as unknown as HTMLElement & {
          editor: {
            commands: { setTextSelection(range: { from: number; to: number }): boolean };
            view: { focus(): void };
          };
        };
        view.editor.view.focus();
        let { html = '', plain } = clip;
        if (clip.copy) {
          const [from, to] = clip.copy;
          view.editor.commands.setTextSelection({ from, to });
          const copied = new DataTransfer();
          view.dispatchEvent(
            new ClipboardEvent('copy', { clipboardData: copied, bubbles: true, cancelable: true }),
          );
          [html, plain] = [copied.getData('text/html'), copied.getData('text/plain')];
        }
        view.editor.commands.setTextSelection({ from: at, to: at });
        const clipboard = new DataTransfer();
        if (html) clipboard.setData('text/html', html);
        clipboard.setData('text/plain', plain);
        view.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }),
        );
      },
      { at, clip },
    );
  const cases: [string, () => Promise<unknown>, string][] = [
    ['"a⏎x" of A dragged into the middle of B', () => drag(30, 33, 36), '{A / Ba⏎xb}'],
    ['A whole dragged onto the gap between', () => drag(29, 33, 34, true), '{ / Aa⏎xBb}'],
    // Onto the gap above itself: into A's start, where the words were taken from, so nothing changes.
    ['A whole dragged onto the gap above', () => drag(29, 33, 28, true), '{Aa⏎x / Bb}'],
    [
      '"a⏎x" of A copied by the editor and pasted in B',
      () => paste(36, { plain: '', copy: [30, 33] }),
      '{Aa⏎x / Ba⏎xb}',
    ],
    [
      '"a<br>x" from another program pasted in B',
      () => paste(36, { html: 'a<br>x', plain: 'a\nx' }),
      '{Aa⏎x / Ba⏎xb}',
    ],
    [
      '"a", a new line, "x", as plain text, pasted in B',
      () => paste(36, { plain: 'a\nx' }),
      '{Aa⏎x / Ba⏎xb}',
    ],
  ];
  // Every case is reported, not only the first to fail.
  const each = expect.configure({ soft: true });
  for (const [what, act, made] of cases) {
    await fresh();
    expect(blocksOf(await documentOf(page)), what).toBe(`${BODY} | {Aa⏎x / Bb}`);
    await act();
    await each.poll(async () => blocksOf(await documentOf(page)), what).toBe(`${BODY} | ${made}`);
  }
});

// A writer on a gap: the other writer saw that writer's caret and name on a line of their own, and their page sat
// 32 to 50px lower until the writer left the gap (N1 of the review of #202). The caret and the name are drawn at
// the gap and take no room: nothing on the other writer's page moves (the owner's decision of 20 December 2026).
test('another writer on a gap: their caret and name are drawn at it, and nothing on the page moves', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await openNew(page);
  const { context, other } = await joined(browser, page, person);
  const words = (said: string) => ({ type: 'text', text: said });
  const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });
  const lines = ['Line 1', 'Line 2', 'Line 3'].map((line) => paragraph(words(line)));
  const cell = (said: string) => ({ type: 'tableCell', content: [paragraph(words(said))] });
  const table = {
    type: 'tableBlock',
    content: [
      { type: 'table', content: [{ type: 'tableRow', content: [cell('c1'), cell('c2')] }] },
      { type: 'tableCaption' },
    ],
  };
  const image = { type: 'image', attrs: { id: null, alt: 'A picture', caption: '' } };
  const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
  const notes = [
    paragraph(words('One '), { type: 'footnoteReference', attrs: { id: a } }, words(' two ')),
    paragraph(words('Line 1 '), { type: 'footnoteReference', attrs: { id: b } }),
    ...lines.slice(1),
    {
      type: 'footnotes',
      content: [
        { type: 'footnote', attrs: { id: a }, content: [words('Aa')] },
        { type: 'footnote', attrs: { id: b }, content: [words('Bb')] },
      ],
    },
  ];
  // Each place, its document, the text the gap is made from, and the keys.
  const places: [string, unknown[], 'before' | 'after', string, string[]][] = [
    ['before-table', [table, ...lines], 'before', 'c1', ['ArrowUp']],
    ['before-image', [image, ...lines], 'before', 'Line 1', ['ArrowUp', 'ArrowLeft']],
    ['above-entry', notes, 'before', 'Aa', ['ArrowUp']],
    ['below-entry', notes, 'after', 'Bb', ['ArrowRight']],
  ];
  /** Where each block of the other writer's text stands on the page, and how far the page is scrolled. */
  const layout = () =>
    other.evaluate(() => {
      const blocks = [
        ...document.querySelectorAll('[role="textbox"] p, [role="textbox"] li, [role="textbox"] table'),
      ];
      return {
        scrollY: window.scrollY,
        firstLine: blocks[0]!.getBoundingClientRect().top + window.scrollY,
        tops: blocks.map((each) => Math.round(each.getBoundingClientRect().top + window.scrollY)),
      };
    });
  const caret = other.locator('[role="textbox"] [data-name]');
  const measured: Record<string, unknown> = {};
  // From 1100px the entries stand beside their markers; below, the list is at the end of the text. In a window 500px
  // tall, scrolled to the end, the gap is above what the other writer sees: a browser that holds the page to what is
  // in sight moves it by scrolling, and one that does not moves what is in sight.
  const views = [
    { width: 1280, height: 2400, scrolled: false },
    { width: 1000, height: 2400, scrolled: false },
    { width: 1280, height: 500, scrolled: true },
  ];
  for (const [{ width, height, scrolled }, [name, content, side, from, keys]] of views.flatMap((each) =>
    places.map((one) => [each, one] as const),
  )) {
    const place = `${name}-${width}${scrolled ? '-scrolled' : ''}`;
    await page.setViewportSize({ width, height: 2400 });
    await other.setViewportSize({ width, height });
    await page.evaluate((body) => {
      const view = document.querySelector('[role="textbox"]') as unknown as {
        editor: { commands: { setContent(content: unknown): boolean } };
      };
      view.editor.commands.setContent({ type: 'doc', content: body });
    }, content);
    await expect.poll(() => documentOf(other)).toBe(await documentOf(page));
    await cursorAfter(page, 'Line 3');
    await expect(caret).toHaveCount(1);
    await expect.poll(() => caret.evaluate((element) => element.parentElement!.textContent)).toBe('Line 3');
    if (scrolled) await other.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await other.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const away = await layout();
    if (scrolled) expect(away.scrollY, place).toBeGreaterThan(0);
    // The caret in a line of text stands within the line and is as tall as its letters, as it was: it does not
    // fill the line.
    const inText = (await caret.boundingBox())!;
    const line = (await other.getByText('Line 3', { exact: true }).boundingBox())!;
    expect(inText.y, place).toBeGreaterThanOrEqual(line.y - 1);
    expect(inText.y + inText.height, place).toBeLessThanOrEqual(line.y + line.height + 1);
    expect(inText.height, place).toBeLessThan(line.height - 4);
    if (test.info().project.name === 'chromium' && name === places[0]![0] && !scrolled) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await other.emulateMedia({ colorScheme });
        await other.screenshot({
          path: test.info().outputPath(`in-text-${width}-${colorScheme}.png`),
          clip: { x: 0, y: Math.max(inText.y - 120, 0), width, height: 220 },
          caret: 'initial',
        });
      }
      await other.emulateMedia({ colorScheme: null });
    }
    await (side === 'before' ? cursorBefore : cursorAfter)(page, from);
    for (const key of keys) await caretKey(page, key);
    await expect.poll(() => selectionKind(page), place).toBe('gapcursor');
    // The other writer's page draws the caret at the gap: between two blocks, not in a line of text. A caret
    // caught while it is drawn again has no parent yet, and counts as not there.
    await expect
      .poll(() => caret.evaluate((element) => element.parentElement?.tagName ?? 'P'), place)
      .not.toMatch(/^(P|LI|TD|H[1-6]|FIGCAPTION|CAPTION)$/);
    await other.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const there = await layout();
    // Soft, so that the pictures of each place are taken where the page does move.
    expect.soft(there, place).toEqual(away);
    const box = (await caret.boundingBox())!;
    // The hairline drawn: the element's border on main, its ::before with the fix.
    const drawn = Math.max(
      box.height,
      await caret.evaluate((element) => parseFloat(getComputedStyle(element, '::before').height) || 0),
    );
    measured[place] = { away, there, caret: box, drawn, inText, line };
    expect(drawn, place).toBeGreaterThan(0);
    // Pictures for a reviewer, in light and dark, from Chromium: WebKit puts a style in the page to take one,
    // which its policy refuses.
    if (test.info().project.name !== 'chromium') continue;
    for (const colorScheme of ['light', 'dark'] as const) {
      await other.emulateMedia({ colorScheme });
      await other.screenshot({
        path: test.info().outputPath(`${place}-${colorScheme}.png`),
        clip: { x: 0, y: Math.max(box.y - 120, 0), width: 1280, height: 280 },
        // Hiding the text caret, as a picture does by default, also puts a style in the page.
        caret: 'initial',
      });
    }
    await other.emulateMedia({ colorScheme: null });
  }
  await test
    .info()
    .attach('measured', { body: JSON.stringify(measured, null, 2), contentType: 'application/json' });
  await context.close();
});

/** Two footnotes, "Alpha words" and "Beta words", with nothing else of the editor's in the way. */
const twoFootnotes = (page: Page) =>
  page.evaluate(() => {
    const words = (said: string) => ({ type: 'text', text: said });
    const marker = (id: string) => ({ type: 'footnoteReference', attrs: { id } });
    const [a, b] = ['a'.repeat(24), 'b'.repeat(24)];
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { commands: { setContent(content: unknown): boolean } };
    };
    view.editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [words('One '), marker(a), words(' two '), marker(b), words(' three')],
        },
        { type: 'paragraph', content: [words('Line 2')] },
        {
          type: 'footnotes',
          content: [
            { type: 'footnote', attrs: { id: a }, content: [words('Alpha words')] },
            { type: 'footnote', attrs: { id: b }, content: [words('Beta words')] },
          ],
        },
      ],
    });
  });

// The way-back notice after a jump to a footnote that another writer then deletes: it said "You are at footnote 2."
// of a footnote that was gone. It says what happened (the owner's text, answer v4fn-wayback-deleted-words of 20
// December 2026), written out whole here; the key and Go back stay.
test('the way-back notice says that the footnote gone to was deleted, once another writer deletes it', async ({
  page,
  browser,
}) => {
  test.slow();
  const GONE = 'The footnote you went to was deleted.';
  const person = await enter(page);
  await openNew(page);
  const { context, other } = await joined(browser, page, person);
  await twoFootnotes(page);
  await expect(entries(other)).toHaveText(['Alpha words', 'Beta words']);
  await marker(page, 2).click();
  await expect(notice(page).locator('p').first()).toHaveText(AT_FOOTNOTE(2));
  await other.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: {
        commands: { deleteRange(range: { from: number; to: number }): boolean };
        state: {
          doc: {
            descendants(
              visit: (node: { type: { name: string }; attrs: { id?: string } }, pos: number) => void,
            ): void;
          };
        };
      };
    };
    let at = -1;
    view.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnoteReference' && node.attrs.id === 'b'.repeat(24)) at = pos;
    });
    view.editor.commands.deleteRange({ from: at, to: at + 1 });
  });
  await expect(entries(page)).toHaveText(['Alpha words']);
  await expect(notice(page).locator('p').first()).toHaveText(GONE, AT_ONCE);
  await expect(notice(page).locator('p').nth(1)).toHaveText(KEY);
  await expect(heard(page)).toHaveText(`${GONE} ${KEY}`);
  await expect(goBack(page)).toBeVisible();
  await context.close();
});

// A second Cmd-click (Ctrl-click elsewhere) in an entry selected the whole list of footnotes as a node, as ProseMirror
// selects the parent of a selected node, and a letter, Backspace or Delete then took every footnote's words. The list
// is never selected now: the entry stays selected, a letter changes nothing, and Delete removes that entry alone.
test('a second Cmd-click in a footnote does not select every footnote, and Delete takes the words of no other', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await openNew(page);
  const selected = () =>
    page.evaluate(() => {
      const { editor } = document.querySelector('[role="textbox"]') as unknown as {
        editor: { state: { selection: { node?: { type: { name: string } } } } };
      };
      return editor.state.selection.node?.type.name ?? 'text';
    });
  for (const [key, left] of [
    ['x', ['Alpha words', 'Beta words']],
    ['Delete', ['Alpha words', '']],
  ] as const) {
    await twoFootnotes(page);
    await expect(entries(page)).toHaveText(['Alpha words', 'Beta words']);
    await entries(page)
      .nth(1)
      .click({ modifiers: ['ControlOrMeta'] });
    await entries(page)
      .nth(1)
      .click({ modifiers: ['ControlOrMeta'] });
    expect(await selected(), key).toBe('footnote');
    await page.keyboard.press(key);
    await expect(entries(page), key).toHaveText([...left]);
  }
});
