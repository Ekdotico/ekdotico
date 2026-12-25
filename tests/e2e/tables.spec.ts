// The table's toolbar and its settings (FR-ED-09; register D647; slice A4 of the /4 adoption, row v4-table-lines):
// each control by the pointer and by the keyboard, the drag of a row's and a column's edge, two writers in one table,
// a table that is only read, and the row at 320 CSS pixels with text at 200%. Against the real collaboration server,
// which this file starts and stops, so it waits for the last of the files that start one (playwright.config.ts).
import type { Browser } from '@playwright/test';
import { expect, test, type Locator, type Page } from './fixtures.ts';
import { newPerson, signIn, signUp, type Person } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { accept, invite, shareNew } from './sharing.ts';

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => startCollab());
test.afterAll(stopCollab);

// The words of the toolbar, written out here and not taken from the code under test.
const BUTTONS = [
  'Add row above',
  'Add row below',
  'Add column left',
  'Add column right',
  'Delete row',
  'Delete column',
  'Merge cells',
  'Split cell',
  'Header row',
  'All borders',
  'Outside borders',
  'No borders',
  'Table’s own borders',
  'Size',
];

const text = (page: Page) => page.getByRole('textbox', { name: 'Document text' });
const status = (page: Page, words: string | RegExp) => page.getByRole('button', { name: words });
const toolbar = (page: Page) => page.getByRole('toolbar', { name: /^Table/ });
const tool = (page: Page, name: string) => toolbar(page).getByRole('button', { name, exact: true });
const cell = (page: Page, words: string) => text(page).locator('td, th', { hasText: words });
const formatting = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' });
const sizeDialog = (page: Page) => page.getByRole('dialog', { name: 'Row height and column width' });

async function enter(page: Page, person: Person = newPerson()) {
  await signUp(page, person);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  return person;
}

/** A new document that holds one table of three rows and three columns, its cells named a1 to c3. */
async function withTable(page: Page) {
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await expect(status(page, 'In sync')).toBeVisible();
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

/**
 * The editor holds the cursor in the block, where the browser draws it (as editor.spec.ts waits for it, and as
 * there, a node that was drawn again before it could be looked at is found again).
 */
async function held(block: Locator) {
  for (;;) {
    const answer = await block.evaluate((element) => {
      if (!element.isConnected) return null;
      const { editor } = element.closest('.ekd-editor') as unknown as {
        editor: {
          state: { selection: { head: number } };
          view: { domAtPos(pos: number): { node: Node } };
        };
      };
      return element.contains(editor.view.domAtPos(editor.state.selection.head).node);
    });
    if (answer !== null) return answer;
  }
}
/** Moves along the toolbar by Right until the control has the focus (the row wraps at its end). */
async function along(page: Page, control: Locator) {
  await expect(async () => {
    if (!(await control.evaluate((element) => element === document.activeElement)))
      await page.keyboard.press('ArrowRight');
    await expect(control).toBeFocused({ timeout: 100 });
  }).toPass({ intervals: [20, 50] });
}
/** Some words of a line chosen by a press and a drag over them: a double press does not choose a word in WebKit here. */
async function pressOver(page: Page, line: Locator) {
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(60, box.width - 2), box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
}

/**
 * The pointer brought to the right edge of a column's cell as a person brings it, and held there until the cursor a
 * person sees there is the column's: from the middle of the cell first, where it must not be, since the end of a drag
 * leaves the library's mark (and its three handles, and the cursor) on the border it was on. Waiting for the handles
 * alone could be satisfied by that mark (CI run 50619108460).
 */
async function toEdge(page: Page, block: Locator) {
  const box = (await block.boundingBox())!;
  const y = box.y + box.height / 2;
  const cursorAt = (x: number) =>
    page.evaluate(
      ([x, y]) => {
        const under = document.elementFromPoint(x, y);
        return under && getComputedStyle(under).cursor;
      },
      [x, y] as const,
    );
  await page.mouse.move(box.x + box.width / 2, y);
  await expect.poll(() => cursorAt(box.x + box.width / 2)).not.toBe('col-resize');
  await page.mouse.move(box.x + box.width - 2, y);
  await expect.poll(() => cursorAt(box.x + box.width - 2)).toBe('col-resize');
  return box;
}

async function place(block: Locator) {
  await block.click();
  await expect.poll(() => held(block)).toBe(true);
}

/** The settings of the first table as the editor holds them: its lines, each row's height, each cell's. */
function settings(page: Page) {
  return text(page).evaluate((element) => {
    const { editor } = element as unknown as { editor: { getJSON(): JsonNode } };
    type JsonNode = { type: string; attrs?: Record<string, unknown>; content?: JsonNode[] };
    const block = editor.getJSON().content!.find((node) => node.type === 'tableBlock')!;
    const table = block.content![0]!;
    const words = (node: JsonNode): string =>
      (node as { text?: string }).text ?? (node.content ?? []).map(words).join('');
    return {
      frame: block.attrs!.frame,
      lineStyle: block.attrs!.lineStyle,
      heights: table.content!.map((row) => row.attrs!.height),
      cells: Object.fromEntries(
        table.content!.flatMap((row) =>
          row.content!.map((each) => [
            words(each),
            { borders: each.attrs!.borders, colwidth: each.attrs!.colwidth },
          ]),
        ),
      ),
    };
  });
}

/** The first table as it is drawn: the width of each cell of its first row, and the inline styles of it and its columns. */
function drawnTable(page: Page) {
  return text(page)
    .locator('table')
    .first()
    .evaluate((table) => ({
      cells: [...table.querySelectorAll(':scope > tbody > tr:first-child > *')].map((each) =>
        Math.round(each.getBoundingClientRect().width),
      ),
      style: table.getAttribute('style'),
      columns: [...table.querySelectorAll(':scope > colgroup > col')].map((each) =>
        each.getAttribute('style'),
      ),
    }));
}

/** The editor of a page, for what a test does at once and a person does in several presses. */
type EditorOf = {
  view: {
    state: {
      doc: {
        descendants(
          each: (node: { type: { name: string }; isText: boolean; text?: string }, pos: number) => boolean,
        ): void;
        resolve(pos: number): { before(depth: number): number; after(depth: number): number };
      };
      tr: { delete(from: number, to: number): unknown };
    };
    dispatch(tr: unknown): void;
  };
  setEditable(editable: boolean): void;
  commands: { setTableLines(change: { lineStyle: string }): boolean };
  chain(): { setTextSelection(pos: number): { deleteColumn(): { run(): boolean } } };
};

/** The column of the cell that holds `words` taken out, as the toolbar's Delete column does it. */
function deleteColumnOf(page: Page, words: string) {
  return text(page).evaluate((element, words) => {
    const editor = (element as unknown as { editor: EditorOf }).editor;
    let at = -1;
    editor.view.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text === words) at = pos;
      return at < 0;
    });
    editor.chain().setTextSelection(at).deleteColumn().run();
  }, words);
}

/** The table taken out of the document in one change, wherever the cursor is. */
function deleteTable(page: Page) {
  return text(page).evaluate((element) => {
    const { view } = (element as unknown as { editor: EditorOf }).editor;
    let at = -1;
    view.state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'table') at = pos;
      return at < 0;
    });
    const inside = view.state.doc.resolve(at + 1);
    view.dispatch(view.state.tr.delete(inside.before(1), inside.after(1)));
  });
}

/** A second browser of the same person, on the same document. */
async function secondBrowser(browser: Browser, page: Page, person: Person) {
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto('/sign-in');
  await signIn(other, person);
  await expect(other.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await other.goto(page.url());
  await expect(status(other, 'In sync')).toBeVisible();
  return { context, other };
}

test('the toolbar stands over the table that holds the cursor, and each of its controls acts on that table', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  const figure = doc.locator('figure').first();

  // Shown for a cursor in a cell, named by the table, with every control /4 has, in its order.
  await place(cell(page, 'b2'));
  await expect(toolbar(page)).toBeVisible();
  await expect(toolbar(page)).toHaveAccessibleName('Table');
  for (const name of BUTTONS) await expect(tool(page, name)).toBeVisible();
  await expect(toolbar(page).getByRole('combobox', { name: 'Top and bottom rules' })).toBeVisible();
  await expect(toolbar(page).getByRole('combobox', { name: 'Line style' })).toBeVisible();
  // In the row of the block's own controls, after the menu, which a press still reaches: over no text, neither the
  // line above nor the table (reviewer A of slice A4, A4; it stood over the line above).
  const menu = figure.locator(':scope > [data-block-controls]').getByRole('button', { name: 'Table' });
  await toolbar(page).evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const [row, controls, above, grid] = await Promise.all([
    toolbar(page).boundingBox(),
    menu.boundingBox(),
    doc.getByText('Before the table.').boundingBox(),
    figure.locator('table').boundingBox(),
  ]);
  expect(row!.x).toBeGreaterThanOrEqual(controls!.x + controls!.width);
  expect(row!.y).toBeGreaterThanOrEqual(above!.y + above!.height);
  expect(row!.y + row!.height).toBeLessThanOrEqual(grid!.y);
  await menu.click({ timeout: 5000 });
  await expect(page.getByRole('menuitem', { name: 'Add row above' })).toBeVisible();
  await page.keyboard.press('Escape');
  await place(cell(page, 'b2'));
  // The line above the table made a heading by another hand (another writer's change): the table moves down the text
  // though no position in the document changes, and the toolbar with it. It is placed again when the text changes
  // size, not read at every key. Measured from the top of the text, since the browser keeps what has the cursor
  // still on the screen.
  const inText = async (locator: Locator) => (await locator.boundingBox())!.y - (await doc.boundingBox())!.y;
  // After the toolbar's entry, which rises 4px (Domico's `ekd-toolbar-in`), so that it is measured where it rests.
  await toolbar(page).evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const [menuAt, rowAt] = [await inText(menu), await inText(toolbar(page))];
  await doc.evaluate((element) => {
    type View = {
      state: {
        tr: { setNodeMarkup(pos: number, type: unknown, attrs: object): unknown };
        schema: { nodes: { heading: unknown } };
      };
      dispatch(tr: unknown): void;
    };
    const { view } = (element as unknown as { editor: { view: View } }).editor;
    // The cursor stays where it was, in the table.
    view.dispatch(view.state.tr.setNodeMarkup(0, view.state.schema.nodes.heading, { level: 1 }));
  });
  await expect.poll(() => inText(menu)).toBeGreaterThan(menuAt + 10);
  // The toolbar has moved as far as the menu under it, both read afresh at each look.
  await expect
    .poll(async () => Math.abs((await inText(toolbar(page))) - rowAt - ((await inText(menu)) - menuAt)))
    .toBeLessThan(1);
  // The states the design package keys on: the current table, and an empty caption it shows only there.
  await expect(doc.locator('[data-table-current]')).toHaveCount(1);
  await expect(doc.locator('figcaption[data-caption-empty]')).toHaveCount(1);
  // A choice of one cell, no more: merge and split are off. They are the package's "unavailable": they stay in the
  // row for the arrow keys (`aria-disabled`, not `disabled`) and press nothing.
  for (const name of ['Merge cells', 'Split cell']) {
    await expect(tool(page, name)).toHaveAttribute('aria-disabled', 'true');
    await expect(tool(page, name)).not.toHaveAttribute('disabled', '');
  }
  const rowsBefore = await doc.locator('tr').count();
  await tool(page, 'Merge cells').click({ force: true });
  await expect(doc.locator('tr')).toHaveCount(rowsBefore);

  // Rows and columns.
  await tool(page, 'Add row above').click();
  await expect(doc.locator('tr')).toHaveCount(4);
  await expect(doc).toBeFocused();
  await tool(page, 'Add row below').click();
  await expect(doc.locator('tr')).toHaveCount(5);
  await tool(page, 'Add column left').click();
  await expect(doc.locator('tr').first().locator('td')).toHaveCount(4);
  await tool(page, 'Add column right').click();
  await expect(doc.locator('tr').first().locator('td')).toHaveCount(5);
  // The new row above b2 and the new column left of it are the ones deleted: the cursor's own.
  await place(doc.locator('tr').nth(1).locator('td').first());
  await tool(page, 'Delete row').click();
  await expect(doc.locator('tr')).toHaveCount(4);
  await place(doc.locator('tr').first().locator('td').nth(1));
  await tool(page, 'Delete column').click();
  await expect(doc.locator('tr').first().locator('td')).toHaveCount(4);
  await expect(doc.locator('tr').nth(1).locator('td')).toHaveText(['a2', 'b2', '', 'c2']);
  // The header row: a button that is pressed while the table has one.
  await place(cell(page, 'a2'));
  await expect(tool(page, 'Header row')).toHaveAttribute('aria-pressed', 'false');
  await tool(page, 'Header row').click();
  await expect(doc.locator('tr').first().locator('th')).toHaveCount(4);
  await expect(tool(page, 'Header row')).toHaveAttribute('aria-pressed', 'true');
  await tool(page, 'Header row').click();
  await expect(doc.locator('th')).toHaveCount(0);
  await expect(tool(page, 'Header row')).toHaveAttribute('aria-pressed', 'false');

  // A choice of cells: the formatting toolbar gives way, merge and split, and the outline of the choice.
  await cell(page, 'a1').click();
  await cell(page, 'b1').click({ modifiers: ['Shift'] });
  await expect(doc.locator('td.selectedCell')).toHaveCount(2);
  await expect(toolbar(page)).toBeVisible();
  await expect(formatting(page)).toHaveCount(0);
  await tool(page, 'Outside borders').click();
  expect((await settings(page)).cells).toMatchObject({
    a1: { borders: 'tbl' },
    b1: { borders: 'trb' },
  });
  await expect(doc.locator('td[data-borders="tbl"]')).toHaveCount(1);
  await tool(page, 'Merge cells').click();
  await expect(doc.locator('td[colspan="2"]')).toHaveCount(1);
  await place(doc.locator('td[colspan="2"]'));
  await tool(page, 'Split cell').click();
  await expect(doc.locator('td[colspan]')).toHaveCount(0);
  await place(cell(page, 'a2'));
  await tool(page, 'All borders').click();
  await expect(cell(page, 'a2')).toHaveAttribute('data-borders', 'trbl');
  await tool(page, 'No borders').click();
  await expect(cell(page, 'a2')).toHaveAttribute('data-borders', '');
  await tool(page, 'Table’s own borders').click();
  await expect(cell(page, 'a2')).not.toHaveAttribute('data-borders');

  // Text chosen in a cell: the formatting toolbar's, and this one goes.
  // A press in the cell's empty space puts the cursor after its text; two keys choose the text.
  await place(cell(page, 'a2'));
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(formatting(page)).toBeVisible();
  await expect(toolbar(page)).toHaveCount(0);
  await place(cell(page, 'a2'));

  // The frame and the line style, from their lists, on the table itself.
  await toolbar(page).getByRole('combobox', { name: 'Top and bottom rules' }).click();
  await page.getByRole('option', { name: 'Top' }).click();
  await expect(doc.locator('.ekd-table')).toHaveAttribute('data-frame', 'top');
  await toolbar(page).getByRole('combobox', { name: 'Line style' }).click();
  await page.getByRole('option', { name: 'Dashed' }).click();
  await expect(doc.locator('.ekd-table')).toHaveAttribute('data-line-style', 'dashed');
  await toolbar(page).getByRole('combobox', { name: 'Top and bottom rules' }).click();
  await page.getByRole('option', { name: 'Both' }).click();
  await expect(doc.locator('.ekd-table')).not.toHaveAttribute('data-frame');
  expect(await settings(page)).toMatchObject({ frame: null, lineStyle: 'dashed' });

  // The size, by a field (WCAG 2.5.7): the row and the column of the cursor; a value outside the rule changes nothing.
  await tool(page, 'Size').click();
  await expect(sizeDialog(page)).toBeVisible();
  await sizeDialog(page).getByLabel('Row height').fill('5');
  await sizeDialog(page).getByLabel('Column width').fill('120');
  await sizeDialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(sizeDialog(page).getByLabel('Row height')).toHaveAccessibleDescription(
    /Enter a whole number from 20 to 2000, or leave the field empty\./,
  );
  await expect(
    sizeDialog(page).getByText(
      'The size was not set. Each value must be a whole number in its range, or empty.',
    ),
  ).toBeVisible();
  expect((await settings(page)).cells.a2!.colwidth).toBeNull();
  await sizeDialog(page).getByLabel('Row height').fill('64');
  await sizeDialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(sizeDialog(page)).toHaveCount(0);
  await expect(doc).toBeFocused();
  const sized = await settings(page);
  expect(sized.heights[1]).toBe(64);
  expect(sized.cells.a2!.colwidth).toEqual([120]);
  expect(sized.cells.a3!.colwidth).toEqual([120]);
  await expect(doc.locator('tr').nth(1)).toHaveAttribute('data-height', '64');
  // Opened again it holds what is set, and emptied it gives the row back its own height.
  await tool(page, 'Size').click();
  await expect(sizeDialog(page).getByLabel('Row height')).toHaveValue('64');
  await sizeDialog(page).getByLabel('Row height').fill('');
  await sizeDialog(page).getByRole('button', { name: 'Save' }).click();
  expect((await settings(page)).heights[1]).toBeNull();

  // The caption counts as in its table: the toolbar stays, named by it, and the empty-caption state goes.
  await place(doc.locator('figcaption'));
  await page.keyboard.type('Results');
  await expect(toolbar(page)).toHaveAccessibleName('Table: Results');
  await expect(doc.locator('[data-table-current]')).toHaveCount(1);
  await expect(doc.locator('figcaption[data-caption-empty]')).toHaveCount(0);
  // Out of the table: no toolbar, no current table.
  // Not by a press: the toolbar stands over the line above the table, as /4's does. (Not by Control+Home either,
  // which a Mac's Chromium does not move by: the editor's own command, to the start of the document.)
  await doc.evaluate((element) =>
    (element as unknown as { editor: { commands: { focus(at: string): void } } }).editor.commands.focus(
      'start',
    ),
  );
  await expect.poll(() => held(doc.getByText('Before the table.'))).toBe(true);
  await expect(toolbar(page)).toHaveCount(0);
  await expect(doc.locator('[data-table-current]')).toHaveCount(0);
});

test('Alt+F10 after a press shows the focus ring at once, at the formatting toolbar and at the table’s', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  // From a page just loaded, where a press is all the person has done: the browser does not count Alt+F10 as the
  // keyboard's, and drew no ring until the first arrow (reviewer A of slice A4, A1; on main too).
  const fresh = async () => {
    await page.reload();
    await expect(status(page, 'In sync')).toBeVisible();
  };
  const ringed = async (control: Locator) => {
    await expect(control).toBeFocused();
    await expect(control).toHaveCSS('outline-style', 'solid');
    expect(await control.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  };
  await fresh();
  await pressOver(page, doc.getByText('Before the table.'));
  await expect(formatting(page)).toBeVisible();
  await page.keyboard.press('Alt+F10');
  await ringed(formatting(page).getByRole('button', { name: 'Bold' }));
  await fresh();
  await place(cell(page, 'b2'));
  await expect(toolbar(page)).toBeVisible();
  await page.keyboard.press('Alt+F10');
  await ringed(tool(page, 'Add row above'));
});

test('printed with the cursor in a table, the page draws none of the controls over the text', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  await place(cell(page, 'b2'));
  await expect(toolbar(page)).toBeVisible();
  // The toolbar, the table's own row of controls (its menu), and the selection's toolbar (shown over a word):
  // whether each is drawn, a parent with no display counted.
  const drawn = () =>
    page.evaluate(() =>
      [
        '[role="toolbar"][aria-label^="Table"]',
        '.ekd-table > [data-block-controls]',
        '[role="toolbar"][aria-label="Formatting"]',
      ].map((selector) => document.querySelector(selector)?.checkVisibility() ?? 'absent'),
    );
  expect((await drawn()).slice(0, 2)).toEqual([true, true]);
  await page.emulateMedia({ media: 'print' });
  expect((await drawn()).slice(0, 2)).toEqual([false, false]);
  await page.emulateMedia({ media: 'screen' });
  await text(page).evaluate((element) =>
    (element as unknown as { editor: { commands: { focus(at: string): void } } }).editor.commands.focus(
      'start',
    ),
  );
  await expect(toolbar(page)).toHaveCount(0);
  await pressOver(page, text(page).getByText('Before the table.'));
  await expect(formatting(page)).toBeVisible();
  expect((await drawn())[2]).toBe(true);
  await page.emulateMedia({ media: 'print' });
  expect((await drawn())[2]).toBe(false);
  await page.emulateMedia({ media: 'screen' });
});

test('by the keyboard alone: Alt+F10 to the toolbar, the arrows along it, its lists and its field, Escape back', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  await place(cell(page, 'b2'));

  // Alt+F10 reaches the toolbar's first control; Escape returns to the text, where the cursor was.
  await page.keyboard.press('Alt+F10');
  await expect(tool(page, 'Add row above')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(doc).toBeFocused();
  await expect.poll(() => held(cell(page, 'b2'))).toBe(true);

  // The arrows move along it, skipping what is off; Enter acts, and the focus goes back to the text.
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'Add row below')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(doc.locator('tr')).toHaveCount(4);
  await expect(doc).toBeFocused();

  // The toolbar comes back at the control last used. Alt+F10 once more from it: the table's own menu.
  await page.keyboard.press('Alt+F10');
  await expect(tool(page, 'Add row below')).toBeFocused();
  await page.keyboard.press('Alt+F10');
  await expect(doc.locator('[data-block-controls]').getByRole('button', { name: 'Table' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(doc).toBeFocused();

  // A list by its keys: Down opens it, Down moves, Enter chooses.
  await page.keyboard.press('Alt+F10');
  const frame = toolbar(page).getByRole('combobox', { name: 'Top and bottom rules' });
  await along(page, frame);
  await page.keyboard.press('ArrowDown');
  await expect(frame).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(doc.locator('.ekd-table')).toHaveAttribute('data-frame', 'top');

  // The field: the arrows reach Size (Home and End are a list's own while it has the focus), Enter opens it, the
  // keys fill it, Enter saves it.
  await page.keyboard.press('Escape');
  await expect(doc).toBeFocused();
  await page.keyboard.press('Alt+F10');
  await along(page, tool(page, 'Size'));
  await page.keyboard.press('Enter');
  await expect(sizeDialog(page).getByLabel('Row height')).toBeFocused();
  await page.keyboard.type('40');
  await page.keyboard.press('Tab');
  await expect(sizeDialog(page).getByLabel('Column width')).toBeFocused();
  await page.keyboard.type('150');
  await page.keyboard.press('Enter');
  await expect(sizeDialog(page)).toHaveCount(0);
  await expect(doc).toBeFocused();
  const sized = await settings(page);
  expect(sized.cells.b2).toEqual({ borders: null, colwidth: [150] });
  expect(sized.heights).toEqual([null, 40, null, null]);
  // Escape in the dialog closes it and changes nothing.
  await page.keyboard.press('Alt+F10');
  await along(page, tool(page, 'Size'));
  await page.keyboard.press('Enter');
  await page.keyboard.type('9');
  await page.keyboard.press('Escape');
  await expect(sizeDialog(page)).toHaveCount(0);
  expect((await settings(page)).heights).toEqual([null, 40, null, null]);
});

test('the edge of a row and of a column can be dragged, and say so beside the pointer', async ({ page }) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  await place(cell(page, 'a1'));

  // A row: near its lower edge the row is marked and the hint says what a drag does; while dragging it gives the
  // size, and the row is written once, at the end.
  const first = (await cell(page, 'a1').boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + first.height - 2);
  await expect(doc.locator('tr[data-row-resize]')).toHaveCount(1);
  await expect(page.getByText('Drag to resize row', { exact: true })).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height + 40, { steps: 5 });
  await expect(doc).toHaveAttribute('data-row-resizing');
  await expect(page.getByText(/^\d+ px$/)).toBeVisible();
  await page.mouse.up();
  await expect(doc).not.toHaveAttribute('data-row-resizing');
  const height = (await settings(page)).heights[0] as number;
  expect(height).toBeGreaterThanOrEqual(Math.round(first.height) + 35);
  expect(height).toBeLessThanOrEqual(Math.round(first.height) + 45);

  // A column: by the library's handle at its right edge.
  const column = await toEdge(page, cell(page, 'a2'));
  await expect(text(page).locator('.column-resize-handle')).toHaveCount(3); // one on each cell of the column
  await page.mouse.down();
  await page.mouse.move(column.x + column.width + 60, column.y + column.height / 2, { steps: 5 });
  await page.mouse.up();
  const width = (await settings(page)).cells.a2!.colwidth as number[];
  expect(width[0]).toBeGreaterThanOrEqual(Math.round(column.width) + 50);
});

test('a drag of a row’s or a column’s edge outlasts a change from the other writer, and the next drag works', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await withTable(page);
  const { context, other } = await secondBrowser(browser, page, person);
  const thrown: string[] = [];
  page.on('pageerror', (error) => thrown.push(error.message));
  try {
    const doc = text(page);
    await place(cell(page, 'a1'));
    await place(other.getByText('Before the table.'));
    await other.keyboard.press('End');
    // Each change of the other writer arrives as one replace of the whole document (the binding's way): a letter, an
    // undo of it, and a setting of the table (reviewer B of slice A4: a row's drag under each).
    let letters = 0;
    const arrives = async () => {
      letters += 1;
      await other.keyboard.type('x');
      await expect(page.getByText(`Before the table.${'x'.repeat(letters)}`, { exact: true })).toBeVisible();
    };
    const undone = async () => {
      await other.keyboard.press('ControlOrMeta+z');
      letters -= 1;
      await expect(page.getByText(`Before the table.${'x'.repeat(letters)}`, { exact: true })).toBeVisible();
    };
    const styles = ['dashed', 'dotted', 'double'];
    const set = async () => {
      const lineStyle = styles.shift()!;
      await place(cell(other, 'c3'));
      await text(other).evaluate(
        (element, lineStyle) =>
          (element as unknown as { editor: EditorOf }).editor.commands.setTableLines({ lineStyle }),
        lineStyle,
      );
      await expect.poll(async () => (await settings(page)).lineStyle).toBe(lineStyle);
      await place(other.getByText(/^Before the table\./));
      await other.keyboard.press('End');
    };
    const changes: [string, () => Promise<void>][] = [
      ['a letter', arrives],
      ['an undo', undone],
      ['a setting', set],
    ];

    // A row, dragged down by 40 while each change arrives: its height is written, on that row.
    for (const [change, arrive] of changes) {
      const row = (await cell(page, 'a1').boundingBox())!;
      await page.mouse.move(row.x + row.width / 2, row.y + row.height - 2);
      await expect(doc.locator('tr[data-row-resize]'), change).toHaveCount(1);
      await page.mouse.down();
      await page.mouse.move(row.x + row.width / 2, row.y + row.height + 20, { steps: 3 });
      await arrive();
      await page.mouse.move(row.x + row.width / 2, row.y + row.height + 40, { steps: 3 });
      await page.mouse.up();
      await expect(doc, change).not.toHaveAttribute('data-row-resizing');
      await expect
        .poll(async () => (await settings(page)).heights[0], { message: change })
        .toBeGreaterThanOrEqual(Math.round(row.height) + 35);
    }

    // A column, dragged wider by 60 while each change arrives: its width is written, and nothing is thrown. Each
    // round after the first shows the one before left no drag behind.
    for (const [change, arrive] of changes) {
      // Pressed on its first cell, which the rows' drags above have made tall enough to put the others out of view.
      const column = await toEdge(page, cell(page, 'a1'));
      await page.mouse.down();
      await page.mouse.move(column.x + column.width + 30, column.y + column.height / 2, { steps: 3 });
      await arrive();
      // The pointer still: the drag stays drawn after the change, which draws the table again from the document.
      expect((await cell(page, 'a1').boundingBox())!.width, change).toBeGreaterThan(column.width + 20);
      await page.mouse.move(column.x + column.width + 60, column.y + column.height / 2, { steps: 3 });
      await page.mouse.up();
      // 62 pixels from where the press was, 2 inside the edge.
      await expect
        .poll(async () => ((await settings(page)).cells.a2!.colwidth as number[] | null)?.[0] ?? 0, {
          message: change,
        })
        .toBeGreaterThanOrEqual(Math.round(column.width) + 57);
      expect(((await settings(page)).cells.a2!.colwidth as number[])[0], change).toBeLessThanOrEqual(
        Math.round(column.width) + 67,
      );
    }
    for (const each of [page, other]) {
      await expect
        .poll(async () => (await settings(each)).cells.a3!.colwidth)
        .toEqual((await settings(page)).cells.a2!.colwidth);
    }
    expect(thrown).toEqual([]);
  } finally {
    await context.close();
  }
});

test('a drag ends with nothing written by Escape, a lost button, the window’s blur or a cancelled pointer', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  await place(cell(page, 'a1'));
  const nothing = { heights: [null, null, null], a2: null };
  const written = async () => {
    const now = await settings(page);
    return { heights: now.heights, a2: now.cells.a2!.colwidth };
  };
  // Each way of giving a drag up, after a row's edge has been taken 40 pixels down.
  const endings: [string, () => Promise<unknown>][] = [
    ['Escape', () => page.keyboard.press('Escape')],
    [
      'a lost button',
      () => page.evaluate(() => window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }))),
    ],
    ['the window’s blur', () => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
    [
      'a cancelled pointer',
      () => page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel'))),
    ],
  ];
  for (const [ending, give] of endings) {
    const row = (await cell(page, 'a1').boundingBox())!;
    await page.mouse.move(row.x + row.width / 2, row.y + row.height - 2);
    await expect(doc.locator('tr[data-row-resize]')).toHaveCount(1);
    await page.mouse.down();
    await page.mouse.move(row.x + row.width / 2, row.y + row.height + 40, { steps: 3 });
    await expect(doc, ending).toHaveAttribute('data-row-resizing');
    await give();
    await expect(doc, ending).not.toHaveAttribute('data-row-resizing');
    await expect(page.getByText(/^\d+ px$/), ending).toHaveCount(0);
    await page.mouse.up();
    expect(await written(), ending).toEqual(nothing);
  }
  // A column's, given up by Escape: nothing written, and the column drawn as it was.
  const column = await toEdge(page, cell(page, 'a2'));
  await page.mouse.down();
  await page.mouse.move(column.x + column.width + 60, column.y + column.height / 2, { steps: 3 });
  await expect
    .poll(async () => (await cell(page, 'a2').boundingBox())!.width)
    .toBeGreaterThan(column.width + 30);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await written()).toEqual(nothing);
  await expect.poll(async () => (await cell(page, 'a2').boundingBox())!.width).toBeCloseTo(column.width, 0);
  // The editor gone in the middle of a drag (its page left): the window's listeners go with it, and nothing throws.
  const thrown: string[] = [];
  page.on('pageerror', (error) => thrown.push(error.message));
  const row = (await cell(page, 'a1').boundingBox())!;
  await page.mouse.move(row.x + row.width / 2, row.y + row.height - 2);
  await page.mouse.down();
  await page.mouse.move(row.x + row.width / 2, row.y + row.height + 40, { steps: 3 });
  await doc.evaluate((element) => (element as unknown as { editor: { destroy(): void } }).editor.destroy());
  await page.mouse.move(row.x + row.width / 2, row.y + row.height + 60, { steps: 3 });
  await page.mouse.up();
  expect(thrown).toEqual([]);
});

/** A column's edge, dragged wider by 60 and let go: its width written. */
async function widen(page: Page, name: string) {
  const column = await toEdge(page, cell(page, name));
  await page.mouse.down();
  await page.mouse.move(column.x + column.width + 60, column.y + column.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await settings(page)).cells[name]!.colwidth).not.toBeNull();
}

/** A press on a column's edge that is held and moved by 80: what is done after it decides how it ends. */
async function holdEdge(page: Page, name: string, button: 'left' | 'middle' | 'right' = 'left') {
  const column = await toEdge(page, cell(page, name));
  await page.mouse.down({ button });
  await page.mouse.move(column.x + column.width + 80, column.y + column.height / 2, { steps: 4 });
  return column;
}

test('a middle or a right press on a column’s edge writes nothing at all, and off an edge each does what the platform does', async ({
  page,
}) => {
  await enter(page);
  await withTable(page);
  const doc = text(page);
  // Words chosen on purpose: on Linux they are the primary selection, which a middle press pastes when it is let go
  // (CI pasted "Before " into a1 here). Then the cursor in a1, where that paste goes.
  await pressOver(page, doc.getByText('Before the table.'));
  const chosen = await page.evaluate(() => window.getSelection()!.toString());
  expect(chosen.length).toBeGreaterThan(0);
  await place(cell(page, 'a1'));
  // A width set, as reviewer B of slice A4 set one (M-1): the library's drag, started by such a press, wiped it.
  await widen(page, 'a2');
  const written = () =>
    doc.evaluate((element) =>
      JSON.stringify((element as unknown as { editor: { getJSON(): unknown } }).editor.getJSON()),
    );
  const before = { written: await written(), drawn: await drawnTable(page) };
  await page.evaluate((chosen) => {
    const seen = { menus: [] as boolean[] };
    (window as unknown as { seen: typeof seen }).seen = seen;
    window.addEventListener('contextmenu', (event) => seen.menus.push(event.defaultPrevented));
    // Linux's paste at a middle button's release, made on every platform as Chromium makes it there: a `paste` event
    // to the element that holds the cursor, after the release (where Linux also pastes, the paste is made twice). A
    // Mac has no primary selection; made here, the paste lets the case fail without the refusal on a Mac as well.
    window.addEventListener('mouseup', (event) => {
      if (event.button !== 1) return;
      const data = new DataTransfer();
      data.setData('text/plain', chosen);
      const at = window.getSelection()!.anchorNode;
      (at instanceof Element ? at : at!.parentElement)!.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
  }, chosen);
  const menus = () => page.evaluate(() => (window as unknown as { seen: { menus: boolean[] } }).seen.menus);
  for (const button of ['middle', 'right'] as const) {
    await holdEdge(page, 'a2', button);
    await page.mouse.up({ button });
    // The document as it was, word for word and setting for setting, and drawn as it was.
    await expect.poll(async () => drawnTable(page), { message: button }).toEqual(before.drawn);
    expect(await written(), button).toBe(before.written);
    await page.keyboard.press('Escape');
  }
  // A middle press on a row's edge, let go where it was pressed: nothing written either.
  const row = (await cell(page, 'a1').boundingBox())!;
  await page.mouse.move(row.x + row.width / 2, row.y + row.height - 2);
  await expect(doc.locator('tr[data-row-resize]')).toHaveCount(1);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(async () => drawnTable(page), { message: 'a row' }).toEqual(before.drawn);
  expect(await written(), 'a row').toBe(before.written);
  // Off an edge, in the middle of a cell, a right press opens the browser's menu as anywhere else.
  const seen = (await menus()).length;
  const inside = (await cell(page, 'b2').boundingBox())!;
  await page.mouse.click(inside.x + inside.width / 2, inside.y + inside.height / 2, { button: 'right' });
  await expect.poll(async () => (await menus()).slice(seen)).toEqual([false]);
  await page.keyboard.press('Escape');
  // And a middle press there pastes, as the platform has it: only the press on an edge refuses it.
  await place(cell(page, 'b2'));
  await page.mouse.click(inside.x + inside.width / 2, inside.y + inside.height / 2, { button: 'middle' });
  await expect(cell(page, 'b2')).toContainText(chosen);
  // And the main button still drags.
  await widen(page, 'a1');
});

/** Linux's paste at a middle button's release, made as Chromium makes it there: a `paste` event to the cursor's element. */
function pasteAtCursor(page: Page, words: string) {
  return page.evaluate((words) => {
    const data = new DataTransfer();
    data.setData('text/plain', words);
    const at = window.getSelection()!.anchorNode ?? document.activeElement ?? document.body;
    const target = at instanceof Element ? at : at.parentElement!;
    return target.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, words);
}

/** A middle press on a2's edge whose release is never sent, as under a window manager's or a pen's grab. */
async function middleHeld(page: Page) {
  await toEdge(page, cell(page, 'a2'));
  await page.mouse.down({ button: 'middle' });
}

test('a middle press on an edge whose release never comes refuses no paste after the next press', async ({
  page,
}) => {
  await enter(page);
  await withTable(page);
  await place(cell(page, 'a1'));
  await middleHeld(page);
  // Armed, a paste is refused (reviewer A of slice A4)...
  expect(await pasteAtCursor(page, 'refused')).toBe(false);
  await expect(cell(page, 'a1')).not.toContainText('refused');
  // ...until the next press of any button: a left press elsewhere, then a paste with no key and no blur, is written.
  await place(cell(page, 'b2'));
  await pasteAtCursor(page, 'written');
  await expect(cell(page, 'b2')).toContainText('written');
});

test('a middle press on an edge refuses no paste after its release, a key, or the window losing the focus', async ({
  page,
}) => {
  await enter(page);
  await withTable(page);
  await place(cell(page, 'a1'));
  // Each a paste with no key and no press after it (reviewer B of slice A4): written.
  // Let go, then a paste a task later.
  await middleHeld(page);
  await page.mouse.up({ button: 'middle' });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
  await pasteAtCursor(page, 'after release');
  await expect(cell(page, 'a1')).toContainText('after release');
  // Held, then any key.
  await middleHeld(page);
  await page.keyboard.press('Shift');
  await pasteAtCursor(page, 'after key');
  await expect(cell(page, 'a1')).toContainText('after key');
  await page.mouse.up({ button: 'middle' });
  // Held, then the window loses the focus.
  await middleHeld(page);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await pasteAtCursor(page, 'after blur');
  await expect(cell(page, 'a1')).toContainText('after blur');
  await page.mouse.up({ button: 'middle' });
});

test('a middle press on an edge whose release never comes refuses no paste on the next page', async ({
  page,
}) => {
  await enter(page);
  await withTable(page);
  await place(cell(page, 'a1'));
  await middleHeld(page);
  // The page left by the app's own link, with no press and no key (a click by the page's script): the editor goes.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Documents' })
    .evaluate((link) => (link as HTMLElement).click());
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  await expect(text(page)).toHaveCount(0);
  // A field on that page, given a paste: it arrives.
  const arrived = await page.evaluate(() => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    let got = false;
    // Arrives: reaches the field, and is not cancelled on its way (what a field's own paste needs).
    field.addEventListener('paste', (event) => (got = !event.defaultPrevented));
    const data = new DataTransfer();
    data.setData('text/plain', 'next page');
    field.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
    field.remove();
    return got;
  });
  expect(arrived).toBe(true);
});

test('a column’s drag stays drawn when the page draws the editor again in the middle of it', async ({
  page,
}) => {
  await enter(page);
  await withTable(page);
  await place(cell(page, 'a1'));
  await widen(page, 'a2');
  const column = await holdEdge(page, 'a2');
  await expect
    .poll(async () => (await cell(page, 'a2').boundingBox())!.width)
    .toBeGreaterThan(column.width + 40);
  // What a render of the page does through Tiptap's React binding: the editor's options set, and the view updated
  // with no transaction (CI run 50619108460, where the column went back to the width written in the middle of a drag).
  await text(page).evaluate((element) => {
    const { editor } = element.closest('.ekd-editor') as unknown as {
      editor: { setOptions(options: object): void };
    };
    editor.setOptions({});
  });
  expect((await cell(page, 'a2').boundingBox())!.width).toBeGreaterThan(column.width + 40);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await cell(page, 'a2').boundingBox())!.width).toBeCloseTo(column.width, 0);
});

test('a column’s drag begun in the same task as the end of the one before stays drawn, whichever way that ended', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  await place(cell(page, 'a1'));
  await widen(page, 'a2');
  const before = await drawnTable(page);
  for (const ending of ['Escape', 'a lost button', 'the window’s blur', 'a cancelled pointer']) {
    const column = await holdEdge(page, 'a2');
    await expect
      .poll(async () => (await cell(page, 'a2').boundingBox())!.width, { message: ending })
      .toBeGreaterThan(column.width + 40);
    // The end of this drag, its release, and the next drag pressed on the same edge and moved, all in one task: what
    // the end leaves to run later (a render of the page among it) runs while the next is held, the pointer still.
    await cell(page, 'a2').evaluate(
      (td, { ending, x, y }) => {
        if (ending === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        if (ending === 'a lost button') window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }));
        if (ending === 'the window’s blur') window.dispatchEvent(new Event('blur'));
        if (ending === 'a cancelled pointer') window.dispatchEvent(new PointerEvent('pointercancel'));
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 80, clientY: y }));
        const at = { bubbles: true, cancelable: true, clientX: x, clientY: y };
        td.dispatchEvent(new MouseEvent('mousemove', at));
        td.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 0, buttons: 1 }));
        for (const step of [20, 40, 60, 80])
          window.dispatchEvent(new MouseEvent('mousemove', { ...at, buttons: 1, clientX: x + step }));
      },
      { ending, x: column.x + column.width - 2, y: column.y + column.height / 2 },
    );
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200))),
        ),
    );
    expect((await cell(page, 'a2').boundingBox())!.width, ending).toBeGreaterThan(column.width + 40);
    // The second drag given up, and the button that began the first let go.
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect.poll(async () => drawnTable(page), { message: ending }).toEqual(before);
  }
});

/** The top of the first table's first cell below the line above it, which a scroll to the cursor does not change. */
const tableTop = async (page: Page) =>
  (await cell(page, 'a1').boundingBox())!.y -
  (await page.getByText('Before the table.', { exact: true }).boundingBox())!.y;
/** The room above the first table: the bottom padding of its row of controls. */
const roomAbove = (page: Page) =>
  text(page)
    .locator('.node-tableBlock [data-block-controls]')
    .first()
    .evaluate((controls) => getComputedStyle(controls).paddingBlockEnd);

test('where the toolbar stands under the Table menu, a table keeps its room whether or not it has the cursor', async ({
  page,
}) => {
  await enter(page);
  await withTable(page);
  for (const width of [390, 780]) {
    await page.setViewportSize({ width, height: 900 });
    // The cursor out of the table, then in it, then out again: the table does not move (the owner's choice of
    // 20 December 2026; reviewer A measured a second tap landing in the row above, and a jump of 240px at 4x).
    await place(page.getByText('Before the table.', { exact: true }));
    await expect(toolbar(page), `${width}`).toBeHidden();
    await expect.poll(() => roomAbove(page), { message: `${width}` }).not.toBe('0px');
    const out = await tableTop(page);
    await place(cell(page, 'b2'));
    await expect(toolbar(page), `${width}`).toBeVisible();
    // Under the menu at this width, where the room is the toolbar's.
    await expect(page.locator('[data-under]'), `${width}`).toHaveCount(1);
    expect(await tableTop(page), `${width}, in`).toBeCloseTo(out, 0);
    await place(page.getByText('Before the table.', { exact: true }));
    await expect(toolbar(page), `${width}`).toBeHidden();
    expect(await tableTop(page), `${width}, out again`).toBeCloseTo(out, 0);
  }
  // Where it stands beside the menu, no room.
  await page.setViewportSize({ width: 600, height: 900 });
  await expect.poll(() => roomAbove(page)).toBe('0px');
  // On paper, none either, at a width that keeps it on the screen.
  await page.setViewportSize({ width: 390, height: 900 });
  await expect.poll(() => roomAbove(page)).not.toBe('0px');
  await page.emulateMedia({ media: 'print' });
  expect(await roomAbove(page)).toBe('0px');
  await page.emulateMedia({ media: null });
});

/**
 * A copy of the first table put at the end of the document, after a line of its own: inside a quote, a list item, or
 * three quotes one inside the other (`deep`); its cells read `<mark><row><column>` (q1a), so that no cell of the
 * first table's names (a1) is found in it.
 */
function nest(page: Page, kind: 'blockquote' | 'bulletList' | 'deep', mark: string) {
  return text(page).evaluate(
    (element, [kind, mark]) => {
      type JsonNode = { type: string; text?: string; attrs?: Record<string, unknown>; content?: JsonNode[] };
      const { editor } = element as unknown as {
        editor: {
          getJSON(): JsonNode;
          state: { doc: { content: { size: number } } };
          commands: { insertContentAt(at: number, content: JsonNode[]): boolean };
        };
      };
      const first = editor.getJSON().content!.find((node) => node.type === 'tableBlock')!;
      const table = JSON.parse(
        JSON.stringify(first).replace(/"text":"([abc])([123])"/g, `"text":"${mark}$2$1"`),
      ) as JsonNode;
      const line = (words: string): JsonNode => ({
        type: 'paragraph',
        content: [{ type: 'text', text: words }],
      });
      const quote = (inside: JsonNode[]): JsonNode => ({ type: 'blockquote', content: inside });
      const block: JsonNode =
        kind === 'blockquote'
          ? quote([line('In the quote.'), table])
          : kind === 'deep'
            ? quote([quote([quote([line('Deep in the quotes.'), table])])])
            : { type: 'bulletList', content: [{ type: 'listItem', content: [line('In the list.'), table] }] };
      editor.commands.insertContentAt(editor.state.doc.content.size, [block, line(`After the ${mark}.`)]);
    },
    [kind, mark] as const,
  );
}

test('a table keeps the toolbar’s room if and only if its toolbar stands under its menu, in a quote or a list too, and no table moves', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  // A caption, which the copies keep: an empty one shows only while its table has the cursor (Domico), and moves
  // what lies below by its line, which is not the toolbar's room.
  await doc.locator('.ekd-table-caption').first().click();
  await page.keyboard.type('Novels.');
  await nest(page, 'blockquote', 'q');
  await nest(page, 'deep', 'd');
  const tables = {
    first: cell(page, 'a1'),
    quote: cell(page, 'q1a'),
    deep: cell(page, 'd1a'),
    list: cell(page, 'l1a'),
  };
  type Name = keyof typeof tables;
  const controls = (name: Name) =>
    tables[name]
      .locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " node-tableBlock ")][1]')
      .locator(':scope > [data-block-controls], :scope > * > [data-block-controls]');
  const marked = (name: Name) => controls(name).evaluate((row) => row.hasAttribute('data-table-room'));
  const room = (name: Name) => controls(name).evaluate((row) => getComputedStyle(row).paddingBlockEnd);
  // Each table's top below the top of the text, which a scroll to the cursor does not change.
  const tops = async (names: Name[]) => {
    const origin = (await doc.boundingBox())!.y;
    return Promise.all(names.map(async (name) => (await tables[name].boundingBox())!.y - origin));
  };
  const out = doc.getByText('Before the table.', { exact: true });
  // Which table stands under its menu at a width is the fonts' to say (the Mac's and Linux's differ by some pixels
  // in the toolbar's width), so it is read from the marks, never written here.
  const steady = async (width: number, names: Name[], fits?: Name) => {
    await page.setViewportSize({ width, height: 900 });
    await place(out);
    await expect(toolbar(page)).toBeHidden();
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const marks = await Promise.all(names.map(marked));
    // Never nothing under test: three quotes deep, a table is narrower than the first by three times a quote's
    // indent (about 126px, a fifth of the toolbar), and at every width here stands under its menu on any fonts.
    expect(marks[names.indexOf('deep')], `${width} deep`).toBe(true);
    // And a table far wider than its toolbar keeps none (the first, at the text's widest).
    if (fits) expect(marks[names.indexOf(fits)], `${width} ${fits}`).toBe(false);
    // A table without the mark has no room; one with it has the toolbar's.
    for (const [index, name] of names.entries()) {
      const kept = await room(name);
      if (marks[index]) expect(kept, `${width} ${name}`).not.toBe('0px');
      else expect(kept, `${width} ${name}`).toBe('0px');
    }
    const rest = await tops(names);
    const still = async (step: string) =>
      (await tops(names)).forEach((top, index) =>
        expect(top, `${width}, ${step}: ${names[index]}`).toBeCloseTo(rest[index]!, 0),
      );
    // Into the first table, from each into the next, and out: the toolbar stands under its menu where, and only
    // where, the table carried the mark before the cursor came, and no table moves.
    for (const [index, name] of names.entries()) {
      await place(tables[name]);
      await expect(toolbar(page), `${width} ${name}`).toBeVisible();
      await expect(page.locator('[data-under]'), `${width} ${name}`).toHaveCount(marks[index] ? 1 : 0);
      await still(`in ${name}`);
    }
    await place(out);
    await expect(toolbar(page)).toBeHidden();
    await still('out');
  };
  // Reviewer B's quote (900 to 1100px on a Mac) and reviewer A's list (840 to 900px), the list put in after the page
  // was drawn.
  await steady(880, ['first', 'quote', 'deep']);
  await nest(page, 'bulletList', 'l');
  await expect(tables.list).toBeVisible();
  for (const width of [880, 1000]) await steady(width, ['first', 'quote', 'deep', 'list']);
  await steady(1280, ['first', 'quote', 'deep', 'list'], 'first');
});

test('a Viewer’s view of a table keeps no room for a toolbar', async ({ page, browser }) => {
  test.slow();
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
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  try {
    const theirs = await context.newPage();
    await enter(theirs, viewer);
    await invite(page, [viewer.email], 'Viewer');
    await accept(theirs, viewer.email, id);
    await expect(status(theirs, 'In sync')).toBeVisible();
    await expect(text(theirs)).toHaveAttribute('aria-readonly', 'true');
    await expect(cell(theirs, 'a1')).toBeVisible();
    // At the width at which a writer keeps the room: a reader has no row of controls to make it in, and the surface
    // is not marked for it.
    await expect(text(theirs).locator('.node-tableBlock [data-block-controls]')).toHaveCount(0);
    await expect(theirs.locator('[data-table-room]')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('a column’s drag that ends with nothing written leaves the table drawn as it was, whichever way it ends', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  await place(cell(page, 'a1'));
  // One column set and the others open, where the table's least width counts both (reviewer B of slice A4, S-3).
  await widen(page, 'a2');
  const before = { written: await settings(page), drawn: await drawnTable(page) };
  const endings: [string, () => Promise<unknown>][] = [
    ['Escape', () => page.keyboard.press('Escape')],
    [
      'a lost button',
      () => page.evaluate(() => window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }))),
    ],
    ['the window’s blur', () => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
    [
      'a cancelled pointer',
      () => page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel'))),
    ],
  ];
  for (const name of ['a2', 'b2']) {
    for (const [ending, give] of endings) {
      const at = `${name}, ${ending}`;
      const column = await holdEdge(page, name);
      await expect
        .poll(async () => (await cell(page, name).boundingBox())!.width, { message: at })
        .toBeGreaterThan(column.width + 40);
      await give();
      await page.mouse.up();
      await expect.poll(async () => drawnTable(page), { message: at }).toEqual(before.drawn);
      expect(await settings(page), at).toEqual(before.written);
    }
  }

  // Writing shut off in the middle of a drag (C14): it ends with nothing written, and the table drawn as it was.
  await holdEdge(page, 'b2');
  await text(page).evaluate((element) =>
    (element as unknown as { editor: EditorOf }).editor.setEditable(false),
  );
  await page.mouse.move(700, 300, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => drawnTable(page)).toEqual(before.drawn);
  expect(await settings(page)).toEqual(before.written);
  await text(page).evaluate((element) =>
    (element as unknown as { editor: EditorOf }).editor.setEditable(true),
  );

  // The dragged column taken out in the middle of its drag, the others staying (C12): the drag ends, and nothing is
  // written on the column that takes its place. What this proves is that the drag finds its cell again from its
  // element; a drag that kept the place it started at wrote the width on another column here. The element's own
  // check (`isConnected`) has no case that could tell: once the cell's element leaves the document, ProseMirror
  // cannot place it and throws, which ends the drag the same way.
  const thrown: string[] = [];
  page.on('pageerror', (error) => thrown.push(error.message));
  await holdEdge(page, 'a2');
  await deleteColumnOf(page, 'a2');
  await expect(cell(page, 'a2')).toHaveCount(0);
  await page.mouse.move(700, 300, { steps: 3 });
  await page.mouse.up();
  const left = await settings(page);
  expect(Object.keys(left.cells)).toEqual(['b1', 'c1', 'b2', 'c2', 'b3', 'c3']);
  for (const [name, each] of Object.entries(left.cells)) expect(each.colwidth, name).toBeNull();

  // The whole table taken out in the middle of a drag: the drag ends, nothing is thrown, and the editor goes on.
  await holdEdge(page, 'b2');
  await deleteTable(page);
  await expect(text(page).locator('table')).toHaveCount(0);
  await page.mouse.move(700, 300, { steps: 3 });
  await page.mouse.up();
  await place(text(page).getByText('Before the table.'));
  await page.keyboard.press('End');
  await page.keyboard.type(' Still written.');
  await expect(text(page).getByText('Before the table. Still written.')).toBeVisible();
  expect(thrown).toEqual([]);
});

test('the edge of a cell that spans two columns, dragged, writes a whole width its column keeps', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  // a1 and b1 made one cell, with no widths: the column at its edge is drawn at half of it.
  await place(cell(page, 'a1'));
  await cell(page, 'b1').click({ modifiers: ['Shift'] });
  await tool(page, 'Merge cells').click();
  const wide = doc.locator('td[colspan="2"]');
  await expect(wide).toHaveCount(1);
  // At a window width where it is drawn an odd number of pixels wide, half of which is no whole pixel.
  const size = page.viewportSize()!;
  for (
    let wider = 0;
    (await wide.evaluate((element) => (element as HTMLElement).offsetWidth)) % 2 === 0;
    wider += 1
  ) {
    expect(wider, 'a window width at which the cell is odd').toBeLessThan(8);
    await page.setViewportSize({ width: size.width + wider + 1, height: size.height });
  }
  const box = await toEdge(page, wide);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await settings(page)).cells.b2!.colwidth).not.toBeNull();
  const { cells } = await settings(page);
  const width = cells.b2!.colwidth as number[];
  expect(Number.isInteger(width[0])).toBe(true);
  expect(cells.a1b1!.colwidth).toEqual([0, width[0]]);
  expect(cells.b3!.colwidth).toEqual(width);
  expect(cells.a2!.colwidth).toBeNull();
});

test('two writers set the same table at once, and each one’s undo takes back only its own', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await withTable(page);
  const { context, other } = await secondBrowser(browser, page, person);
  try {
    await place(cell(page, 'a1'));
    await place(cell(other, 'c3'));
    await tool(page, 'All borders').click();
    await toolbar(other).getByRole('combobox', { name: 'Line style' }).click();
    await other.getByRole('option', { name: 'Double' }).click();
    for (const each of [page, other]) {
      await expect(cell(each, 'a1')).toHaveAttribute('data-borders', 'trbl');
      await expect(text(each).locator('.ekd-table')).toHaveAttribute('data-line-style', 'double');
    }
    // The second writer adds a row while the first's borders stand: both are kept.
    await tool(other, 'Add row below').click();
    for (const each of [page, other]) await expect(text(each).locator('tr')).toHaveCount(4);
    // The first writer's undo takes back its borders, and not the other's line style or row.
    await page.keyboard.press('ControlOrMeta+z');
    for (const each of [page, other]) {
      await expect(cell(each, 'a1')).not.toHaveAttribute('data-borders');
      await expect(text(each).locator('.ekd-table')).toHaveAttribute('data-line-style', 'double');
      await expect(text(each).locator('tr')).toHaveCount(4);
    }
  } finally {
    await context.close();
  }
});

test('a column’s width taken away is drawn away, by undo and by the emptied field, for both writers, and back by redo', async ({
  page,
  browser,
}) => {
  test.slow();
  const person = await enter(page);
  await withTable(page);
  const { context, other } = await secondBrowser(browser, page, person);
  try {
    // Each column open: drawn at the width the table shares out (reviewer A of slice A4, C1).
    const open = (await cell(page, 'a2').boundingBox())!.width;
    const drawn = (each: Page) =>
      cell(each, 'a2').evaluate((element) => element.getBoundingClientRect().width);
    const width = async (each: Page) => expect.poll(() => drawn(each));
    const both = async (expected: number) => {
      for (const each of [page, other]) await (await width(each)).toBeCloseTo(expected, 0);
    };
    // Set by a drag of its edge, then taken away by undo: drawn open again, here and at the other writer's, whose
    // page has it by a replacement of the whole document.
    await place(cell(page, 'a1'));
    const column = (await cell(page, 'a2').boundingBox())!;
    await page.mouse.move(column.x + column.width - 2, column.y + column.height / 2);
    await page.mouse.down();
    await page.mouse.move(column.x + column.width + 60, column.y + column.height / 2, { steps: 5 });
    await page.mouse.up();
    const set = ((await settings(page)).cells.a2!.colwidth as number[])[0]!;
    await both(set);
    await place(cell(page, 'b1'));
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await settings(page)).cells.a2!.colwidth).toBeNull();
    await both(open);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await settings(page)).cells.a2!.colwidth).toEqual([set]);
    await both(set);
    // Taken away by the Size field left empty ("Leave it empty to share the table's width").
    await place(cell(page, 'a1'));
    await tool(page, 'Size').click();
    await expect(sizeDialog(page).getByLabel('Column width')).toHaveValue(String(set));
    await sizeDialog(page).getByLabel('Column width').fill('');
    await sizeDialog(page).getByRole('button', { name: 'Save' }).click();
    await expect(sizeDialog(page)).toHaveCount(0);
    await expect.poll(async () => (await settings(page)).cells.a2!.colwidth).toBeNull();
    await both(open);
    // No column of either page keeps a width the document does not give it.
    for (const each of [page, other])
      expect(
        await text(each)
          .locator('col')
          .evaluateAll((cols) => cols.map((col) => col.style.width)),
      ).toEqual(['', '', '']);
  } finally {
    await context.close();
  }
});

test('where the toolbar does not fit beside the Table menu, it stands under it, over no text, in room the table keeps', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  const figure = doc.locator('figure').first();
  const menu = figure.locator(':scope > [data-block-controls]').getByRole('button', { name: 'Table' });
  // A phone (reviewer A of slice A4: at 390px it fell back over the two lines above), and the band from 760px where
  // the whole row is wider than the room beside the menu.
  for (const width of [390, 780]) {
    await page.setViewportSize({ width, height: 800 });
    await place(doc.getByText('Before the table.'));
    await expect(toolbar(page)).toHaveCount(0);
    // Below the line above it, which a scroll to the cursor does not change.
    const below = async () =>
      (await figure.locator('table').boundingBox())!.y -
      (await doc.getByText('Before the table.').boundingBox())!.y;
    const atRest = await below();
    await place(cell(page, 'b2'));
    await expect(toolbar(page)).toBeVisible();
    await toolbar(page).evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const [row, controls, above, grid] = await Promise.all([
      toolbar(page).boundingBox(),
      menu.boundingBox(),
      doc.getByText('Before the table.').boundingBox(),
      figure.locator('table').boundingBox(),
    ]);
    expect(row!.y).toBeGreaterThanOrEqual(controls!.y + controls!.height);
    expect(row!.y).toBeGreaterThanOrEqual(above!.y + above!.height);
    expect(row!.y + row!.height).toBeLessThanOrEqual(grid!.y);
    // The table stands where it stood without the cursor, in the room it keeps whether or not it has it (the owner's
    // choice of 20 December 2026), and stays there when the cursor leaves.
    expect(grid!.y - above!.y).toBeCloseTo(atRest, 0);
    await place(doc.getByText('Before the table.'));
    await expect(toolbar(page)).toHaveCount(0);
    expect(await below()).toBeCloseTo(atRest, 0);
  }
});

test('a table that is only read is shown as set, offers no control, and is a named region the keyboard reaches', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  const doc = text(page);
  await place(cell(page, 'a1'));
  await tool(page, 'All borders').click();
  await place(doc.locator('figcaption'));
  await page.keyboard.type('Results');
  await place(cell(page, 'b2'));
  await expect(toolbar(page)).toBeVisible();
  // While it can be edited, the table's scroller is no region of its own: the text is.
  await expect(doc.locator('[role="region"]')).toHaveCount(0);

  await stopCollab();
  try {
    // FR-ED-18: read-only in the error state.
    await expect(status(page, /^Not connected\./)).toBeVisible({ timeout: 15_000 });
    await expect(toolbar(page)).toHaveCount(0);
    await expect(doc.locator('[data-table-current]')).toHaveCount(0);
    await expect(cell(page, 'a1')).toHaveAttribute('data-borders', 'trbl');
    // The edges no longer offer a drag.
    const box = (await cell(page, 'a1').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 2);
    await page.waitForTimeout(200);
    await expect(doc.locator('tr[data-row-resize]')).toHaveCount(0);
    await expect(page.getByText('Drag to resize row', { exact: true })).toHaveCount(0);
    // The design package's README: the scroller is in the Tab order, a region, and named by the caption.
    const region = doc.getByRole('region', { name: 'Results' });
    await expect(region).toHaveCount(1);
    await expect(region).toHaveAttribute('tabindex', '0');
    const caption = await doc.locator('figcaption').getAttribute('id');
    expect(caption).toBeTruthy();
    await expect(region).toHaveAttribute('aria-labelledby', caption!);
  } finally {
    await startCollab();
  }
  await expect(status(page, 'In sync')).toBeVisible({ timeout: 60_000 });
  await place(cell(page, 'b2'));
  await expect(toolbar(page)).toBeVisible();
  await expect(doc.locator('[role="region"]')).toHaveCount(0);
});

test('at 320 CSS pixels with text at 200%, a column given a width leaves the others 3em at least, and the table scrolls', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('html { font-size: 200%; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  await place(cell(page, 'a1'));
  // The first column 200px wide, as the Size dialog sets it.
  expect(
    await text(page).evaluate((element) =>
      (
        element as unknown as { editor: { commands: { setColumnWidth(width: number): boolean } } }
      ).editor.commands.setColumnWidth(200),
    ),
  ).toBe(true);
  const table = text(page).locator('table');
  await expect(table).toHaveCSS('table-layout', 'fixed');
  const em = await table.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  await expect.poll(async () => (await cell(page, 'a1').boundingBox())!.width).toBeCloseTo(200, 0);
  // Each other column at the design package's least cell (3em), not at the 48px least of a drag: before, 48px each.
  for (const name of ['b1', 'c1'])
    expect((await cell(page, name).boundingBox())!.width).toBeGreaterThanOrEqual(3 * em - 1);
  // Written as the library writes its own least width, a whole number of pixels (the allow-list in editor.spec.ts).
  expect(await table.getAttribute('style')).toMatch(/^min-width: \d{1,4}px;$/);
  // Wider than its wrapper, which scrolls.
  expect(
    await table.evaluate(
      (element) => element.parentElement!.scrollWidth > element.parentElement!.clientWidth,
    ),
  ).toBe(true);
});

test('at 320 CSS pixels with text at 200% the toolbar shows a category at a time, inside the window', async ({
  page,
}) => {
  test.slow();
  await enter(page);
  await withTable(page);
  await page.setViewportSize({ width: 320, height: 640 });
  // Text at 200%, as a person sets it: the root's size, by a sheet the page's policy allows.
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('html { font-size: 200%; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  await place(cell(page, 'a1'));
  await expect(toolbar(page)).toBeVisible();
  for (const name of ['Rows and columns', 'Cells', 'Borders'])
    await expect(toolbar(page).getByRole('button', { name, exact: true })).toBeVisible();
  await expect(tool(page, 'Add row above')).toBeHidden();
  const inside = async () => {
    const box = (await toolbar(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  };
  await inside();
  // A category opens in the row and its tools act; Back returns.
  await toolbar(page).getByRole('button', { name: 'Rows and columns', exact: true }).click();
  await expect(tool(page, 'Add row below')).toBeVisible();
  await inside();
  await tool(page, 'Add row below').click();
  await expect(text(page).locator('tr')).toHaveCount(4);
  await toolbar(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(toolbar(page).getByRole('button', { name: 'Rows and columns', exact: true })).toBeVisible();
  // The field fits too.
  await tool(page, 'Size').click();
  const dialog = (await sizeDialog(page).boundingBox())!;
  expect(dialog.x).toBeGreaterThanOrEqual(0);
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(320);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
