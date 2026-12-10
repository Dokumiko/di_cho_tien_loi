import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false,
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 20_000
  }
});
