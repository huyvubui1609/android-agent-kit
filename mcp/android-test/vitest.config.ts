import { defineConfig } from 'vitest/config';

// Unit tests. They need no JDK and never start Gradle.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/integration/**'],
  },
});
