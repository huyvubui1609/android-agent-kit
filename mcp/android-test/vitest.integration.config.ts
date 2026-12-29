import { defineConfig } from 'vitest/config';

// Integration tests. They start the built server and run real Gradle builds of
// the fixture projects, so they need a JDK, network access on the first run,
// and several minutes.
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    fileParallelism: false,
  },
});
