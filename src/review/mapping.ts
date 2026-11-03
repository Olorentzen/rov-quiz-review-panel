/**
 * The content view: what the editor sees.
 *
 * The editor's base is NEVER a browse/list row. It is the SNAPSHOT - one
 * consistent read that carries the content, the diagnostics and the
 * versions. When the content does not resolve, the snapshot still carries
 * the pipeline's SOURCE, so an unresolved question stays viewable and
 * correctable.
 */

import type { Question } from '../types/pack';
import type { EffectiveContent, ReviewContractQuestion } from './contractTypes';

/**
 * The canonical text of a rank.
 *
 * The boundary's rule: a number becomes its canonical decimal text, and a
 * slug such as "pilot_2" is preserved unchanged. The panel compares the
 * draft with the source it was shown, and the source may carry a NUMBER
 * where the editor shows TEXT - so both sides are normalised before they
 * are compared, or an untouched rank would look like a change.
 */
export function normalizeRank(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : String(value);
  }
  return String(value);
}

function withNormalisedRank(
  content: Record<string, unknown>
): Record<string, unknown> {
  if (!('min_rank' in content)) return content;
  return { ...content, min_rank: normalizeRank(content.min_rank) };
}

/**
 * The content the reviewer is looking at: the effective content, or - when
 * the content does not resolve - the source with the overrides applied.
 */
export function viewContent(
  loaded: ReviewContractQuestion
): Record<string, unknown> {
  const source = (loaded.source ?? {}) as Record<string, unknown>;
  const overrides = (loaded.overrides ?? {}) as Record<string, unknown>;
  const effective = loaded.effective as Record<string, unknown> | null;
  if (effective) return withNormalisedRank(effective);
  return withNormalisedRank({ ...source, ...overrides });
}

/** The pipeline's source content. */
export function sourceContent(
  loaded: ReviewContractQuestion
): Record<string, unknown> {
  return withNormalisedRank((loaded.source ?? {}) as Record<string, unknown>);
}

/**
 * The editor's question, built from a snapshot.
 *
 * The defaults are the EDITOR's defaults: an empty box for a field the
 * source has no value for. The intent builder compares against this, so a
 * field the reviewer never touched is never mistaken for a change.
 */
export function buildEditorQuestion(
  loaded: ReviewContractQuestion
): Question {
  const merged = viewContent(loaded);
  const selection = loaded.answer_selection;
  const options = Array.isArray(merged.options) ? (merged.options as string[]) : [];
  const index =
    selection?.index ??
    (typeof merged.correct_answer_index === 'number'
      ? merged.correct_answer_index
      : 0);
  return {
    ...(merged as unknown as Question),
    question_id: loaded.question_id,
    stem: (merged.stem as string) ?? '',
    options: options as unknown as Question['options'],
    explanation: (merged.explanation as string) ?? '',
    correct_answer_index: index,
    difficulty: ((merged.difficulty as string) ?? 'medium') as Question['difficulty'],
    min_rank: ((merged.min_rank as string) ?? 'pilot_2') as Question['min_rank'],
    subsystem_category: (merged.subsystem_category as string) ?? '',
    subsystem_label: (merged.subsystem_label as string) ?? '',
    learning_categories: (merged.learning_categories as string[]) ?? [],
    tags: (merged.tags as string[]) ?? [],
    reviewStatus: (loaded.review_status as Question['reviewStatus']) ?? 'unreviewed',
  } as Question;
}

/** The effective content of a snapshot, when it resolves. */
export function effectiveContent(
  loaded: ReviewContractQuestion
): EffectiveContent | null {
  return loaded.effective;
}
