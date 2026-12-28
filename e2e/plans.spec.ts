import { test, expect, Page } from '@playwright/test';
import { enterAnonymousMode, startNow } from './helpers';

/** Programs with several workouts that take turns, and editing programs (record 0031). */

test.use({ timezoneId: 'America/Los_Angeles' });

const setDay = async (page: Page, date: string) => {
  await page.clock.setSystemTime(new Date(`${date}T10:00:00-08:00`));
  await page.reload();
};

const target = async (page: Page, exercise: string, sets: string, reps: string) => {
  await page.getByLabel(`${exercise} sets`).fill(sets);
  await page.getByLabel(`${exercise} reps`).fill(reps);
};

async function logAndFinish(page: Page, weight: string, reps: string) {
  await page.getByLabel('Weight (lbs)').fill(weight);
  await page.getByLabel('Reps', { exact: true }).fill(reps);
  await page.getByRole('button', { name: /Log Set \(/ }).click();
  await page.getByRole('button', { name: 'Finish' }).click();
}

async function openNewProgram(page: Page, name: string, schedule: string) {
  await page.getByText('Weightlifting').first().click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByPlaceholder(/Strength Training/).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText(schedule).click();
  if (schedule === 'Specific days') {
    for (const day of ['Mon', 'Wed', 'Fri']) await page.getByRole('button', { name: day }).click();
  }
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function addExercise(page: Page, name: string) {
  await page.getByPlaceholder('Exercise name').fill(name);
  await page.getByRole('button', { name: 'Add Exercise' }).click();
}

const newProgram = async (page: Page) => {
  await page.getByRole('button', { name: 'Programs' }).click();
  await page.getByRole('button', { name: 'New Program' }).click();
};

test.beforeEach(async ({ page }) => {
  await page.clock.setSystemTime(new Date('2027-01-03T10:00:00-08:00')); // a Sunday
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await enterAnonymousMode(page);
  await page.getByRole('button', { name: 'Create Program' }).click();
  await openNewProgram(page, 'Upper', 'Flexible');
  await addExercise(page, 'Bench press');
  await page.getByRole('button', { name: 'Create Program' }).click();
});

test('existing programs become one plan that rotates', async ({ page }) => {
  await startNow(page, 'Upper');
  await logAndFinish(page, '135', '8');
  await newProgram(page);
  await openNewProgram(page, 'Legs', 'Flexible');
  await addExercise(page, 'Squat');
  await page.getByRole('button', { name: 'Create Program' }).click();

  // Combine them; the originals are archived
  await newProgram(page);
  await openNewProgram(page, 'My week', 'Specific days');
  const add = page.getByLabel('Add a program as a workout');
  await add.selectOption({ label: 'Upper' });
  await target(page, 'Bench press', '3', '8');
  await add.selectOption({ label: 'Legs' });
  await target(page, 'Squat', '3', '5');
  await expect(page.getByRole('button', { name: '1. Upper' })).toBeVisible();
  await expect(page.getByLabel(/^Archive Upper, Legs/)).toBeChecked();
  await page.getByRole('button', { name: 'Create Program' }).click();

  // Monday, Wednesday and Friday take turns
  const names = page.getByText(/^(Upper|Legs)$/);
  await expect(names).toHaveText(['Upper', 'Upper', 'Legs', 'Upper']); // Sunday's own workout first

  // Monday: Upper, with its weight from the old program and the planned reps
  await setDay(page, '2027-01-04');
  await page.getByRole('button', { name: 'Start' }).first().click();
  await expect(page.getByText('Upper · Activity 1 of 1')).toBeVisible();
  await expect(page.getByText('3×8', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('135');
  await expect(page.getByLabel('Reps', { exact: true })).toHaveValue('8');
  await logAndFinish(page, '140', '8');

  // New workout offers any of them, the next one first
  await setDay(page, '2027-01-05');
  await page.getByRole('button', { name: 'New workout' }).click();
  await expect(page.getByRole('button', { name: /^Start .* now$/ })).toHaveCount(2);
  await expect(page.getByRole('listitem').first()).toContainText('My week · LegsNext');
  await page.getByRole('button', { name: 'Start My week · Upper now' }).click();
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('140');
  await page.getByRole('button', { name: 'Back' }).click();

  // An archived program can come back
  await page.getByRole('button', { name: 'Programs' }).click();
  await expect(page.getByText('2 workouts · 2 activities')).toBeVisible();
  await page.getByRole('button', { name: 'Restore Legs' }).click();
  await expect(page.getByRole('button', { name: 'Restore Legs' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore Upper' })).toBeVisible();
});

test('a program can be edited; logged exercises keep their history', async ({ page }) => {
  await startNow(page, 'Upper');
  await logAndFinish(page, '135', '8');

  await page.getByRole('button', { name: 'Programs' }).click();
  await page.getByRole('heading', { name: 'Upper' }).click();
  await page.getByLabel('Program name').fill('Push pull');
  await page.getByRole('button', { name: 'Remove Bench press' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  await addExercise(page, 'Dips');
  await page.getByRole('button', { name: 'Another workout' }).click();
  await page.getByLabel('Workout name').fill('Pull');
  await addExercise(page, 'Row');
  await page.getByRole('button', { name: 'Move workout earlier' }).click();
  await page.getByRole('button', { name: 'Any day' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Weightlifting · Any day')).toBeVisible();
  await expect(page.getByText('2 workouts · 2 activities')).toBeVisible();

  // The past workout still knows the removed exercise
  await setDay(page, '2027-01-04');
  await page.getByRole('button', { name: /^View Push pull, Yesterday/ }).click();
  await expect(page.getByRole('dialog').getByText('Bench press')).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();

  await page.getByRole('button', { name: 'Start' }).first().click();
  await expect(page.getByText('Pull · Activity 1 of 1')).toBeVisible();

  // Added to the plan: joins this workout only
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('dialog').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Add Bench press' }).click();
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('135');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Programs' }).click();
  await page.getByRole('heading', { name: 'Push pull' }).click();
  await expect(page.getByText('Bench press', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '2. Upper' }).click();
  await expect(page.getByRole('button', { name: 'Remove Bench press' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove Dips' })).toBeVisible();
});

test('GZCLP is an ordinary plan and can be changed', async ({ page }) => {
  await newProgram(page);
  await page.getByText('GZCLP Program').click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  const weights = page.getByLabel(/starting weight/);
  for (let i = 0; i < await weights.count(); i++) await weights.nth(i).fill('100');
  await page.getByRole('button', { name: 'Create Program' }).click();

  await page.getByRole('button', { name: 'Programs' }).click();
  await page.getByRole('heading', { name: 'GZCLP Program' }).click();
  await page.getByRole('button', { name: '1. Day 1 - Squat Focus' }).click();
  await expect(page.getByLabel('Bench Press reps')).toHaveValue('10');
  await page.getByLabel('Bench Press reps').fill('8');
  await page.getByRole('button', { name: 'Remove workout' }).click();
  await page.getByRole('button', { name: '1. Day 2 - Bench Focus' }).click();
  await page.getByLabel('Bench Press sets').fill('4');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('button', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'Preview GZCLP Program' }).first().click();
  await expect(page.getByRole('dialog').getByText('T1 · 4×3+ · start 100 lbs')).toBeVisible();
});
