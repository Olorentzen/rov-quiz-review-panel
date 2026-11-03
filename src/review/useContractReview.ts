/**
 * The contract-mode state of the review page.
 *
 * The rules this hook holds to:
 *
 *   - the editor's base is the SNAPSHOT, never a browse row;
 *   - the editor is NOT actionable until its snapshot has arrived, and it
 *     stops being actionable when a snapshot fails or a conflict is raised;
 *   - a slow snapshot for an older selection can never overwrite a newer
 *     one;
 *   - the versions that go into a request are the ones of the snapshot the
 *     draft belongs to;
 *   - a submission is FROZEN when it is built: a retry sends exactly that
 *     request, and a draft that changed meanwhile is not substituted into it;
 *   - a conflict keeps the draft and rebases nothing; the way on is a
 *     deliberate reload;
 *   - nothing is ever submitted automatically.
 */

import { useCallback, useRef, useState } from 'react';
import type { Question } from '../types/pack';
import { optListFingerprint } from './digest';
import { buildPatch, resolveSelection, type SelectionResolution } from './intent';
import { buildEditorQuestion, viewContent } from './mapping';
import {
  classifyFailure,
  createFrozenSubmission,
  type FrozenSubmission,
} from './submission';
import type {
  AnswerSelection,
  ReviewContractQuestion,
  ReviewRefusal,
} from './contractTypes';
import type { ReviewTransport } from './transport';

export interface ContractReviewState {
  /** The snapshot the editor is based on. */
  snapshot: ReviewContractQuestion | null;
  /** The draft being edited. */
  draft: Question | null;
  /** The reviewer's explicit answer choice. */
  explicitSelection: AnswerSelection | null;
  /** The frozen submission, while its outcome is unknown. */
  frozen: FrozenSubmission | null;
  /** Is a snapshot loading or an action in flight? */
  busy: boolean;
  /** The last refusal, if the contract refused the action. */
  refusal: ReviewRefusal | null;
  /** The last error. */
  error: string | null;
  /** The last notice. */
  notice: string | null;
  /** The row moved on since it was loaded. */
  conflict: boolean;
  /** May the reviewer act on the draft right now? */
  actionable: boolean;
  /** Why the answer selection is not usable, if it is not. */
  selectionReason: string | null;

  /** Select a row and load its snapshot. */
  select(questionId: string | null): Promise<void>;
  /** The editor reported an edit. */
  update(next: Question, changedField?: keyof Question): void;
  /** Send an action. */
  act(action: 'save' | 'approve' | 'reject'): Promise<void>;
  /** Retry the frozen request, exactly as it was. */
  retry(): Promise<void>;
  /** Reload the snapshot, deliberately. */
  reload(): Promise<void>;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useContractReview(
  transport: ReviewTransport | undefined
): ContractReviewState {
  const [snapshot, setSnapshot] = useState<ReviewContractQuestion | null>(null);
  const [draft, setDraft] = useState<Question | null>(null);
  const [explicitSelection, setExplicitSelection] = useState<AnswerSelection | null>(null);
  const [frozen, setFrozen] = useState<FrozenSubmission | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<ReviewRefusal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // The draft as the editor last reported it, so a decision can be told
  // apart from an ordinary field change.
  const draftRef = useRef<Question | null>(null);
  // The sequence number of the newest snapshot request. A slow snapshot for
  // an older selection must never overwrite a newer one.
  const sequence = useRef(0);

  const selectionFor = useCallback(
    (against: Question): SelectionResolution => {
      if (!snapshot) {
        return { selection: null, invalidated: false, reason: null };
      }
      const base = viewContent(snapshot);
      return resolveSelection({
        loadedOptions: Array.isArray(base.options)
          ? (base.options as string[])
          : undefined,
        draftOptions: against.options as unknown as string[],
        storedSelection: snapshot.answer_selection,
        explicitSelection,
        draftFingerprint: optListFingerprint(
          against.options as unknown as string[]
        ),
      });
    },
    [snapshot, explicitSelection]
  );

  const select = useCallback(
    async (questionId: string | null) => {
      if (!transport) return;
      const mine = ++sequence.current;
      // The editor is not actionable until its snapshot has arrived, and the
      // previous draft is not kept: it belongs to another snapshot.
      setSnapshot(null);
      setDraft(null);
      draftRef.current = null;
      setExplicitSelection(null);
      setFrozen(null);
      setRefusal(null);
      setError(null);
      setNotice(null);
      setConflict(false);
      if (!questionId) {
        setBusy(false);
        return;
      }
      setBusy(true);
      try {
        const loaded = await transport.readSnapshot(questionId);
        if (mine !== sequence.current) return; // a later selection won
        setSnapshot(loaded);
        const view = buildEditorQuestion(loaded);
        draftRef.current = view;
        setDraft(view);
      } catch (err) {
        if (mine !== sequence.current) return;
        setError(`The snapshot could not be read: ${describe(err)}`);
      } finally {
        if (mine === sequence.current) setBusy(false);
      }
    },
    [transport]
  );

  const submit = useCallback(
    async (submission: FrozenSubmission) => {
      if (!transport) return;
      setBusy(true);
      setError(null);
      setRefusal(null);
      try {
        const result = await transport.applyAction(
          submission.questionId,
          submission.body
        );
        setFrozen(null);
        // The READ is the authority: reread, do not trust the local state.
        await select(submission.questionId);
        setNotice(
          `The ${result.action ?? submission.action} was recorded. ` +
            `The row is now ${result.review_status ?? 'unknown'}.`
        );
      } catch (err) {
        const failure = classifyFailure(err);
        if (failure.kind === 'conflict') {
          setRefusal(failure.refusal);
          // The draft is kept and nothing is rebased. The request is void -
          // its versions are stale - so the way on is a deliberate reload.
          setConflict(true);
          setFrozen(null);
          setError(
            'This question changed since it was loaded. Your draft is kept. ' +
              'Reload it and review it before acting again.'
          );
        } else if (failure.kind === 'refused') {
          setRefusal(failure.refusal);
          setError(
            `The review contract refused the action: ${failure.refusal.reason}`
          );
        } else {
          // The outcome is UNKNOWN: the request may or may not have been
          // committed. It stays frozen so it can be retried EXACTLY.
          setError(
            `The request could not be completed: ${failure.message}. ` +
              'The request is kept exactly as it was; retry it to find out ' +
              'whether it was applied.'
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [transport, select]
  );

  const act = useCallback(
    async (action: 'save' | 'approve' | 'reject') => {
      if (!transport || !snapshot || !draftRef.current) return;
      const against = draftRef.current;
      const reason = (against.reviewNotes ?? '').trim();
      if (action === 'reject' && !reason) {
        setError('A rejection needs a reason.');
        return;
      }
      const resolution = selectionFor(against);
      if (action === 'approve' && resolution.invalidated) {
        setError(
          'The options changed, so the answer no longer names them. ' +
            'Choose the answer again before approving.'
        );
        return;
      }
      const submission = createFrozenSubmission({
        questionId: snapshot.question_id,
        action,
        overrides: buildPatch(snapshot, against, resolution.selection),
        rejectionReason: action === 'reject' ? reason : null,
        snapshot,
      });
      setFrozen(submission);
      await submit(submission);
    },
    [transport, snapshot, selectionFor, submit]
  );

  const update = useCallback(
    (next: Question, changedField?: keyof Question) => {
      const previous = draftRef.current;
      draftRef.current = next;
      setDraft(next);
      if (changedField === 'correct_answer_index') {
        // An EXPLICIT answer choice, bound to the options as they are now.
        const fingerprint = optListFingerprint(
          next.options as unknown as string[]
        );
        if (fingerprint) {
          setExplicitSelection({
            index: next.correct_answer_index ?? 0,
            options_fingerprint: fingerprint,
          });
        }
      }
      const decision = next.reviewStatus;
      const previousDecision = previous?.reviewStatus;
      if (decision && decision !== previousDecision) {
        // A decision: approve, reject, or a change back to unreviewed.
        void act(
          decision === 'approved'
            ? 'approve'
            : decision === 'rejected'
              ? 'reject'
              : 'save'
        );
      }
    },
    [act]
  );

  const retry = useCallback(async () => {
    if (!frozen) return;
    // The EXACT request: the same id, the same versions, the same payload.
    await submit(frozen);
  }, [frozen, submit]);

  const reload = useCallback(async () => {
    if (!snapshot) return;
    await select(snapshot.question_id);
  }, [snapshot, select]);

  const actionable = !!snapshot && !!draft && !busy && !conflict;

  return {
    snapshot,
    draft,
    explicitSelection,
    frozen,
    busy,
    refusal,
    error,
    notice,
    conflict,
    actionable,
    selectionReason: selectionFor(draft ?? ({} as Question)).reason,
    select,
    update,
    act,
    retry,
    reload,
  };
}
