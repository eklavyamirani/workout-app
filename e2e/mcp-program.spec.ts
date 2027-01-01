import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { enterAnonymousMode } from './helpers';

/** A program made by the MCP tool create_program, as the server test wrote it (record 0033). */

const program: Record<string, unknown> = JSON.parse(readFileSync('server/server.Tests/Fixtures/mcp-program.json', 'utf8'));

test.use({ timezoneId: 'America/Los_Angeles' });

test('its workouts take turns on their days', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2027-01-04T10:00:00-08:00')); // a Monday
  await page.goto('/');
  await page.evaluate(data => {
    localStorage.clear();
    localStorage.setItem('programs:list', JSON.stringify(['program_1_mcp']));
    for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
  }, program);
  await page.reload();
  await enterAnonymousMode(page);

  await page.getByRole('button', { name: 'Start' }).first().click();
  await expect(page.getByText('Push · Activity 1 of 1')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bench Press' })).toBeVisible();
  await expect(page.getByText('3×8', { exact: true })).toBeVisible();
  await expect(page.getByText('Elbows in')).toBeVisible();
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('135');
  await page.getByRole('button', { name: /Log Set \(/ }).click();
  await page.getByRole('button', { name: 'Finish' }).click();

  await page.clock.setSystemTime(new Date('2027-01-07T10:00:00-08:00')); // Thursday
  await page.reload();
  await page.getByRole('button', { name: 'Start' }).first().click();
  await expect(page.getByText('Heavy · Activity 1 of 2')).toBeVisible();
  await expect(page.getByText('5×3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Bike' }).click();
  await expect(page.getByText('Heavy · Activity 2 of 2')).toBeVisible();
});

/** The same for update_program (record 0037): Day 1 was done before the edit. */
test('an edited program keeps its turn, weights and past workouts', async ({ page }) => {
  const edited: Record<string, unknown> = JSON.parse(readFileSync('server/server.Tests/Fixtures/mcp-program-edited.json', 'utf8'));
  await page.clock.setSystemTime(new Date('2027-01-02T10:00:00-08:00'));
  await page.goto('/');
  await page.evaluate(data => {
    localStorage.clear();
    localStorage.setItem('programs:list', JSON.stringify(['r']));
    for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
  }, edited);
  await page.reload();
  await enterAnonymousMode(page);

  // The past workout still names the exercise that was swapped out
  await page.getByRole('button', { name: /View .*Rolling/ }).first().click();
  await expect(page.getByRole('dialog').getByText('Banded knee raise')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();

  // Day 2 is next, with the new notes and the swapped exercise
  await page.getByRole('button', { name: 'New workout' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Next' })).toContainText('Day 2');
  await page.getByRole('button', { name: /Start Rolling · Day 2/ }).click();
  await expect(page.getByText('Day 2 · Activity 1 of 2')).toBeVisible();
  await expect(page.getByText('Lower for 3-4 sec. Rest 2 min')).toBeVisible();
  await expect(page.getByLabel('Weight (lbs)')).toHaveValue('115');
  await page.getByRole('button', { name: 'Straight-leg hold' }).click();
  await expect(page.getByText('5×1', { exact: true })).toBeVisible();
  await expect(page.getByText('Banded knee raise')).toHaveCount(0);
});
