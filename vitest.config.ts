import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/balance/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
});
