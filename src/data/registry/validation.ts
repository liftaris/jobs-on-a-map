import { isHttpsUrl, isNonEmptyString, isRecord } from '../job-boards/validation'
import type { NycBorough, RoleFamily } from '../types'
import type { ApprovedEmployer } from './types'

const BOROUGHS = new Set<NycBorough>([
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten-island',
])

const ROLE_FAMILIES = new Set<RoleFamily>([
  'engineering',
  'data-ai',
  'infrastructure-sre-devops',
  'security',
  'it-qa',
  'product',
  'product-ux-design',
  'solutions-architecture-engineering',
  'technical-support',
])

function fail(path: string, message: string): never {
  throw new Error(`${path} ${message}`)
}

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'must be an object')
  return value
}

function expectOnlyKeys(
  record: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
): void {
  const undeclaredKey = Object.keys(record).find((key) => !allowedKeys.includes(key))
  if (undeclaredKey !== undefined) fail(path, `has undeclared key "${undeclaredKey}"`)
}

function expectString(value: unknown, path: string): string {
  if (!isNonEmptyString(value) || value.trim() !== value) fail(path, 'must be a non-empty string')
  return value
}

function expectDateOnly(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }

  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  return value
}

function expectHttpsUrl(value: unknown, path: string): string {
  if (!isHttpsUrl(value)) fail(path, 'must be a canonical HTTPS URL without credentials')
  return value
}

function hostnameMatchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`)
}

function expectEmployerOwnedUrl(value: unknown, path: string, domains: readonly string[]): string {
  const normalized = expectHttpsUrl(value, path)
  if (!domains.some((domain) => hostnameMatchesDomain(new URL(normalized).hostname.toLowerCase(), domain))) {
    fail(path, 'must use the approved employer domain')
  }
  return normalized
}

function expectDomain(value: unknown, path: string): string {
  const domain = expectString(value, path)
  if (domain !== domain.toLowerCase() || domain.includes('/') || !domain.includes('.')) {
    fail(path, 'must be a normalized hostname')
  }

  try {
    const url = new URL(`https://${domain}/`)
    if (url.hostname !== domain || url.port !== '') fail(path, 'must be a normalized hostname')
  } catch {
    fail(path, 'must be a normalized hostname')
  }
  return domain
}

function expectLogoPath(value: unknown, path: string): string {
  const logoPath = expectString(value, path)
  if (!/^\/logos\/[a-z0-9][a-z0-9._/-]*$/i.test(logoPath) || logoPath.includes('..')) {
    fail(path, 'must be a local path under /logos/')
  }
  return logoPath
}

function expectCoordinate(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(path, `must be a finite number from ${minimum} to ${maximum}`)
  }
  return value
}

function expectSequence(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || typeof value !== 'number' || value < 1) {
    fail(path, 'must be a positive safe integer')
  }
  return value
}

function expectBorough(value: unknown, path: string): NycBorough {
  if (typeof value !== 'string' || !BOROUGHS.has(value as NycBorough)) {
    fail(path, 'must be a supported NYC borough')
  }
  return value as NycBorough
}

function expectRoleFamily(value: unknown, path: string): RoleFamily {
  if (typeof value !== 'string' || !ROLE_FAMILIES.has(value as RoleFamily)) {
    fail(path, 'must be a supported role family')
  }
  return value as RoleFamily
}

function validateLogo(value: unknown, path: string): void {
  const logo = expectRecord(value, path)
  expectOnlyKeys(
    logo,
    ['path', 'sourceUrl', 'sha256', 'mediaType', 'width', 'height', 'verifiedAt'],
    path,
  )
  expectLogoPath(logo.path, `${path}.path`)
  expectHttpsUrl(logo.sourceUrl, `${path}.sourceUrl`)
  if (typeof logo.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(logo.sha256)) {
    fail(`${path}.sha256`, 'must be SHA-256 hex')
  }
  if (logo.mediaType !== 'image/png' && logo.mediaType !== 'image/x-icon') {
    fail(`${path}.mediaType`, 'must be a supported image media type')
  }
  expectSequence(logo.width, `${path}.width`)
  expectSequence(logo.height, `${path}.height`)
  expectDateOnly(logo.verifiedAt, `${path}.verifiedAt`)
}

function validateAnchor(value: unknown, path: string, domains: readonly string[]): void {
  const anchor = expectRecord(value, path)
  expectOnlyKeys(
    anchor,
    ['kind', 'confidence', 'label', 'address', 'borough', 'latitude', 'longitude', 'evidence', 'reviewedAt'],
    path,
  )
  expectString(anchor.label, `${path}.label`)
  expectCoordinate(anchor.latitude, `${path}.latitude`, 40.49, 40.93)
  expectCoordinate(anchor.longitude, `${path}.longitude`, -74.27, -73.68)
  expectDateOnly(anchor.reviewedAt, `${path}.reviewedAt`)

  const exactConfidences = new Set(['verified', 'corroborated', 'likely'])
  if (anchor.kind === 'exact') {
    if (!exactConfidences.has(String(anchor.confidence))) {
      fail(`${path}.confidence`, 'must be verified, corroborated, or likely for an exact anchor')
    }
    expectString(anchor.address, `${path}.address`)
    expectBorough(anchor.borough, `${path}.borough`)
  } else if (anchor.kind === 'borough-centroid') {
    if (anchor.confidence !== 'borough') fail(`${path}.confidence`, 'must be borough')
    if (anchor.address !== null) fail(`${path}.address`, 'must be null for a centroid')
    expectBorough(anchor.borough, `${path}.borough`)
  } else if (anchor.kind === 'city-centroid') {
    if (anchor.confidence !== 'city') fail(`${path}.confidence`, 'must be city')
    if (anchor.address !== null) fail(`${path}.address`, 'must be null for a centroid')
    if (anchor.borough !== null) fail(`${path}.borough`, 'must be null for a city centroid')
  } else {
    fail(`${path}.kind`, 'must be exact, borough-centroid, or city-centroid')
  }

  if (!Array.isArray(anchor.evidence) || anchor.evidence.length === 0) {
    fail(`${path}.evidence`, 'must contain at least one reviewed source')
  }
  if (anchor.confidence === 'corroborated' && anchor.evidence.length < 2) {
    fail(`${path}.evidence`, 'must contain at least two sources for corroborated confidence')
  }
  const evidenceKinds = new Set([
    'office',
    'office-address',
    'headquarters',
    'careers',
    'corporate',
    'regulatory',
    'directory',
    'filing',
    'posting-location',
  ])
  for (const [index, evidenceValue] of anchor.evidence.entries()) {
    const evidencePath = `${path}.evidence[${index}]`
    const evidence = expectRecord(evidenceValue, evidencePath)
    expectOnlyKeys(evidence, ['url', 'kind', 'verifiedAt'], evidencePath)
    if (anchor.confidence === 'verified') {
      expectEmployerOwnedUrl(evidence.url, `${evidencePath}.url`, domains)
    } else {
      expectHttpsUrl(evidence.url, `${evidencePath}.url`)
    }
    if (typeof evidence.kind !== 'string' || !evidenceKinds.has(evidence.kind)) {
      fail(`${evidencePath}.kind`, 'must be a supported anchor evidence kind')
    }
    expectDateOnly(evidence.verifiedAt, `${evidencePath}.verifiedAt`)
  }
}

function validateBoard(value: unknown, path: string, domains: readonly string[]): void {
  const board = expectRecord(value, path)
  let providerHosts: readonly string[]
  let providerIdentifier: string
  switch (board.provider) {
    case 'greenhouse':
      expectOnlyKeys(board, ['provider', 'boardToken', 'sourceUrl', 'verifiedAt'], path)
      providerIdentifier = expectString(board.boardToken, `${path}.boardToken`)
      providerHosts = [
        'boards-api.greenhouse.io',
        'boards.greenhouse.io',
        'job-boards.greenhouse.io',
      ]
      break
    case 'ashby':
      expectOnlyKeys(board, ['provider', 'boardName', 'sourceUrl', 'verifiedAt'], path)
      providerIdentifier = expectString(board.boardName, `${path}.boardName`)
      providerHosts = ['api.ashbyhq.com', 'jobs.ashbyhq.com']
      break
    case 'lever':
      expectOnlyKeys(board, ['provider', 'site', 'sourceUrl', 'verifiedAt'], path)
      providerIdentifier = expectString(board.site, `${path}.site`)
      providerHosts = ['api.lever.co', 'jobs.lever.co']
      break
    default:
      fail(`${path}.provider`, 'must be greenhouse, ashby, or lever')
  }
  const sourceUrl = expectHttpsUrl(board.sourceUrl, `${path}.sourceUrl`)
  const parsedSource = new URL(sourceUrl)
  const hostname = parsedSource.hostname.toLowerCase()
  if (!domains.some((domain) => hostnameMatchesDomain(hostname, domain)) && !providerHosts.includes(hostname)) {
    fail(`${path}.sourceUrl`, 'must use the approved employer or provider host')
  }
  if (
    providerHosts.includes(hostname) &&
    !parsedSource.pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment).toLowerCase())
      .includes(providerIdentifier.toLowerCase())
  ) {
    fail(`${path}.sourceUrl`, 'must contain the reviewed board identifier')
  }
  expectDateOnly(board.verifiedAt, `${path}.verifiedAt`)
}

function validateRepresentativeRole(value: unknown, path: string): void {
  const role = expectRecord(value, path)
  expectOnlyKeys(
    role,
    ['providerJobId', 'title', 'location', 'url', 'roleFamily', 'ruleId', 'ruleVersion'],
    path,
  )
  expectString(role.providerJobId, `${path}.providerJobId`)
  expectString(role.title, `${path}.title`)
  expectString(role.location, `${path}.location`)
  expectHttpsUrl(role.url, `${path}.url`)
  expectRoleFamily(role.roleFamily, `${path}.roleFamily`)
  expectString(role.ruleId, `${path}.ruleId`)
  expectString(role.ruleVersion, `${path}.ruleVersion`)
}

function validateLocationOverrides(value: unknown, path: string): void {
  if (!Array.isArray(value)) fail(path, 'must be an array')
  const labels = new Set<string>()
  for (const [index, overrideValue] of value.entries()) {
    const overridePath = `${path}[${index}]`
    const override = expectRecord(overrideValue, overridePath)
    expectOnlyKeys(override, ['label', 'borough', 'reason', 'reviewedAt'], overridePath)
    const label = expectString(override.label, `${overridePath}.label`)
    if (labels.has(label)) fail(`${overridePath}.label`, `duplicates reviewed label "${label}"`)
    labels.add(label)
    expectBorough(override.borough, `${overridePath}.borough`)
    expectString(override.reason, `${overridePath}.reason`)
    expectDateOnly(override.reviewedAt, `${overridePath}.reviewedAt`)
  }
}

function validateRoleOverrides(value: unknown, path: string): void {
  if (!Array.isArray(value)) fail(path, 'must be an array')
  const providerJobIds = new Set<string>()
  for (const [index, overrideValue] of value.entries()) {
    const overridePath = `${path}[${index}]`
    const override = expectRecord(overrideValue, overridePath)
    expectOnlyKeys(
      override,
      ['providerJobId', 'decision', 'roleFamily', 'reason', 'reviewedAt'],
      overridePath,
    )
    const providerJobId = expectString(override.providerJobId, `${overridePath}.providerJobId`)
    if (providerJobIds.has(providerJobId)) {
      fail(`${overridePath}.providerJobId`, `duplicates reviewed job "${providerJobId}"`)
    }
    providerJobIds.add(providerJobId)
    if (override.decision !== 'include' && override.decision !== 'exclude') {
      fail(`${overridePath}.decision`, 'must be include or exclude')
    }
    if (override.decision === 'include') {
      expectRoleFamily(override.roleFamily, `${overridePath}.roleFamily`)
    } else if ('roleFamily' in override) {
      fail(`${overridePath}.roleFamily`, 'must be omitted from an exclude override')
    }
    expectString(override.reason, `${overridePath}.reason`)
    expectDateOnly(override.reviewedAt, `${overridePath}.reviewedAt`)
  }
}

export function parseApprovedEmployer(value: unknown): ApprovedEmployer {
  const employer = expectRecord(value, 'employer')
  expectOnlyKeys(
    employer,
    [
      'sequence',
      'id',
      'name',
      'domain',
      'evidenceDomains',
      'logo',
      'anchor',
      'board',
      'representativeRole',
      'locationOverrides',
      'roleOverrides',
    ],
    'employer',
  )
  expectSequence(employer.sequence, 'employer.sequence')
  expectString(employer.id, 'employer.id')
  expectString(employer.name, 'employer.name')
  const domain = expectDomain(employer.domain, 'employer.domain')
  const evidenceDomains = [domain]
  if ('evidenceDomains' in employer) {
    if (!Array.isArray(employer.evidenceDomains)) {
      fail('employer.evidenceDomains', 'must be an array')
    }
    for (const [index, value] of employer.evidenceDomains.entries()) {
      const evidenceDomain = expectDomain(value, `employer.evidenceDomains[${index}]`)
      if (evidenceDomains.includes(evidenceDomain)) {
        fail(`employer.evidenceDomains[${index}]`, 'must not duplicate an approved domain')
      }
      evidenceDomains.push(evidenceDomain)
    }
  }
  if ('logo' in employer) validateLogo(employer.logo, 'employer.logo')
  validateAnchor(employer.anchor, 'employer.anchor', evidenceDomains)
  validateBoard(employer.board, 'employer.board', evidenceDomains)
  validateRepresentativeRole(employer.representativeRole, 'employer.representativeRole')
  if ('locationOverrides' in employer) {
    validateLocationOverrides(employer.locationOverrides, 'employer.locationOverrides')
  }
  if ('roleOverrides' in employer) {
    validateRoleOverrides(employer.roleOverrides, 'employer.roleOverrides')
  }
  return value as ApprovedEmployer
}

export function assertApprovedEmployer(value: unknown): ApprovedEmployer {
  return parseApprovedEmployer(value)
}

export function isApprovedEmployer(value: unknown): value is ApprovedEmployer {
  try {
    parseApprovedEmployer(value)
    return true
  } catch {
    return false
  }
}

export function parseApprovedEmployerRegistry(value: unknown): ApprovedEmployer[] {
  if (!Array.isArray(value)) fail('registry', 'must be an array')

  const employers: ApprovedEmployer[] = []
  const companyIds = new Set<string>()
  const sequences = new Set<number>()
  for (const [index, employerValue] of value.entries()) {
    let employer: ApprovedEmployer
    try {
      employer = parseApprovedEmployer(employerValue)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'is invalid'
      fail(`registry[${index}]`, message)
    }
    if (companyIds.has(employer.id)) fail(`registry[${index}]`, `has duplicate company id "${employer.id}"`)
    if (sequences.has(employer.sequence)) {
      fail(
        `registry[${index}]`,
        `has duplicate registry sequence ${employer.sequence}`,
      )
    }
    companyIds.add(employer.id)
    sequences.add(employer.sequence)
    employers.push(employer)
  }
  return employers
}

export function assertApprovedEmployerRegistry(value: unknown): ApprovedEmployer[] {
  return parseApprovedEmployerRegistry(value)
}
