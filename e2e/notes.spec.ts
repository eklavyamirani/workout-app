import { test, expect } from './fixtures/auth';
import { enterAnonymousMode } from './helpers';

/** Research notes (record 0036) */

const RESEARCH = `# Lifting the leg above 90 degrees

The **psoas** does most of the work once the thigh passes the hip ([review](https://example.com/psoas)).

## What to train

- Banded knee raises
- Seated leg lifts
  - back straight

| Week | Sets |
|------|------|
| 1    | 3×8  |

<img src=x onerror="window.hacked = true">
[bad link](javascript:window.hacked=true)`;

test('keep research, find it again and reflect on it', async ({ page }) => {
  await page.goto('/');
  await enterAnonymousMode(page);
  await page.getByRole('button', { name: 'Notes' }).click();
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Text (Markdown)').fill(RESEARCH);
  await page.getByRole('button', { name: 'Save' }).click();

  // The title comes from the first line; the text is formatted, and HTML in it stays text
  const article = page.getByRole('article');
  await expect(page.getByRole('heading', { name: 'Lifting the leg above 90 degrees', level: 2 })).toBeVisible();
  await expect(article.getByRole('heading', { name: 'What to train' })).toBeVisible();
  await expect(article.getByRole('listitem').filter({ hasText: 'Banded knee raises' })).toBeVisible();
  await expect(article.getByRole('cell', { name: '3×8' })).toBeVisible();
  await expect(article.getByRole('link', { name: 'review' })).toHaveAttribute('href', 'https://example.com/psoas');
  await expect(article.getByRole('link', { name: 'review' })).toHaveAttribute('target', '_blank');
  await expect(article.locator('img')).toHaveCount(0);
  await expect(article.locator('a[href^="javascript"]')).toHaveCount(0);

  await page.getByLabel('New reflection').fill('Seated lifts did more for me than bands.');
  await page.getByRole('button', { name: 'Add reflection' }).click();
  await expect(page.getByText('Seated lifts did more for me than bands.')).toBeVisible();
  await expect(page.getByLabel('New reflection')).toHaveValue('');

  // An edit keeps the reflection
  await page.getByRole('button', { name: 'Edit note' }).click();
  await page.getByLabel('Title').fill('Leg height');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Seated lifts did more for me than bands.')).toBeVisible();

  // Both are there after a reload; search looks in reflections too
  await page.reload();
  await page.getByRole('button', { name: 'Notes' }).click();
  await page.getByLabel('Search notes').fill('nothing here');
  await expect(page.getByText('No note has all of those words')).toBeVisible();
  await page.getByLabel('Search notes').fill('bands seated');
  await page.getByRole('button', { name: /Leg height.*1 reflection/ }).click();

  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete note' }).click();
  await expect(page.getByText('No notes yet.')).toBeVisible();
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
});

test('leaving the editor with unsaved text asks first', async ({ page }) => {
  await page.goto('/');
  await enterAnonymousMode(page);
  await page.getByRole('button', { name: 'Notes' }).click();
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Text (Markdown)').fill('half a thought');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Text (Markdown)')).toHaveValue('half a thought');
});

test('the header fits a phone with three tabs and the sync icons', async ({ mockAuthenticatedPage: page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const signOut = page.getByTitle('Sign out');
  await expect(signOut).toBeVisible();
  const box = (await signOut.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
