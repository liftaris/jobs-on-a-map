import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    exclude: [
      '.agent/**',
      '.agents/**',
      '.claude/**',
      '.codex/**',
      '.continue/**',
      '.cursor/**',
      '.gemini/**',
      '.ignore/**',
      '.opencode/**',
      '.pi/**',
      '.roo/**',
      '.windsurf/**',
      'data/skills/**',
      'tools/oxlint/anti-slop/**',
      'e2e/**',
      'e2e-live/**',
      'worker/**',
      'scripts/migrations/**',
      '.worktrees/**',
      'node_modules/**',
      'dist/**',
    ],
    css: true,
    restoreMocks: true,
  },
})
