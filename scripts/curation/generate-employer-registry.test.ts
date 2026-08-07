import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

import generated from '../../data/registry/employers.json' with { type: 'json' }
import manifest from '../../data/registry/manifest.json' with { type: 'json' }
import { assertApprovedEmployerRegistry } from '../../src/data/registry/validation'

describe('generated employer registry artifact', () => {
  it('is deterministic, ordered, uncapped by the old registry, and evidence-valid', async () => {
    const employers = assertApprovedEmployerRegistry(generated.employers)
    expect(employers.length).toBeGreaterThan(20)
    expect(employers.map(({ id }) => id)).toEqual(employers.map(({ id }) => id).toSorted())
    expect(new Set(employers.map(({ id }) => id)).size).toBe(employers.length)
    expect(employers.some(({ anchor }) => anchor.kind === 'exact')).toBe(true)
    expect(employers.some(({ anchor }) => anchor.kind === 'borough-centroid')).toBe(true)
    expect(employers.some(({ logo }) => logo === undefined)).toBe(true)

    const bytes = await readFile('data/registry/employers.json')
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.outputSha256)
    expect(generated.employerCount).toBe(employers.length)
    expect(manifest.employerCount).toBe(employers.length)
  })
})
