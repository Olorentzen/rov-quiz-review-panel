/**
 * The ISOLATED local review screen.
 *
 * This is a local harness, not a second panel. It reuses the panel's own
 * QuestionEditor and its own types; what it adds is the adapter between the
 * editor's whole-object edits and the local approval contract's explicit
 * PATCH, plus the version, retry and conflict handling the contract needs.
 *
 * It is a SEPARATE ENTRY POINT. It is not in the production navigation, it
 * does not replace the production review page, and it never falls back to the
 * production API.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import QuestionEditor, { REJECTION_REASONS } from '../components/QuestionEditor';
import type { Question } from '../types/pack';
import {
  applyReviewAction,
  checkLocalBackend,
  getLocalToken,
  localApiDestinationProblem,
  LocalRefusal,
  readReviewQuestion,
} from './localApi';
import { signOutLocal } from './localAuth';
import LocalSignIn from './LocalSignIn';
import { buildPatch, resolveSelection } from '../review/intent';
import { buildEditorQuestion, viewContent } from '../review/mapping';
import { optListFingerprint } from '../review/digest';
import {
  classifyFailure,
  createFrozenSubmission,
  type FrozenSubmission,
} from '../review/submission';
import type {
  AnswerSelection,
  ReviewContractQuestion,
  ReviewRefusal,
} from '../review/contractTypes';

export default function LocalReviewScreen() {
  const [signedIn, setSignedIn] = useState<boolean>(() => !!getLocalToken());
  const [questionId, setQuestionId] = useState('');
  const [loaded, setLoaded] = useState<ReviewContractQuestion | null>(null);
  const [draft, setDraft] = useState<Question | null>(null);
  const [explicitSelection, setExplicitSelection] = useState<AnswerSelection | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionOther, setRejectionOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [backendUp, setBackendUp] = useState<boolean | null>(null);
  const [destinationProblem, setDestinationProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<ReviewRefusal | null>(null);
  const [frozen, setFrozen] = useState<FrozenSubmission | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    checkLocalBackend()
      .then((up) => {
        setBackendUp(up);
        setDestinationProblem(up ? null : localApiDestinationProblem());
      })
      .catch(() => {
        setBackendUp(false);
        setDestinationProblem(localApiDestinationProblem());
      });
  }, []);

  const load = useCallback(async (id: string) => {
    setBusy(true);
    setError(null);
    setRefusal(null);
    setConflict(false);
    setNotice(null);
    setFrozen(null);
    try {
      const result = await readReviewQuestion(id);
      setLoaded(result);
      const view = buildEditorQuestion(result);
      setDraft(view);
      setExplicitSelection(null);
    } catch (err) {
      setLoaded(null);
      setDraft(null);
      if (err instanceof LocalRefusal) {
        setRefusal(err.refusal);
        setError(`The local backend refused the read: ${err.refusal.reason}`);
      } else {
        setError(String((err as Error).message ?? err));
      }
    } finally {
      setBusy(false);
    }
  }, []);

  const onEditorUpdate = useCallback(
    (next: Question, changedField?: keyof Question) => {
      setDraft(next);
      if (changedField === 'correct_answer_index') {
        // An EXPLICIT answer choice. It is bound to the options as they are
        // NOW, so it names the list the reviewer is looking at. The choice
        // counts even when the index did not change: a reviewer who clicks
        // the answer that is already marked has still chosen it.
        const fingerprint = optListFingerprint(next.options);
        if (fingerprint) {
          setExplicitSelection({
            index: next.correct_answer_index ?? 0,
            options_fingerprint: fingerprint,
          });
        }
      }
    },
    []
  );

  const selection = useMemo(() => {
    if (!loaded || !draft) {
      return { selection: null, invalidated: false, reason: null };
    }
    const base = viewContent(loaded);
    return resolveSelection({
      loadedOptions: Array.isArray(base.options) ? (base.options as string[]) : undefined,
      draftOptions: draft.options as unknown as string[],
      storedSelection: loaded.answer_selection,
      explicitSelection,
      draftFingerprint: optListFingerprint(draft.options as unknown as string[]),
    });
  }, [loaded, draft, explicitSelection]);

  const submit = useCallback(
    async (submission: FrozenSubmission) => {
      setBusy(true);
      setError(null);
      setRefusal(null);
      try {
        const result = await applyReviewAction(
          submission.questionId,
          submission.body
        );
        setFrozen(null);
        // The READ is the authority: reload, do not trust the local state.
        await load(submission.questionId);
        setNotice(
          `The ${result.action ?? submission.action} was recorded. ` +
            `The row is now ${result.review_status ?? 'unknown'}.`
        );
      } catch (err) {
        const failure = classifyFailure(err);
        if (failure.kind === 'conflict') {
          setRefusal(failure.refusal);
          // A conflict: the draft is preserved, and nothing is rebased.
          // The request is void - its versions are stale - so the way on
          // is a deliberate reload.
          setConflict(true);
          setFrozen(null);
          setError(
            'This question changed since it was loaded. Your draft is kept. ' +
              'Reload it and review it before acting again.'
          );
        } else if (failure.kind === 'refused') {
          setRefusal(failure.refusal);
          setError(
            `The local backend refused the action: ${failure.refusal.reason}`
          );
        } else {
          // The outcome is UNKNOWN: the request may or may not have been
          // committed. The request stays frozen so that it can be retried
          // EXACTLY - the same id, the same versions, the same payload.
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
    [load]
  );

  const act = useCallback(
    async (action: 'save' | 'approve' | 'reject') => {
      if (!loaded || !draft) return;
      const reason = rejectionReason === 'other' ? rejectionOther.trim() : rejectionReason;
      if (action === 'reject' && !reason) {
        setError('A rejection needs a reason.');
        return;
      }
      if (action === 'approve' && selection.invalidated) {
        setError(
          'The options changed, so the answer no longer names them. ' +
            'Choose the answer again before approving.'
        );
        return;
      }
      const patch = buildPatch(
        loaded,
        draft as unknown as Record<string, unknown>,
        selection.selection
      );
      const submission = createFrozenSubmission({
        questionId: loaded.question_id,
        action,
        overrides: patch,
        rejectionReason: action === 'reject' ? reason : null,
        snapshot: loaded,
      });
      setFrozen(submission);
      await submit(submission);
    },
    [loaded, draft, rejectionReason, rejectionOther, selection, submit]
  );

  const retry = useCallback(async () => {
    if (!frozen) return;
    // The EXACT request: the same id, the same versions, the same payload.
    await submit(frozen);
  }, [frozen, submit]);



  if (!signedIn) {
    return <LocalSignIn onSignedIn={() => setSignedIn(true)} />;
  }

  const backendDown = backendUp === false;

  return (
    <div className="editor" data-testid="local-review">
      <div className="editor-header">
        <div className="editor-title">Local review harness (isolated)</div>
        <div className="editor-actions">
          <button
            className="btn btn-secondary"
            data-testid="local-signout"
            onClick={() => {
              signOutLocal();
              setSignedIn(false);
            }}
          >
            Sign out
          </button>
        </div>
      </div>

      <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
        {backendDown && (
          <div
            style={{ color: 'var(--error)', fontSize: '12px' }}
            data-testid="local-backend-down"
          >
            The local review backend is not reachable
            {destinationProblem ? `: ${destinationProblem}` : ''}. Nothing is
            sent to the production API.
          </div>
        )}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input
            className="form-input"
            data-testid="local-question-id"
            placeholder="question id"
            value={questionId}
            onChange={(e) => setQuestionId(e.target.value)}
            style={{ flex: 1 }}
          />
          <button
            className="btn btn-secondary"
            data-testid="local-load"
            onClick={() => load(questionId.trim())}
            disabled={busy || backendDown || !questionId.trim()}
          >
            Load
          </button>
          {loaded && (
            <button
              className="btn btn-secondary"
              data-testid="local-reload"
              onClick={() => load(questionId.trim())}
              disabled={busy}
              title="Discard the draft and read the row again"
            >
              Reload from the database
            </button>
          )}
        </div>
        {error && (
          <div
            style={{ color: 'var(--error)', fontSize: '12px', marginTop: '8px' }}
            data-testid="local-error"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            style={{ color: 'var(--text-primary)', fontSize: '12px', marginTop: '8px' }}
            data-testid="local-notice"
          >
            {notice}
          </div>
        )}
        {refusal && (
          <pre
            style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '8px' }}
            data-testid="local-refusal"
          >
            {JSON.stringify(refusal, null, 2)}
          </pre>
        )}
      </div>

      {loaded && (
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--border)',
            fontSize: '12px',
          }}
          data-testid="local-meta"
        >
          <div>
            <strong>Review status:</strong>{' '}
            <span data-testid="local-review-status">{loaded.review_status}</span>
            {'  '}
            <strong>Approval match:</strong>{' '}
            <span data-testid="local-approval-match">
              {loaded.approval_match?.state}
            </span>
          </div>
          <div data-testid="local-versions">
            content_revision={loaded.content_revision} decision_seq=
            {loaded.decision_seq} row_version={loaded.row_version}
          </div>
          <div data-testid="local-policy">
            policy={loaded.policy?.approval_policy_revision} taxonomy=
            {loaded.policy?.taxonomy_version}
            {loaded.effective_fingerprint
              ? ` fingerprint=${loaded.effective_fingerprint}`
              : ''}
          </div>
          <div data-testid="local-selection">
            {loaded.answer_selection
              ? `selection index=${loaded.answer_selection.index} fingerprint=${loaded.answer_selection.options_fingerprint}`
              : 'no bound answer selection'}
          </div>
          {loaded.resolution && (
            <div style={{ color: 'var(--error)' }} data-testid="local-resolution">
              The content does not resolve: {loaded.resolution.reason}. The
              source is shown below, with the overrides applied.
            </div>
          )}
          {loaded.validation &&
            loaded.validation.issues &&
            loaded.validation.issues.length > 0 && (
              <div style={{ color: 'var(--error)' }} data-testid="local-validation">
                {loaded.validation.issues.map((issue) => issue.reason).join(', ')}
              </div>
            )}
          {selection.invalidated && (
            <div
              style={{ color: 'var(--error)' }}
              data-testid="local-selection-invalidated"
            >
              {selection.reason}
            </div>
          )}
          {conflict && (
            <div style={{ color: 'var(--error)' }} data-testid="local-conflict">
              This question changed since it was loaded. Your draft is kept and
              nothing was rebased. Reload it and review it before acting again.
            </div>
          )}
        </div>
      )}

      {draft && (
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
          }}
          data-testid="local-actions"
        >
          <button
            className="btn btn-secondary"
            data-testid="local-save"
            onClick={() => act('save')}
            disabled={busy || !!frozen || backendDown}
          >
            Save draft
          </button>
          <button
            className="btn btn-approved"
            data-testid="local-approve"
            onClick={() => act('approve')}
            disabled={busy || !!frozen || backendDown || selection.invalidated}
          >
            Approve
          </button>
          <button
            className="btn btn-danger"
            data-testid="local-reject"
            onClick={() => act('reject')}
            disabled={busy || !!frozen || backendDown}
          >
            Reject
          </button>
          {frozen && (
            <button
              className="btn btn-secondary"
              data-testid="local-retry"
              onClick={retry}
              disabled={busy}
            >
              Retry the last request
            </button>
          )}
        </div>
      )}

      {draft && (
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--border)',
            fontSize: '12px',
          }}
          data-testid="local-reject-reason"
        >
          <label style={{ display: 'block', marginBottom: '4px' }}>
            Rejection reason
          </label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <select
              className="form-select"
              data-testid="local-reject-reason-select"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              style={{ flex: 1 }}
            >
              <option value="">— choose a reason —</option>
              {REJECTION_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            {rejectionReason === 'other' && (
              <input
                type="text"
                className="form-input"
                data-testid="local-reject-reason-other"
                placeholder="Describe the issue..."
                value={rejectionOther}
                onChange={(e) => setRejectionOther(e.target.value)}
                style={{ flex: 1 }}
              />
            )}
          </div>
        </div>
      )}

      {draft && (
        <QuestionEditor
          question={draft}
          onUpdate={onEditorUpdate}
          onDuplicate={() => undefined}
          onDelete={() => undefined}
          learningCategories={[]}
          showDuplicate={false}
          showDelete={false}
          showDecisionButtons={false}
          // The local action contract has no notes field: the field is
          // hidden rather than shown and silently dropped.
          showReviewNotes={false}
        />
      )}
    </div>
  );
}
