/**
 * The client for the ISOLATED local approval application.
 *
 * This client never falls back to the production API and never uses the
 * production Supabase project. If the local backend is not configured, the
 * request fails with a clear message instead of quietly reaching for the
 * hosted service.
 *
 * AND IT NEVER REACHES A HOSTED SERVICE AT ALL: every destination is checked
 * against the LOCAL DESTINATION GUARD before a request is sent, and a
 * redirect is never followed.
 */

import {
  assertLocalDestination,
  guardedFetch,
  LOCAL_API_PORTS,
} from './localGuard';
import type {
  ReviewActionRequest,
  ReviewActionResponse,
  ReviewContractQuestion,
  ReviewRefusal,
} from '../review/contractTypes';
import { ReviewRefusalError } from '../review/submission';

/** The local session's token lives under its OWN key: the production
 * session in localStorage is never read and never written. */
export const LOCAL_TOKEN_KEY = 'local_review_token';

/** The only fetch the harness uses for the local application. */
const apiFetch = guardedFetch(LOCAL_API_PORTS, 'local review application');

function localApiBase(): string {
  const base = import.meta.env.VITE_LOCAL_REVIEW_API_BASE as string | undefined;
  if (!base) {
    throw new Error(
      'The local review backend is not configured. Set ' +
        'VITE_LOCAL_REVIEW_API_BASE to the local application and start it with ' +
        '`python -m pdf_ingestion.tests.local_approval_app`. The panel does ' +
        'not fall back to the production API.'
    );
  }
  // The destination is checked HERE, before the base is ever used.
  const checked = assertLocalDestination(
    base,
    LOCAL_API_PORTS,
    'local review application'
  );
  return checked.toString().replace(/\/$/, '');
}

/**
 * Why the configured destination cannot be used, or null when it can.
 *
 * A hosted destination is refused, not merely unreachable, so the harness
 * can say so.
 */
export function localApiDestinationProblem(): string | null {
  try {
    localApiBase();
    return null;
  } catch (err) {
    return String((err as Error).message ?? err);
  }
}

export function getLocalToken(): string | null {
  return localStorage.getItem(LOCAL_TOKEN_KEY);
}

export function setLocalToken(token: string | null): void {
  if (token === null) {
    localStorage.removeItem(LOCAL_TOKEN_KEY);
  } else {
    localStorage.setItem(LOCAL_TOKEN_KEY, token);
  }
}

function authHeaders(): Record<string, string> {
  const token = getLocalToken();
  if (!token) {
    throw new Error('Not signed in to the local review backend.');
  }
  return { Authorization: `Bearer ${token}` };
}

/**
 * A refusal the application reports, with its reason and its field path.
 *
 * The class itself lives with the shared contract code; this name is kept
 * so the harness's existing callers and tests keep working.
 */
export const LocalRefusal = ReviewRefusalError;
export type LocalRefusal = ReviewRefusalError;

async function toRefusal(response: Response): Promise<ReviewRefusal> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const detail = (payload as { detail?: unknown } | null)?.detail;
  const body = (detail && typeof detail === 'object' ? detail : {}) as Record<string, unknown>;
  return {
    status: response.status,
    reason: typeof body.reason === 'string' ? body.reason : `HTTP ${response.status}`,
    ...(typeof body.path === 'string' ? { path: body.path } : {}),
    ...(Array.isArray(body.issues) ? { issues: body.issues } : {}),
  };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = localApiBase();
  const response = await apiFetch(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) {
    throw new LocalRefusal(await toRefusal(response));
  }
  return (await response.json()) as T;
}

/** The version-bearing staff read. */
export async function readReviewQuestion(
  questionId: string
): Promise<ReviewContractQuestion> {
  return request<ReviewContractQuestion>(
    `/local-review/questions/${encodeURIComponent(questionId)}`
  );
}

/** An explicit review action, with the caller's versions and request id. */
export async function applyReviewAction(
  questionId: string,
  body: ReviewActionRequest
): Promise<ReviewActionResponse> {
  return request<ReviewActionResponse>(
    `/local-review/questions/${encodeURIComponent(questionId)}/actions`,
    { method: 'POST', body: JSON.stringify(body) }
  );
}

/** Whether the local backend answers at all. */
export async function checkLocalBackend(): Promise<boolean> {
  try {
    const base = localApiBase();
    const response = await apiFetch(`${base}/openapi.json`, {
      headers: { 'Content-Type': 'application/json' },
    });
    return response.ok;
  } catch {
    // A refused destination counts as "not there": the harness shows the
    // reason separately, and nothing was sent.
    return false;
  }
}
