/**
 * The QuestionEditor's backward-compatible extension.
 *
 * The production review page must not change: with the new props left out,
 * the editor shows exactly what it always showed. The local harness uses the
 * new props to own the decision buttons, so that there is ONE place where a
 * decision is made.
 */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import QuestionEditor from '../QuestionEditor'
import type { Question } from '../../types/pack'

const QUESTION: Question = {
  question_id: 'q-1',
  stem: 'What is the correct action before activation?',
  options: ['Isolate', 'Reset', 'Log', 'Notify'],
  explanation: 'Resetting clears the transient fault.',
  correct_answer_index: 1,
  difficulty: 'medium',
  min_rank: 'pilot_2',
  subsystem_category: 'electrical_and_pdu',
  subsystem_label: 'Electrical and PDU',
  tags: ['hydraulics'],
  learning_categories: [],
}

function renderEditor(props: Partial<ComponentProps<typeof QuestionEditor>> = {}) {
  const onUpdate = vi.fn()
  const onDuplicate = vi.fn()
  const onDelete = vi.fn()
  render(
    <QuestionEditor
      question={QUESTION}
      onUpdate={onUpdate}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
      learningCategories={[]}
      {...props}
    />
  )
  return { onUpdate, onDuplicate, onDelete }
}

describe('the QuestionEditor', () => {
  it('shows the same buttons as it always did', () => {
    renderEditor()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('hides the Duplicate button when it is asked to', () => {
    renderEditor({ showDuplicate: false })
    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })

  it('hides the Delete button when it is asked to', () => {
    renderEditor({ showDelete: false })
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
  })

  it('hides the decision buttons when it is asked to', () => {
    renderEditor({ showDecisionButtons: false })
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('shows the Review Notes field by default', () => {
    renderEditor()
    expect(screen.getByPlaceholderText('Internal review notes...')).toBeInTheDocument()
  })

  it('hides the Review Notes field when it is asked to', () => {
    // The local action contract has no notes field, so the harness hides it
    // rather than showing something that is never persisted.
    renderEditor({ showReviewNotes: false })
    expect(screen.queryByPlaceholderText('Internal review notes...')).toBeNull()
  })

  it('reports an edited stem', async () => {
    const user = userEvent.setup()
    const { onUpdate } = renderEditor()
    const stem = screen.getByPlaceholderText('Enter the question stem...')
    await user.clear(stem)
    await user.type(stem, 'A corrected stem')
    expect(onUpdate).toHaveBeenCalled()
    const last = onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0] as Question
    expect(last.stem).toBe('A corrected stem')
  })

  it('reports an edited option', async () => {
    const user = userEvent.setup()
    const { onUpdate } = renderEditor()
    const option = screen.getByPlaceholderText('Option A')
    await user.clear(option)
    await user.type(option, 'Isolate the circuit')
    const last = onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0] as Question
    expect(last.options[0]).toBe('Isolate the circuit')
  })

  it('reports a changed answer as a changed index', async () => {
    const user = userEvent.setup()
    const { onUpdate } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'C' }))
    const last = onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0] as Question
    expect(last.correct_answer_index).toBe(2)
  })

  it('names the field the reviewer touched', async () => {
    const user = userEvent.setup()
    const { onUpdate } = renderEditor()
    const lastCall = () => onUpdate.mock.calls[onUpdate.mock.calls.length - 1]

    await user.click(screen.getByRole('button', { name: 'C' }))
    expect(lastCall()[1]).toBe('correct_answer_index')

    await user.clear(screen.getByPlaceholderText('Option A'))
    expect(lastCall()[1]).toBe('options')

    await user.clear(screen.getByPlaceholderText('Enter the question stem...'))
    expect(lastCall()[1]).toBe('stem')
  })

  it('reports an answer choice that does not change the index', async () => {
    // The answer that is already marked is still a CHOICE, and a caller has
    // to be able to tell it from "nothing happened".
    const user = userEvent.setup()
    const { onUpdate } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'B' }))
    const call = onUpdate.mock.calls[onUpdate.mock.calls.length - 1]
    expect(call[0].correct_answer_index).toBe(1)
    expect(call[1]).toBe('correct_answer_index')
  })

  it('does not change the answer when an option is edited', async () => {
    const user = userEvent.setup()
    const { onUpdate } = renderEditor()
    const option = screen.getByPlaceholderText('Option A')
    await user.clear(option)
    await user.type(option, 'Isolate the circuit')
    const last = onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0] as Question
    expect(last.correct_answer_index).toBe(1)
  })
})
