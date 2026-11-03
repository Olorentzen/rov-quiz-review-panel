/**
 * A FROZEN submission, and the outcome of one.
 *
 * A submission is built once and then never changes: the request id, the
 * versions and the payload are fixed when it is created. A retry is the
 * SAME request - the same id, the same versions, the same payload - so the
 * database can recognise it and answer with the recorded outcome.
 *
 * That is why a retry must not pick up a draft that changed in the
 * meantime: the frozen request is what was decided, not what the editor
 * happens to show now.
 */

import type {
  ReviewActionRequest,
  ReviewActionResponse,
  ReviewContractQuestion,
  ReviewRefusal,
} from './contractTypes';

/** A request id the client generates. One id per submission. */
export function newRequestId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  // A fallback that is still a fresh id, for a browser without
  // crypto.randomUUID. It is only ever a request id.
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** A submission, frozen. */
export interface FrozenSubmission {
  requestId: string;
  /** The row this submission is for. It is frozen with the request. */
  questionId: string;
  body: ReviewActionRequest;
  action: 'save' | 'approve' | 'reject';
}

export interface CreateSubmissionParams {
  questionId: string;
  action: 'save' | 'approve' | 'reject';
  overrides: ReviewActionRequest['overrides'];
  rejectionReason: string | null;
  /** The snapshot the draft belongs to. Its versions are the caller's. */
  snapshot: ReviewContractQuestion;
  /** An explicit id, for a test or a retry of an existing submission. */
  requestId?: string;
}

/**
 * Build a frozen submission from a snapshot and the intended patch.
 *
 * The versions come from the SNAPSHOT the draft belongs to - never from
 * the server's current state, and never from the browse row.
 */
export function createFrozenSubmission(
  params: CreateSubmissionParams
): FrozenSubmission {
  const { questionId, action, overrides, rejectionReason, snapshot } = params;
  const requestId = params.requestId ?? newRequestId();
  return {
    requestId,
    questionId,
    action,
    body: {
      request_id: requestId,
      expected_content_revision: snapshot.content_revision,
      expected_decision_seq: snapshot.decision_seq,
      expected_row_version: snapshot.row_version,
      action,
      overrides,
      rejection_reason: action === 'reject' ? rejectionReason : null,
      approval_policy_revision: snapshot.policy.approval_policy_revision,
      taxonomy_version: snapshot.policy.taxonomy_version,
    },
  };
}

/** A refusal, carried as an error. */
export class ReviewRefusalError extends Error {
  readonly refusal: ReviewRefusal;

  constructor(refusal: ReviewRefusal) {
    super(`The review contract refused the action: ${refusal.reason}`);
    this.name = 'ReviewRefusalError';
    this.refusal = refusal;
  }
}

/** Is this error a structured refusal? */
export function isRefusalError(error: unknown): error is ReviewRefusalError {
  return error instanceof ReviewRefusalError;
}

/**
 * How a submission failed.
 *
 * `conflict`  the row moved on: the versions are stale. The draft is kept,
 *              nothing is rebased, and a reload is a deliberate act.
 * `refused`   the request was well-formed but the contract refused it
 *              (the content does not resolve, it is not valid, the policy
 *              is retired...). The reason is shown.
 * `unknown`   the outcome is UNKNOWN: the request may or may not have been
 *              committed. The request stays frozen so it can be retried
 *              exactly.
 */
export type SubmissionFailure =
  | { kind: 'conflict'; refusal: ReviewRefusal }
  | { kind: 'refused'; refusal: ReviewRefusal }
  | { kind: 'unknown'; message: string };

/** Classify a failed submission. */
export function classifyFailure(error: unknown): SubmissionFailure {
  if (isRefusalError(error)) {
    const refusal = error.refusal;
    if (refusal.status === 409) {
      return { kind: 'conflict', refusal };
    }
    return { kind: 'refused', refusal };
  }
  return {
    kind: 'unknown',
    message: error instanceof Error ? error.message : String(error),
  };
}

/** The result of a submission that succeeded. */
export type SubmissionOutcome = ReviewActionResponse;
