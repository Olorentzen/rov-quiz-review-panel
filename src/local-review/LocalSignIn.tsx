/**
 * The LOCAL sign-in.
 *
 * It signs in against the DISPOSABLE local stack's auth service. The
 * session lives under the local key, and the production session is never
 * read and never written.
 */

import { useState } from 'react';
import { signInLocal } from './localAuth';

export interface LocalSignInProps {
  /** Called once the local session exists. */
  onSignedIn: () => void;
  /** The heading shown above the form. */
  title?: string;
}

export default function LocalSignIn({
  onSignedIn,
  title = 'Local review harness - sign in',
}: LocalSignInProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInLocal(email.trim(), password);
      onSignedIn();
    } catch (err) {
      setError(
        `The local sign-in failed: ${String((err as Error).message ?? err)}`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="editor" data-testid="local-signin">
      <div className="editor-header">
        <div className="editor-title">{title}</div>
      </div>
      <div style={{ padding: '12px' }}>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
          This harness signs in against the DISPOSABLE local stack. It does not
          use the production Supabase project, and it does not touch the
          production review data.
        </p>
        <input
          className="form-input"
          data-testid="local-signin-email"
          placeholder="local reviewer email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ display: 'block', marginBottom: '6px' }}
        />
        <input
          className="form-input"
          data-testid="local-signin-password"
          type="password"
          placeholder="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ display: 'block', marginBottom: '6px' }}
        />
        <button
          className="btn btn-approved"
          data-testid="local-signin-submit"
          onClick={onSignIn}
          disabled={busy}
        >
          Sign in to the local stack
        </button>
        {error && (
          <div
            style={{ color: 'var(--error)', fontSize: '12px', marginTop: '8px' }}
            data-testid="local-signin-error"
          >
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
