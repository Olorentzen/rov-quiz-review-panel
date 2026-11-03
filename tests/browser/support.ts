/**
 * Shared support for the browser acceptance tests.
 *
 * The manifest is written by the harness's setup script: it holds the
 * disposable stack's credentials and the ids of the rows it seeded. It is
 * never committed.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Page } from '@playwright/test';

export interface HarnessManifest {
  apiBase: string;
  panelUrl: string;
  productionPanelUrl: string;
  supabaseUrl: string;
  anonKey: string;
  users: Record<string, { id: string; email: string; password: string }>;
  questions: Record<string, string>;
}

export const manifest: HarnessManifest = JSON.parse(
  readFileSync(
    process.env.LOCAL_REVIEW_MANIFEST ??
      join(__dirname, '..', '..', 'local-review-harness.json'),
    'utf-8'
  )
);

/** The disposable database's container. The tests assert against it. */
const DB_CONTAINER = 'supabase_db_supalocal';

export function dbScalar(sql: string): string {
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
  );
  return out.trim();
}

export function reviewStatus(questionId: string): string {
  return dbScalar(
    `select review_status from rehearsal_review.review_questions where question_id = '${questionId}';`
  );
}

export function historyCount(questionId: string): number {
  return Number(
    dbScalar(
      `select count(*) from approval.question_history where question_id = '${questionId}';`
    )
  );
}

/** Sign in to the LOCAL stack and wait for the local session. */
export async function signInLocal(page: Page, path: string) {
  await page.goto(path);
  await page.getByTestId('local-signin-email').fill(manifest.users.reviewer.email);
  await page.getByTestId('local-signin-password').fill(
    manifest.users.reviewer.password
  );
  await page.getByTestId('local-signin-submit').click();
}
