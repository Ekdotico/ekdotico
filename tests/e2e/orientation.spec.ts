// Orientation (UI audit F04, F21): the Sharing page names its document and leads back to it, and the
// header's links are a labelled landmark that marks the current page. Written, not yet run.
import { expect, test } from './fixtures.ts';
import { newPerson, signUp, accountMenu, ACCOUNT_BUTTON } from './account.ts';
import { shareNew } from './sharing.ts';

test('the Sharing page names its document and links back to it; the header marks the current page', async ({
  page,
}) => {
  test.slow();
  await signUp(page, newPerson());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Documents' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Notifications' })).not.toHaveAttribute('aria-current');

  const id = await shareNew(page);
  await expect(page.getByText('Document: Untitled document')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Documents' })).not.toHaveAttribute('aria-current');
  await page.getByRole('link', { name: 'Back to document' }).click();
  await expect(page).toHaveURL(new RegExp(`/documents/${id}$`));

  await nav.getByRole('link', { name: 'Notifications' }).click();
  await expect(nav.getByRole('link', { name: 'Notifications' })).toHaveAttribute('aria-current', 'page');
  await accountMenu(page, 'Account settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Account settings' })).toBeVisible();
  await nav.getByRole('link', { name: 'Documents' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
});

test('the appearance panel opens from the account menu, and the menu closes it again', async ({ page }) => {
  test.slow();
  await signUp(page, newPerson());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();

  const account = page.getByRole('button', { name: ACCOUNT_BUTTON });
  const theme = page.getByRole('radio', { name: 'Parchment' });
  await accountMenu(page, 'Appearance');
  await expect(theme).toBeVisible();
  // Escape closes the panel and the focus is on the button it was opened from.
  await page.keyboard.press('Escape');
  await expect(theme).toBeHidden();
  await expect(account).toBeFocused();
  // Pressed while the panel is open, the button opens its menu and the panel closes (the package's rule).
  await accountMenu(page, 'Appearance');
  await expect(theme).toBeVisible();
  await account.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(theme).toBeHidden();
});
