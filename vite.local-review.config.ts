import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

/**
 * The Vite config for the ISOLATED local harness.
 *
 * It is a SEPARATE config on purpose: the production config (`vite.config.ts`)
 * is untouched, so the production bundle and the production navigation cannot
 * change because of the harness. The harness builds into its own directory.
 */
const localReviewHtml = fileURLToPath(new URL('./local-review.html', import.meta.url))
const localReviewContractHtml = fileURLToPath(
  new URL('./local-review-contract.html', import.meta.url)
)
const localReviewApiHtml = fileURLToPath(
  new URL('./local-review-api.html', import.meta.url)
)

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist-local-review',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        'local-review': localReviewHtml,
        'local-review-contract': localReviewContractHtml,
        'local-review-api': localReviewApiHtml,
      },
    },
  },
})
