/**
 * The local client's isolation guarantees.
 *
 * The harness must never reach the production API, the production Supabase
 * project or a service-role key. These tests check the client's behaviour,
 * and they check the harness's own source for the strings that would betray
 * a fallback.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  LOCAL_TOKEN_KEY,
  LocalRefusal,
  applyReviewAction,
  checkLocalBackend,
  getLocalToken,
  readReviewQuestion,
  setLocalToken,
} from '../localApi'

const LOCAL_BASE = 'http://127.0.0.1:8001'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('the local client', () => {
  it('refuses to work without a local base URL', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', undefined)
    await expect(readReviewQuestion('q-1')).rejects.toThrow(
      /does not fall back to the production API/i
    )
  })

  it('never falls back to a hosted API', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', undefined)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(readReviewQuestion('q-1')).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses its own session key and never the production one', () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', LOCAL_BASE)
    window.localStorage.setItem('pdfingest_token', 'production-session')
    setLocalToken('local-session')
    expect(getLocalToken()).toBe('local-session')
    expect(LOCAL_TOKEN_KEY).toBe('local_review_token')
    expect(window.localStorage.getItem('pdfingest_token')).toBe('production-session')
    setLocalToken(null)
    expect(window.localStorage.getItem('pdfingest_token')).toBe('production-session')
  })

  it('sends the caller own token', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', LOCAL_BASE)
    setLocalToken('caller-token')
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ question_id: 'q-1' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    await readReviewQuestion('q-1')
    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers.Authorization).toBe('Bearer caller-token')
    expect(fetchMock.mock.calls[0][0]).toBe(`${LOCAL_BASE}/local-review/questions/q-1`)
  })

  it('reports a refusal with its status and its reason', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', LOCAL_BASE)
    setLocalToken('caller-token')
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        detail: { reason: 'stale_row_version', path: 'expected_row_version' },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(applyReviewQuestionAction()).rejects.toBeInstanceOf(LocalRefusal)
    try {
      await applyReviewQuestionAction()
    } catch (err) {
      const refusal = (err as LocalRefusal).refusal
      expect(refusal.status).toBe(409)
      expect(refusal.reason).toBe('stale_row_version')
      expect(refusal.path).toBe('expected_row_version')
    }
  })

  it('says the backend is down when nothing answers', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', LOCAL_BASE)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))
    )
    await expect(checkLocalBackend()).resolves.toBe(false)
  })
})

async function applyReviewQuestionAction() {
  return applyReviewAction('q-1', {
    request_id: 'req-1',
    expected_content_revision: 1,
    expected_decision_seq: 1,
    expected_row_version: 1,
    action: 'save',
    overrides: {},
    rejection_reason: null,
    approval_policy_revision: 'approval-policy-v1',
    taxonomy_version: 'taxonomy-v1',
  })
}

describe('the harness source', () => {
  const root = join(__dirname, '..')

  function sources(directory: string): string[] {
    const found: string[] = []
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry)
      if (statSync(full).isDirectory()) {
        if (entry === '__tests__' || entry === 'node_modules') continue
        found.push(...sources(full))
      } else if (/\.(ts|tsx)$/.test(entry)) {
        found.push(full)
      }
    }
    return found
  }

  it('contains no hosted endpoint, no service role and no token', () => {
    const forbidden = [
      /railway\.app/i,
      /supabase\.co/i,
      /service_role/i,
      /eyJ[A-Za-z0-9_-]{12,}/,
    ]
    for (const file of sources(root)) {
      const text = readFileSync(file, 'utf-8')
      for (const pattern of forbidden) {
        expect(pattern.test(text), `${file} matches ${pattern}`).toBe(false)
      }
    }
  })

  it('reads its own endpoints from its own environment variables', () => {
    const api = readFileSync(join(root, 'localApi.ts'), 'utf-8')
    expect(api).toContain('VITE_LOCAL_REVIEW_API_BASE')
    const auth = readFileSync(join(root, 'localAuth.ts'), 'utf-8')
    expect(auth).toContain('VITE_LOCAL_SUPABASE_URL')
    expect(auth).toContain('VITE_LOCAL_SUPABASE_ANON_KEY')
  })
})
