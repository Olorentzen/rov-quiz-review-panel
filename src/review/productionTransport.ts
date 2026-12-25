/**
 * The PRODUCTION transport.
 *
 * It speaks the production-shaped review contract:
 *
 *   GET  {base}/review/questions/{question_id}/snapshot
 *   POST {base}/review/questions/{question_id}/actions
 *   POST {base}/review/questions/{question_id}/delete
 *   POST {base}/review/questions/bulk-delete
 *   POST {base}/review/questions/{question_id}/duplicate (legacy path; the
 *        contract duplicate is POST {base}/review/questions/{question_id}/copy)
 *   POST {base}/review/questions/{question_id}/group
 *   POST {base}/review/questions/{question_id}/triage
 *
 * plus the browse and supporting reads that already exist.
 *
 * WIRED: the production App shell constructs it once (base = API_BASE,
 * token = the current session token read at request time) and hands it to
 * ReviewPage, so the review editor speaks the contract.
 *
 * CAPABILITIES are MODE-AWARE:
 *
 *   - creating a custom question is carried in BOTH modes;
 *   - the bulk decisions, delete and duplicate are OFFLINE only: they write
 *     through the contract, but a hosted panel must not be able to mass-edit
 *     or remove rows;
 *   - group assignment, triage mutation, notes, packs, export and publishing
 *     stay unsupported, so the page HIDES those controls.
 *
 * The base URL and the token are PARAMETERS. That is what lets the same
 * transport be driven against the disposable local stack in a test, and it
 * is why there is no flag and no environment-based selection: the caller
 * decides, explicitly, what it talks to.
 */

import { isHosted } from '../utils/featureFlags';
import type {
  GroupOption,
  LearningCategory,
  QuestionReviewItem,
  ReviewManual,
} from '../utils/api';
import type {
  QuestionDeleteRequest,
  QuestionDeleteResponse,
  QuestionDuplicateRequest,
  QuestionGroupRequest,
  QuestionsDeleteRequest,
  QuestionTriageRequest,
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
  const reason =
    typeof detail.reason === 'string'
      ? detail.reason
      : typeof body.detail === 'string'
        ? body.detail
        : `HTTP ${status}`;
  return {
    status,
    reason,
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

  // Mode-aware capabilities: the hosted panel carries only the
  // non-destructive writes; the offline (developer) panel gets the bulk,
  // delete and duplicate writers the contract routes carry.
  const offline = !isHosted;

  // The bulk decisions in the page are panel-orchestrated over the action
  // route, so there is nothing extra to carry for them. The destructive
  // writers are attached ONLY on the offline transport: a hosted transport
  // does not even carry the method, so a hidden control cannot call one.
  const transport: ReviewTransport = {
    capabilities: {
      bulk: offline,
      create: true,
      duplicate: offline,
      delete: offline,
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

    setQuestionGroup: (questionId: string, body: QuestionGroupRequest) =>
      request<ReviewActionResponse>(
        `/review/questions/${encodeURIComponent(questionId)}/group`,
        { method: 'POST', body: JSON.stringify(body) }
      ),

    recordTriageResult: (questionId: string, body: QuestionTriageRequest) =>
      request<ReviewActionResponse>(
        `/review/questions/${encodeURIComponent(questionId)}/triage`,
        { method: 'POST', body: JSON.stringify(body) }
      ),
  };

  if (offline) {
    transport.deleteQuestion = (
      questionId: string,
      body: QuestionDeleteRequest
    ) =>
      request<QuestionDeleteResponse>(
        `/review/questions/${encodeURIComponent(questionId)}/delete`,
        { method: 'POST', body: JSON.stringify(body) }
      );

    transport.deleteQuestions = (body: QuestionsDeleteRequest) =>
      request<QuestionDeleteResponse>('/review/questions/bulk-delete', {
        method: 'POST',
        body: JSON.stringify(body),
      });

    // The copy route: /duplicate belongs to the legacy writer, which would
    // shadow a contract route on the same path.
    transport.duplicateQuestion = (
      questionId: string,
      body: QuestionDuplicateRequest
    ) =>
      request<ReviewActionResponse>(
        `/review/questions/${encodeURIComponent(questionId)}/copy`,
        { method: 'POST', body: JSON.stringify(body) }
      );
  }

  return transport;
}
