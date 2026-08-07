import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { loadCandidateFile, loadManifest } from './contracts'

const temporaryDirectories: string[] = []

async function temporaryJson(value: unknown): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'joam-curation-contract-'))
  temporaryDirectories.push(directory)
  const target = path.join(directory, 'value.json')
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`)
  return target
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })))
})

describe('curation contracts', () => {
  it('rejects undeclared raw candidate fields and noncanonical evidence URLs', async () => {
    const source = JSON.parse(await readFile('data/curation/candidates.json', 'utf8'))
    source.candidates[0].description = 'raw description'
    await expect(loadCandidateFile(await temporaryJson(source))).rejects.toThrow(/undeclared key/i)

    Reflect.deleteProperty(source.candidates[0], 'description')
    source.candidates[0].evidenceUrls = ['https://point72.com']
    await expect(loadCandidateFile(await temporaryJson(source))).rejects.toThrow(/HTTPS URL/i)
  })

  it('rejects manifest rule-version drift', async () => {
    const source = JSON.parse(await readFile('data/curation/manifest.json', 'utf8'))
    source.parserVersions.roleRules = 'stale-rule-version'
    await expect(loadManifest(await temporaryJson(source))).rejects.toThrow(/roleRules/i)
  })
})
