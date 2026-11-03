/**
 * The ISOLATED local entry point for the CONTRACT screen.
 *
 * This is the harness's own view of the contract: one question, one action
 * at a time, with the versions, the diagnostics and the retry state in
 * sight. The panel's own ReviewPage is exercised on the other local page.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import LocalReviewScreen from './LocalReviewScreen';
import '../styles/index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocalReviewScreen />
  </StrictMode>
);
