/**
 * The transport the review page talks to.
 *
 * The page NEVER calls an endpoint directly: it calls a transport. The
 * production transport is the existing API client; the local transport
 * talks to the disposable local stack. The page behaves the same either
 * way, and the local mode cannot reach anything that is not loopback,
 * because the transport it is given cannot.
 */

import type {
  GroupOption,
  LearningCategory,
  QuestionReviewItem,
  ReviewManual,
  TriageStatus,
} from '../utils/api';
import type {
  ReviewActionRequest,
  ReviewActionResponse,
  ReviewContractQuestion,
} from './contractTypes';

/**
 * What a transport supports.
 *
 * A capability that is false is HIDDEN, not merely ignored: a deferred
 * control must not be able to call anything.
 */
export interface ReviewCapabilities {
  /** bulk decisions on a selection */
  bulk: boolean;
  /** creating a custom question */
  create: boolean;
  /** duplicating a question */
  duplicate: boolean;
  /** deleting a question */
  delete: boolean;
  /** assigning a question to a group */
  groupAssignment: boolean;
  /** changing a triage state */
  triageMutation: boolean;
  /** the packs surface */
  packs: boolean;
  /** exporting a pack */
  export: boolean;
  /** publishing a pack */
  publishing: boolean;
  /** review notes the contract can persist */
  notes: boolean;
}

/** The parameters the browse list is read with. */
export interface ReviewListParams {
  manualId?: string;
  reviewStatus?: string;
  triageStatus?: TriageStatus;
  groupId?: string;
}

/** Everything the review page needs from the outside world. */
export interface ReviewTransport {
  readonly capabilities: ReviewCapabilities;

  /** The browse list. A summary: it is NOT an editable snapshot. */
  listQuestions(params: ReviewListParams): Promise<QuestionReviewItem[]>;
  listManuals(): Promise<ReviewManual[]>;
  listCategories(): Promise<LearningCategory[]>;
  listGroups(): Promise<GroupOption[]>;

  /**
   * The version-bearing snapshot for ONE question.
   *
   * This is the editor's base. A browse row is never used as one.
   */
  readSnapshot(questionId: string): Promise<ReviewContractQuestion>;

  /** The explicit, version-bearing review action. */
  applyAction(
    questionId: string,
    request: ReviewActionRequest
  ): Promise<ReviewActionResponse>;
}

/** The capabilities of a transport that supports nothing but reading. */
export function readOnlyCapabilities(): ReviewCapabilities {
  return {
    bulk: false,
    create: false,
    duplicate: false,
    delete: false,
    groupAssignment: false,
    triageMutation: false,
    packs: false,
    export: false,
    publishing: false,
    notes: false,
  };
}
