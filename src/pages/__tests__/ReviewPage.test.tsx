/**
 * The review page in its two modes.
 *
 * The production mode must behave exactly as it always has. The contract
 * mode must speak the version-bearing contract and must HIDE everything the
 * contract cannot carry.
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewPage from '../ReviewPage';
import type { ReviewTransport } from '../../review/transport';
import type { ReviewContractQuestion } from '../../review/contractTypes';

vi.mock('../../utils/api', async () => {
  const actual = await vi.importActual<typeof import('../../utils/api')>(
    '../../utils/api'
  );
  return {
    ...actual,
    listQuestions: vi.fn(),
    listReviewManuals: vi.fn(),
    listCategories: vi.fn(),
    listGroups: vi.fn(),
    updateQuestion: vi.fn(),
    deleteQuestion: vi.fn(),
    duplicateQuestion: vi.fn(),
  };
});

import * as api from '../../utils/api';

const ITEM: api.QuestionReviewItem = {
  id: 'row-1',
  questionId: 'q-1',
  manualId: 'manual-1',
  manualName: 'Manual',
  jobId: 'job-1',
  reviewStatus: 'unreviewed',
  triageStatus: 'needs_review',
  sourceQuote: 'A quote',
  subsystemCategory: 'electrical_and_pdu',
  subsystemLabel: 'Electrical and PDU',
  factType: null,
  stem: 'The list row stem',
  options: ['Isolate', 'Reset', 'Log', 'Notify'],
  correctAnswer: 'Reset',
  correctAnswerIndex: 1,
  explanation: 'The list row explanation',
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
};

const SNAPSHOT: ReviewContractQuestion = {
  question_id: 'q-1',
  found: true,
  effective: {
    question_id: 'q-1',
    stem: 'The snapshot stem',
    options: ['Isolate', 'Reset', 'Log', 'Notify'],
    correct_answer: 'Reset',
    correct_answer_index: 1,
    explanation: 'The snapshot explanation',
    learning_categories: ['troubleshooting'],
    subsystem_category: 'electrical_and_pdu',
    subsystem_label: 'Electrical and PDU',
    difficulty: 'medium',
    min_rank: 'pilot_2',
    source_quote: 'A quote',
    tags: ['hydraulics'],
  },
  resolution: null,
  validation: { valid: true, issues: [] },
  source: null,
  overrides: {},
  answer_selection: null,
  content_revision: 3,
  decision_seq: 1,
  row_version: 7,
  effective_fingerprint: 'abcdef0123456789',
  fingerprint_policy: 'effective-content-v1',
  review_status: 'unreviewed',
  approval_match: { state: 'none' },
  policy: {
    approval_policy_revision: 'approval-policy-v1',
    taxonomy_version: 'taxonomy-v1',
  },
};

function contractTransport(): ReviewTransport {
  return {
    capabilities: {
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
    },
    listQuestions: async () => [ITEM],
    listManuals: async () => [],
    listCategories: async () => [],
    listGroups: async () => [],
    readSnapshot: async () => SNAPSHOT,
    applyAction: async (_questionId, request) => ({
      action: request.action,
      review_status: 'approved',
    }),
  };
}

beforeEach(() => {
  vi.mocked(api.listQuestions).mockResolvedValue([ITEM]);
  vi.mocked(api.listReviewManuals).mockResolvedValue([]);
  vi.mocked(api.listCategories).mockResolvedValue([]);
  vi.mocked(api.listGroups).mockResolvedValue([]);
  vi.mocked(api.updateQuestion).mockResolvedValue(ITEM);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('the review page in PRODUCTION mode', () => {
  it('loads the list with the legacy API and offers every control', async () => {
    render(<ReviewPage />);
    await screen.findByText('The list row stem');

    expect(api.listQuestions).toHaveBeenCalled();
    expect(screen.getByTestId('new-question-button')).toBeInTheDocument();
  });

  it('edits the row it selected, as it always did', async () => {
    const user = userEvent.setup();
    render(<ReviewPage />);
    await screen.findByText('The list row stem');

    await user.click(screen.getByText('The list row stem'));
    await waitFor(() =>
      expect(
        screen.getByPlaceholderText('Enter the question stem...')
      ).toHaveValue('The list row stem')
    );
    // The legacy controls are all there.
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.getByText('Review Notes')).toBeInTheDocument();
  });

  it('shows the bulk bar once a row is ticked', async () => {
    const user = userEvent.setup();
    render(<ReviewPage />);
    await screen.findByText('The list row stem');

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);
    expect(document.querySelector('.bulk-action-bar')).not.toBeNull();
  });
});

describe('the review page in CONTRACT mode', () => {
  it('hides everything the contract cannot carry', async () => {
    const user = userEvent.setup();
    render(<ReviewPage transport={contractTransport()} />);
    await screen.findByText('The list row stem');

    // Custom creation is not in the contract.
    expect(screen.queryByTestId('new-question-button')).toBeNull();
    // Neither is a bulk decision.
    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);
    expect(document.querySelector('.bulk-action-bar')).toBeNull();
  });

  it('uses the SNAPSHOT as the editor base, never the browse row', async () => {
    const user = userEvent.setup();
    render(<ReviewPage transport={contractTransport()} />);
    await screen.findByText('The list row stem');

    await user.click(screen.getByText('The list row stem'));
    await waitFor(() =>
      expect(
        screen.getByPlaceholderText('Enter the question stem...')
      ).toHaveValue('The snapshot stem')
    );
  });

  it('hides the editor controls the contract cannot carry', async () => {
    const user = userEvent.setup();
    render(<ReviewPage transport={contractTransport()} />);
    await screen.findByText('The list row stem');

    await user.click(screen.getByText('The list row stem'));
    await waitFor(() =>
      expect(screen.getByPlaceholderText('Enter the question stem...')).toHaveValue(
        'The snapshot stem'
      )
    );

    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByText('Review Notes')).toBeNull();
    expect(screen.queryByText('Group')).toBeNull();
  });

  it('shows the snapshot versions and the review status', async () => {
    const user = userEvent.setup();
    render(<ReviewPage transport={contractTransport()} />);
    await screen.findByText('The list row stem');

    await user.click(screen.getByText('The list row stem'));
    await waitFor(() =>
      expect(screen.getByTestId('contract-panel')).toBeInTheDocument()
    );
    expect(screen.getByTestId('contract-versions')).toHaveTextContent(
      'content_revision=3'
    );
    expect(screen.getByTestId('contract-review-status')).toHaveTextContent('unreviewed');
    expect(screen.getByTestId('contract-approval-match')).toHaveTextContent('none');
  });
});
