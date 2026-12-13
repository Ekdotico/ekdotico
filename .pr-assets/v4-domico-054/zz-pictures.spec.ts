// Throwaway: pictures and measurements for the Domico bump. Never committed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures.ts';
import { accountMenu, mailFor, newPerson, signUp, type Person } from './account.ts';
import { startCollab, stopCollab } from './collab.ts';
import { INVITATION_LINK, invite, pendingRow, shareNew } from './sharing.ts';
import { WIDGET_TEXT } from '../../src/lib/feedback/widget.ts';

const DIR = process.env.PICS_DIR!;
const SIZES = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
];
const measures: Record<string, unknown> = {};

test.beforeAll(async () => {
  mkdirSync(DIR, { recursive: true });
  await startCollab();
});
test.afterAll(async () => {
  writeFileSync(`${DIR}/measures.json`, JSON.stringify(measures, null, 2));
  await stopCollab();
});

async function enter(page: Page, person: Person = newPerson()) {
  await signUp(page, person);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
  return person;
}

/** Every drawn direct child of the open dialog's body: its block margins and where it stands. */
const dialogBody = (page: Page) =>
  page.evaluate(() => {
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)!;
    const rule = dialog.querySelector('.ekd-dialog-rule')!.getBoundingClientRect().bottom;
    let last = rule;
    return [...dialog.querySelector('.ekd-dialog-body')!.children]
      .filter((each) => each.getBoundingClientRect().height > 1)
      .map((each) => {
        const box = each.getBoundingClientRect();
        const style = getComputedStyle(each);
        const gapAbove = Math.round((box.top - last) * 10) / 10;
        last = box.bottom;
        return { tag: each.tagName, margin: `${style.marginTop} ${style.marginBottom}`, gapAbove };
      });
  });

async function shoot(page: Page, scene: string, measure?: () => Promise<unknown>) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(600);
      if (measure) measures[`${scene}-${size.width}-${scheme}`] = await measure();
      await page.screenshot({ path: `${DIR}/${scene}-${size.width}-${scheme}.png` });
    }
  }
  await page.setViewportSize(SIZES[0]!);
  await page.emulateMedia({ colorScheme: 'light' });
}

test('dialogs', async ({ page }) => {
  test.slow();
  await enter(page);
  await accountMenu(page, WIDGET_TEXT.control);
  const feedback = page.getByRole('dialog', { name: WIDGET_TEXT.title });
  await expect(feedback.locator('#feedback-notice-text')).toBeVisible();
  await shoot(page, 'dialog-feedback-notice', () => dialogBody(page));
  await feedback.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(feedback.getByRole('radio').first()).toBeVisible();
  await shoot(page, 'dialog-feedback-form', () => dialogBody(page));
  await page.keyboard.press('Escape');

  await shareNew(page);
  const address = newPerson().email;
  await invite(page, [address], 'Viewer');
  await pendingRow(page, address).getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByRole('dialog', { name: 'Revoke invitation' })).toBeVisible();
  await shoot(page, 'dialog-sharing-revoke', () => dialogBody(page));
});

test('footnote with a link, read-only', async ({ page, browser }) => {
  test.slow();
  const text = (on: Page) => on.getByRole('textbox', { name: 'Document text' });
  const inSync = (on: Page) => expect(on.getByRole('button', { name: 'In sync' })).toBeVisible();
  await enter(page);
  const id = await shareNew(page);
  const viewer = newPerson();
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await enter(theirs, viewer);
  await invite(page, [viewer.email], 'Viewer');
  const { found } = await mailFor(viewer.email, INVITATION_LINK);
  await theirs.goto(new URL(found).pathname);
  await theirs.getByRole('button', { name: 'Accept' }).click();
  await theirs.waitForURL(`**/documents/${id}`);

  await page.goto(`/documents/${id}`);
  await inSync(page);
  await text(page).click();
  await page.keyboard.type('The plate was cut in 1790. ');
  await page.keyboard.type('/footnote');
  await expect(page.getByRole('listbox', { name: 'Blocks' }).getByRole('option').first()).toContainText(
    'Footnote',
  );
  await page.keyboard.press('Enter');
  await page.keyboard.type('Dated by the watermark; see ');
  await page.evaluate(() => {
    const view = document.querySelector('[role="textbox"]') as unknown as {
      editor: { chain(): { insertContent(html: string): { run(): boolean } } };
    };
    view.editor.chain().insertContent('<a href="https://example.org/x">the plate register</a>').run();
  });
  await inSync(page);
  await expect(text(theirs).locator('section.ekd-footnotes a[href="https://example.org/x"]')).toHaveCount(1);
  await inSync(theirs);
  await shoot(theirs, 'footnote-readonly', () =>
    theirs.evaluate(() =>
      [...document.querySelectorAll('[role="textbox"] a')].map((each) => {
        const after = getComputedStyle(each, '::after');
        return {
          where: each.closest('.ekd-footnote') ? 'entry' : 'text',
          words: each.textContent,
          className: each.className,
          role: each.getAttribute('role'),
          arrow: after.content !== 'none' && after.backgroundImage !== 'none',
          width: after.width,
        };
      }),
    ),
  );
  await other.close();
});
