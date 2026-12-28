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
