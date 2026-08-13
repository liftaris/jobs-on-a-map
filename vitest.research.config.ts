import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'research-worker/src/**/*.test.ts',
      'scripts/research/**/*.test.ts',
    ],
    restoreMocks: true,
  },
})
