/**
 * The production transport: its request mapping, its response mapping, and
 * its refusals.
 *
 * The transport is NOT wired into the normal application entry point, so
 * these tests are the only place it is exercised - and they exercise it
 * against a mock, with the real thing exercised in the browser.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReviewTransport } from '../productionTransport';
import { classifyFailure } from '../submission';
import type { ReviewContractQuestion } from '../contractTypes';

const BASE = 'https://panel.example.test/api';

/** A placeholder credential. It is not a token and grants nothing. */
const later = (value: string) => value;
const PLACEHOLDER = 'not-a-real-credential';

const SNAPSHOT: ReviewContractQuestion = {
  question_id: 'q-1',
  found: true,
  effective: { stem: 'The snapshot stem' },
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

function mockFetch(
  handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const { status = 200, body } = handler(url, init);
    return {
      ok: status < 400,
      status,
      json: async () => body,
    } as Response;
  });
  return { impl, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the production transport', () => {
  it('reads the snapshot from the version-bearing route', async () => {
    const { impl, calls } = mockFetch(() => ({ body: SNAPSHOT }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    const snapshot = await transport.readSnapshot('q-1');

    expect(calls[0].url).toBe(`${BASE}/review/questions/q-1/snapshot`);
    expect(calls[0].init?.method ?? 'GET').toBe('GET');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${PLACEHOLDER}`);
    expect(snapshot.content_revision).toBe(3);
    expect(snapshot.policy.approval_policy_revision).toBe('approval-policy-v1');
  });

  it('submits the action to the action route with the caller versions', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: { status: 'ok', action: 'approve', review_status: 'approved' },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    const result = await transport.applyAction('q-1', {
      request_id: 'req-1',
      expected_content_revision: 3,
      expected_decision_seq: 1,
      expected_row_version: 7,
      action: 'approve',
      overrides: { stem: 'New' },
      rejection_reason: null,
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });

    expect(calls[0].url).toBe(`${BASE}/review/questions/q-1/actions`);
    expect(calls[0].init?.method).toBe('POST');
    const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
    expect(body.request_id).toBe('req-1');
    expect(body.expected_row_version).toBe(7);
    expect(body.overrides).toEqual({ stem: 'New' });
    expect(result.approved).toBeUndefined();
    expect(result.review_status).toBe('approved');
  });

  it('reads the browse list and the supporting lists', async () => {
    const { impl, calls } = mockFetch((url) => {
      if (url.includes('/review/questions?')) return { body: [{ questionId: 'q-1' }] };
      if (url.endsWith('/review/manuals')) return { body: [{ id: 'm', filename: 'M' }] };
      if (url.endsWith('/review/categories')) return { body: [{ category_id: 'c', label: 'C' }] };
      return { body: [{ id: 'g', label: 'G' }] };
    });
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    expect(await transport.listQuestions({ manualId: 'm', triageStatus: 'needs_review' })).toEqual([
      { questionId: 'q-1' },
    ]);
    expect(calls[0].url).toBe(
      `${BASE}/review/questions?manual_id=m&triage_status=needs_review`
    );
    expect(await transport.listManuals()).toEqual([{ id: 'm', filename: 'M' }]);
    expect(await transport.listCategories()).toEqual([
      { category_id: 'c', label: 'C' },
    ]);
    expect(await transport.listGroups()).toEqual([{ id: 'g', label: 'G' }]);
  });

  it('turns a structured refusal into a refusal the contract understands', async () => {
    const { impl } = mockFetch(() => ({
      status: 409,
      body: {
        detail: { reason: 'stale_row_version', path: 'expected_row_version' },
      },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    await expect(transport.readSnapshot('q-1')).rejects.toMatchObject({
      refusal: { status: 409, reason: 'stale_row_version' },
    });

    try {
      await transport.applyAction('q-1', {
        request_id: 'req-1',
        expected_content_revision: 3,
        expected_decision_seq: 1,
        expected_row_version: 7,
        action: 'save',
        overrides: {},
        rejection_reason: null,
        approval_policy_revision: 'approval-policy-v1',
        taxonomy_version: 'taxonomy-v1',
      });
    } catch (error) {
      const failure = classifyFailure(error);
      expect(failure.kind).toBe('conflict');
    }
  });

  it('treats a refused action as a refusal, not as a transport failure', async () => {
    const { impl } = mockFetch(() => ({
      status: 422,
      body: { detail: { reason: 'content_does_not_resolve' } },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    try {
      await transport.applyAction('q-1', {
        request_id: 'req-1',
        expected_content_revision: 3,
        expected_decision_seq: 1,
        expected_row_version: 7,
        action: 'save',
        overrides: {},
        rejection_reason: null,
        approval_policy_revision: 'approval-policy-v1',
        taxonomy_version: 'taxonomy-v1',
      });
      throw new Error('the action should have been refused');
    } catch (error) {
      const failure = classifyFailure(error);
      expect(failure.kind).toBe('refused');
      if (failure.kind === 'refused') {
        expect(failure.refusal.reason).toBe('content_does_not_resolve');
      }
    }
  });

  it('keeps the caller token on every request', async () => {
    const { impl, calls } = mockFetch(() => ({ body: SNAPSHOT }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    await transport.readSnapshot('q-1');
    await transport.listManuals();

    for (const call of calls) {
      const headers = call.init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${PLACEHOLDER}`);
    }
  });

  it('reads a late session at request time', async () => {
    // A caller that signs in AFTER the transport was built still sends the
    // CURRENT session's token.
    let token = '';
    const { impl, calls } = mockFetch(() => ({ body: SNAPSHOT }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: () => token,
      fetchImpl: impl,
    });

    await transport.readSnapshot('q-1');
    token = later('the-later-credential');
    await transport.readSnapshot('q-1');

    const first = calls[0].init?.headers as Record<string, string>;
    const second = calls[1].init?.headers as Record<string, string>;
    expect(first.Authorization).toBe('Bearer ');
    expect(second.Authorization).toBe(`Bearer ${later('the-later-credential')}`);
  });

  it('enables the bulk, delete and duplicate writers on the offline panel', () => {
    // jsdom's hostname is localhost: the OFFLINE panel.
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: vi.fn(),
    });
    expect(transport.capabilities).toMatchObject({
      bulk: true,
      create: true,
      duplicate: true,
      delete: true,
      groupAssignment: false,
      triageMutation: false,
      packs: false,
      export: false,
      publishing: false,
      notes: false,
    });
  });

  it('posts a single delete with the observed row version', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: {
        status: 'ok',
        action: 'delete_questions',
        deleted: ['q-1'],
        mutated: true,
      },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    const result = await transport.deleteQuestion!('q-1', {
      request_id: 'req-1',
      expected_row_version: 7,
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });

    expect(calls[0].url).toBe(`${BASE}/review/questions/q-1/delete`);
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      request_id: 'req-1',
      expected_row_version: 7,
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });
    expect(result.deleted).toEqual(['q-1']);
  });

  it('posts the bulk delete as ONE request carrying every version', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: {
        status: 'ok',
        action: 'delete_questions',
        deleted: ['q-1', 'q-2'],
        mutated: true,
      },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    await transport.deleteQuestions!({
      request_id: 'req-2',
      question_ids: ['q-1', 'q-2'],
      expected_row_versions: { 'q-1': 7, 'q-2': 3 },
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/review/questions/bulk-delete`);
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      request_id: 'req-2',
      question_ids: ['q-1', 'q-2'],
      expected_row_versions: { 'q-1': 7, 'q-2': 3 },
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });
  });

  it('posts the duplicate and returns the new question id', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: {
        status: 'ok',
        question_id: 'q-2',
        action: 'create_custom',
        origin: 'custom',
        review_status: 'unreviewed',
      },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    const created = await transport.duplicateQuestion!('q-1', {
      request_id: 'req-3',
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });

    expect(calls[0].url).toBe(`${BASE}/review/questions/q-1/duplicate`);
    expect(calls[0].init?.method).toBe('POST');
    expect(created.question_id).toBe('q-2');
  });

  it('posts the group and triage writes to their own routes', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: { status: 'ok', row_version: 8 },
    }));
    const transport = createReviewTransport({
      baseUrl: BASE,
      token: PLACEHOLDER,
      fetchImpl: impl,
    });

    await transport.setQuestionGroup!('q-1', {
      request_id: 'req-4',
      group_id: 'general-electrical',
      expected_row_version: 7,
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });
    await transport.recordTriageResult!('q-1', {
      request_id: 'req-5',
      triage_status: 'auto_rejected',
      triage_result: { verdict: 'auto_rejected' },
      expected_row_version: 7,
      approval_policy_revision: 'approval-policy-v1',
      taxonomy_version: 'taxonomy-v1',
    });

    expect(calls[0].url).toBe(`${BASE}/review/questions/q-1/group`);
    expect(calls[1].url).toBe(`${BASE}/review/questions/q-1/triage`);
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[1].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({
      group_id: 'general-electrical',
      expected_row_version: 7,
    });
    expect(JSON.parse(String(calls[1].init?.body))).toMatchObject({
      triage_status: 'auto_rejected',
      expected_row_version: 7,
    });
  });
});
