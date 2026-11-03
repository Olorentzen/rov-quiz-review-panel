/**
 * The ISOLATED local entry point.
 *
 * It mounts the PANEL'S OWN ReviewPage - not a copy of it - with the local
 * contract transport. The transport is selected HERE, explicitly: nothing in
 * the production entry point can select it, and there is no flag and no
 * environment variable that could.
 *
 * The page therefore behaves exactly as the production page does, except
 * that its data comes from the disposable local stack and its actions carry
 * the caller's versions.
 */

import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ReviewPage from '../pages/ReviewPage';
import LocalSignIn from './LocalSignIn';
import { localContractTransport } from './localContractTransport';
import { getLocalToken } from './localApi';
import '../styles/index.css';

function LocalReviewApp() {
  const [signedIn, setSignedIn] = useState<boolean>(() => !!getLocalToken());
  if (!signedIn) {
    return (
      <LocalSignIn
        title="Local review harness - sign in"
        onSignedIn={() => setSignedIn(true)}
      />
    );
  }
  return (
    <div className="app" data-testid="local-contract-app">
      <ReviewPage transport={localContractTransport} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocalReviewApp />
  </StrictMode>
);
