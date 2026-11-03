/**
 * The canonical option-list digest, against the FROZEN vectors.
 *
 * The vectors were produced by the backend's own two implementations - the
 * Python content package and the database's `review.opt_list_fingerprint` -
 * and both had to agree before the file was written. This test is what makes
 * the panel's TypeScript implementation a third implementation of the SAME
 * contract rather than a browser-specific invention.
 */

import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  LoneCarriageReturnError,
  normalizeOptionText,
  optListFingerprint,
} from '../optListDigest'
import { sha256Hex, utf8Bytes } from '../sha256'

interface VectorCase {
  name: string
  options: string[]
  fingerprint?: string
  sql_fingerprint?: string
  error?: string
  sql_error?: string
}

const vectors = JSON.parse(
  readFileSync(
    join(__dirname, 'vectors', 'opt-list-fingerprint.json'),
    'utf-8'
  )
) as { cases: VectorCase[] }

/** The NUL byte, without writing a control character into the source. */
const NUL = String.fromCharCode(0)

describe('the frozen digest vectors', () => {
  it('cover the contract, including the error cases', () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(10)
    expect(vectors.cases.filter((c) => c.error)).toHaveLength(2)
    expect(
      vectors.cases.filter((c) => c.fingerprint && c.sql_fingerprint)
    ).toHaveLength(vectors.cases.length - 2)
  })

  it('agrees with the Python AND the SQL implementation on every case', () => {
    for (const testCase of vectors.cases) {
      if (testCase.error) {
        expect(() => optListFingerprint(testCase.options)).toThrow(
          LoneCarriageReturnError
        )
        continue
      }
      expect(optListFingerprint(testCase.options), testCase.name).toBe(
        testCase.fingerprint
      )
      expect(optListFingerprint(testCase.options), testCase.name).toBe(
        testCase.sql_fingerprint
      )
    }
  })
})

describe('the option-list digest', () => {
  it('is 16 lower-case hex characters', () => {
    const digest = optListFingerprint(['Alpha', 'Beta'])
    expect(digest).toMatch(/^[0-9a-f]{16}$/)
  })

  it('is null for something that is not an array', () => {
    expect(optListFingerprint(null)).toBeNull()
    expect(optListFingerprint(undefined)).toBeNull()
    expect(optListFingerprint('Alpha' as unknown as string[])).toBeNull()
  })

  it('joins the options with a NUL byte, not with a newline', () => {
    // "a" + NUL + "b" has its own digest; "a" + LF + "b" has another. If the
    // join were wrong, these two would collide.
    const nulJoined = optListFingerprint(['a', 'b'])
    const newlineJoined = optListFingerprint(['a\nb'])
    expect(nulJoined).not.toBe(newlineJoined)
    expect(nulJoined).toBe(
      createHash('sha256')
        .update(['a', NUL, 'b'].join(''), 'utf8')
        .digest('hex')
        .slice(0, 16)
    )
  })

  it('normalises CRLF to LF', () => {
    expect(optListFingerprint(['a\r\nb'])).toBe(optListFingerprint(['a\nb']))
  })

  it('normalises to NFC, so the decomposed and composed forms agree', () => {
    // "e" + COMBINING ACUTE ACCENT composes to "é", so the decomposed
    // "Re" + COMBINING ACUTE and the composed "Ré" are the same string once
    // it is normalised.
    const composed = 'R' + String.fromCharCode(0x00e9) + 'initialiser'
    const decomposed = 'Re' + String.fromCharCode(0x0301) + 'initialiser'
    expect(composed).not.toBe(decomposed)
    expect(optListFingerprint([composed])).toBe(optListFingerprint([decomposed]))
  })

  it('keeps the case and the whitespace', () => {
    expect(optListFingerprint(['Alpha'])).not.toBe(optListFingerprint(['alpha']))
    expect(optListFingerprint(['  padded  '])).not.toBe(
      optListFingerprint(['padded'])
    )
  })

  it('refuses a lone carriage return', () => {
    expect(() => optListFingerprint(['Alpha\rBeta'])).toThrow(
      LoneCarriageReturnError
    )
    expect(() => normalizeOptionText('Alpha\rBeta')).toThrow(
      LoneCarriageReturnError
    )
  })
})

describe('the sha256 the digest is built on', () => {
  it('agrees with node own implementation', () => {
    const inputs = [
      '',
      'a',
      'Alpha',
      'ab',
      'Re' + String.fromCharCode(0x00e9) + 'initialiser le controleur',
      'x'.repeat(1000),
    ]
    for (const input of inputs) {
      expect(sha256Hex(utf8Bytes(input)), input).toBe(
        createHash('sha256').update(input, 'utf8').digest('hex')
      )
    }
  })
})
