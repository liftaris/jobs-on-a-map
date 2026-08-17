import {
  isBoardProvider,
  isHttpsUrl,
  isNonEmptyString,
  isNycBorough,
  isRecord,
  isRoleFamily,
} from '../job-boards/validation'
import type { BoardConfig, JsonField, JsonRecord, ParsedJson } from '../types'
import type {
  AnchorEvidence,
  CompanySeedArtifact,
  ExactSeedAnchor,
  LogoEvidence,
  SeedCompany,
  SeedCompanySource,
} from './types'

const ANCHOR_CONFIDENCES = [
  'verified',
  'corroborated',
  'likely',
] as const satisfies readonly ExactSeedAnchor['confidence'][]
const ANCHOR_EVIDENCE_KINDS = [
  'office',
  'office-address',
  'headquarters',
  'careers',
  'corporate',
  'regulatory',
  'directory',
  'filing',
] as const satisfies readonly AnchorEvidence['kind'][]
const LOGO_MEDIA_TYPES = [
  'image/png',
  'image/x-icon',
] as const satisfies readonly LogoEvidence['mediaType'][]

function fail(path: string, message: string): never {
  throw new Error(`${path} ${message}`)
}

function expectRecord(value: JsonField, path: string): JsonRecord {
  if (!isRecord(value)) fail(path, 'must be an object')
  return value
}

function expectOnlyKeys(record: JsonRecord, allowedKeys: readonly string[], path: string): void {
  const undeclaredKey = Object.keys(record).find((key) => !allowedKeys.includes(key))
  if (undeclaredKey !== undefined) fail(path, `has undeclared key "${undeclaredKey}"`)
}

function expectString(value: JsonField, path: string): string {
  if (!isNonEmptyString(value) || value.trim() !== value) fail(path, 'must be a non-empty string')
  return value
}

function isDateOnlyText(value: JsonField): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function expectDateOnly(value: JsonField, path: string): string {
  if (!isDateOnlyText(value)) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  const [yearText, monthText, dayText] = value.split('-')
  if (yearText === undefined || monthText === undefined || dayText === undefined) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  return value
}

function expectHttpsUrl(value: JsonField, path: string): string {
  if (!isHttpsUrl(value)) fail(path, 'must be a canonical HTTPS URL without credentials')
  return value
}

function expectDomain(value: JsonField, path: string): string {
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

function expectProvider(value: JsonField, path: string): BoardConfig['provider'] {
  if (!isBoardProvider(value)) {
    fail(path, 'must be greenhouse, ashby, or lever')
  }
  return value
}

function expectBorough(value: JsonField, path: string) {
  if (!isNycBorough(value)) {
    fail(path, 'must be a supported NYC borough')
  }
  return value
}

function expectRoleFamily(value: JsonField, path: string) {
  if (!isRoleFamily(value)) {
    fail(path, 'must be a supported role family')
  }
  return value
}

function isFiniteNumber(value: JsonField): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function expectCoordinate(value: JsonField, path: string, minimum: number, maximum: number): number {
  if (!isFiniteNumber(value) || value < minimum || value > maximum) {
    fail(path, `must be a finite number from ${minimum} to ${maximum}`)
  }
  return value
}

function isPositiveSafeInteger(value: JsonField): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function isAllowedText<T extends string>(value: JsonField, allowed: readonly T[]): value is T {
  return typeof value === 'string' && allowed.some((candidate) => candidate === value)
}

function expectSequence(value: JsonField, path: string): number {
  if (!isPositiveSafeInteger(value)) {
    fail(path, 'must be a positive safe integer')
  }
  return value
}

function validateAnchor(value: JsonField, path: string): void {
  const anchor = expectRecord(value, path)
  expectOnlyKeys(anchor, ['kind', 'confidence', 'label', 'address', 'borough', 'latitude', 'longitude', 'evidence', 'reviewedAt'], path)
  if (anchor.kind !== 'exact') fail(`${path}.kind`, 'must be exact')
  if (!isAllowedText(anchor.confidence, ANCHOR_CONFIDENCES)) {
    fail(`${path}.confidence`, 'must be verified, corroborated, or likely')
  }
  expectString(anchor.label, `${path}.label`)
  expectString(anchor.address, `${path}.address`)
  expectBorough(anchor.borough, `${path}.borough`)
  expectCoordinate(anchor.latitude, `${path}.latitude`, 40.49, 40.93)
  expectCoordinate(anchor.longitude, `${path}.longitude`, -74.27, -73.68)
  expectDateOnly(anchor.reviewedAt, `${path}.reviewedAt`)
  if (!Array.isArray(anchor.evidence) || anchor.evidence.length === 0) {
    fail(`${path}.evidence`, 'must contain at least one reviewed source')
  }
  for (const [index, evidenceValue] of anchor.evidence.entries()) {
    const evidence = expectRecord(evidenceValue, `${path}.evidence[${index}]`)
    expectOnlyKeys(evidence, ['url', 'kind', 'verifiedAt'], `${path}.evidence[${index}]`)
    expectHttpsUrl(evidence.url, `${path}.evidence[${index}].url`)
    if (!isAllowedText(evidence.kind, ANCHOR_EVIDENCE_KINDS)) {
      fail(`${path}.evidence[${index}].kind`, 'must be a supported anchor evidence kind')
    }
    expectDateOnly(evidence.verifiedAt, `${path}.evidence[${index}].verifiedAt`)
  }
}

function validateRole(value: JsonField, path: string): void {
  const role = expectRecord(value, path)
  expectOnlyKeys(role, ['providerJobId', 'title', 'location', 'url', 'roleFamily', 'ruleId', 'ruleVersion'], path)
  expectString(role.providerJobId, `${path}.providerJobId`)
  expectString(role.title, `${path}.title`)
  expectString(role.location, `${path}.location`)
  expectHttpsUrl(role.url, `${path}.url`)
  expectRoleFamily(role.roleFamily, `${path}.roleFamily`)
  expectString(role.ruleId, `${path}.ruleId`)
  expectString(role.ruleVersion, `${path}.ruleVersion`)
}

function validateLocationOverride(value: JsonField, path: string): void {
  const override = expectRecord(value, path)
  expectOnlyKeys(override, ['label', 'borough', 'reason', 'reviewedAt'], path)
  expectString(override.label, `${path}.label`)
  expectBorough(override.borough, `${path}.borough`)
  expectString(override.reason, `${path}.reason`)
  expectDateOnly(override.reviewedAt, `${path}.reviewedAt`)
}

function validateRoleOverride(value: JsonField, path: string): void {
  const override = expectRecord(value, path)
  expectOnlyKeys(override, ['providerJobId', 'decision', 'roleFamily', 'reason', 'reviewedAt'], path)
  expectString(override.providerJobId, `${path}.providerJobId`)
  expectString(override.reason, `${path}.reason`)
  expectDateOnly(override.reviewedAt, `${path}.reviewedAt`)
  if (override.decision === 'include') {
    expectRoleFamily(override.roleFamily, `${path}.roleFamily`)
    return
  }
  if (override.decision === 'exclude') {
    if ('roleFamily' in override) fail(`${path}.roleFamily`, 'must be omitted for an excluded role')
    return
  }
  fail(`${path}.decision`, 'must be include or exclude')
}

function validateLogo(value: JsonField, path: string): void {
  const logo = expectRecord(value, path)
  expectOnlyKeys(logo, ['path', 'sourceUrl', 'sha256', 'mediaType', 'width', 'height', 'verifiedAt'], path)
  expectString(logo.path, `${path}.path`)
  expectHttpsUrl(logo.sourceUrl, `${path}.sourceUrl`)
  expectString(logo.sha256, `${path}.sha256`)
  if (!isAllowedText(logo.mediaType, LOGO_MEDIA_TYPES)) {
    fail(`${path}.mediaType`, 'must be image/png or image/x-icon')
  }
  expectSequence(logo.width, `${path}.width`)
  expectSequence(logo.height, `${path}.height`)
  expectDateOnly(logo.verifiedAt, `${path}.verifiedAt`)
}

function validateSource(value: JsonField, path: string): void {
  const source = expectRecord(value, path)
  expectOnlyKeys(source, ['provider', 'sourceKey', 'sourceUrl', 'verifiedAt', 'config'], path)
  expectProvider(source.provider, `${path}.provider`)
  expectString(source.sourceKey, `${path}.sourceKey`)
  expectHttpsUrl(source.sourceUrl, `${path}.sourceUrl`)
  expectDateOnly(source.verifiedAt, `${path}.verifiedAt`)
  const config = expectRecord(source.config, `${path}.config`)
  expectOnlyKeys(config, ['representativeRole', 'locationOverrides', 'roleOverrides'], `${path}.config`)
  if ('representativeRole' in config) validateRole(config.representativeRole, `${path}.config.representativeRole`)
  if ('locationOverrides' in config) {
    if (!Array.isArray(config.locationOverrides)) {
      fail(`${path}.config.locationOverrides`, 'must be an array')
    }
    for (const [index, override] of config.locationOverrides.entries()) {
      validateLocationOverride(override, `${path}.config.locationOverrides[${index}]`)
    }
  }
  if ('roleOverrides' in config) {
    if (!Array.isArray(config.roleOverrides)) {
      fail(`${path}.config.roleOverrides`, 'must be an array')
    }
    for (const [index, override] of config.roleOverrides.entries()) {
      validateRoleOverride(override, `${path}.config.roleOverrides[${index}]`)
    }
  }
}

function validateCompany(value: JsonField, path: string): SeedCompany {
  const company = expectRecord(value, path)
  expectOnlyKeys(company, ['sequence', 'id', 'name', 'domain', 'evidenceDomains', 'logo', 'aliases', 'sources', 'anchor'], path)
  expectSequence(company.sequence, `${path}.sequence`)
  expectString(company.id, `${path}.id`)
  expectString(company.name, `${path}.name`)
  expectDomain(company.domain, `${path}.domain`)
  if ('evidenceDomains' in company) {
    if (!Array.isArray(company.evidenceDomains)) fail(`${path}.evidenceDomains`, 'must be an array')
    for (const [index, domain] of company.evidenceDomains.entries()) {
      expectDomain(domain, `${path}.evidenceDomains[${index}]`)
    }
  }
  if ('logo' in company) validateLogo(company.logo, `${path}.logo`)
  if (!Array.isArray(company.aliases) || company.aliases.length === 0) fail(`${path}.aliases`, 'must be a non-empty array')
  if (!Array.isArray(company.sources) || company.sources.length === 0) fail(`${path}.sources`, 'must be a non-empty array')
  for (const [index, aliasValue] of company.aliases.entries()) {
    const alias = expectRecord(aliasValue, `${path}.aliases[${index}]`)
    expectOnlyKeys(alias, ['adapterId', 'sourceEmployerId', 'observedName', 'observedDomain'], `${path}.aliases[${index}]`)
    expectProvider(alias.adapterId, `${path}.aliases[${index}].adapterId`)
    expectString(alias.sourceEmployerId, `${path}.aliases[${index}].sourceEmployerId`)
    expectString(alias.observedName, `${path}.aliases[${index}].observedName`)
    if (alias.observedDomain !== null) expectDomain(alias.observedDomain, `${path}.aliases[${index}].observedDomain`)
  }
  for (const [index, sourceValue] of company.sources.entries()) validateSource(sourceValue, `${path}.sources[${index}]`)
  if ('anchor' in company) validateAnchor(company.anchor, `${path}.anchor`)
  // SAFETY: Every SeedCompany field, nested collection, optional field, and discriminator is validated above.
  return company as SeedCompany
}

export function assertCompanySeedArtifact(value: ParsedJson): CompanySeedArtifact {
  const artifact = expectRecord(value, 'company seed')
  expectOnlyKeys(artifact, ['schemaVersion', 'seedVersion', 'generatedOn', 'companyCount', 'companies'], 'company seed')
  if (artifact.schemaVersion !== 1) fail('company seed.schemaVersion', 'must be 1')
  expectString(artifact.seedVersion, 'company seed.seedVersion')
  expectDateOnly(artifact.generatedOn, 'company seed.generatedOn')
  if (!Array.isArray(artifact.companies)) fail('company seed.companies', 'must be an array')
  if (artifact.companyCount !== artifact.companies.length) fail('company seed.companyCount', 'must match companies length')
  const ids = new Set<string>()
  const sequences = new Set<number>()
  for (const [index, company] of artifact.companies.entries()) {
    const typed = validateCompany(company, `company seed.companies[${index}]`)
    if (ids.has(typed.id)) fail(`company seed.companies[${index}].id`, 'must be unique')
    if (sequences.has(typed.sequence)) fail(`company seed.companies[${index}].sequence`, 'must be unique')
    ids.add(typed.id)
    sequences.add(typed.sequence)
  }
  // SAFETY: The artifact and every company have passed the exhaustive key and value validation above.
  return artifact as CompanySeedArtifact
}

export function assertSeedCompanies(value: ParsedJson): SeedCompany[] {
  return assertCompanySeedArtifact({ schemaVersion: 1, seedVersion: 'inline', generatedOn: '2026-01-01', companyCount: Array.isArray(value) ? value.length : -1, companies: value }).companies
}

export function sourceBoardId(source: SeedCompanySource): string {
  return source.sourceKey
}
