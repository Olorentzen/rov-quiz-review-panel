/**
 * The browser acceptance tests for the panel's local review harness.
 *
 * They drive the ISOLATED local stack end to end: the panel's local entry
 * point, the local approval application, PostgREST and the disposable
 * rehearsal database.
 *
 * Nothing here touches the production API, and one of the tests checks that.
 */

import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

interface HarnessManifest {
  apiBase: string
  panelUrl: string
  productionPanelUrl: string
  supabaseUrl: string
  anonKey: string
  users: Record<string, { id: string; email: string; password: string }>
  questions: Record<string, string>
}

const manifest: HarnessManifest = JSON.parse(
  readFileSync(
    process.env.LOCAL_REVIEW_MANIFEST ??
      join(__dirname, '..', '..', 'local-review-harness.json'),
    'utf-8'
  )
)

/** The disposable database's container. The tests assert against it. */
const DB_CONTAINER = 'supabase_db_supalocal'

function dbScalar(sql: string): string {
  const out = execFileSync(
    'docker',
    [
      'exec',
      '-i',
      DB_CONTAINER,
      'psql',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-tA',
      '-c',
      sql,
    ],
    { encoding: 'utf-8' }
  )
  return out.trim()
}

function reviewStatus(questionId: string): string {
  return dbScalar(
    `select review_status from rehearsal_review.review_questions where question_id = '${questionId}';`
  )
}

function historyCount(questionId: string): number {
  return Number(
    dbScalar(
      `select count(*) from approval.question_history where question_id = '${questionId}';`
    )
  )
}

async function signIn(page: Page, who: 'reviewer' | 'unapproved' | 'ordinary') {
  const user = manifest.users[who]
  await page.goto('/local-review-contract.html')
  await page.getByTestId('local-signin-email').fill(user.email)
  await page.getByTestId('local-signin-password').fill(user.password)
  await page.getByTestId('local-signin-submit').click()
  await expect(page.getByTestId('local-review')).toBeVisible()
}

async function loadQuestion(page: Page, key: keyof typeof manifest.questions) {
  await page.getByTestId('local-question-id').fill(manifest.questions[key])
  await page.getByTestId('local-load').click()
}

test.describe('the local review harness', () => {
  test('an approved reviewer loads a question and sees its whole state', async ({
    page,
  }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'plain')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    // The review status and the approval-match state are shown SEPARATELY.
    await expect(page.getByTestId('local-review-status')).toHaveText('unreviewed')
    await expect(page.getByTestId('local-approval-match')).toHaveText('none')

    // The three versions.
    const versions = await page.getByTestId('local-versions').innerText()
    expect(versions).toMatch(/content_revision=\d+/)
    expect(versions).toMatch(/decision_seq=\d+/)
    expect(versions).toMatch(/row_version=\d+/)

    // The policy and taxonomy versions.
    const policy = await page.getByTestId('local-policy').innerText()
    expect(policy).toMatch(/policy=.+/)
    expect(policy).toMatch(/taxonomy=.+/)

    // The effective content.
    await expect(
      page.getByPlaceholder('Enter the question stem...')
    ).toHaveValue('What is the correct action before activation?')
    await expect(page.getByPlaceholder('Option A')).toHaveValue('Isolate')
  })

  test('an unapproved reviewer is refused', async ({ page }) => {
    await signIn(page, 'unapproved')
    await loadQuestion(page, 'plain')
    await expect(page.getByTestId('local-error')).toBeVisible()
    await expect(page.getByTestId('local-error')).toContainText(/refused/i)
    await expect(page.getByTestId('local-meta')).toHaveCount(0)
  })

  test('an ordinary user is refused', async ({ page }) => {
    await signIn(page, 'ordinary')
    await loadQuestion(page, 'plain')
    await expect(page.getByTestId('local-error')).toBeVisible()
    await expect(page.getByTestId('local-meta')).toHaveCount(0)
  })

  test('an edit is saved and survives a reload', async ({ page }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'edit')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    await page
      .getByPlaceholder('Enter the question stem...')
      .fill('What must the operator do before activation?')
    await page.getByTestId('local-save').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')

    await page.getByTestId('local-reload').click()
    await expect(
      page.getByPlaceholder('Enter the question stem...')
    ).toHaveValue('What must the operator do before activation?')
  })

  test('the request carries the reviewer intent exactly', async ({ page }) => {
    const bodies: Record<string, unknown>[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/actions')) {
        bodies.push(request.postDataJSON() as Record<string, unknown>)
      }
    })

    await signIn(page, 'reviewer')
    await loadQuestion(page, 'intent')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    // The explanation is emptied. That is a VALUE, not a clear: the source
    // has a real explanation, so the reviewer wants no explanation rather
    // than the source's one back.
    await page.getByPlaceholder('Explain the correct answer...').fill('')
    // The stem and the tags are not touched at all, so they are not sent.
    await page.getByTestId('local-save').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')

    expect(bodies.length).toBe(1)
    const overrides = bodies[0].overrides as Record<string, unknown>
    expect(overrides).toEqual({ explanation: '' })
    expect(overrides).not.toHaveProperty('stem')
    expect(overrides).not.toHaveProperty('tags')
    expect(overrides).not.toHaveProperty('options')
  })

  test('changing the options requires a new, bound selection', async ({
    page,
  }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'options')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    await page.getByPlaceholder('Option A').fill('Isolate the circuit')

    // The old answer no longer names the options on screen.
    await expect(page.getByTestId('local-selection-invalidated')).toBeVisible()
    await expect(page.getByTestId('local-approve')).toBeDisabled()

    // The reviewer chooses again.
    await page.getByRole('button', { name: 'A', exact: true }).click()
    await expect(page.getByTestId('local-selection-invalidated')).toHaveCount(0)
    await expect(page.getByTestId('local-approve')).toBeEnabled()

    await page.getByTestId('local-approve').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')
    expect(reviewStatus(manifest.questions.options)).toBe('approved')
  })

  test('an invalid draft is saved with diagnostics, and is not approved', async ({
    page,
  }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'invalid')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    await page.getByPlaceholder('Enter the question stem...').fill('')
    await page.getByTestId('local-save').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')

    // The read now carries the diagnostics.
    await expect(page.getByTestId('local-validation')).toBeVisible()

    // The approval is refused, and the row is not approved.
    await page.getByTestId('local-approve').click()
    await expect(page.getByTestId('local-refusal')).toBeVisible()
    expect(reviewStatus(manifest.questions.invalid)).not.toBe('approved')
  })

  test('an unresolved question stays viewable and can be corrected', async ({
    page,
  }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'unresolved')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    // The content does not resolve, and the screen says so.
    await expect(page.getByTestId('local-resolution')).toBeVisible()
    await expect(page.getByTestId('local-resolution')).toContainText(
      'does not resolve'
    )

    // It is still viewable: the source with the overrides applied.
    await expect(page.getByPlaceholder('Option A')).toHaveValue(
      'Isolate the circuit'
    )
    await expect(
      page.getByPlaceholder('Enter the question stem...')
    ).toHaveValue('What is the correct action before activation?')

    // And it is correctable: choosing the answer again binds it to the
    // options on screen, and the content resolves.
    await page.getByRole('button', { name: 'B', exact: true }).click()
    await page.getByTestId('local-approve').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')
    expect(reviewStatus(manifest.questions.unresolved)).toBe('approved')
  })

  test('an unresolved question can be rejected with a reason', async ({ page }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'unresolvedReject')
    await expect(page.getByTestId('local-resolution')).toBeVisible()

    await page.getByTestId('local-reject-reason-select').selectOption('ambiguous_stem')
    await page.getByTestId('local-reject').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')
    expect(reviewStatus(manifest.questions.unresolvedReject)).toBe('rejected')
  })

  test('a rejection without a reason is not sent', async ({ page }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'unresolvedReject')
    await page.getByTestId('local-reject').click()
    await expect(page.getByTestId('local-error')).toContainText(/reason/i)
  })

  test('a second reviewer on the same row conflicts, and keeps their draft', async ({
    browser,
  }) => {
    const contextA = await browser.newContext()
    const contextB = await browser.newContext()
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()

    await signIn(pageA, 'reviewer')
    await loadQuestion(pageA, 'conflict')
    await expect(pageA.getByTestId('local-meta')).toBeVisible()

    await signIn(pageB, 'reviewer')
    await loadQuestion(pageB, 'conflict')
    await expect(pageB.getByTestId('local-meta')).toBeVisible()

    // The first reviewer acts.
    await pageA
      .getByPlaceholder('Enter the question stem...')
      .fill('The first reviewer changed the stem')
    await pageA.getByTestId('local-save').click()
    await expect(pageA.getByTestId('local-notice')).toContainText('recorded')

    // The second reviewer acts on what they saw: it conflicts.
    await pageB
      .getByPlaceholder('Enter the question stem...')
      .fill('The second reviewer changed the stem')
    await pageB.getByTestId('local-save').click()
    await expect(pageB.getByTestId('local-conflict')).toBeVisible()

    // The draft is kept, and nothing was rebased.
    await expect(
      pageB.getByPlaceholder('Enter the question stem...')
    ).toHaveValue('The second reviewer changed the stem')

    // The way on is a deliberate reload.
    await pageB.getByTestId('local-reload').click()
    await expect(pageB.getByTestId('local-conflict')).toHaveCount(0)
    await expect(
      pageB.getByPlaceholder('Enter the question stem...')
    ).toHaveValue('The first reviewer changed the stem')

    await contextA.close()
    await contextB.close()
  })

  test('a lost response is retried exactly, and the history has one event', async ({
    page,
  }) => {
    let dropped = false
    await page.route('**/local-review/questions/*/actions', async (route) => {
      if (dropped) {
        await route.continue()
        return
      }
      dropped = true
      // The request reaches the server and is committed, but the answer
      // never reaches the browser.
      await route.fetch()
      await route.abort()
    })

    await signIn(page, 'reviewer')
    await loadQuestion(page, 'retry')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    await page
      .getByPlaceholder('Enter the question stem...')
      .fill('A stem that is saved exactly once')
    await page.getByTestId('local-save').click()

    // The outcome is unknown, so the request is kept.
    await expect(page.getByTestId('local-error')).toContainText(
      /could not be completed/i
    )
    await expect(page.getByTestId('local-retry')).toBeVisible()

    await page.getByTestId('local-retry').click()
    await expect(page.getByTestId('local-notice')).toContainText('recorded')

    expect(historyCount(manifest.questions.retry)).toBe(1)
  })

  test('a backend that is not there is visible, and nothing goes to production', async ({
    page,
  }) => {
    await page.route(`${manifest.apiBase}/**`, (route) => route.abort())

    const offHost: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
        offHost.push(request.url())
      }
    })

    await signIn(page, 'reviewer')
    await expect(page.getByTestId('local-backend-down')).toBeVisible()
    await expect(page.getByTestId('local-load')).toBeDisabled()

    expect(offHost).toEqual([])
  })

  test('the harness does not offer a field the contract cannot persist', async ({
    page,
  }) => {
    await signIn(page, 'reviewer')
    await loadQuestion(page, 'plain')
    await expect(page.getByTestId('local-meta')).toBeVisible()

    // The local action contract has NO Review Notes field, so the harness
    // hides the editor's one rather than showing something that is dropped.
    await expect(page.getByPlaceholder('Internal review notes...')).toHaveCount(0)
    await expect(page.getByText('Review Notes')).toHaveCount(0)
  })

  test('the production entry point is unchanged', async ({ page }) => {
    // The production entry point is its own page, with its own title, and it
    // does not carry the harness.
    await page.goto('/')
    await expect(page).toHaveTitle('ROV Quiz Review Panel')
    await expect(page.getByTestId('local-review')).toHaveCount(0)
    await expect(page.getByTestId('local-signin')).toHaveCount(0)

    // The harness is a SEPARATE entry point, and it asks for its own local
    // session rather than the production one.
    await page.goto('/local-review-contract.html')
    await expect(page).toHaveTitle('ROV Quiz Review Panel - LOCAL CONTRACT (isolated)')
    await expect(page.getByTestId('local-signin')).toHaveCount(1)
    await expect(page.getByTestId('local-review')).toHaveCount(0)
  })
})