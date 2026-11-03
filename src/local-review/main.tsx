import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import LocalReviewScreen from './LocalReviewScreen'
import '../styles/index.css'

/**
 * The ISOLATED local entry point.
 *
 * It is a separate page with its own Vite config, so the production bundle
 * and the production navigation are untouched: nothing here is reachable
 * from `index.html`.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocalReviewScreen />
  </StrictMode>,
)
