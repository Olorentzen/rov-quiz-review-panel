/**
 * The contract mode's state: the snapshot base, the versions, the frozen
 * submission, the conflict and the loading races.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useContractReview } from '../useContractReview';
import type { Question } from '../../types/pack';
import { ReviewRefusalError } from '../submission';
import type { ReviewContractQuestion } from '../contractTypes';
import type { ReviewTransport } from '../transport';

function snapshot(
  questionId: string,
  overrides: Partial<ReviewContractQuestion> = {}
): ReviewContractQuestion {
  return {
    question_id: questionId,
    found: true,
    effective: {
      question_id: questionId,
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
      source_quote: 'Reset the controller before continuing.',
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
    ...overrides,
  };
}

const CAPABILITIES = {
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

function transportFor(overrides: Partial<ReviewTransport> = {}) {
  const actions: Array<{ questionId: string; request: unknown }> = [];
  const transport: ReviewTransport = {
    capabilities: CAPABILITIES,
    listQuestions: async () => [],
    listManuals: async () => [],
    listCategories: async () => [],
    listGroups: async () => [],
    readSnapshot: async (questionId) => snapshot(questionId),
    applyAction: async (questionId, request) => {
      actions.push({ questionId, request });
      return { action: request.action, review_status: 'approved' };
    },
    ...overrides,
  };
  return { transport, actions };
}

describe('the contract mode', () => {
  it('uses the SNAPSHOT as the editor base', async () => {
    const { transport } = transportFor();
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });

    expect(result.current.draft?.stem).toBe('The snapshot stem');
    expect(result.current.snapshot?.content_revision).toBe(3);
    expect(result.current.actionable).toBe(true);
  });

  it('is not actionable before the snapshot has arrived', async () => {
    let release: (() => void) | null = null;
    const { transport } = transportFor({
      readSnapshot: async (questionId) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return snapshot(questionId);
      },
    });
    const { result } = renderHook(() => useContractReview(transport));

    act(() => {
      void result.current.select('q-1');
    });
    expect(result.current.draft).toBeNull();
    expect(result.current.actionable).toBe(false);

    await act(async () => {
      release?.();
    });
    await waitFor(() => expect(result.current.actionable).toBe(true));
  });

  it('does not let a slow snapshot overwrite a later selection', async () => {
    const delays: Record<string, number> = { 'q-slow': 40, 'q-fast': 0 };
    const { transport } = transportFor({
      readSnapshot: async (questionId) => {
        await new Promise((resolve) => setTimeout(resolve, delays[questionId] ?? 0));
        return snapshot(questionId);
      },
    });
    const { result } = renderHook(() => useContractReview(transport));

    act(() => {
      void result.current.select('q-slow');
    });
    await act(async () => {
      await result.current.select('q-fast');
    });
    // The slow snapshot arrives afterwards and must be ignored.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(result.current.snapshot?.question_id).toBe('q-fast');
    expect(result.current.draft?.question_id).toBe('q-fast');
  });

  it('leaves nothing actionable when the snapshot fails', async () => {
    const { transport } = transportFor({
      readSnapshot: async () => {
        throw new Error('the read failed');
      },
    });
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });

    expect(result.current.draft).toBeNull();
    expect(result.current.actionable).toBe(false);
    expect(result.current.error).toContain('the read failed');
  });

  it('sends the versions of the snapshot the draft belongs to', async () => {
    const { transport, actions } = transportFor();
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });
    await act(async () => {
      await result.current.act('save');
    });

    expect(actions.length).toBe(1);
    const request = actions[0].request as {
      expected_content_revision: number;
      expected_decision_seq: number;
      expected_row_version: number;
      approval_policy_revision: string;
      taxonomy_version: string;
    };
    expect(request.expected_content_revision).toBe(3);
    expect(request.expected_decision_seq).toBe(1);
    expect(request.expected_row_version).toBe(7);
    expect(request.approval_policy_revision).toBe('approval-policy-v1');
    expect(request.taxonomy_version).toBe('taxonomy-v1');
  });

  it('keeps a frozen request exactly as it was when the outcome is unknown', async () => {
    let fail = true;
    const { transport, actions } = transportFor({
      applyAction: async (questionId, request) => {
        actions.push({ questionId, request });
        if (fail) throw new Error('the connection dropped');
        return { action: request.action };
      },
    });
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });
    await act(async () => {
      await result.current.act('save');
    });

    expect(result.current.frozen).not.toBeNull();
    const frozen = result.current.frozen!;
    expect(result.current.error).toContain('could not be completed');

    // The draft changes while the outcome is unknown.
    act(() => {
      result.current.update({
        ...(result.current.draft as unknown as Question),
        stem: 'A changed draft',
      });
    });

    fail = false;
    await act(async () => {
      await result.current.retry();
    });

    expect(actions.length).toBe(2);
    expect(actions[1].request).toBe(actions[0].request);
    const firstRequest = actions[0].request as { request_id: string };
    expect(frozen.body.request_id).toBe(firstRequest.request_id);
  });

  it('keeps the draft and rebases nothing when the row has moved on', async () => {
    const { transport, actions } = transportFor({
      applyAction: async (questionId, request) => {
        actions.push({ questionId, request });
        throw new ReviewRefusalError({
          status: 409,
          reason: 'stale_row_version',
          path: 'expected_row_version',
        });
      },
    });
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });
    act(() => {
      result.current.update({
        ...(result.current.draft as unknown as Question),
        stem: 'The draft that must survive',
      });
    });
    await act(async () => {
      await result.current.act('approve');
    });

    expect(result.current.conflict).toBe(true);
    expect(result.current.draft?.stem).toBe('The draft that must survive');
    expect(result.current.frozen).toBeNull();
    expect(result.current.actionable).toBe(false);
    expect(result.current.error).toContain('changed since it was loaded');
  });

  it('does not resubmit anything on its own', async () => {
    const { transport, actions } = transportFor();
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });

    expect(actions.length).toBe(0);
  });

  it('refuses to approve when the options changed and the answer was not chosen again', async () => {
    const { transport, actions } = transportFor();
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });
    act(() => {
      result.current.update(
        {
          ...(result.current.draft as unknown as Question),
          options: ['Changed A', 'Changed B', 'Log', 'Notify'],
        },
        'options'
      );
    });
    await act(async () => {
      await result.current.act('approve');
    });

    expect(actions.length).toBe(0);
    expect(result.current.error).toContain('Choose the answer again');
  });

  it('binds a new selection to the options that are on screen', async () => {
    const { transport, actions } = transportFor();
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });
    act(() => {
      result.current.update(
        {
          ...(result.current.draft as unknown as Question),
          options: ['Changed A', 'Changed B', 'Log', 'Notify'],
        },
        'options'
      );
    });
    act(() => {
      result.current.update(
        {
          ...(result.current.draft as unknown as Question),
          options: ['Changed A', 'Changed B', 'Log', 'Notify'],
          correct_answer_index: 2,
        },
        'correct_answer_index'
      );
    });
    await act(async () => {
      await result.current.act('approve');
    });

    expect(actions.length).toBe(1);
    const request = actions[0].request as {
      overrides: Record<string, unknown>;
    };
    const selection = request.overrides.correct_answer_selection as {
      index: number;
      options_fingerprint: string;
    };
    expect(selection.index).toBe(2);
    expect(selection.options_fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it('reloads deliberately, and the reload reads again', async () => {
    let reads = 0;
    const { transport } = transportFor({
      readSnapshot: async (questionId) => {
        reads += 1;
        return snapshot(questionId, { content_revision: 3 + reads });
      },
    });
    const { result } = renderHook(() => useContractReview(transport));

    await act(async () => {
      await result.current.select('q-1');
    });
    expect(result.current.snapshot?.content_revision).toBe(4);

    await act(async () => {
      await result.current.reload();
    });
    expect(reads).toBe(2);
    expect(result.current.snapshot?.content_revision).toBe(5);
  });

  it('is inert without a transport', async () => {
    const { result } = renderHook(() => useContractReview(undefined));
    await act(async () => {
      await result.current.select('q-1');
    });
    expect(result.current.draft).toBeNull();
    expect(result.current.actionable).toBe(false);
  });
});
