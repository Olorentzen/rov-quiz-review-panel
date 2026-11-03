/**
 * The PANEL'S OWN ReviewPage, driven in a browser against the disposable
 * local stack.
 *
 * This is the page the production panel uses - not a copy of it - mounted
 * with the local contract transport. The snapshot and the actions are the
 * real thing: they go to the local application, to PostgREST, to the
 * database.
 *
 * Nothing here may reach anything that is not loopback.
 */

import { expect, test, type Page } from '@playwright/test';
import {
  historyCount,
  manifest,
  reviewStatus,
  signInLocal,
} from './support';

/** The local entry point that mounts the ReviewPage. */
const LOCAL_PAGE = '/local-review.html';

async function openLocalReview(page: Page) {
  await signInLocal(page, LOCAL_PAGE);
  await expect(page.getByTestId('local-contract-app')).toBeVisible();
}

async function selectFixture(page: Page, label: string) {
  await page.getByText(label, { exact: true }).click();
  await expect(page.getByTestId('contract-panel')).toBeVisible();
}

test.describe('the panel review page against the local contract', () => {
  test('the fixtures name the rows the local stack seeded', async ({ page }) => {
    // The browse list is synthetic, but it must name rows that really
    // exist, or a selection would read nothing.
    await openLocalReview(page);
    const seeded = Object.values(manifest.questions).sort();
    await expect(page.locator('.question-item')).toHaveCount(seeded.length);
  });

  test('loads the local questions and selects one', async ({ page }) => {
    await openLocalReview(page);

    // The synthetic browse list is there.
    await expect(page.getByText('Local fixture: a plain question')).toBeVisible();

    await selectFixture(page, 'Local fixture: a plain question');

    // The editor shows the SNAPSHOT's content, not the browse row's.
    await expect(page.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'What is the correct action before activation?'
    );
    await expect(page.getByTestId('contract-versions')).toContainText(
      'content_revision='
    );
  });

  test('saves a draft, rereads, and approves', async ({ page }) => {
    await openLocalReview(page);
    await selectFixture(page, 'Local fixture: a page question to edit and approve');

    await page
      .getByPlaceholder('Enter the question stem...')
      .fill('What must the operator do before activation?');
    await page.getByTestId('contract-save').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    // The read is the authority: the reread shows the saved content.
    await expect(page.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'What must the operator do before activation?'
    );

    // And the approval goes through with the snapshot's versions.
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');
    expect(reviewStatus(manifest.questions.pageEdit)).toBe('approved');
  });

  test('shows the diagnostics of an unresolved question and can correct it', async ({
    page,
  }) => {
    await openLocalReview(page);
    await selectFixture(page, 'Local fixture: a page question that does not resolve');

    await expect(page.getByTestId('contract-resolution')).toContainText(
      'does not resolve'
    );
    // It is still viewable: the source with the overrides applied.
    await expect(page.getByPlaceholder('Option A')).toHaveValue(
      'Isolate the circuit'
    );

    // Correcting it: the answer is chosen again, bound to those options.
    await page.getByRole('button', { name: 'B', exact: true }).click();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');
    expect(reviewStatus(manifest.questions.pageUnresolved)).toBe('approved');
  });

  test('saves an invalid draft with its diagnostics and does not approve it', async ({
    page,
  }) => {
    await openLocalReview(page);
    await selectFixture(page, 'Local fixture: a page question to invalidate');

    await page.getByPlaceholder('Enter the question stem...').fill('');
    await page.getByTestId('contract-save').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    // The diagnostics are shown.
    await expect(page.getByTestId('contract-validation')).toBeVisible();

    // The approval is refused, and the row is not approved.
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByTestId('contract-refusal')).toBeVisible();
    expect(reviewStatus(manifest.questions.pageInvalid)).not.toBe('approved');
  });

  test('a second reviewer on the same row conflicts, and the draft is kept', async ({
    browser,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    await openLocalReview(pageA);
    await openLocalReview(pageB);
    await selectFixture(pageA, 'Local fixture: a page question for the conflict');
    await selectFixture(pageB, 'Local fixture: a page question for the conflict');

    await pageA
      .getByPlaceholder('Enter the question stem...')
      .fill('The first reviewer changed the stem');
    await pageA.getByTestId('contract-save').click();
    await expect(pageA.getByTestId('contract-notice')).toContainText('recorded');

    // The second reviewer acts on what they saw: it conflicts.
    await pageB
      .getByPlaceholder('Enter the question stem...')
      .fill('The second reviewer changed the stem');
    await pageB.getByTestId('contract-save').click();
    await expect(pageB.getByTestId('contract-conflict')).toBeVisible();

    // The draft is kept and nothing was rebased.
    await expect(pageB.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'The second reviewer changed the stem'
    );

    // The way on is a deliberate reload.
    await pageB.getByTestId('contract-reload').click();
    await expect(pageB.getByTestId('contract-conflict')).toHaveCount(0);
    await expect(pageB.getByPlaceholder('Enter the question stem...')).toHaveValue(
      'The first reviewer changed the stem'
    );

    await contextA.close();
    await contextB.close();
  });

  test('a lost response is retried exactly, and the history has one event', async ({
    page,
  }) => {
    let dropped = false;
    await page.route('**/local-review/questions/*/actions', async (route) => {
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

    await openLocalReview(page);
    await selectFixture(page, 'Local fixture: a page question for the lost response');

    await page
      .getByPlaceholder('Enter the question stem...')
      .fill('A stem that is saved exactly once');
    await page.getByTestId('contract-save').click();

    // The outcome is unknown, so the request is kept.
    await expect(page.getByTestId('contract-error')).toContainText(
      /could not be completed/i
    );
    await expect(page.getByTestId('contract-retry')).toBeVisible();

    await page.getByTestId('contract-retry').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    expect(historyCount(manifest.questions.pageRetry)).toBe(1);
  });

  test('never touches anything that is not loopback', async ({ page }) => {
    const offHost: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
        offHost.push(request.url());
      }
    });

    await openLocalReview(page);
    await selectFixture(page, 'Local fixture: a plain question');
    await page.getByTestId('contract-save').click();
    await expect(page.getByTestId('contract-notice')).toContainText('recorded');

    expect(offHost).toEqual([]);
  });

  test('the deferred controls are not there at all', async ({ page }) => {
    await openLocalReview(page);
    await selectFixture(page, 'Local fixture: a plain question');

    // Custom creation.
    await expect(page.getByTestId('new-question-button')).toHaveCount(0);
    // Duplicate and delete.
    await expect(page.getByRole('button', { name: 'Duplicate', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
    // Group assignment and notes.
    await expect(page.getByText('Review Notes')).toHaveCount(0);
    await expect(page.getByText('Group', { exact: true })).toHaveCount(0);
    // The bulk bar.
    const checkboxes = page.getByRole('checkbox');
    await checkboxes.nth(1).check();
    await expect(page.locator('.bulk-action-bar')).toHaveCount(0);
  });

  test('the production entry point does not select the local transport', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('ROV Quiz Review Panel');
    await expect(page.getByTestId('local-contract-app')).toHaveCount(0);
    await expect(page.getByTestId('contract-panel')).toHaveCount(0);
    await expect(page.getByTestId('local-signin')).toHaveCount(0);
  });
});
