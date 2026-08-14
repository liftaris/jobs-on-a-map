import { isHttpsUrl, isNonEmptyString, isRecord } from '../job-boards/validation'
import type { BoardConfig, NycBorough, RoleFamily } from '../types'
import type { CompanySeedArtifact, SeedCompany, SeedCompanySource } from './types'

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
const PROVIDERS = new Set<BoardConfig['provider']>(['greenhouse', 'ashby', 'lever'])

function fail(path: string, message: string): never {
  throw new Error(`${path} ${message}`)
}

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'must be an object')
  return value
}

function expectOnlyKeys(record: Record<string, unknown>, allowedKeys: readonly string[], path: string): void {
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
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  return value
}

function expectHttpsUrl(value: unknown, path: string): string {
  if (!isHttpsUrl(value)) fail(path, 'must be a canonical HTTPS URL without credentials')
  return value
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

function expectProvider(value: unknown, path: string): BoardConfig['provider'] {
  if (typeof value !== 'string' || !PROVIDERS.has(value as BoardConfig['provider'])) {
    fail(path, 'must be greenhouse, ashby, or lever')
  }
  return value as BoardConfig['provider']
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

function expectCoordinate(value: unknown, path: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(path, `must be a finite number from ${minimum} to ${maximum}`)
  }
  return value
}

function expectSequence(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    fail(path, 'must be a positive safe integer')
  }
  return value
}

function validateAnchor(value: unknown, path: string): void {
  const anchor = expectRecord(value, path)
  expectOnlyKeys(anchor, ['kind', 'confidence', 'label', 'address', 'borough', 'latitude', 'longitude', 'evidence', 'reviewedAt'], path)
  if (anchor.kind !== 'exact') fail(`${path}.kind`, 'must be exact')
  if (!['verified', 'corroborated', 'likely'].includes(String(anchor.confidence))) {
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
    if (!['office', 'office-address', 'headquarters', 'careers', 'corporate', 'regulatory', 'directory', 'filing'].includes(String(evidence.kind))) {
      fail(`${path}.evidence[${index}].kind`, 'must be a supported anchor evidence kind')
    }
    expectDateOnly(evidence.verifiedAt, `${path}.evidence[${index}].verifiedAt`)
  }
}

function validateRole(value: unknown, path: string): void {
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

function validateSource(value: unknown, path: string): void {
  const source = expectRecord(value, path)
  expectOnlyKeys(source, ['provider', 'sourceKey', 'sourceUrl', 'verifiedAt', 'config'], path)
  expectProvider(source.provider, `${path}.provider`)
  expectString(source.sourceKey, `${path}.sourceKey`)
  expectHttpsUrl(source.sourceUrl, `${path}.sourceUrl`)
  expectDateOnly(source.verifiedAt, `${path}.verifiedAt`)
  const config = expectRecord(source.config, `${path}.config`)
  expectOnlyKeys(config, ['representativeRole', 'locationOverrides', 'roleOverrides'], `${path}.config`)
  if ('representativeRole' in config) validateRole(config.representativeRole, `${path}.config.representativeRole`)
  if ('locationOverrides' in config && !Array.isArray(config.locationOverrides)) {
    fail(`${path}.config.locationOverrides`, 'must be an array')
  }
  if ('roleOverrides' in config && !Array.isArray(config.roleOverrides)) {
    fail(`${path}.config.roleOverrides`, 'must be an array')
  }
}

function validateCompany(value: unknown, path: string): void {
  const company = expectRecord(value, path)
  expectOnlyKeys(company, ['sequence', 'id', 'name', 'domain', 'evidenceDomains', 'logo', 'aliases', 'sources', 'anchor'], path)
  expectSequence(company.sequence, `${path}.sequence`)
  expectString(company.id, `${path}.id`)
  expectString(company.name, `${path}.name`)
  expectDomain(company.domain, `${path}.domain`)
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
}

export function assertCompanySeedArtifact(value: unknown): CompanySeedArtifact {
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
    validateCompany(company, `company seed.companies[${index}]`)
    const typed = company as SeedCompany
    if (ids.has(typed.id)) fail(`company seed.companies[${index}].id`, 'must be unique')
    if (sequences.has(typed.sequence)) fail(`company seed.companies[${index}].sequence`, 'must be unique')
    ids.add(typed.id)
    sequences.add(typed.sequence)
  }
  return artifact as CompanySeedArtifact
}

export function assertSeedCompanies(value: unknown): SeedCompany[] {
  return assertCompanySeedArtifact({ schemaVersion: 1, seedVersion: 'inline', generatedOn: '2026-01-01', companyCount: Array.isArray(value) ? value.length : -1, companies: value }).companies
}

export function sourceBoardId(source: SeedCompanySource): string {
  return source.sourceKey
}
