/**
 * The PANEL'S OWN ReviewPage, driven through the PRODUCTION-SHAPED local API.
 *
 * The snapshot and the action go over the production-shaped routes - the
 * same paths the production transport will use - to the disposable local
 * application, to PostgREST, to the database. The browse list is synthetic,
 * by decision: there is no local list endpoint.
 */

import { expect, test, type Page } from '@playwright/test';
import {
  historyCount,
  manifest,
  reviewStatus,
  signInLocal,
} from './support';

/** The local entry point that mounts the ReviewPage with the production transport. */
const LOCAL_API_PAGE = '/local-review-api.html';

async function openLocalApiReview(page: Page) {
  await signInLocal(page, LOCAL_API_PAGE);
  await expect(page.getByTestId('local-contract-app')).toBeVisible();
}

async function selectFixture(page: Page, label: string) {
  await page.getByText(label, { exact: true }).click();
  await expect(page.getByTestId('contract-panel')).toBeVisible();
}

test.describe('the panel review page through the production-shaped API', () => {
  test('the snapshot comes from the production-shaped route', async ({ page }) => {
    const requested: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/review/questions/')) {
        requested.push(request.url());
      }
    });

    await openLocalApiReview(page);
    await selectFixture(page, 'Local fixture: an API question to edit and approve');

    expect(requested.some((url) => url.endsWith('/snapshot'))).toBe(true);
    // The editor's base is the snapshot, not the browse row.
    await expect(page.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'What is the correct action before activation?'
    );
  });

  test('saves, rereads, and approves', async ({ page }) => {
    await openLocalApiReview(page);
    await selectFixture(page, 'Local fixture: an API question to edit and approve');

    await page
      .getByPlaceholder('Enter the question stem...')
      .fill('What must the operator do before activation?');
    await page.getByTestId('contract-save').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    // The read is the authority.
    await expect(page.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'What must the operator do before activation?'
    );

    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');
    expect(reviewStatus(manifest.questions.apiEdit)).toBe('approved');
  });

  test('a stale version conflicts, keeps the draft, and needs a deliberate reload', async ({
    browser,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    await openLocalApiReview(pageA);
    await openLocalApiReview(pageB);
    await selectFixture(pageA, 'Local fixture: an API question for the conflict');
    await selectFixture(pageB, 'Local fixture: an API question for the conflict');

    await pageA
      .getByPlaceholder('Enter the question stem...')
      .fill('The first API reviewer changed the stem');
    await pageA.getByTestId('contract-save').click();
    await expect(pageA.getByTestId('contract-notice')).toContainText('recorded');

    await pageB
      .getByPlaceholder('Enter the question stem...')
      .fill('The second API reviewer changed the stem');
    await pageB.getByTestId('contract-save').click();
    await expect(pageB.getByTestId('contract-conflict')).toBeVisible();

    // The draft is kept and nothing was rebased.
    await expect(pageB.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'The second API reviewer changed the stem'
    );

    await pageB.getByTestId('contract-reload').click();
    await expect(pageB.getByTestId('contract-conflict')).toHaveCount(0);
    await expect(pageB.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'The first API reviewer changed the stem'
    );

    await contextA.close();
    await contextB.close();
  });

  test('a lost response is retried exactly, and the history has one event', async ({
    page,
  }) => {
    let dropped = false;
    await page.route('**/api/review/questions/*/actions', async (route) => {
      if (dropped) {
        await route.continue();
        return;
      }
      dropped = true;
      // The request reaches the server and is committed, but the answer
      // never reaches the browser.
      await route.fetch();
      await route.abort();
    });

    await openLocalApiReview(page);
    await selectFixture(page, 'Local fixture: an API question for the lost response');

    await page
      .getByPlaceholder('Enter the question stem...')
      .fill('An API stem that is saved exactly once');
    await page.getByTestId('contract-save').click();

    await expect(page.getByTestId('contract-error')).toContainText(
      /could not be completed/i
    );
    await expect(page.getByTestId('contract-retry')).toBeVisible();

    await page.getByTestId('contract-retry').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    expect(historyCount(manifest.questions.apiRetry)).toBe(1);
  });

  test('never touches anything that is not loopback', async ({ page }) => {
    const offHost: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
        offHost.push(request.url());
      }
    });

    await openLocalApiReview(page);
    await selectFixture(page, 'Local fixture: an API question to edit and approve');
    await page.getByTestId('contract-save').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    expect(offHost).toEqual([]);
  });

  test('the normal production entry does not select the production transport', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('ROV Quiz Review Panel');
    await expect(page.getByTestId('local-contract-app')).toHaveCount(0);
    await expect(page.getByTestId('contract-panel')).toHaveCount(0);
    // The production app does not even mention the transport.
    const html = await page.content();
    expect(html).not.toContain('contract-panel');
  });
});
