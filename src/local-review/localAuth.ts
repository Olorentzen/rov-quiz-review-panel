/**
 * The LOCAL session for the harness.
 *
 * It signs in against the DISPOSABLE local stack's own auth service - the
 * same Supabase-js the production panel uses, pointed at the local stack.
 * There is no hardcoded bearer token, no hardcoded signing secret and no
 * fallback to the production Supabase project: if the local auth service is
 * not configured, the sign-in fails with a clear message.
 *
 * AND IT NEVER REACHES A HOSTED SERVICE AT ALL: the configured auth URL is
 * checked against the LOCAL DESTINATION GUARD before the client is built,
 * and every request the client makes is checked again, so a hosted auth URL
 * is refused BEFORE an email and a password are submitted.
 *
 * The production authentication flow in `src/lib/supabase.ts` is untouched,
 * and the local session lives under its own storage key.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { setLocalToken } from './localApi';
import {
  assertLocalDestination,
  guardedFetch,
  LOCAL_AUTH_PORTS,
} from './localGuard';

/** The only fetch the harness uses for the local auth service. */
const authFetch = guardedFetch(LOCAL_AUTH_PORTS, 'local auth service');

let _client: SupabaseClient | null = null;

function localAuthConfig(): { url: string; anonKey: string } {
  const url = import.meta.env.VITE_LOCAL_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_LOCAL_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !anonKey) {
    throw new Error(
      'The local auth service is not configured. Set VITE_LOCAL_SUPABASE_URL ' +
        'and VITE_LOCAL_SUPABASE_ANON_KEY to the disposable local stack. The ' +
        'harness does not fall back to the production Supabase project.'
    );
  }
  // The destination is checked HERE, before the client exists and before any
  // credential is submitted.
  const checked = assertLocalDestination(
    url,
    LOCAL_AUTH_PORTS,
    'local auth service'
  );
  return { url: checked.toString().replace(/\/$/, ''), anonKey };
}

function getClient(): SupabaseClient {
  if (!_client) {
    const { url, anonKey } = localAuthConfig();
    _client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        // Every request the client makes is checked, and no redirect is
        // followed: the credentials cannot travel to another destination.
        fetch: authFetch,
      },
    });
  }
  return _client;
}

/**
 * Sign in against the local auth service and keep the session.
 *
 * The token that comes back is the CALLER's: it is forwarded to the local
 * application, which forwards it to the database. The database is what
 * decides whether that identity may act.
 */
export async function signInLocal(
  email: string,
  password: string
): Promise<{ userId: string; email: string | undefined }> {
  const client = getClient();
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (error) {
    throw new Error(error.message);
  }
  if (!data.session?.access_token) {
    throw new Error('The local auth service returned no session.');
  }
  setLocalToken(data.session.access_token);
  return {
    userId: data.user?.id ?? '',
    email: data.user?.email,
  };
}

/** Drop the local session. The production session is untouched. */
export function signOutLocal(): void {
  setLocalToken(null);
}
