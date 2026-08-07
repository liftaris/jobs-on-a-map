import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export type CandidateStatus = 'nominated' | 'approved' | 'pending' | 'rejected'
export type CandidateReason =
  | 'board-unverified'
  | 'no-current-eligible-role'
  | 'exact-address-missing'
  | 'office-source-missing'
  | 'logo-source-missing'
  | 'coordinates-unreviewed'

export type CandidateRecord = {
  id: string
  name: string
  aliases: string[]
  status: CandidateStatus
  provider: 'greenhouse' | 'ashby' | 'lever' | null
  boardId: string | null
  representativeJob: {
    providerJobId: string
    title: string
    location: string
    url: string
  } | null
  officeAddress: string | null
  addressEvidenceNeedle: string | null
  evidenceUrls: string[]
  reasons: CandidateReason[]
}

export type CandidateFile = {
  schemaVersion: 1
  reviewedOn: string
  candidates: CandidateRecord[]
}

export type CurationManifest = {
  schemaVersion: 1
  runDate: string
  registryVersion: string
  candidatesSha256: string
  limitations: string[]
}

const CANDIDATE_REASONS = new Set<CandidateReason>([
  'board-unverified',
  'no-current-eligible-role',
  'exact-address-missing',
  'office-source-missing',
  'logo-source-missing',
  'coordinates-unreviewed',
])

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() !== value || value.length === 0) {
    throw new Error(`${label} must be a non-empty trimmed string`)
  }
  return value
}

function nullableString(value: unknown, label: string): string | null {
  return value === null ? null : string(value, label)
}

function date(value: unknown, label: string): string {
  const normalized = string(value, label)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) throw new Error(`${label} must be YYYY-MM-DD`)
  return normalized
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`)
  return value.map((item, index) => string(item, `${label}[${index}]`))
}

function httpsUrl(value: unknown, label: string): string {
  const normalized = string(value, label)
  const url = new URL(normalized)
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error(`${label} must be an HTTPS URL without credentials`)
  }
  return url.href
}

function parseCandidate(value: unknown, index: number): CandidateRecord {
  const item = record(value, `candidates[${index}]`)
  const status = string(item.status, `candidates[${index}].status`)
  if (!['nominated', 'approved', 'pending', 'rejected'].includes(status)) {
    throw new Error(`candidates[${index}].status is unsupported`)
  }
  const provider = nullableString(item.provider, `candidates[${index}].provider`)
  if (provider !== null && !['greenhouse', 'ashby', 'lever'].includes(provider)) {
    throw new Error(`candidates[${index}].provider is unsupported`)
  }
  let representativeJob: CandidateRecord['representativeJob'] = null
  if (item.representativeJob !== null) {
    const job = record(item.representativeJob, `candidates[${index}].representativeJob`)
    representativeJob = {
      providerJobId: string(job.providerJobId, `candidates[${index}].representativeJob.providerJobId`),
      title: string(job.title, `candidates[${index}].representativeJob.title`),
      location: string(job.location, `candidates[${index}].representativeJob.location`),
      url: httpsUrl(job.url, `candidates[${index}].representativeJob.url`),
    }
  }
  const reasons = stringArray(item.reasons, `candidates[${index}].reasons`)
  for (const reason of reasons) {
    if (!CANDIDATE_REASONS.has(reason as CandidateReason)) {
      throw new Error(`candidates[${index}].reasons contains unsupported reason: ${reason}`)
    }
  }
  return {
    id: string(item.id, `candidates[${index}].id`),
    name: string(item.name, `candidates[${index}].name`),
    aliases:
      item.aliases === undefined ? [] : stringArray(item.aliases, `candidates[${index}].aliases`),
    status: status as CandidateStatus,
    provider: provider as CandidateRecord['provider'],
    boardId: nullableString(item.boardId, `candidates[${index}].boardId`),
    representativeJob,
    officeAddress: nullableString(item.officeAddress, `candidates[${index}].officeAddress`),
    addressEvidenceNeedle: nullableString(
      item.addressEvidenceNeedle,
      `candidates[${index}].addressEvidenceNeedle`,
    ),
    evidenceUrls: stringArray(item.evidenceUrls, `candidates[${index}].evidenceUrls`).map(
      (url, urlIndex) => httpsUrl(url, `candidates[${index}].evidenceUrls[${urlIndex}]`),
    ),
    reasons: reasons as CandidateReason[],
  }
}

export async function loadCandidateFile(path: string): Promise<CandidateFile> {
  const value: unknown = JSON.parse(await readFile(path, 'utf8'))
  const root = record(value, 'candidate file')
  if (root.schemaVersion !== 1) throw new Error('candidate file schemaVersion must be 1')
  if (!Array.isArray(root.candidates)) throw new Error('candidate file candidates must be an array')
  const candidates = root.candidates.map(parseCandidate)
  const ids = new Set<string>()
  for (const candidate of candidates) {
    if (ids.has(candidate.id)) throw new Error(`Duplicate candidate id: ${candidate.id}`)
    ids.add(candidate.id)
    if (
      candidate.status === 'approved' &&
      (candidate.representativeJob === null ||
        candidate.provider === null ||
        candidate.boardId === null ||
        candidate.officeAddress === null ||
        candidate.addressEvidenceNeedle === null ||
        candidate.evidenceUrls.length === 0 ||
        candidate.reasons.length > 0)
    ) {
      throw new Error(`Approved candidate ${candidate.id} is missing approval evidence`)
    }
    if (candidate.status !== 'approved' && candidate.reasons.length === 0) {
      throw new Error(`Unapproved candidate ${candidate.id} must record gate reasons`)
    }
  }
  return { schemaVersion: 1, reviewedOn: date(root.reviewedOn, 'reviewedOn'), candidates }
}

export async function loadManifest(path: string): Promise<CurationManifest> {
  const value: unknown = JSON.parse(await readFile(path, 'utf8'))
  const root = record(value, 'manifest')
  if (root.schemaVersion !== 1) throw new Error('manifest schemaVersion must be 1')
  const digest = string(root.candidatesSha256, 'candidatesSha256')
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('candidatesSha256 must be SHA-256 hex')
  return {
    schemaVersion: 1,
    runDate: date(root.runDate, 'runDate'),
    registryVersion: string(root.registryVersion, 'registryVersion'),
    candidatesSha256: digest,
    limitations: stringArray(root.limitations, 'limitations'),
  }
}

export async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}
