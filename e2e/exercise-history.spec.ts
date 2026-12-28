import { test, expect, Page } from '@playwright/test';
import { enterAnonymousMode, startNow } from './helpers';

/**
 * Exercises are shared by programs (record 0030): weights come from the same rep range in
 * any program, notes and cues follow the exercise.
 */

test.use({ timezoneId: 'America/Los_Angeles' });

const setDay = async (page: Page, date: string) => {
  await page.clock.setSystemTime(new Date(`${date}T10:00:00-08:00`));
  await page.reload();
};

async function logSet(page: Page, weight: string, reps: string) {
  await page.getByLabel('Weight (lbs)').fill(weight);
  await page.getByLabel('Reps', { exact: true }).fill(reps);
  await page.getByRole('button', { name: /Log Set \(/ }).click();
}

async function expectPrefill(page: Page, weight: string, reps: string) {
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue(weight);
  await expect(page.getByLabel('Reps', { exact: true })).toHaveValue(reps);
}

async function createLifting(page: Page, name: string, exercise: string) {
  await page.getByText('Weightlifting').first().click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByPlaceholder(/Strength Training/).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Flexible').click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByPlaceholder('Exercise name').fill(exercise);
  await page.getByRole('button', { name: 'Add Exercise' }).click();
  await page.getByRole('button', { name: 'Create Program' }).click();
}

const newProgram = async (page: Page) => {
  await page.getByRole('button', { name: 'Programs' }).click();
  await page.getByRole('button', { name: 'New Program' }).click();
};

// Skips the other exercises, so the rotation moves on
async function finishSkipping(page: Page, exercises: string[]) {
  for (const name of exercises) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Finish' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-26T10:00:00-08:00'));
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await enterAnonymousMode(page);
  await page.getByRole('button', { name: 'Create Program' }).click();
  await createLifting(page, 'Upper', 'Bench press');
  await startNow(page, 'Upper');
});

test('bench is T2 one day and T1 the next: each keeps its weight, notes are shared', async ({ page }) => {
  await logSet(page, '135', '8');
  await page.getByRole('button', { name: 'Finish' }).click();

  // Setup: a weight per tier; T2 filled in from Upper, T1 has no low-rep history
  await newProgram(page);
  await page.getByText('GZCLP Program').click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Bench Press T2 starting weight')).toHaveValue('135');
  await expect(page.getByText('Last: 135 lbs × 8 · Sat, Dec 26 · Upper')).toBeVisible();
  await expect(page.getByLabel('Bench Press T1 starting weight')).toHaveValue('');
  const weights = page.getByLabel(/starting weight/);
  for (let i = 0; i < await weights.count(); i++) await weights.nth(i).fill('100');
  await page.getByLabel('Bench Press T1 starting weight').fill('155');
  await page.getByLabel('Bench Press T2 starting weight').fill('115');
  await page.getByRole('button', { name: 'Create Program' }).click();

  const openBench = async () => {
    await page.getByRole('button', { name: 'Start' }).first().click();
    await page.getByRole('button', { name: 'Bench Press', exact: true }).click();
  };

  // Day 1: T2 at the weight set, not Upper's
  await setDay(page, '2027-01-04');
  await openBench();
  await expectPrefill(page, '115', '10');
  await logSet(page, '120', '10');
  await page.getByLabel('Exercise notes').fill('Shoulder tight on set 3');
  await finishSkipping(page, ['Squat', 'Lat Pulldown']);

  // Day 2: T1, not yesterday's T2 weight, but its note
  await setDay(page, '2027-01-06');
  await openBench();
  await expectPrefill(page, '155', '3');
  const notes = page.getByRole('note', { name: 'Last time' });
  await expect(notes).toContainText('T2 · Mon, Jan 4 · GZCLP Program');
  await expect(notes).toContainText('Shoulder tight on set 3');
  await logSet(page, '155', '3');
  await finishSkipping(page, ['Romanian Deadlift', 'Dumbbell Curl']);

  // Upper has no target: the last bench of any program
  await setDay(page, '2027-01-07');
  await startNow(page, 'Upper');
  await expectPrefill(page, '155', '3');
  await expect(page.getByText('Last: 155 lbs × 3 · Wed, Jan 6 · GZCLP Program')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();

  for (const [day, rest] of [
    ['2027-01-08', ['Overhead Press', 'Leg Curl']],
    ['2027-01-10', ['Front Squat', 'Tricep Pushdown']],
  ] as const) {
    await setDay(page, day);
    await page.getByRole('button', { name: 'Start' }).first().click();
    await logSet(page, '100', '3');
    await finishSkipping(page, [...rest]);
  }

  // Day 1 again: T2 from Jan 4, though the T1 bench is newer
  await setDay(page, '2027-01-13');
  await openBench();
  await expectPrefill(page, '120', '10');
});

test('the last note shows; more on request, by workouts or by days', async ({ page }) => {
  const dates = ['2026-12-26', '2026-12-28', '2026-12-30', '2027-01-02'];
  for (const [i, date] of dates.entries()) {
    if (i > 0) {
      await setDay(page, date);
      await startNow(page, 'Upper');
    }
    await logSet(page, '135', '8');
    await page.getByLabel('Exercise notes').fill(`Note ${i + 1}`);
    await page.getByRole('button', { name: 'Finish' }).click();
  }
  await setDay(page, '2027-01-04');
  await startNow(page, 'Upper');

  const notes = page.getByRole('note', { name: 'Last time' }).getByRole('listitem');
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText('Note 4');
  await page.getByRole('button', { name: 'Show 5 more' }).click();
  await expect(notes).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Show 5 more' })).toHaveCount(0);

  await page.getByLabel('Which notes').selectOption('workouts');
  await page.getByLabel('Number of workouts').fill('2');
  await expect(notes).toHaveCount(2);
  await page.getByLabel('Which notes').selectOption('days');
  await page.getByLabel('Number of days').fill('5');
  await expect(notes).toHaveCount(2);
  await page.getByLabel('Number of days').fill('1');
  await expect(page.getByText('No notes in that range')).toBeVisible();
});

test('cues follow the exercise, and its history outlives a deleted program', async ({ page }) => {
  await logSet(page, '135', '8');
  await page.getByRole('button', { name: 'Add cues' }).click();
  await page.getByLabel(/^Cues/).fill('Elbows tucked');
  await page.getByRole('button', { name: 'Save cues' }).click();
  await expect(page.getByText('Elbows tucked')).toBeVisible();
  await page.getByRole('button', { name: 'Finish' }).click();

  await newProgram(page);
  await createLifting(page, 'Push', 'Bench presses');
  await page.getByRole('button', { name: 'Programs' }).click();
  page.on('dialog', d => d.accept());
  await page.getByRole('button', { name: /delete/i }).first().click();
  await expect(page.getByText('Upper')).toHaveCount(0);

  await setDay(page, '2026-12-28');
  await startNow(page, 'Push');
  await expect(page.getByText('Elbows tucked')).toBeVisible();
  await expectPrefill(page, '135', '8');
  await page.getByRole('button', { name: 'Change cues' }).click();
  await page.getByLabel(/^Cues/).fill('');
  await page.getByRole('button', { name: 'Save cues' }).click();
  await expect(page.getByRole('button', { name: 'Add cues' })).toBeVisible();
});
