import { expect, test } from '@playwright/test';
import { TEST_USER } from './fixtures';

// Signs up (or logs in on reruns), then checks the main screens without spending any AI quota.
test('sign up, see home, history and offline mode', async ({ page }) => {
  const email = `${Date.now()}-${TEST_USER.email}`;
  await page.goto('/register');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_USER.password);
  await page.getByRole('button', { name: 'Sign up' }).click();

  await expect(page.getByRole('heading', { name: 'Hear it. Read it. Say it.' })).toBeVisible();
  await expect(page.getByText('Drop a file here or click to browse')).toBeVisible();

  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible();

  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.getByText('Nothing yet.')).toBeVisible();

  await page.getByRole('link', { name: 'Offline' }).click();
  await expect(page.getByRole('heading', { name: 'Offline mode' })).toBeVisible();
});

test('shows a readable validation error', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('nobody@example.com');
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password');
});

test('protected pages redirect to login', async ({ page }) => {
  await page.goto('/history');
  await expect(page).toHaveURL(/\/login$/);
});
