import { useState, useCallback, useMemo, useEffect } from 'react';
import type { Question, FilterState, ReviewStatus, TriageStatus } from '../types/pack';
import {
  listQuestions,
  updateQuestion,
  deleteQuestion,
  duplicateQuestion,
  listReviewManuals,
  listCategories,
  listGroups,
  GROUP_OPTIONS,
  type ReviewManual,
  type QuestionReviewItem,
  type QuestionReviewStatus,
  type TriageStatus as TriageStatusType,
  type LearningCategory,
  type GroupOption,
} from '../utils/api';
import QuestionList from '../components/QuestionList';
import QuestionEditor from '../components/QuestionEditor';
import ValidationPanel from '../components/ValidationPanel';
import NewQuestionModal from '../components/NewQuestionModal';
import { useToast } from '../components/Toast';
import { validatePack, computePackStats } from '../utils/validation';
import ContractReviewPanel from '../review/ContractReviewPanel';
import { useContractReview } from '../review/useContractReview';
import type { ReviewCapabilities, ReviewTransport } from '../review/transport';

export interface ReviewPageProps {
  /**
   * The transport the page talks to.
   *
   * When it is absent the page behaves EXACTLY as it always has: the legacy
   * API client, the legacy save path, every control available. When it is
   * given, the page speaks the review contract instead: the editor's base is
   * a version-bearing snapshot, and the actions carry the caller's versions.
   *
   * There is no flag and no environment variable: the local entry point
   * selects the transport explicitly, and nothing in production does.
   */
  transport?: ReviewTransport;
}

// Combined status dropdown option → API param mapping
export type CombinedStatus =
  | 'all'
  | 'needs_review'
  | 'auto_approved'
  | 'awaiting_human'
  | 'approved'
  | 'rejected'
  | 'auto_rejected';

export function combinedStatusParams(status: CombinedStatus): { triageStatus?: TriageStatus; reviewStatus?: ReviewStatus } {
  switch (status) {
    case 'all':           return {};
    case 'needs_review':   return { triageStatus: 'needs_review' };
    case 'auto_approved': return { triageStatus: 'auto_approved' };
    case 'awaiting_human': return { triageStatus: 'needs_review', reviewStatus: 'unreviewed' };
    case 'approved':      return { reviewStatus: 'approved' };
    case 'rejected':      return { reviewStatus: 'rejected' };
    case 'auto_rejected': return { triageStatus: 'auto_rejected' };
  }
}

const DEFAULT_FILTERS: FilterState = {
  learningCategory: null,
  subsystemCategory: null,
  difficulty: null,
  minRank: null,
  factType: null,
  searchText: '',
  questionId: '',
  confidenceMin: null,
  confidenceMax: null,
  reviewStatus: null,
  triageStatus: 'needs_review',
  groupCategory: null,
};

function filterQuestions(questions: Question[], filters: FilterState): Question[] {
  return questions.filter(q => {
    if (filters.subsystemCategory && q.subsystem_category !== filters.subsystemCategory) return false;
    if (filters.difficulty && q.difficulty !== filters.difficulty) return false;
    if (filters.triageStatus && filters.triageStatus !== 'all' && q.triageStatus !== filters.triageStatus) return false;
    if (filters.confidenceMin !== null && (q.confidence === undefined || q.confidence < filters.confidenceMin)) return false;
    if (filters.confidenceMax !== null && (q.confidence === undefined || q.confidence > filters.confidenceMax)) return false;
    if (filters.groupCategory && q.groupId !== filters.groupCategory) return false;
    if (filters.searchText) {
      const search = filters.searchText.toLowerCase();
      const matchesStem = q.stem.toLowerCase().includes(search);
      const matchesTags = q.tags.some(t => t.toLowerCase().includes(search));
      const matchesSubsystem = q.subsystem_label.toLowerCase().includes(search);
      if (!matchesStem && !matchesTags && !matchesSubsystem) return false;
    }
    return true;
  });
}

/** A request id that survives environments without crypto.randomUUID. */
function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function reviewItemToQuestion(item: QuestionReviewItem): Question {
  return {
    question_id: item.questionId,
    manual_id: item.manualId,
    stem: item.editedStem || item.stem,
    options: (item.editedOptions || item.options) as [string, string, string, string],
    correct_answer: item.correctAnswer || '',
    correct_answer_index: item.correctAnswerIndex ?? 0,
    explanation: item.editedExplanation || item.explanation || '',
    difficulty: (item.difficulty || 'medium') as Question['difficulty'],
    min_rank: (item.minRank || 'pilot_1') as Question['min_rank'],
    subsystem_category: item.subsystemLabel || 'unknown',
    subsystem_label: item.subsystemLabel || '',
    tags: item.tags || [],
    learning_categories: item.learningCategories || [],
    groupId: item.groupId ?? undefined,
    confidence: item.confidence || 0,
    source_quote: item.sourceQuote || '',
    fact_type: item.factType || '',
    reviewStatus: item.reviewStatus,
    reviewNotes: item.rejectionReason ?? undefined,
    triageStatus: item.triageStatus,
    judgeConfidence: item.judgeConfidence ?? null,
    judgePrimaryIssue: item.judgePrimaryIssue ?? null,
    judgeResultJson: item.judgeResultJson ?? null,
    autoReviewedAt: item.autoReviewedAt ?? null,
    // M3 self-eval — pass through with null fallback
    selfVerdict: item.selfVerdict ?? null,
    selfConfidence: item.selfConfidence ?? null,
    selfReasons: item.selfReasons ?? [],
    selfPrimaryIssue: item.selfPrimaryIssue ?? null,
  };
}

export default function ReviewPage({ transport }: ReviewPageProps = {}) {
  const [questions, setQuestions] = useState<QuestionReviewItem[]>([]);
  const [manuals, setManuals] = useState<ReviewManual[]>([]);
  const [learningCategories, setLearningCategories] = useState<LearningCategory[]>([]);
  const [groups, setGroups] = useState<GroupOption[]>(GROUP_OPTIONS);
  const [selectedManualId, setSelectedManualId] = useState<string>('');
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showNewQuestionModal, setShowNewQuestionModal] = useState(false);
  const toast = useToast();

  // The contract mode. When there is no transport this is inert: the page
  // runs exactly the legacy path below.
  const contract = useContractReview(transport);
  const capabilities: ReviewCapabilities | undefined = transport?.capabilities;
  /** A capability that is not supported is HIDDEN, not merely ignored. */
  const can = useCallback(
    (capability: keyof ReviewCapabilities) =>
      capabilities ? capabilities[capability] : true,
    [capabilities]
  );

  const loadManuals = useCallback(async () => {
    try {
      const list = transport
        ? await transport.listManuals()
        : await listReviewManuals();
      setManuals(list);
    } catch (e) { /* ignore */ }
  }, [transport]);

  const loadCategories = useCallback(async () => {
    try {
      const cats = transport
        ? await transport.listCategories()
        : await listCategories();
      setLearningCategories(cats);
    } catch (e) { /* ignore */ }
  }, [transport]);

  const loadGroups = useCallback(async () => {
    try {
      const gs = transport ? await transport.listGroups() : await listGroups();
      setGroups(gs);
    } catch (e) { /* ignore */ }
  }, [transport]);

  const loadQuestions = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params: { manualId?: string; reviewStatus?: QuestionReviewStatus; triageStatus?: TriageStatusType; groupId?: string } = {};
      if (selectedManualId) params.manualId = selectedManualId;
      if (filters.reviewStatus) params.reviewStatus = filters.reviewStatus as QuestionReviewStatus;
      if (filters.triageStatus && filters.triageStatus !== 'all') params.triageStatus = filters.triageStatus;
      if (filters.groupCategory) params.groupId = filters.groupCategory;
      const list = transport
        ? await transport.listQuestions(params)
        : await listQuestions(params);
      setQuestions(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load questions');
    } finally {
      setIsLoading(false);
    }
  }, [transport, selectedManualId, filters.reviewStatus, filters.triageStatus, filters.groupCategory]);

  // Derived combined status from current filter state
  const getCombinedStatus = (): CombinedStatus => {
    if (filters.triageStatus === 'needs_review' && !filters.reviewStatus) return 'needs_review';
    if (filters.triageStatus === 'auto_approved' && !filters.reviewStatus) return 'auto_approved';
    if (filters.triageStatus === 'needs_review' && filters.reviewStatus === 'unreviewed') return 'awaiting_human';
    if (filters.triageStatus === 'auto_rejected' && !filters.reviewStatus) return 'auto_rejected';
    if (filters.reviewStatus === 'approved' && !filters.triageStatus) return 'approved';
    if (filters.reviewStatus === 'rejected' && !filters.triageStatus) return 'rejected';
    return 'all';
  };

  const handleCombinedStatusChange = (status: CombinedStatus) => {
    if (status === 'all') {
      setFilters(prev => ({ ...prev, triageStatus: 'all', reviewStatus: null }));
      return;
    }
    const { triageStatus, reviewStatus } = combinedStatusParams(status);
    setFilters(prev => ({
      ...prev,
      triageStatus: triageStatus ?? 'all',
      reviewStatus: reviewStatus ?? null,
    }));
  };

  useEffect(() => {
    loadManuals();
    loadCategories();
    loadGroups();
  }, [loadManuals, loadCategories, loadGroups]);

  // Sync triage/review filters from URL params on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ts = params.get('triage_status') as TriageStatus | null;
    const rs = params.get('review_status') as ReviewStatus | null;
    const gc = params.get('group_category');
    if (ts === 'all' || (!ts && !rs)) {
      setFilters(prev => ({ ...prev, triageStatus: 'all', reviewStatus: null, groupCategory: gc || null }));
      return;
    }
    const combined = (
      ts === 'needs_review' && rs === 'unreviewed' ? 'awaiting_human'
        : ts === 'needs_review' ? 'needs_review'
        : ts === 'auto_approved' ? 'auto_approved'
        : ts === 'auto_rejected' ? 'auto_rejected'
        : rs === 'approved' ? 'approved'
        : rs === 'rejected' ? 'rejected'
        : 'all'
    );
    const { triageStatus, reviewStatus } = combinedStatusParams(combined);
    setFilters(prev => ({
      ...prev,
      triageStatus: triageStatus ?? 'all',
      reviewStatus: reviewStatus ?? null,
      groupCategory: gc || null,
    }));
  }, []);

  // Update URL when combined status changes
  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.triageStatus && filters.triageStatus !== 'needs_review') {
      params.set('triage_status', filters.triageStatus);
    }
    if (filters.reviewStatus) {
      params.set('review_status', filters.reviewStatus);
    }
    if (filters.groupCategory) {
      params.set('group_category', filters.groupCategory);
    }
    const search = params.toString();
    const newUrl = search ? `${window.location.pathname}?${search}` : window.location.pathname;
    window.history.replaceState(null, '', newUrl);
  }, [filters.triageStatus, filters.reviewStatus, filters.groupCategory]);

  // Support browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const ts = params.get('triage_status') as TriageStatus | null;
      const rs = params.get('review_status') as ReviewStatus | null;
      const gc = params.get('group_category');
      if (ts === 'all' || (!ts && !rs)) {
        setFilters(prev => ({ ...prev, triageStatus: 'all', reviewStatus: null, groupCategory: gc || null }));
        return;
      }
      const combined = (
        ts === 'needs_review' && rs === 'unreviewed' ? 'awaiting_human'
          : ts === 'needs_review' ? 'needs_review'
          : ts === 'auto_approved' ? 'auto_approved'
          : ts === 'auto_rejected' ? 'auto_rejected'
          : rs === 'approved' ? 'approved'
          : rs === 'rejected' ? 'rejected'
          : 'all'
      );
      const { triageStatus, reviewStatus } = combinedStatusParams(combined);
      setFilters(prev => ({
        ...prev,
        triageStatus: triageStatus ?? 'all',
        reviewStatus: reviewStatus ?? null,
        groupCategory: gc || null,
      }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    loadQuestions();
  }, [loadQuestions]);

  const questions2: Question[] = useMemo(() => questions.map(reviewItemToQuestion), [questions]);
  const filteredQuestions = useMemo(() => filterQuestions(questions2, filters), [questions2, filters]);
  const validationErrors = useMemo(() => validatePack(questions2), [questions2]);
  const packStats = useMemo(() => computePackStats(questions2), [questions2]);

  const selectedQuestion = useMemo(
    () => questions2.find(q => q.question_id === selectedQuestionId) ?? null,
    [questions2, selectedQuestionId]
  );

  const handleUpdateQuestion = useCallback(async (updated: Question) => {
    const reviewItem = questions.find(q => q.questionId === updated.question_id);
    if (!reviewItem) return;

    const status = updated.reviewStatus || 'unreviewed';
    // Sync triageStatus with reviewStatus when human makes a decision
    const triageStatus: TriageStatus =
      status === 'approved' ? 'approved'
      : status === 'rejected' ? 'rejected'
      : reviewItem.triageStatus;

    setQuestions(prev => prev.map(q => {
      if (q.questionId !== updated.question_id) return q;
      return {
        ...q,
        stem: updated.stem,
        options: updated.options,
        explanation: updated.explanation,
        difficulty: updated.difficulty,
        minRank: String(updated.min_rank),
        reviewStatus: (updated.reviewStatus || 'unreviewed') as QuestionReviewItem['reviewStatus'],
        triageStatus: triageStatus as QuestionReviewItem['triageStatus'],
        rejectionReason: updated.reviewNotes ?? null,
        learningCategories: updated.learning_categories ?? [],
        groupId: updated.groupId ?? null,
      };
    }));

    try {
      await updateQuestion(reviewItem.id, {
        reviewStatus: status,
        editedStem: updated.stem,
        editedOptions: updated.options as string[],
        editedExplanation: updated.explanation || undefined,
        rejectionReason: updated.reviewNotes || undefined,
        triageStatus,
        learningCategories: updated.learning_categories,
        groupId: updated.groupId ?? undefined,
      });
    } catch (err: unknown) {
      // Revert on error
      setQuestions(questions);
      // If 422 (validation error from backend), re-throw so the editor shows inline error
      if (err instanceof Error && err.message.includes('422')) {
        throw err;
      }
      // Otherwise surface the failure — silent revert was the original bug.
      toast.error(
        `Save failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }, [questions, toast]);

  const handleSelectQuestion = useCallback(
    (id: string) => {
      setSelectedQuestionId(id);
      if (transport) {
        // The editor's base is the SNAPSHOT, so it is loaded before the
        // editor can act on it.
        void contract.select(id);
      }
    },
    [transport, contract]
  );

  /** The editor's question: the snapshot's draft, or the legacy list row. */
  const editorQuestion = transport ? contract.draft : selectedQuestion;

  const editorOnUpdate = useCallback(
    (updated: Question, changedField?: keyof Question) => {
      if (transport) {
        contract.update(updated, changedField);
        return;
      }
      void handleUpdateQuestion(updated);
    },
    [transport, contract, handleUpdateQuestion]
  );

  /**
   * Apply ONE decision to each question through the contract.
   *
   * Each row's request carries the versions and the policy of THAT row's
   * snapshot - never the browse list row, which is only a summary. One
   * refused row does not stop the others; its error is collected.
   */
  const contractBulkDecide = useCallback(
    async (ids: string[], action: 'approve' | 'reject', reason: string | null) => {
      const succeeded: string[] = [];
      const failed: Array<{ questionId: string; error: string }> = [];
      if (!transport) return { succeeded, failed };
      for (const questionId of ids) {
        try {
          const snap = await transport.readSnapshot(questionId);
          await transport.applyAction(questionId, {
            request_id: newRequestId(),
            expected_content_revision: snap.content_revision,
            expected_decision_seq: snap.decision_seq,
            expected_row_version: snap.row_version,
            action,
            overrides: {},
            rejection_reason: action === 'reject' ? reason : null,
            approval_policy_revision: snap.policy.approval_policy_revision,
            taxonomy_version: snap.policy.taxonomy_version,
          });
          succeeded.push(questionId);
        } catch (err) {
          failed.push({
            questionId,
            error: err instanceof Error ? err.message : 'Unknown error',
          });
        }
      }
      return { succeeded, failed };
    },
    [transport]
  );

  /** After a contract write: reread the list and the open snapshot. */
  const refreshAfterContractWrite = useCallback(
    async (changedIds: string[]) => {
      await loadQuestions();
      if (selectedQuestionId && changedIds.includes(selectedQuestionId)) {
        // The open question moved on: reload its snapshot deliberately, so
        // the editor is not left on versions that are already stale.
        await contract.reload();
      }
    },
    [loadQuestions, selectedQuestionId, contract]
  );

  const handleBulkSetReviewStatus = useCallback(async (status: ReviewStatus) => {
    if (!can('bulk')) return;
    const toUpdate = questions2.filter(q => selectedQuestionIds.has(q.question_id));

    if (transport) {
      // The contract has approve, reject and save - not "back to
      // unreviewed", and a rejection always carries a reason.
      if (status !== 'approved') {
        toast.error(
          status === 'unreviewed'
            ? 'The review contract cannot move a question back to unreviewed.'
            : 'A bulk rejection goes through the reject action, with a reason.'
        );
        return;
      }
      const { succeeded, failed } = await contractBulkDecide(
        toUpdate.map(q => q.question_id), 'approve', null);
      await refreshAfterContractWrite(succeeded);
      if (failed.length > 0) {
        toast.error(
          `Failed to update ${failed.length} of ${toUpdate.length} question${toUpdate.length === 1 ? '' : 's'}: ${failed[0].error}`,
        );
      } else if (succeeded.length > 0) {
        toast.success(
          `${succeeded.length} question${succeeded.length === 1 ? '' : 's'} marked approved`,
        );
      }
      setSelectedQuestionIds(new Set());
      return;
    }

    const triageStatus: TriageStatus =
      status === 'approved' ? 'approved'
      : status === 'rejected' ? 'rejected'
      : 'needs_review';
    const succeeded: QuestionReviewItem[] = [];
    const failed: Array<{ questionId: string; error: string }> = [];
    for (const q of toUpdate) {
      const reviewItem = questions.find(rq => rq.questionId === q.question_id);
      if (!reviewItem) continue;
      try {
        const updated = await updateQuestion(reviewItem.id, { reviewStatus: status, triageStatus });
        succeeded.push(updated);
      } catch (err) {
        failed.push({
          questionId: q.question_id,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
    // Apply server-confirmed updates directly — no refetch, no race window.
    if (succeeded.length > 0) {
      setQuestions(prev => {
        const updatedById = new Map(succeeded.map(u => [u.questionId, u]));
        return prev.map(q => updatedById.get(q.questionId) ?? q);
      });
    }
    if (failed.length > 0) {
      toast.error(
        `Failed to update ${failed.length} of ${toUpdate.length} question${toUpdate.length === 1 ? '' : 's'}: ${failed[0].error}`,
      );
    } else if (succeeded.length > 0) {
      toast.success(
        `${succeeded.length} question${succeeded.length === 1 ? '' : 's'} marked ${status}`,
      );
    }
    setSelectedQuestionIds(new Set());
  }, [questions2, selectedQuestionIds, questions, toast, can, transport, contractBulkDecide, refreshAfterContractWrite]);

  const handleBulkReject = useCallback(async (reason: string) => {
    if (!can('bulk')) return;
    const toUpdate = questions2.filter(q => selectedQuestionIds.has(q.question_id));

    if (transport) {
      const { succeeded, failed } = await contractBulkDecide(
        toUpdate.map(q => q.question_id), 'reject', reason);
      await refreshAfterContractWrite(succeeded);
      if (failed.length > 0) {
        toast.error(
          `Failed to reject ${failed.length} of ${toUpdate.length} question${toUpdate.length === 1 ? '' : 's'}: ${failed[0].error}`,
        );
      } else if (succeeded.length > 0) {
        toast.success(
          `Rejected ${succeeded.length} question${succeeded.length === 1 ? '' : 's'} (${reason})`,
        );
      }
      setSelectedQuestionIds(new Set());
      return;
    }

    const succeeded: QuestionReviewItem[] = [];
    const failed: Array<{ questionId: string; error: string }> = [];
    for (const q of toUpdate) {
      const reviewItem = questions.find(rq => rq.questionId === q.question_id);
      if (!reviewItem) continue;
      try {
        const updated = await updateQuestion(reviewItem.id, {
          reviewStatus: 'rejected',
          rejectionReason: reason,
          triageStatus: 'rejected',
        });
        succeeded.push(updated);
      } catch (err) {
        failed.push({
          questionId: q.question_id,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
    // Apply server-confirmed updates directly — no refetch.
    if (succeeded.length > 0) {
      setQuestions(prev => {
        const updatedById = new Map(succeeded.map(u => [u.questionId, u]));
        return prev.map(q => updatedById.get(q.questionId) ?? q);
      });
    }
    if (failed.length > 0) {
      toast.error(
        `Failed to reject ${failed.length} of ${toUpdate.length} question${toUpdate.length === 1 ? '' : 's'}: ${failed[0].error}`,
      );
    } else if (succeeded.length > 0) {
      toast.success(
        `Rejected ${succeeded.length} question${succeeded.length === 1 ? 's' : ''} (${reason})`,
      );
    }
    setSelectedQuestionIds(new Set());
  }, [questions2, selectedQuestionIds, questions, toast, can, transport, contractBulkDecide, refreshAfterContractWrite]);

  const handleBulkDelete = useCallback(async () => {
    if (!can('bulk')) return;
    const toDelete = questions2.filter(q => selectedQuestionIds.has(q.question_id));
    if (!confirm(`Delete ${toDelete.length} question${toDelete.length === 1 ? '' : 's'}?`)) return;

    if (transport) {
      // Each row's row_version and the policy come from that row's own
      // snapshot; the bulk delete is ONE request carrying all of them.
      if (!transport.deleteQuestions) return;
      const ids = toDelete.map(q => q.question_id);
      const versions: Record<string, number> = {};
      let policy: { approval_policy_revision: string; taxonomy_version: string } | null = null;
      try {
        for (const questionId of ids) {
          const snap = await transport.readSnapshot(questionId);
          versions[questionId] = snap.row_version;
          const rowPolicy = {
            approval_policy_revision: snap.policy.approval_policy_revision,
            taxonomy_version: snap.policy.taxonomy_version,
          };
          if (
            policy &&
            (rowPolicy.approval_policy_revision !== policy.approval_policy_revision ||
              rowPolicy.taxonomy_version !== policy.taxonomy_version)
          ) {
            throw new Error('the selected rows were read under different policy versions');
          }
          policy = policy ?? rowPolicy;
        }
        if (!policy) return;
        const result = await transport.deleteQuestions({
          request_id: newRequestId(),
          question_ids: ids,
          expected_row_versions: versions,
          approval_policy_revision: policy.approval_policy_revision,
          taxonomy_version: policy.taxonomy_version,
        });
        const deleted = result.deleted ?? ids;
        await loadQuestions();
        if (selectedQuestionId && deleted.includes(selectedQuestionId)) {
          setSelectedQuestionId(null);
          await contract.select(null);
        }
        toast.success(
          `Deleted ${deleted.length} question${deleted.length === 1 ? '' : 's'}`,
        );
      } catch (err) {
        toast.error(
          `Failed to delete: ${err instanceof Error ? err.message : 'Unknown error'}`,
        );
      }
      setSelectedQuestionIds(new Set());
      return;
    }

    const failed: Array<{ questionId: string; error: string }> = [];
    const deletedIds: string[] = [];
    for (const q of toDelete) {
      const reviewItem = questions.find(rq => rq.questionId === q.question_id);
      if (!reviewItem) continue;
      try {
        await deleteQuestion(reviewItem.id);
        deletedIds.push(q.question_id);
      } catch (err) {
        failed.push({
          questionId: q.question_id,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
    // Remove deleted items from local state; refetch for any remaining rows.
    if (deletedIds.length > 0) {
      const deletedSet = new Set(deletedIds);
      setQuestions(prev => prev.filter(q => !deletedSet.has(q.questionId)));
      setSelectedQuestionIds(new Set());
      if (failed.length > 0) {
        toast.error(
          `Deleted ${deletedIds.length} but failed to delete ${failed.length}: ${failed[0].error}`,
        );
      } else {
        toast.success(`Deleted ${deletedIds.length} question${deletedIds.length === 1 ? '' : 's'}`);
      }
    } else if (failed.length > 0) {
      toast.error(`Failed to delete ${failed.length} question${failed.length === 1 ? '' : 's'}: ${failed[0].error}`);
      setSelectedQuestionIds(new Set());
    }
  }, [questions2, selectedQuestionIds, questions, toast, can, transport, loadQuestions, selectedQuestionId, contract]);

  const handleToggleSelect = useCallback((questionId: string) => {
    setSelectedQuestionIds(prev => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    if (selectedQuestionIds.size === filteredQuestions.length) {
      setSelectedQuestionIds(new Set());
    } else {
      setSelectedQuestionIds(new Set(filteredQuestions.map(q => q.question_id)));
    }
  }, [filteredQuestions, selectedQuestionIds.size]);

  const handleClearSelection = useCallback(() => {
    setSelectedQuestionIds(new Set());
  }, []);

  const getLearningCategories = () => {
    return learningCategories;
  };

  const manualsWithQuestions = useMemo(() => {
    // Always show all manuals in the dropdown, not just ones in the current question set
    return manuals;
  }, [manuals]);

  return (
    <div className="page-content" style={{ padding: 0 }}>
      {/* Review header */}
      <div className="review-header">
        <div className="review-header-left">
          <span className="review-title">Question Review</span>
          <select
            className="filter-select"
            value={selectedManualId}
            onChange={e => setSelectedManualId(e.target.value)}
          >
            <option value="">All Manuals</option>
            {manualsWithQuestions.map(m => (
              <option key={m.id} value={m.id}>{m.filename}</option>
            ))}
          </select>
          <select
            className="filter-select"
            value={getCombinedStatus()}
            onChange={e => handleCombinedStatusChange(e.target.value as CombinedStatus)}
          >
            <option value="all">All Questions</option>
            <option value="needs_review">Needs Review</option>
            <option value="auto_approved">Auto-Approved</option>
            <option value="awaiting_human">Awaiting Human</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="auto_rejected">Auto-Rejected</option>
          </select>
          <input
            type="text"
            className="filter-input"
            placeholder="Search..."
            value={filters.searchText}
            onChange={e => setFilters(prev => ({ ...prev, searchText: e.target.value }))}
          />
          <select
            className="filter-select"
            value={filters.groupCategory || ''}
            onChange={e => setFilters(prev => ({ ...prev, groupCategory: e.target.value || null }))}
          >
            <option value="">All Groups</option>
            {groups.map(g => (
              <option key={g.id} value={g.id}>{g.label}</option>
            ))}
          </select>
          {can('create') && (
            <button className="btn btn-secondary" style={{ flexShrink: 0 }} onClick={() => setShowNewQuestionModal(true)} data-testid="new-question-button">
              + New Question
            </button>
          )}
        </div>
        <div className="review-count">
          {isLoading ? 'Loading...' : `${filteredQuestions.length} / ${questions2.length} questions`}
        </div>
      </div>

      {loadError && (
        <div style={{ padding: '12px 16px', color: 'var(--error)', fontSize: '13px' }}>
          {loadError}
          <button className="btn btn-sm btn-secondary" style={{ marginLeft: '8px' }} onClick={loadQuestions}>
            Retry
          </button>
        </div>
      )}

      <div className="review-main">
        <aside className="left-pane">
          <QuestionList
            questions={filteredQuestions}
            selectedId={selectedQuestionId}
            selectedIds={selectedQuestionIds}
            onSelect={handleSelectQuestion}
            onToggleSelect={handleToggleSelect}
            onSelectAll={handleSelectAll}
            onBulkSetReviewStatus={handleBulkSetReviewStatus}
            onBulkReject={handleBulkReject}
            onBulkDelete={handleBulkDelete}
            onBulkSetDifficulty={() => {}}
            onBulkAddTag={() => {}}
            onBulkRemoveTag={() => {}}
            onBulkAddCategory={() => {}}
            onBulkRemoveCategory={() => {}}
            onClearSelection={handleClearSelection}
            allQuestions={questions2}
            learningCategories={getLearningCategories()}
            showBulkActions={can('bulk')}
          />
        </aside>

        <section className="right-pane">
          <div className="review-body">
            {transport && (
              <ContractReviewPanel
                state={contract}
                onSave={() => void contract.act('save')}
              />
            )}
            <QuestionEditor
              question={editorQuestion}
              groups={groups}
              onUpdate={editorOnUpdate}
              onDuplicate={async (q) => {
                if (!can('duplicate')) return;
                if (transport) {
                  // The source is the question the snapshot was read for;
                  // the copy is made from its saved effective content, so
                  // unsaved draft edits are NOT promoted into the copy.
                  const snap = contract.snapshot;
                  if (!snap || !transport.duplicateQuestion) return;
                  try {
                    const created = await transport.duplicateQuestion(
                      snap.question_id,
                      {
                        request_id: newRequestId(),
                        approval_policy_revision: snap.policy.approval_policy_revision,
                        taxonomy_version: snap.policy.taxonomy_version,
                      }
                    );
                    await loadQuestions();
                    if (created.question_id) {
                      setSelectedQuestionId(created.question_id);
                      await contract.select(created.question_id);
                    }
                    toast.success('Question duplicated');
                  } catch (err) {
                    toast.error(
                      `Duplicate failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
                    );
                  }
                  return;
                }
                const reviewItem = questions.find(rq => rq.questionId === q.question_id);
                if (!reviewItem) return;
                try {
                  const created = await duplicateQuestion(reviewItem.id);
                  await loadQuestions();
                  setSelectedQuestionId(created.questionId);
                } catch (err) { /* ignore */ }
              }}
              onDelete={async (questionId) => {
                if (!can('delete')) return;
                if (transport) {
                  const snap = contract.snapshot;
                  if (!snap || snap.question_id !== questionId) return;
                  if (!transport.deleteQuestion) return;
                  if (!confirm('Delete this question?')) return;
                  try {
                    await transport.deleteQuestion(questionId, {
                      request_id: newRequestId(),
                      expected_row_version: snap.row_version,
                      approval_policy_revision: snap.policy.approval_policy_revision,
                      taxonomy_version: snap.policy.taxonomy_version,
                    });
                    setSelectedQuestionId(null);
                    await contract.select(null);
                    await loadQuestions();
                    toast.success('Question deleted');
                  } catch (err) {
                    toast.error(
                      `Delete failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
                    );
                  }
                  return;
                }
                const reviewItem = questions.find(rq => rq.questionId === questionId);
                if (!reviewItem) return;
                if (!confirm('Delete this question?')) return;
                try {
                  await deleteQuestion(reviewItem.id);
                  setSelectedQuestionId(null);
                  await loadQuestions();
                } catch (err) { /* ignore */ }
              }}
              learningCategories={getLearningCategories()}
              showDuplicate={can('duplicate')}
              showDelete={can('delete')}
              showGroupSelect={can('groupAssignment')}
              showReviewNotes={can('notes')}
            />
            <ValidationPanel
              errors={validationErrors}
              selectedId={selectedQuestionId}
              stats={packStats}
              onSelectQuestion={setSelectedQuestionId}
            />
          </div>
        </section>
      </div>

      {showNewQuestionModal && can('create') && (
        <NewQuestionModal
          learningCategories={getLearningCategories()}
          groups={groups}
          onClose={() => setShowNewQuestionModal(false)}
          onCreated={async (questionId: string) => {
            if (!can('create')) return;
            setShowNewQuestionModal(false);
            await loadQuestions();
            setSelectedQuestionId(questionId);
          }}
        />
      )}
    </div>
  );
}
