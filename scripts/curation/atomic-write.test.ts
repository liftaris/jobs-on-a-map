import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { atomicWriteJson } from './atomic-write'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  )
})

describe('atomicWriteJson', () => {
  it('uses unique temporary files for same-process concurrent writes', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'joam-atomic-write-'))
    temporaryDirectories.push(directory)
    const outputPath = path.join(directory, 'output.json')
    const values = [{ writer: 'first' }, { writer: 'second' }]

    await expect(Promise.all(values.map((value) => atomicWriteJson(outputPath, value)))).resolves.toEqual([
      undefined,
      undefined,
    ])

    expect(values).toContainEqual(JSON.parse(await readFile(outputPath, 'utf8')))
    expect(await readdir(directory)).toEqual(['output.json'])
  })
})
