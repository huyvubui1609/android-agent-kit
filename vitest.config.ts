import { defineConfig } from 'vitest/config';

// Covers the repository scripts only. Each workspace package runs its own tests.
export default defineConfig({
  test: {
    include: ['scripts/**/*.test.ts'],
  },
});
