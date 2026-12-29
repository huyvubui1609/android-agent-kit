import { defineConfig } from 'vitest/config';

// Covers the repository scripts and the evaluation harness. Each workspace package runs its own tests.
export default defineConfig({
  test: {
    include: ['scripts/**/*.test.ts', 'evals/*.test.ts'],
  },
});
