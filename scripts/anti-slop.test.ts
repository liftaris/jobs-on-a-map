// @vitest-environment node

import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '..')
const INSTALLER = path.join(ROOT, '.agents/skills/install-anti-slop/scripts/install.mjs')
const BUNDLED_PLUGIN = path.join(ROOT, '.agents/skills/install-anti-slop/assets/anti-slop')
const VENDORED_PLUGIN = path.join(ROOT, 'tools/oxlint/anti-slop/index.ts')
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint')
const RULE_NAMES = [
  'no-chained-type-assertions',
  'no-conditional-empty-object-spread',
  'no-known-value-widening',
  'no-module-mocking',
  'no-object-parameters',
  'no-reflect-apply',
  'no-reflect-get',
  'no-runtime-typeof',
  'no-shape-in-symbol-names',
  'no-unknown-parameters',
  'no-unknown-returns',
  'no-unknown-type-aliases',
  'no-unsafe-dictionary-type',
  'no-widen-then-assert',
  'require-safety-comment-for-type-assertion',
] as const

const tempDirectories: string[] = []

function temporaryDirectory() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'joam-anti-slop-'))
  tempDirectories.push(directory)
  return directory
}

function run(command: string, arguments_: string[], cwd: string) {
  return spawnSync(command, arguments_, { cwd, encoding: 'utf8' })
}

function relativeFiles(root: string, directory = root): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    return entry.isDirectory()
      ? relativeFiles(root, absolute)
      : [path.relative(root, absolute)]
  }).toSorted()
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('anti-slop integration', () => {
  it('installs an exact licensed tree and rejects destinations outside the repository', () => {
    const root = temporaryDirectory()
    const repository = path.join(root, 'repository')
    const outside = path.join(root, 'outside')
    mkdirSync(repository)
    mkdirSync(outside)

    expect(run(process.execPath, [INSTALLER, 'plugin'], repository).status).toBe(0)
    const installed = path.join(repository, 'plugin')
    expect(relativeFiles(installed)).toEqual(relativeFiles(BUNDLED_PLUGIN))
    expect(readFileSync(path.join(installed, 'LICENSE'), 'utf8')).toContain('MIT License')

    writeFileSync(path.join(installed, 'obsolete-rule'), 'stale')
    expect(run(process.execPath, [INSTALLER, 'plugin', '--force'], repository).status).toBe(0)
    expect(relativeFiles(installed)).toEqual(relativeFiles(BUNDLED_PLUGIN))

    const fileTarget = path.join(repository, 'file-target')
    writeFileSync(fileTarget, 'replace me')
    expect(run(process.execPath, [INSTALLER, 'file-target', '--force'], repository).status).toBe(0)
    expect(relativeFiles(fileTarget)).toEqual(relativeFiles(BUNDLED_PLUGIN))

    expect(run(process.execPath, [INSTALLER, '../outside/plugin'], repository).status).not.toBe(0)
    expect(run(process.execPath, [INSTALLER, path.join(outside, 'plugin')], repository).status).not.toBe(0)

    symlinkSync(outside, path.join(repository, 'linked-parent'))
    expect(run(process.execPath, [INSTALLER, 'linked-parent/plugin'], repository).status).not.toBe(0)
  })

  it('loads every enabled rule and distinguishes rejected from accepted source', () => {
    const root = temporaryDirectory()
    const configPath = path.join(root, 'oxlint.json')
    const rejectedPath = path.join(root, 'rejected.ts')
    const acceptedPath = path.join(root, 'accepted.ts')
    const rules = Object.fromEntries(
      RULE_NAMES.map((ruleName) => [`anti-slop/${ruleName}`, 'error']),
    )
    writeFileSync(configPath, JSON.stringify({
      jsPlugins: [{ name: 'anti-slop', specifier: VENDORED_PLUGIN }],
      rules,
    }))
    writeFileSync(rejectedPath, `
      import { vi } from 'vitest'
      type User = { id: string }
      type ExternalValue = unknown
      type Metadata = Record<string, unknown>
      function objectInput(value: object): unknown { return value }
      function unknownInput(value: unknown): unknown { return value }
      const options = { ...(true ? { timeout: 1 } : {}) }
      const loaded: User = { id: 'x' }
      const stored: unknown = loaded
      const restored = stored as User
      const chained = stored as object as User
      const reflected = Reflect.get(restored, 'id')
      Reflect.apply(console.log, console, [reflected])
      const RuntimeShape = { options, chained } satisfies Metadata
      if (typeof reflected === 'string') console.log(RuntimeShape)
      vi.mock('./dependency')
      console.log(objectInput, unknownInput, ExternalValue)
    `)
    writeFileSync(acceptedPath, `
      type User = { id: string }
      type Options = { timeout?: number }
      const user = { id: 'x' } satisfies User
      const options: Options = {}
      options.timeout = 1
      function normalizeCause(cause: unknown): Error {
        return cause instanceof Error ? cause : new Error('unexpected')
      }
      console.log(user, options, normalizeCause)
    `)

    const rejected = run(OXLINT, ['--config', configPath, '--format', 'json', rejectedPath], ROOT)
    expect(rejected.status).toBe(1)
    const diagnostics = new Set(
      [...`${rejected.stdout}\n${rejected.stderr}`.matchAll(/anti-slop\(([^)]+)\)/g)]
        .map((match) => match[1]),
    )
    expect(diagnostics).toEqual(new Set(RULE_NAMES))

    const accepted = run(OXLINT, ['--config', configPath, '--format', 'json', acceptedPath], ROOT)
    expect(accepted.status, `${accepted.stdout}\n${accepted.stderr}`).toBe(0)
    expect(`${accepted.stdout}\n${accepted.stderr}`).not.toContain('anti-slop(')
  })
})
