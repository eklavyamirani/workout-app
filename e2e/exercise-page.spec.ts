import { test, expect, Page } from '@playwright/test';
import { enterAnonymousMode, startNow } from './helpers';

/** The page of one exercise: all its workouts, rename and merge (#74, record 0032). */

const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Several weeks of two programs that call the same curl by different names
async function seed(page: Page) {
  const program = (id: string, name: string) => ({
    id, name, type: 'weightlifting', schedule: { mode: 'flexible' }, isActive: true, createdAt: '2026-01-01T00:00:00Z',
  });
  const activity = (id: string, name: string, programId: string) => ({ id, name, programId, trackingType: 'sets-reps-weight' });
  const session = (ago: number, programId: string, activityId: string, weights: number[], notes?: string) => [
    `sessions:${day(ago)}:${programId}`,
    {
      id: `s${ago}`, programId, date: day(ago), status: 'completed',
      activities: [{
        activityId, trackingType: 'sets-reps-weight', notes,
        sets: weights.map((weight, i) => ({ id: `${i}`, setNumber: i + 1, weight, reps: 10, isWarmup: false, timestamp: '' })),
      }],
    },
  ];
  const data = Object.fromEntries([
    ['programs:list', ['arms', 'upper']],
    ['programs:arms', program('arms', 'Arms')],
    ['programs:upper', program('upper', 'Upper')],
    ['activities:arms', [activity('activity_1', 'Bicep curls', 'arms')]],
    ['activities:upper', [activity('activity_2', 'Dumbell bicep curl', 'upper'), activity('activity_3', 'Row', 'upper')]],
    ['exercises:activity_2', { id: 'activity_2', name: 'Dumbell bicep curl', ids: ['activity_2'], cues: 'No swinging' }],
    session(45, 'arms', 'activity_1', [20, 25], 'Easy'),
    session(20, 'arms', 'activity_1', [30, 25]),
    session(3, 'upper', 'activity_2', [35], 'Elbow ached'),
  ]);
  await page.evaluate(d => {
    localStorage.clear();
    for (const [key, value] of Object.entries(d)) localStorage.setItem(key, JSON.stringify(value));
  }, data);
  await page.reload();
  await enterAnonymousMode(page);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await seed(page);
});

test('shows every workout of an exercise, and keeps the open workout', async ({ page }) => {
  await startNow(page, 'Arms');
  await page.getByLabel('Weight (lbs)').fill('42');
  await page.getByRole('button', { name: 'All workouts with Bicep curls' }).click();

  const exercise = page.getByRole('dialog', { name: 'Bicep curls' });
  const workouts = exercise.getByRole('listitem');
  await expect(workouts).toHaveCount(2); // beyond the 30 days of Past workouts
  await expect(workouts.first()).toContainText('30 lbs × 10, 25 lbs × 10');
  await expect(workouts.last()).toContainText('Easy');
  await expect(exercise.getByRole('img', { name: /^Top weight: 25 lbs on .*, 30 lbs on/ })).toBeVisible();

  await exercise.getByRole('button', { name: 'Close exercise' }).click();
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('42');
});

test('merges two names of one exercise', async ({ page }) => {
  await page.getByRole('button', { name: /^View Arms/ }).click();
  await page.getByRole('button', { name: 'Bicep curls' }).click();
  await page.getByRole('button', { name: 'Rename or merge' }).click();
  page.on('dialog', d => d.accept());
  await page.getByLabel('Same exercise under another name?').selectOption({ label: 'Dumbell bicep curl' });

  const exercise = page.getByRole('dialog', { name: 'Bicep curls' });
  await expect(exercise.getByRole('listitem')).toHaveCount(3);
  await expect(exercise.getByText('No swinging')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Arms' })).toBeVisible();
  await page.keyboard.press('Escape');

  // It holds after a reload, in both programs
  await page.reload();
  await startNow(page, 'Arms');
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('35');
  await expect(page.getByRole('note', { name: 'Last time' })).toContainText('Elbow ached');
  await page.getByRole('button', { name: 'Back' }).click();
  await startNow(page, 'Upper');
  await expect(page.getByRole('heading', { name: 'Bicep curls' })).toBeVisible();
});

test('renames an exercise; an existing name offers to merge', async ({ page }) => {
  await startNow(page, 'Upper');
  await page.getByRole('button', { name: 'All workouts with Dumbell bicep curl' }).click();
  await page.getByRole('button', { name: 'Rename or merge' }).click();
  await page.getByLabel('Name, in every program').fill('Hammer curl');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('dialog', { name: 'Hammer curl' }).getByRole('listitem')).toHaveCount(1);

  // Declined: nothing changes
  let asked = '';
  page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await page.getByRole('button', { name: 'Rename or merge' }).click();
  await page.getByLabel('Name, in every program').fill('bicep curl');
  await page.getByRole('button', { name: 'Save name' }).click();
  expect(asked).toContain('Merge "Hammer curl" and "Bicep curls"');
  await page.getByRole('button', { name: 'Close exercise' }).click();
  await expect(page.getByRole('heading', { name: 'Hammer curl' })).toBeVisible();
});
