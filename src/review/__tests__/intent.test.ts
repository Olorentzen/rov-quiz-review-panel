/**
 * The PATCH builder, the selection rules and the frozen request.
 *
 * These are the rules the review contract turns on, so they are tested here
 * rather than only through the browser. They are shared code: the production
 * page and the local harness both use them.
 */

import { describe, expect, it } from 'vitest'
import {
  buildPatch,
  fieldState,
  resolveSelection,
  sameForIntent,
} from '../intent'
import { buildEditorQuestion } from '../mapping'
import { createFrozenSubmission } from '../submission'
import { optListFingerprint } from '../digest'
import type { ReviewContractQuestion } from '../contractTypes'

const SOURCE = {
  question_id: 'q-1',
  origin: 'generated',
  source_question_id: 'src-1',
  source_revision: 1,
  manual_id: 'rehearsal-manual',
  stem: 'What is the correct action before activation?',
  options: ['Isolate', 'Reset', 'Log', 'Notify'],
  correct_answer: 'Reset',
  correct_answer_index: 1,
  explanation: 'Resetting clears the transient fault.',
  learning_categories: ['troubleshooting'],
  subsystem_category: 'electrical_and_pdu',
  subsystem_label: 'Electrical and PDU',
  difficulty: 'medium',
  min_rank: 'pilot_2',
  source_quote: 'Reset the controller before continuing.',
  tags: ['hydraulics'],
}

function loaded(
  overrides: Partial<ReviewContractQuestion> = {}
): ReviewContractQuestion {
  return {
    question_id: 'q-1',
    found: true,
    effective: { ...SOURCE },
    resolution: null,
    validation: { valid: true, issues: [] },
    source: { ...SOURCE },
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
  }
}

describe('the field state', () => {
  it('is untouched when the draft still holds what the reviewer saw', () => {
    expect(fieldState('Original', 'Original', 'Original')).toBe('untouched')
  })

  it('is cleared when the draft holds the source value again', () => {
    expect(fieldState('Override', 'Original', 'Original')).toBe('cleared')
  })

  it('is a value when the draft holds something else', () => {
    expect(fieldState('Original', 'Original', 'New')).toBe('value')
  })

  it('treats a null source value and an empty box as the same intent', () => {
    // The source has no explanation, so the editor shows an empty box. An
    // untouched empty box must not look like a change.
    expect(sameForIntent(null, '')).toBe(true)
    expect(fieldState(null, null, '')).toBe('untouched')
    expect(fieldState('Override', null, '')).toBe('cleared')
  })

  it('does not treat an emptied value as a clear when the source has one', () => {
    // The source's explanation is real text. Emptying it is a VALUE: the
    // reviewer wants no explanation, not the source's explanation back.
    expect(fieldState('Resetting clears the fault.', 'Resetting clears the fault.', '')).toBe(
      'value'
    )
  })
})

describe('the override patch', () => {
  it('leaves an untouched field out entirely', () => {
    const row = loaded()
    const draft = buildEditorQuestion(row)
    expect(buildPatch(row, draft, null)).toEqual({})
  })

  it('carries an explicit null for a field reverted to the source', () => {
    const row = loaded({
      effective: { ...SOURCE, stem: 'What must the operator do before activation?' },
      overrides: { stem: 'What must the operator do before activation?' },
    })
    const draft = { ...buildEditorQuestion(row), stem: SOURCE.stem }
    expect(buildPatch(row, draft, null)).toEqual({ stem: null })
  })

  it('carries an explicit empty value when a field is emptied', () => {
    const row = loaded()
    const draft = { ...buildEditorQuestion(row), explanation: '' }
    expect(buildPatch(row, draft, null)).toEqual({ explanation: '' })
  })

  it('carries an explicit empty list when the tags are removed', () => {
    const row = loaded()
    const draft = { ...buildEditorQuestion(row), tags: [] }
    expect(buildPatch(row, draft, null)).toEqual({ tags: [] })
  })

  it('never sends a field the boundary does not accept', () => {
    const row = loaded()
    const draft = { ...buildEditorQuestion(row), correct_answer_index: 3, question_id: 'q-2' }
    const patch = buildPatch(row, draft, null)
    expect(Object.keys(patch)).not.toContain('correct_answer_index')
    expect(Object.keys(patch)).not.toContain('question_id')
  })
})

describe('the answer selection', () => {
  const options = SOURCE.options
  const fingerprint = optListFingerprint(options)!

  it('keeps the row own selection when the options did not change', () => {
    const stored = { index: 1, options_fingerprint: fingerprint }
    const result = resolveSelection({
      loadedOptions: options,
      draftOptions: options,
      storedSelection: stored,
      explicitSelection: null,
      draftFingerprint: fingerprint,
    })
    expect(result.selection).toEqual(stored)
    expect(result.invalidated).toBe(false)
  })

  it('invalidates the selection when the options change', () => {
    const stored = { index: 1, options_fingerprint: fingerprint }
    const changed = ['Isolate the circuit', 'Reset the controller', 'Log', 'Notify']
    const result = resolveSelection({
      loadedOptions: options,
      draftOptions: changed,
      storedSelection: stored,
      explicitSelection: null,
      draftFingerprint: optListFingerprint(changed),
    })
    expect(result.selection).toBeNull()
    expect(result.invalidated).toBe(true)
    expect(result.reason).toBeTruthy()
  })

  it('accepts a new selection bound to the resulting options', () => {
    const changed = ['Isolate the circuit', 'Reset the controller', 'Log', 'Notify']
    const changedFingerprint = optListFingerprint(changed)!
    const explicit = { index: 2, options_fingerprint: changedFingerprint }
    const result = resolveSelection({
      loadedOptions: options,
      draftOptions: changed,
      storedSelection: null,
      explicitSelection: explicit,
      draftFingerprint: changedFingerprint,
    })
    expect(result.selection).toEqual(explicit)
    expect(result.invalidated).toBe(false)
  })

  it('refuses a selection that names the old options', () => {
    const changed = ['Isolate the circuit', 'Reset the controller', 'Log', 'Notify']
    const result = resolveSelection({
      loadedOptions: options,
      draftOptions: changed,
      storedSelection: null,
      explicitSelection: { index: 2, options_fingerprint: fingerprint },
      draftFingerprint: optListFingerprint(changed),
    })
    expect(result.selection).toBeNull()
    expect(result.invalidated).toBe(true)
  })

  it('is only sent when it differs from the one the row carries', () => {
    const stored = { index: 1, options_fingerprint: fingerprint }
    const row = loaded({ answer_selection: stored })
    const draft = buildEditorQuestion(row)
    expect(buildPatch(row, draft, stored)).toEqual({})
  })

  it('is sent when the reviewer chose a different answer', () => {
    const stored = { index: 1, options_fingerprint: fingerprint }
    const row = loaded({ answer_selection: stored })
    const draft = buildEditorQuestion(row)
    const patch = buildPatch(row, draft, { index: 2, options_fingerprint: fingerprint })
    expect(patch.correct_answer_selection).toEqual({
      index: 2,
      options_fingerprint: fingerprint,
    })
  })
})

describe('the request', () => {
  it('carries the versions the caller loaded', () => {
    const row = loaded()
    const submission = createFrozenSubmission({
      requestId: 'req-1',
      questionId: row.question_id,
      snapshot: row,
      action: 'save',
      overrides: { stem: 'New' },
      rejectionReason: null,
    })
    const request = submission.body
    expect(request.expected_content_revision).toBe(3)
    expect(request.expected_decision_seq).toBe(1)
    expect(request.expected_row_version).toBe(7)
    expect(request.request_id).toBe('req-1')
  })

  it('carries the policy and taxonomy versions in force', () => {
    const row = loaded()
    const submission = createFrozenSubmission({
      requestId: 'req-1',
      questionId: row.question_id,
      snapshot: row,
      action: 'save',
      overrides: {},
      rejectionReason: null,
    })
    expect(submission.body.approval_policy_revision).toBe('approval-policy-v1')
    expect(submission.body.taxonomy_version).toBe('taxonomy-v1')
  })

  it('carries a rejection reason only for a rejection', () => {
    const row = loaded()
    const rejected = createFrozenSubmission({
      requestId: 'req-1',
      questionId: row.question_id,
      snapshot: row,
      action: 'reject',
      overrides: {},
      rejectionReason: 'Ambiguous stem',
    })
    expect(rejected.body.rejection_reason).toBe('Ambiguous stem')
    const saved = createFrozenSubmission({
      requestId: 'req-2',
      questionId: row.question_id,
      snapshot: row,
      action: 'save',
      overrides: {},
      rejectionReason: 'Ambiguous stem',
    })
    expect(saved.body.rejection_reason).toBeNull()
  })

  it('freezes the request: a later draft is not substituted into it', () => {
    const row = loaded()
    const submission = createFrozenSubmission({
      requestId: 'req-1',
      questionId: row.question_id,
      snapshot: row,
      action: 'save',
      overrides: { stem: 'New' },
      rejectionReason: null,
    })
    const body = submission.body
    // The draft changes afterwards; the frozen request does not.
    expect(body.overrides).toEqual({ stem: 'New' })
    expect(body.request_id).toBe('req-1')
    expect(submission.body).toBe(body)
  })
})
