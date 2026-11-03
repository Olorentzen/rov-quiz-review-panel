/**
 * The ISOLATED local entry point for the PRODUCTION transport.
 *
 * It mounts the PANEL'S OWN ReviewPage with the production transport, pointed
 * at the disposable local stack. The transport is the one that will talk to
 * production; only its BASE URL and its TOKEN are local.
 *
 * Nothing in the normal application entry point can select this transport:
 * there is no flag and no environment-based selection, and the production
 * entry point does not construct one at all.
 */

import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ReviewPage from '../pages/ReviewPage';
import { createReviewTransport } from '../review/productionTransport';
import LocalSignIn from './LocalSignIn';
import { localContractTransport } from './localContractTransport';
import { getLocalToken } from './localApi';
import '../styles/index.css';

function LocalApiReviewApp() {
  const [signedIn, setSignedIn] = useState<boolean>(() => !!getLocalToken());

  const transport = useMemo(() => {
    const base = import.meta.env.VITE_LOCAL_REVIEW_API_BASE as string | undefined;
    if (!base) return null;
    const production = createReviewTransport({
      // The production base ends in "/api"; the local one does not.
      baseUrl: `${base.replace(/\/$/, '')}/api`,
      // The session is read at request time: this component is built before
      // the reviewer signs in.
      token: () => getLocalToken() ?? '',
    });
    return {
      // The SNAPSHOT and the ACTION are the production-shaped ones.
      readSnapshot: production.readSnapshot,
      applyAction: production.applyAction,
      // The browse and supporting lists stay SYNTHETIC: there is no local
      // list endpoint, and there is not going to be one.
      listQuestions: localContractTransport.listQuestions,
      listManuals: localContractTransport.listManuals,
      listCategories: localContractTransport.listCategories,
      listGroups: localContractTransport.listGroups,
      capabilities: localContractTransport.capabilities,
    };
  }, []);

  if (!signedIn) {
    return (
      <LocalSignIn
        title="Local review harness (production transport) - sign in"
        onSignedIn={() => setSignedIn(true)}
      />
    );
  }
  if (!transport) {
    return (
      <div className="editor" data-testid="local-signin">
        <div className="editor-header">
          <div className="editor-title">The local API is not configured</div>
        </div>
        <div style={{ padding: '12px', fontSize: '12px' }}>
          VITE_LOCAL_REVIEW_API_BASE is not set, so there is nothing to talk
          to. Nothing is sent anywhere.
        </div>
      </div>
    );
  }
  return (
    <div className="app" data-testid="local-contract-app">
      <ReviewPage transport={transport} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocalApiReviewApp />
  </StrictMode>
);
