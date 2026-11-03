/**
 * The contract-mode panel: what the snapshot says, and the actions.
 *
 * It is shown above the editor when the page is talking to a transport that
 * speaks the review contract. The editor's own Approve and Reject controls
 * stay where they are; this panel adds the actions the contract needs and
 * that the editor does not have: save a draft, retry a frozen request, and
 * reload deliberately.
 */

import type { ContractReviewState } from './useContractReview';

export interface ContractReviewPanelProps {
  state: ContractReviewState;
  onSave: () => void;
}

export default function ContractReviewPanel({
  state,
  onSave,
}: ContractReviewPanelProps) {
  const { snapshot, busy, actionable, frozen, notice, error, refusal, conflict } = state;

  // The panel is shown even when there is NO snapshot: a failed read has to
  // be visible, or the reviewer is left with a page that says nothing.
  return (
    <div
      style={{
        padding: '10px 12px',
        borderBottom: '1px solid var(--border)',
        fontSize: '12px',
      }}
      data-testid="contract-panel"
    >
      {snapshot && (
        <>
          <div>
            <strong>Review status:</strong>{' '}
            <span data-testid="contract-review-status">{snapshot.review_status}</span>
            {'  '}
            <strong>Approval match:</strong>{' '}
            <span data-testid="contract-approval-match">
              {snapshot.approval_match?.state}
            </span>
          </div>
          <div data-testid="contract-versions">
            content_revision={snapshot.content_revision} decision_seq=
            {snapshot.decision_seq} row_version={snapshot.row_version}
          </div>
          <div data-testid="contract-policy">
            policy={snapshot.policy?.approval_policy_revision} taxonomy=
            {snapshot.policy?.taxonomy_version}
          </div>
          {snapshot.resolution && (
            <div style={{ color: 'var(--error)' }} data-testid="contract-resolution">
              The content does not resolve: {snapshot.resolution.reason}. The source
              is shown, with the overrides applied.
            </div>
          )}
          {snapshot.validation &&
            snapshot.validation.issues &&
            snapshot.validation.issues.length > 0 && (
              <div style={{ color: 'var(--error)' }} data-testid="contract-validation">
                {snapshot.validation.issues.map((issue) => issue.reason).join(', ')}
              </div>
            )}
        </>
      )}
      {busy && !snapshot && (
        <div data-testid="contract-loading">Loading the snapshot...</div>
      )}
      {state.selectionReason && (
        <div style={{ color: 'var(--error)' }} data-testid="contract-selection-reason">
          {state.selectionReason}
        </div>
      )}
      {conflict && (
        <div style={{ color: 'var(--error)' }} data-testid="contract-conflict">
          This question changed since it was loaded. Your draft is kept and
          nothing was rebased. Reload it and review it before acting again.
        </div>
      )}
      {notice && (
        <div data-testid="contract-notice" style={{ marginTop: '6px' }}>
          {notice}
        </div>
      )}
      {error && (
        <div style={{ color: 'var(--error)', marginTop: '6px' }} data-testid="contract-error">
          {error}
        </div>
      )}
      {refusal && (
        <pre
          style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '6px' }}
          data-testid="contract-refusal"
        >
          {JSON.stringify(refusal, null, 2)}
        </pre>
      )}
      {snapshot && (
        <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
          <button
            className="btn btn-secondary"
            data-testid="contract-save"
            onClick={onSave}
            disabled={!actionable}
          >
            Save draft
          </button>
          {frozen && (
            <button
              className="btn btn-secondary"
              data-testid="contract-retry"
              onClick={() => void state.retry()}
              disabled={busy}
            >
              Retry the last request
            </button>
          )}
          {conflict && (
            <button
              className="btn btn-secondary"
              data-testid="contract-reload"
              onClick={() => void state.reload()}
              disabled={busy}
            >
              Reload from the database
            </button>
          )}
        </div>
      )}
    </div>
  );
}
