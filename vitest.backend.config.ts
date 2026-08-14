import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'worker/research/census-geocoder.test.ts',
      'worker/feed/publication-debt.test.ts',
    ],
    restoreMocks: true,
  },
})
