/**
 * The LOCAL transport.
 *
 * The SNAPSHOT and the ACTIONS are the real thing: they go through the
 * guarded local client to the local application, to PostgREST, to the
 * disposable database.
 *
 * The SUPPORTING READS are synthetic fixtures, because there is no local
 * endpoint for them and there does not need to be one: the browse list is a
 * summary, and nothing is decided from it.
 *
 * The capabilities say what the contract can carry. Everything that is not
 * supported is HIDDEN in the page, so a deferred control cannot reach the
 * old writers at all.
 */

import type { ReviewTransport } from '../review/transport';
import { applyReviewAction, readReviewQuestion } from './localApi';
import {
  LOCAL_CATEGORY_FIXTURES,
  LOCAL_GROUP_FIXTURES,
  LOCAL_MANUAL_FIXTURES,
  LOCAL_QUESTION_FIXTURES,
} from './localFixtures';

export const localContractTransport: ReviewTransport = {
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

  listQuestions: async () => LOCAL_QUESTION_FIXTURES,
  listManuals: async () => LOCAL_MANUAL_FIXTURES,
  listCategories: async () => LOCAL_CATEGORY_FIXTURES,
  listGroups: async () => LOCAL_GROUP_FIXTURES,

  readSnapshot: (questionId) => readReviewQuestion(questionId),
  applyAction: (questionId, request) => applyReviewAction(questionId, request),
};
