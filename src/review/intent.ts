/**
 * The reviewer's INTENT, and the bound answer selection.
 *
 * Three states, and they are NOT interchangeable:
 *
 *   UNTOUCHED      the field is left out of the patch entirely
 *   CLEARED        the field is present with an explicit null - the override
 *                  goes away and the SOURCE value applies again
 *   A VALUE        the field is present with a value - and an EMPTY string
 *                  or an EMPTY list is a VALUE, not a clear
 *
 * The last one is the one that is easy to get wrong: `""` and `[]` are
 * legitimate content, and treating them as "clear" would silently replace a
 * reviewer's text with the pipeline's.
 */

import {
  OVERRIDABLE_FIELDS,
  SELECTION_FIELD,
  type AnswerSelection,
  type OverridePatch,
  type ReviewContractQuestion,
} from './contractTypes';
import { sourceContent, viewContent } from './mapping';

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    return (
      ka.length === kb.length &&
      ka.every((key, i) => key === kb[i]) &&
      ka.every((key) =>
        sameValue(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key]
        )
      )
    );
  }
  return false;
}

export type PatchFieldState = 'untouched' | 'cleared' | 'value';

/**
 * Is this value "empty"?
 *
 * A null and an empty string are the same state for the reviewer's INTENT:
 * a field the source has no value for is shown as an empty box, so an
 * untouched empty box means "the reviewer did not touch this", not "the
 * reviewer cleared this to empty".
 */
function isEmptyValue(value: unknown): boolean {
  if (value == null) return true;
  if (value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Equality for the reviewer's intent.
 *
 * Two values are the same intent when they are equal, or when both are
 * empty. Everything else is a change.
 */
export function sameForIntent(a: unknown, b: unknown): boolean {
  if (sameValue(a, b)) return true;
  return isEmptyValue(a) && isEmptyValue(b);
}

/**
 * What the panel does with one field.
 *
 * `loaded` is what the reviewer is looking at, `source` is the pipeline's
 * value, and `draft` is what the reviewer has now.
 */
export function fieldState(
  loaded: unknown,
  source: unknown,
  draft: unknown
): PatchFieldState {
  if (sameForIntent(draft, loaded)) return 'untouched';
  if (sameForIntent(draft, source)) return 'cleared';
  return 'value';
}

/**
 * Build the patch for the fields the reviewer changed.
 *
 * The answer selection is NOT included: it is bound to a specific option
 * list, so it is managed separately (see `resolveSelection`).
 *
 * The inputs are the panel's own objects (a Question, or a plain record),
 * so they are accepted as `object` and read field by field.
 */
export function buildOverridePatch(
  loaded: object,
  source: object,
  draft: object
): OverridePatch {
  const loadedFields = loaded as Record<string, unknown>;
  const sourceFields = source as Record<string, unknown>;
  const draftFields = draft as Record<string, unknown>;
  const patch: OverridePatch = {};
  for (const field of OVERRIDABLE_FIELDS) {
    const state = fieldState(
      loadedFields[field],
      sourceFields[field],
      draftFields[field]
    );
    if (state === 'untouched') continue;
    patch[field] = state === 'cleared' ? null : draftFields[field];
  }
  return patch;
}

export function sameSelection(
  a: AnswerSelection | null,
  b: AnswerSelection | null
): boolean {
  if (!a || !b) return a === b;
  return a.index === b.index && a.options_fingerprint === b.options_fingerprint;
}

export interface SelectionInputs {
  /** the options the row had when it was loaded */
  loadedOptions: readonly string[] | undefined;
  /** the options the reviewer is looking at now */
  draftOptions: readonly string[] | undefined;
  /** the selection the row already carries */
  storedSelection: AnswerSelection | null;
  /** the reviewer's explicit new choice, bound to the draft options */
  explicitSelection: AnswerSelection | null;
  /** the canonical digest of the draft options */
  draftFingerprint: string | null;
}

export interface SelectionResolution {
  /** the selection to send, or null when there is none to send */
  selection: AnswerSelection | null;
  /** true when a previous selection stopped naming the options on screen */
  invalidated: boolean;
  /** why no selection can be sent, when none can */
  reason: string | null;
}

/**
 * The answer selection, bound to the options the reviewer is looking at.
 *
 * A selection NAMES the option list it belongs to: a selection bound to the
 * old list is not a selection for the new one. So when the options change,
 * the previous selection is invalidated and the reviewer has to choose again.
 * The panel never carries an old index over to new options - the new
 * selection is built against the resulting options and carries their
 * canonical digest.
 */
export function resolveSelection(inputs: SelectionInputs): SelectionResolution {
  const {
    loadedOptions,
    draftOptions,
    storedSelection,
    explicitSelection,
    draftFingerprint,
  } = inputs;

  const optionsChanged = !sameValue(loadedOptions ?? null, draftOptions ?? null);

  // An explicit choice that names the options on screen always wins.
  if (
    explicitSelection &&
    draftFingerprint &&
    explicitSelection.options_fingerprint === draftFingerprint
  ) {
    return { selection: explicitSelection, invalidated: false, reason: null };
  }

  if (optionsChanged) {
    return {
      selection: null,
      invalidated: true,
      reason:
        'The options changed, so the previous answer no longer names them. ' +
        'Choose the answer again before approving.',
    };
  }

  // The options are unchanged, so the row's own selection still names them.
  if (
    storedSelection &&
    draftFingerprint &&
    storedSelection.options_fingerprint === draftFingerprint
  ) {
    return { selection: storedSelection, invalidated: false, reason: null };
  }

  // No selection at all: the source's own answer index applies, which is a
  // state the database resolves on its own.
  return { selection: null, invalidated: false, reason: null };
}

/**
 * The whole PATCH: the changed fields, and the selection when it is new.
 *
 * The selection is only sent when it DIFFERS from the one the row already
 * carries: sending an unchanged selection would be a write that changes
 * nothing, and it would hide the fact that nothing was decided.
 */
export function buildPatch(
  loaded: ReviewContractQuestion,
  draft: object,
  selection: AnswerSelection | null
): OverridePatch {
  const patch = buildOverridePatch(
    viewContent(loaded),
    sourceContent(loaded),
    draft
  );
  if (selection && !sameSelection(selection, loaded.answer_selection ?? null)) {
    patch[SELECTION_FIELD] = selection;
  }
  return patch;
}
