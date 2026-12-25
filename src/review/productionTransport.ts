/**
 * The PRODUCTION transport.
 *
 * It speaks the production-shaped review contract:
 *
 *   GET  {base}/review/questions/{question_id}/snapshot
 *   POST {base}/review/questions/{question_id}/actions
 *
 * plus the browse and supporting reads that already exist.
 *
 * WIRED: the production App shell constructs it once (base = API_BASE,
 * token = the current session token read at request time) and hands it to
 * ReviewPage, so the review editor speaks the contract.
 *
 * CAPABILITIES: the contract carries the snapshot, the version-bearing
 * actions, and creating a custom question (POST /review/questions now calls
 * approval.create_custom_question with the caller's token). Every other
 * control (bulk decisions, duplicate, delete, group assignment, triage
 * mutation, notes, packs, export, publishing) is declared unsupported so the
 * page HIDES it - a deferred control must not reach a dead legacy writer.
 *
 * The base URL and the token are PARAMETERS. That is what lets the same
 * transport be driven against the disposable local stack in a test, and it
 * is why there is no flag and no environment-based selection: the caller
 * decides, explicitly, what it talks to.
 */

import type {
  GroupOption,
  LearningCategory,
  QuestionReviewItem,
  ReviewManual,
} from '../utils/api';
import type {
  ReviewActionRequest,
  ReviewActionResponse,
  ReviewContractQuestion,
  ReviewRefusal,
} from './contractTypes';
import { ReviewRefusalError } from './submission';
import type { ReviewListParams, ReviewTransport } from './transport';

export interface ReviewTransportOptions {
  /**
   * The API base, INCLUDING the path prefix: the production base ends in
   * ``/api``.
   */
  baseUrl: string;
  /**
   * The caller's own token, or a function that returns it.
   *
   * A function is read AT REQUEST TIME, so a caller that signs in after the
   * transport was built still sends the current session's token.
   */
  token: string | (() => string);
  /** The fetch to use. Defaults to the global one. */
  fetchImpl?: typeof fetch;
}

function buildQuery(params: ReviewListParams): string {
  const query = new URLSearchParams();
  if (params.manualId) query.set('manual_id', params.manualId);
  if (params.reviewStatus) query.set('review_status', params.reviewStatus);
  if (params.triageStatus && params.triageStatus !== 'all') {
    query.set('triage_status', params.triageStatus);
  }
  if (params.groupId) query.set('group_id', params.groupId);
  const encoded = query.toString();
  return encoded ? `?${encoded}` : '';
}

/** The machine-readable body of a refusal. */
function toRefusal(status: number, payload: unknown): ReviewRefusal {
  const body = (payload ?? {}) as Record<string, unknown>;
  const detail =
    body.detail && typeof body.detail === 'object'
      ? (body.detail as Record<string, unknown>)
      : body;
  return {
    status,
    reason:
      typeof detail.reason === 'string' ? detail.reason : `HTTP ${status}`,
    ...(typeof detail.path === 'string' ? { path: detail.path } : {}),
    ...(Array.isArray(detail.issues) ? { issues: detail.issues } : {}),
  };
}

export function createReviewTransport(
  options: ReviewTransportOptions
): ReviewTransport {
  const base = options.baseUrl.replace(/\/$/, '');
  const doFetch = options.fetchImpl ?? fetch;
  const currentToken = () =>
    typeof options.token === 'function' ? options.token() : options.token;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await doFetch(`${base}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${currentToken()}`,
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    if (!response.ok) {
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      throw new ReviewRefusalError(toRefusal(response.status, payload));
    }
    return (await response.json()) as T;
  }

  return {
    capabilities: {
      bulk: false,
      create: true,
      duplicate: false,
      delete: false,
      groupAssignment: false,
      triageMutation: false,
      packs: false,
      export: false,
      publishing: false,
      notes: false,
    },

    listQuestions: (params) =>
      request<QuestionReviewItem[]>(`/review/questions${buildQuery(params)}`),
    listManuals: () => request<ReviewManual[]>('/review/manuals'),
    listCategories: () => request<LearningCategory[]>('/review/categories'),
    listGroups: () => request<GroupOption[]>('/groups'),

    readSnapshot: (questionId) =>
      request<ReviewContractQuestion>(
        `/review/questions/${encodeURIComponent(questionId)}/snapshot`
      ),

    applyAction: (questionId, body: ReviewActionRequest) =>
      request<ReviewActionResponse>(
        `/review/questions/${encodeURIComponent(questionId)}/actions`,
        { method: 'POST', body: JSON.stringify(body) }
      ),
  };
}
