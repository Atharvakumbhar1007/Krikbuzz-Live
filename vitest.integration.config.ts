import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    exclude: ['node_modules/**', 'dist/**', 'dist-server/**'],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
