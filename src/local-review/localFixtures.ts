/**
 * SYNTHETIC local fixtures.
 *
 * The local application has a read and an action. It has no LIST endpoint,
 * and it does not need one: the browse list is a summary, and the fixtures
 * are enough to browse and to select a row. The SNAPSHOT and the ACTIONS are
 * the real thing - they go to the local application and to the database.
 *
 * The question ids here are the ids the local stack seeds. The browser test
 * asserts that they match the seeded rows, so the two cannot drift apart
 * silently.
 */

import type {
  GroupOption,
  LearningCategory,
  QuestionReviewItem,
  ReviewManual,
} from '../utils/api';

/**
 * The rows the local stack seeds, in the order it seeds them.
 *
 * The display stem is deliberately DIFFERENT from the content the row
 * really has: the browse row is a summary, and the editor's base is the
 * SNAPSHOT. A test that sees the real content in the editor therefore knows
 * the editor did not use the browse row.
 */
export const LOCAL_FIXTURE_QUESTIONS: Array<{
  questionId: string;
  label: string;
}> = [
  { questionId: 'local-harness-plain', label: 'Local fixture: a plain question' },
  {
    questionId: 'local-harness-edit',
    label: 'Local fixture: a question to edit and save',
  },
  {
    questionId: 'local-harness-intent',
    label: 'Local fixture: a question for the intent rules',
  },
  {
    questionId: 'local-harness-options',
    label: 'Local fixture: a question whose options change',
  },
  {
    questionId: 'local-harness-unresolved',
    label: 'Local fixture: an unresolved question',
  },
  {
    questionId: 'local-harness-unresolved-reject',
    label: 'Local fixture: an unresolved question to reject',
  },
  {
    questionId: 'local-harness-invalid',
    label: 'Local fixture: a question to invalidate',
  },
  {
    questionId: 'local-harness-conflict',
    label: 'Local fixture: a question for the conflict',
  },
  {
    questionId: 'local-harness-retry',
    label: 'Local fixture: a question for the lost response',
  },
  {
    questionId: 'local-harness-page-edit',
    label: 'Local fixture: a page question to edit and approve',
  },
  {
    questionId: 'local-harness-page-unresolved',
    label: 'Local fixture: a page question that does not resolve',
  },
  {
    questionId: 'local-harness-page-invalid',
    label: 'Local fixture: a page question to invalidate',
  },
  {
    questionId: 'local-harness-page-conflict',
    label: 'Local fixture: a page question for the conflict',
  },
  {
    questionId: 'local-harness-page-retry',
    label: 'Local fixture: a page question for the lost response',
  },
  {
    questionId: 'local-harness-api-edit',
    label: 'Local fixture: an API question to edit and approve',
  },
  {
    questionId: 'local-harness-api-conflict',
    label: 'Local fixture: an API question for the conflict',
  },
  {
    questionId: 'local-harness-api-retry',
    label: 'Local fixture: an API question for the lost response',
  },
];

const OPTIONS = ['Isolate', 'Reset', 'Log', 'Notify'];

export const LOCAL_QUESTION_FIXTURES: QuestionReviewItem[] =
  LOCAL_FIXTURE_QUESTIONS.map((entry, index) => ({
    id: `qrev_localharness${String(index + 1).padStart(2, '0')}`,
    questionId: entry.questionId,
    manualId: 'local-harness-manual',
    manualName: 'Local Harness Manual',
    jobId: 'local-harness-run',
    reviewStatus: 'unreviewed',
    triageStatus: 'needs_review',
    sourceQuote: 'Reset the controller before continuing.',
    subsystemCategory: 'electrical_and_pdu',
    subsystemLabel: 'Electrical and PDU',
    factType: null,
    stem: entry.label,
    options: OPTIONS,
    correctAnswer: 'Reset',
    correctAnswerIndex: 1,
    explanation: 'Resetting clears the transient fault.',
    difficulty: 'medium',
    minRank: 'pilot_2',
    confidence: 0,
    tags: ['hydraulics'],
    learningCategories: ['troubleshooting'],
    groupId: null,
    editedStem: null,
    editedOptions: null,
    editedExplanation: null,
    rejectionReason: null,
    judgeConfidence: null,
    judgePrimaryIssue: null,
    judgeResultJson: null,
    autoReviewedAt: null,
  }));

export const LOCAL_MANUAL_FIXTURES: ReviewManual[] = [
  { id: 'local-harness-manual', filename: 'Local Harness Manual' },
];

export const LOCAL_CATEGORY_FIXTURES: LearningCategory[] = [
  { category_id: 'troubleshooting', label: 'Troubleshooting' },
];

export const LOCAL_GROUP_FIXTURES: GroupOption[] = [
  { id: 'local-harness-manual', label: 'Local Harness Manual' },
];
