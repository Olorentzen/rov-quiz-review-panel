/**
 * The LOCAL DESTINATION GUARD.
 *
 * "The harness does not fall back to the production API" is not enough on its
 * own: an explicit environment value could still point the harness at a
 * hosted service, and then a request - and the reviewer's token - would leave
 * the machine. These tests are the evidence that a hosted destination is
 * refused BEFORE anything is sent.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertLocalDestination,
  guardedFetch,
  LOOPBACK_HOSTS,
  LOCAL_API_PORTS,
  LOCAL_AUTH_PORTS,
  NonLocalDestinationError,
} from '../localGuard'

const HOSTED_API = 'https://web-production-7c9f9.up.railway.app/api'
const HOSTED_AUTH = 'https://abcdefgh.supabase.co'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('the accepted local destinations', () => {
  it('are explicit', () => {
    expect(LOOPBACK_HOSTS).toEqual(['127.0.0.1', 'localhost', '::1'])
    expect(LOCAL_API_PORTS).toEqual([8001])
    expect(LOCAL_AUTH_PORTS).toEqual([54321])
  })

  it('accept a loopback address on an accepted port', () => {
    expect(
      assertLocalDestination(
        'http://127.0.0.1:8001',
        LOCAL_API_PORTS,
        'local review application'
      ).port
    ).toBe('8001')
    expect(
      assertLocalDestination(
        'http://localhost:54321',
        LOCAL_AUTH_PORTS,
        'local auth service'
      ).hostname
    ).toBe('localhost')
    expect(
      assertLocalDestination(
        'http://[::1]:8001',
        LOCAL_API_PORTS,
        'local review application'
      ).hostname
    ).toBe('[::1]')
  })

  it('refuse a hosted address', () => {
    expect(() =>
      assertLocalDestination(HOSTED_API, LOCAL_API_PORTS, 'local review application')
    ).toThrow(NonLocalDestinationError)
    expect(() =>
      assertLocalDestination(HOSTED_AUTH, LOCAL_AUTH_PORTS, 'local auth service')
    ).toThrow(NonLocalDestinationError)
  })

  it('refuse a loopback address on the wrong port', () => {
    expect(() =>
      assertLocalDestination(
        'http://127.0.0.1:9999',
        LOCAL_API_PORTS,
        'local review application'
      )
    ).toThrow(/not an accepted local review application port/)
  })

  it('refuse a URL without an explicit port', () => {
    expect(() =>
      assertLocalDestination(
        'http://127.0.0.1',
        LOCAL_API_PORTS,
        'local review application'
      )
    ).toThrow(/no explicit port/)
  })

  it('refuse a protocol that is not http or https', () => {
    expect(() =>
      assertLocalDestination(
        'file:///etc/passwd',
        LOCAL_API_PORTS,
        'local review application'
      )
    ).toThrow(NonLocalDestinationError)
  })

  it('refuse something that is not a URL', () => {
    expect(() =>
      assertLocalDestination('not a url', LOCAL_API_PORTS, 'local review application')
    ).toThrow(/not an absolute URL/)
  })
})

describe('the API client', () => {
  it('refuses a hosted API URL before any request is sent', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', HOSTED_API)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { readReviewQuestion } = await import('../localApi')
    await expect(readReviewQuestion('q-1')).rejects.toBeInstanceOf(
      NonLocalDestinationError
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a hosted API URL before the caller token is attached', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', HOSTED_API)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { setLocalToken, applyReviewAction } = await import('../localApi')
    setLocalToken('caller-token')
    await expect(
      applyReviewAction('q-1', {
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
    ).rejects.toBeInstanceOf(NonLocalDestinationError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says the destination is refused rather than unreachable', async () => {
    vi.stubEnv('VITE_LOCAL_REVIEW_API_BASE', HOSTED_API)
    const { localApiDestinationProblem, checkLocalBackend } = await import(
      '../localApi'
    )
    expect(localApiDestinationProblem()).toContain('refuses to send anything to')
    await expect(checkLocalBackend()).resolves.toBe(false)
  })
})

describe('the auth client', () => {
  it('refuses a hosted auth URL before an email and a password are submitted', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_LOCAL_SUPABASE_URL', HOSTED_AUTH)
    vi.stubEnv('VITE_LOCAL_SUPABASE_ANON_KEY', 'local-anon-key')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { signInLocal } = await import('../localAuth')
    // The guard module is imported from the SAME fresh registry, so the
    // error class is the one the client threw.
    const { NonLocalDestinationError: GuardError } = await import('../localGuard')
    await expect(
      signInLocal('reviewer@local.test', 'a-password')
    ).rejects.toBeInstanceOf(GuardError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses an auth URL on the wrong local port', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_LOCAL_SUPABASE_URL', 'http://127.0.0.1:8001')
    vi.stubEnv('VITE_LOCAL_SUPABASE_ANON_KEY', 'local-anon-key')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { signInLocal } = await import('../localAuth')
    const { NonLocalDestinationError: GuardError } = await import('../localGuard')
    await expect(
      signInLocal('reviewer@local.test', 'a-password')
    ).rejects.toBeInstanceOf(GuardError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the guarded fetch', () => {
  it('never follows a redirect, so a token cannot travel onward', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    const guarded = guardedFetch(LOCAL_API_PORTS, 'local review application')

    await guarded('http://127.0.0.1:8001/local-review/questions/q-1', {
      headers: { Authorization: 'Bearer caller-token' },
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(init.redirect).toBe('error')
  })

  it('refuses a non-local destination before the request is sent', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const guarded = guardedFetch(LOCAL_API_PORTS, 'local review application')

    await expect(
      guarded(HOSTED_API, { headers: { Authorization: 'Bearer caller-token' } })
    ).rejects.toBeInstanceOf(NonLocalDestinationError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
