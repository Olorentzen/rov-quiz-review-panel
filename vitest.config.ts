import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

/**
 * The unit and component test configuration.
 *
 * It is a SEPARATE config: the production Vite config is untouched, so the
 * production bundle cannot change because of a test.
 */
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['./src/local-review/__tests__/setup.ts'],
  },
})
