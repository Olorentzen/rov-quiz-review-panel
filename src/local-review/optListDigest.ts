/**
 * The canonical option-list digest.
 *
 * This is NOT a browser-specific invention: it is the established contract
 * from the backend, implemented here so the panel can bind an answer
 * selection to the options it is actually looking at.
 *
 * The contract (PDFingestion `review.opt_list_fingerprint`, and the same rule
 * in the Python content package `content.effective.option_list_fingerprint`):
 *
 *   - each option is NORMALISED: CRLF -> LF, then Unicode NFC;
 *     a LONE carriage return is an error, not a character to keep;
 *   - the normalised options are joined with a NUL byte;
 *   - the digest is sha256 of those UTF-8 bytes;
 *   - it is truncated to the first 16 hex characters.
 *
 * The tests compare this against frozen vectors produced by the SQL and the
 * Python implementations, so the two sides cannot drift apart silently.
 */

import { sha256Hex, utf8Bytes } from './sha256';

/** Raised when an option contains a lone carriage return. */
export class LoneCarriageReturnError extends Error {
  constructor(index: number) {
    super(`option ${index} contains a lone carriage return`);
    this.name = 'LoneCarriageReturnError';
  }
}

/** Normalise one option: CRLF -> LF, then NFC. A lone CR is an error. */
export function normalizeOptionText(text: string, index = 0): string {
  if (text.replace(/\r\n/g, '').includes('\r')) {
    throw new LoneCarriageReturnError(index);
  }
  return text.replace(/\r\n/g, '\n').normalize('NFC');
}

/**
 * The digest of an option list.
 *
 * Returns null for a list that is not an array, because that is what the
 * database's implementation returns for a non-array input.
 */
export function optListFingerprint(
  options: readonly string[] | null | undefined
): string | null {
  if (options == null || !Array.isArray(options)) return null;
  const normalised = options.map((option, index) =>
    normalizeOptionText(String(option ?? ''), index)
  );
  const payload = normalised.join('\u0000');
  return sha256Hex(utf8Bytes(payload)).slice(0, 16);
}
