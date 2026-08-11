import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['scripts/migrations/**/*.test.ts'],
    restoreMocks: true,
  },
})
