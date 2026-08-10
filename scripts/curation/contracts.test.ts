import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { loadCandidateFile, loadManifest, sha256File } from './contracts'

const temporaryDirectories: string[] = []

const approvedCandidate = {
  id: 'example',
  name: 'Example',
  aliases: [],
  status: 'approved',
  provider: 'greenhouse',
  boardId: 'example',
  representativeJob: {
    providerJobId: '123',
    title: 'Software Engineer',
    location: 'New York, NY',
    url: 'https://job-boards.greenhouse.io/example/jobs/123',
    roleFamily: 'engineering',
    ruleId: 'include.engineering',
    ruleVersion: '2026-08-07.1',
  },
  reasons: [],
}

function candidateFile(candidate: Record<string, unknown>): unknown {
  return {
    schemaVersion: 2,
    reviewedOn: '2026-08-09',
    candidates: [candidate],
  }
}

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
  it('accepts an approved board/role candidate without obsolete address or logo fields', async () => {
    await expect(
      loadCandidateFile(await temporaryJson(candidateFile(approvedCandidate))),
    ).resolves.toMatchObject({ candidates: [approvedCandidate] })
  })

  it('rejects the retired candidate schema version', async () => {
    const source = candidateFile(approvedCandidate) as Record<string, unknown>
    source.schemaVersion = 1
    await expect(loadCandidateFile(await temporaryJson(source))).rejects.toThrow(
      /schemaVersion must be 2/i,
    )
  })

  it.each([
    ['provider', null],
    ['boardId', null],
    ['representativeJob', null],
  ])('rejects an approved candidate missing %s', async (field, value) => {
    const candidate = { ...approvedCandidate, [field]: value }
    await expect(loadCandidateFile(await temporaryJson(candidateFile(candidate)))).rejects.toThrow(
      /missing approval evidence/i,
    )
  })

  it('requires a board or role reason for every non-approved candidate', async () => {
    const candidate = { ...approvedCandidate, status: 'pending' }
    await expect(loadCandidateFile(await temporaryJson(candidateFile(candidate)))).rejects.toThrow(
      /must record gate reasons/i,
    )
  })

  it.each(['officeAddress', 'addressEvidenceNeedle', 'evidenceUrls'])(
    'rejects the obsolete candidate field %s',
    async (field) => {
      const candidate = { ...approvedCandidate, [field]: field === 'evidenceUrls' ? [] : null }
      await expect(loadCandidateFile(await temporaryJson(candidateFile(candidate)))).rejects.toThrow(
        /undeclared key/i,
      )
    },
  )

  it.each([
    'exact-address-missing',
    'office-source-missing',
    'logo-source-missing',
    'coordinates-unreviewed',
  ])('rejects the obsolete candidate reason %s', async (reason) => {
    const candidate = { ...approvedCandidate, status: 'pending', reasons: [reason] }
    await expect(loadCandidateFile(await temporaryJson(candidateFile(candidate)))).rejects.toThrow(
      /unsupported reason/i,
    )
  })

  it('rejects undeclared raw candidate fields', async () => {
    const candidate = { ...approvedCandidate, description: 'raw description' }
    await expect(loadCandidateFile(await temporaryJson(candidateFile(candidate)))).rejects.toThrow(
      /undeclared key/i,
    )
  })

  it('accepts only the simplified manifest approval policy', async () => {
    const manifest = await loadManifest('data/curation/manifest.json')
    expect(manifest.approvalPolicy).toEqual({
      requiresSupportedAnonymousBoard: true,
      requiresCurrentEligibleNycRole: true,
      requiresResolvedEmployerIdentity: true,
      anchorSource: 'data/curation/employer-seeds.json',
      logoPolicy: 'optional',
    })
  })

  it.each([
    ['disabled board gate', (policy: Record<string, unknown>) => (policy.requiresSupportedAnonymousBoard = false)],
    ['wrong anchor source', (policy: Record<string, unknown>) => (policy.anchorSource = 'data/registry/employers.json')],
    ['required logo', (policy: Record<string, unknown>) => (policy.logoPolicy = 'required')],
    ['undeclared legacy gate', (policy: Record<string, unknown>) => (policy.requiresEmployerOwnedExactAddress = true)],
  ])('rejects manifest approval-policy drift: %s', async (_label, mutate) => {
    const source = JSON.parse(await readFile('data/curation/manifest.json', 'utf8'))
    mutate(source.approvalPolicy)
    await expect(loadManifest(await temporaryJson(source))).rejects.toThrow(/approvalPolicy/i)
  })

  it('rejects obsolete office nomination policy data', async () => {
    const source = JSON.parse(await readFile('data/curation/manifest.json', 'utf8'))
    source.officeNominationSources = []
    await expect(loadManifest(await temporaryJson(source))).rejects.toThrow(/undeclared key/i)
  })

  it('rejects manifest rule-version drift', async () => {
    const source = JSON.parse(await readFile('data/curation/manifest.json', 'utf8'))
    source.parserVersions.roleRules = 'stale-rule-version'
    await expect(loadManifest(await temporaryJson(source))).rejects.toThrow(/roleRules/i)
  })

  it('validates the checked-in candidate artifact before pinning its SHA-256', async () => {
    const candidates = await loadCandidateFile('data/curation/candidates.json')
    const manifest = await loadManifest('data/curation/manifest.json')
    expect(candidates.schemaVersion).toBe(2)
    await expect(sha256File('data/curation/candidates.json')).resolves.toBe(
      manifest.candidatesSha256,
    )
  })
})
