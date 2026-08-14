import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import generatedRegistry from '../data/registry/employers.json' with { type: 'json' }
import { buildRegistryBootstrapSql } from './bootstrap-registry-sql'

const directory = await mkdtemp(path.join(os.tmpdir(), 'joam-registry-bootstrap-'))
const sqlPath = path.join(directory, 'registry.sql')
try {
  await writeFile(sqlPath, buildRegistryBootstrapSql(generatedRegistry))
  const child = spawn(
    'bunx',
    ['wrangler', 'd1', 'execute', 'DB', '--local', '--config', 'wrangler.jsonc', '--file', sqlPath],
    { stdio: 'inherit' },
  )
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
  if (exitCode !== 0) throw new Error(`Registry bootstrap exited with ${exitCode}`)
  console.info(
    JSON.stringify({
      registryVersion: generatedRegistry.registryVersion,
      employerCount: generatedRegistry.employers.length,
    }),
  )
} finally {
  await rm(directory, { recursive: true, force: true })
}
