import { test, expect, Page } from '@playwright/test';
import { enterAnonymousMode, startNow } from './helpers';

/**
 * An exercise is the same one in every program: it can be picked instead of typed again
 * (#15), a differently spelled name finds it, and its notes and sets carry over.
 */

test.use({ timezoneId: 'America/Los_Angeles' });

// From the program type step to the exercises step
async function openExerciseStep(page: Page, name: string) {
  await page.getByText('Weightlifting').first().click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByPlaceholder(/Strength Training/).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Flexible').click();
  await page.getByRole('button', { name: 'Continue' }).click();
}

const typed = async (page: Page, exercise: string) => {
  await page.getByPlaceholder('Exercise name').fill(exercise);
  await page.getByRole('button', { name: 'Add Exercise' }).click();
};

const names = (page: Page) => page.evaluate(() => Object.keys(localStorage)
  .filter(k => k.startsWith('activities:'))
  .flatMap(k => JSON.parse(localStorage.getItem(k)!) as { name: string; programId: string; adhoc?: boolean }[]));

test.describe('The same exercise across programs', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setSystemTime(new Date('2026-11-10T10:00:00-08:00'));
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await enterAnonymousMode(page);

    // Monday's program, with a logged set and a note on cable crunches
    await page.getByRole('button', { name: 'Create Program' }).click();
    await openExerciseStep(page, 'Legs');
    await typed(page, 'Cable crunches');
    await page.getByRole('button', { name: 'Create Program' }).click();
    await startNow(page, 'Legs');
    await page.getByLabel('Weight (lbs)').fill('55');
    await page.getByLabel('Reps', { exact: true }).fill('12');
    await page.getByRole('button', { name: /Log Set \(/ }).click();
    await page.getByLabel('Exercise notes').fill('Exhale on the way down');
    await page.getByRole('button', { name: 'Finish' }).click();
    await page.clock.setSystemTime(new Date('2026-11-12T10:00:00-08:00'));
    await page.reload();
  });

  async function expectCarriedOver(page: Page) {
    await expect(page.getByRole('heading', { name: 'Cable crunches' })).toBeVisible();
    await expect(page.getByRole('note', { name: 'Last time' })).toContainText('Exhale on the way down');
    await expect(page.getByLabel('Weight (lbs)')).toHaveValue('55');
    await expect(page.getByLabel('Reps', { exact: true })).toHaveValue('12');
  }

  async function createSecond(page: Page, add: () => Promise<void>) {
    await page.getByRole('button', { name: 'Programs' }).click();
    await page.getByRole('button', { name: 'New Program' }).click();
    await openExerciseStep(page, 'Back');
    await add();
    await page.getByRole('button', { name: 'Create Program' }).click();
  }

  test('picked for a new program', async ({ page }) => {
    await createSecond(page, async () => {
      await page.getByPlaceholder('Exercise name').fill('crunch');
      await page.getByRole('button', { name: 'Add Cable crunches' }).click();
      await expect(page.getByPlaceholder('Exercise name')).toHaveValue('');
      // In the program now, so no longer offered
      await expect(page.getByRole('button', { name: 'Add Cable crunches' })).toHaveCount(0);
    });
    await startNow(page, 'Back');
    await expectCarriedOver(page);
  });

  test('typed with another spelling for a new program', async ({ page }) => {
    await createSecond(page, () => typed(page, 'Cable Crunch'));
    await startNow(page, 'Back');
    await expectCarriedOver(page);
  });

  test('picked or typed mid-workout', async ({ page }) => {
    await createSecond(page, () => typed(page, 'Row'));
    await startNow(page, 'Back');
    await page.getByRole('button', { name: 'Add exercise' }).click();
    const list = page.getByRole('list', { name: 'Existing exercises' });
    await expect(list.getByRole('button', { name: 'Add Cable crunches' })).toContainText('Legs');
    await page.getByLabel('Name').fill('cable-crunch');
    await page.getByRole('button', { name: 'Add to this workout' }).click();
    await expectCarriedOver(page);

    // Typed again: opens the one in the workout, adds nothing
    await page.getByRole('button', { name: 'Row', exact: true }).click();
    await page.getByRole('button', { name: 'Add exercise' }).click();
    await page.getByLabel('Name').fill('Cable crunches');
    await page.getByRole('button', { name: 'Add to this workout' }).click();
    await expect(page.getByRole('heading', { name: 'Cable crunches' })).toBeVisible();
    await expect(page.getByText('Activity 2 of 2')).toBeVisible();
    expect((await names(page)).filter(a => /crunch/i.test(a.name))).toHaveLength(2);
  });

  test('a library exercise can be picked, and an added one can join the plan later', async ({ page }) => {
    await startNow(page, 'Legs');
    await page.getByRole('button', { name: 'Add exercise' }).click();
    await page.getByLabel('Name').fill('front squats');
    await page.getByRole('button', { name: 'Add Front Squat' }).click();
    await expect(page.getByRole('heading', { name: 'Front Squat' })).toBeVisible();
    await page.getByRole('button', { name: 'Remove' }).click();

    await page.getByRole('button', { name: 'Add exercise' }).click();
    await page.getByLabel(/Also add to every future workout/).check();
    await page.getByRole('button', { name: 'Add Front Squat' }).click();
    await expect(page.getByRole('heading', { name: 'Front Squat' })).toBeVisible();
    const squats = (await names(page)).filter(a => a.name === 'Front Squat');
    expect(squats).toHaveLength(1);
    expect(squats[0].adhoc).toBeUndefined();
  });

  test('the list fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startNow(page, 'Legs');
    await page.getByRole('button', { name: 'Add exercise' }).click();
    await expect(page.getByRole('button', { name: 'Add to this workout' })).toBeInViewport();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
  });
});
