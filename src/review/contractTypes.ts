/**
 * The review contract's types.
 *
 * These describe the EXPLICIT, VERSION-BEARING review contract: the shape a
 * question is read in, the shape a review action is submitted in, and the
 * shape of a structured refusal.
 *
 * They are shared: the production page and the local harness both speak
 * them. They are NOT local-specific - nothing here knows about the
 * disposable stack.
 */

/**
 * The override fields the boundary accepts, in the matrix's order.
 *
 * This is the boundary's list, not the panel's: the boundary REJECTS an
 * unknown field, so the panel must not invent one and must not quietly drop
 * one either.
 *
 * The answer selection is an override field too, but it is not listed here:
 * it is bound to a specific option list, so it is managed separately (see
 * `SELECTION_FIELD`).
 */
export const OVERRIDABLE_FIELDS = [
  'stem',
  'options',
  'explanation',
  'learning_categories',
  'subsystem_category',
  'subsystem_label',
  'difficulty',
  'min_rank',
  'source_quote',
  'tags',
] as const;

export type OverridableField = (typeof OVERRIDABLE_FIELDS)[number];

/** The override field that carries the answer selection. */
export const SELECTION_FIELD = 'correct_answer_selection';

/** A bound answer selection: an index and the digest of the list it names. */
export interface AnswerSelection {
  index: number;
  options_fingerprint: string;
}

/** An override patch. A null value CLEARS that override back to the source. */
export type OverridePatch = Record<string, unknown>;

export interface ValidationIssue {
  reason: string;
  severity?: string;
  detail?: string;
  path?: string;
}

export interface EffectiveContent {
  question_id?: string;
  origin?: string;
  source_question_id?: string | null;
  source_revision?: number | null;
  manual_id?: string | null;
  stem?: string;
  options?: string[];
  correct_answer?: string | null;
  correct_answer_index?: number | null;
  explanation?: string;
  learning_categories?: string[];
  subsystem_category?: string | null;
  subsystem_label?: string | null;
  difficulty?: string | null;
  min_rank?: string | number | null;
  source_quote?: string | null;
  tags?: string[];
  answer_selection?: 'source' | 'override' | string;
  answer_selection_basis?: string | null;
  source_answer_mismatch?: boolean;
}

/** What the staff read returns: one consistent, version-bearing snapshot. */
export interface ReviewContractQuestion {
  question_id: string;
  found: boolean;
  /** null when the content does not resolve. */
  effective: EffectiveContent | null;
  /** why the content does not resolve, when it does not. */
  resolution: { reason?: string; detail?: string } | null;
  /** the content validation's verdict. */
  validation: { valid?: boolean; issues?: ValidationIssue[] } | null;
  /** the pipeline's source, so an unresolved question can still be edited. */
  source: EffectiveContent | null;
  overrides: Record<string, unknown>;
  answer_selection: AnswerSelection | null;
  content_revision: number;
  decision_seq: number;
  row_version: number;
  effective_fingerprint: string | null;
  fingerprint_policy: string | null;
  review_status: string;
  /** NOT the review status: whether the approval EVIDENCE matches. */
  approval_match: {
    state: 'none' | 'matched' | 'stale' | string;
    approved_content_revision?: number | null;
    approved_fingerprint?: string | null;
    approved_policy_revision?: string | null;
    approved_taxonomy_version?: string | null;
    approved_by?: string | null;
    approved_at?: string | null;
  };
  policy: {
    approval_policy_revision: string;
    taxonomy_version: string;
  };
}

/** The request the panel submits. Every version is the caller's. */
export interface ReviewActionRequest {
  request_id: string;
  expected_content_revision: number;
  expected_decision_seq: number;
  expected_row_version: number;
  action: 'save' | 'approve' | 'reject';
  overrides?: OverridePatch | null;
  rejection_reason?: string | null;
  approval_policy_revision: string;
  taxonomy_version: string;
}

/** Delete ONE question, against the row version the panel observed. */
export interface QuestionDeleteRequest {
  request_id: string;
  expected_row_version: number;
  approval_policy_revision: string;
  taxonomy_version: string;
}

/** Delete questions, each against the row version the panel observed. */
export interface QuestionsDeleteRequest {
  request_id: string;
  question_ids: string[];
  expected_row_versions: Record<string, number>;
  approval_policy_revision: string;
  taxonomy_version: string;
}

/** What a delete reports back. */
export interface QuestionDeleteResponse {
  status?: string;
  action?: string;
  deleted?: string[];
  mutated?: boolean;
}

/** Duplicate a question as a new custom question. */
export interface QuestionDuplicateRequest {
  request_id: string;
  approval_policy_revision: string;
  taxonomy_version: string;
}

/** Assign a question to a group (null clears the assignment). */
export interface QuestionGroupRequest {
  request_id: string;
  group_id: string | null;
  expected_row_version: number;
  approval_policy_revision: string;
  taxonomy_version: string;
}

/** Record a triage result for a question. */
export interface QuestionTriageRequest {
  request_id: string;
  triage_status: string;
  triage_result?: Record<string, unknown> | null;
  expected_row_version: number;
  approval_policy_revision: string;
  taxonomy_version: string;
}

/** The operation's result. */
export interface ReviewActionResponse {
  status?: string;
  question_id?: string;
  action?: string;
  actor_id?: string;
  content_revision?: number;
  decision_seq?: number;
  row_version?: number;
  review_status?: string;
  approved?: boolean;
  mutated?: boolean;
  resolution_error?: string | null;
  effective_fingerprint?: string | null;
}

/** A structured refusal, as the application reports it. */
export interface ReviewRefusal {
  status: number;
  reason: string;
  path?: string;
  issues?: ValidationIssue[];
  [key: string]: unknown;
}
