import type { Company, Job, JsonField, ParsedJson } from '../types'
import type { LocationOverride } from '../company-seed/types'
import { classifyNycLocation } from './location'
import type { BoardAdapter, BoardSnapshot, GreenhouseBoardConfig } from './types'
import {
  dateOnlyFromIso,
  expectArray,
  expectCanonicalJobUrl,
  expectFullIsoTimestamp,
  expectNumericId,
  expectOptionalTimestamp,
  expectRecord,
  expectString,
  throwSanitizedJsonError,
} from './validation'

const PROVIDER = 'greenhouse'

function normalizeSourceUrl(
  value: JsonField,
  context: string,
  companyDomain: string,
): string {
  const sourceUrl = expectString(value, context)
  let parsed: URL

  try {
    parsed = new URL(sourceUrl)
  } catch {
    throw new Error(`${context} must be a valid URL`)
  }

  if (parsed.protocol === 'https:') {
    return expectCanonicalJobUrl(
      sourceUrl,
      context,
      companyDomain,
      ['boards.greenhouse.io', 'job-boards.greenhouse.io'],
    )
  }
  if (parsed.protocol !== 'http:') throw new Error(`${context} must be an HTTP or HTTPS URL`)
  if (!['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(parsed.hostname.toLowerCase())) {
    throw new Error(`${context} has an unverified HTTP host`)
  }

  // Some Greenhouse custom boards return HTTP canonicals that redirect protocol-only to HTTPS.
  return expectCanonicalJobUrl(
    sourceUrl.replace(/^http:/i, 'https:'),
    context,
    companyDomain,
    ['boards.greenhouse.io', 'job-boards.greenhouse.io'],
  )
}

export function parseGreenhouseBoard(
  value: ParsedJson,
  config: GreenhouseBoardConfig,
  company: Company,
  fetchedAt: string,
  locationOverrides: readonly LocationOverride[] = [],
): BoardSnapshot {
  const boardToken = expectString(config.boardToken, 'Greenhouse board token')
  const companyId = expectString(company.id, 'Company id')
  const companyDomain = expectString(company.domain, 'Company domain')
  const normalizedFetchedAt = expectFullIsoTimestamp(fetchedAt, 'Greenhouse fetchedAt')
  const capturedAt = dateOnlyFromIso(normalizedFetchedAt, 'Greenhouse fetchedAt')
  const response = expectRecord(value, 'Greenhouse response')
  const records = expectArray(response.jobs, 'Greenhouse response jobs')
  const jobs: Job[] = []

  for (const [index, rawRecord] of records.entries()) {
    const context = `Greenhouse job ${index}`
    const record = expectRecord(rawRecord, context)
    const providerJobId = expectNumericId(record.id, `${context} id`)
    const title = expectString(record.title, `${context} title`)
    const sourceUrl = normalizeSourceUrl(
      record.absolute_url,
      `${context} absolute_url`,
      companyDomain,
    )
    const location = expectRecord(record.location, `${context} location`)
    const locationLabel = expectString(location.name, `${context} location.name`)
    const publishedAt = expectOptionalTimestamp(
      record.first_published,
      `${context} first_published`,
    )
    const locationDecision = classifyNycLocation([locationLabel], locationOverrides)

    if (!locationDecision.eligible) continue

    const job: Job = {
      id: `${PROVIDER}:${boardToken}:${providerJobId}`,
      companyId,
      title,
      locationLabel: locationDecision.label,
      workplaceType: 'unknown',
      source: PROVIDER,
      sourceUrl,
      capturedAt,
      borough: locationDecision.borough,
      locationRuleId: locationDecision.ruleId,
      locationRuleVersion: locationDecision.ruleVersion,
    }
    if (publishedAt !== undefined) job.publishedAt = publishedAt
    jobs.push(job)
  }

  return {
    cacheKey: `${PROVIDER}:${boardToken}`,
    companyId,
    provider: PROVIDER,
    fetchedAt: normalizedFetchedAt,
    jobs,
  }
}

export async function fetchGreenhouseBoard(
  config: GreenhouseBoardConfig,
  company: Company,
  signal: AbortSignal,
  locationOverrides: readonly LocationOverride[] = [],
): Promise<BoardSnapshot> {
  const boardToken = expectString(config.boardToken, 'Greenhouse board token')
  const response = await fetch(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(boardToken)}/jobs`,
    { signal },
  )

  if (!response.ok) {
    throw new Error(
      `Greenhouse board fetch failed for ${company.name} (${company.id}): HTTP ${response.status}`,
    )
  }

  let value: ParsedJson
  try {
    value = await response.json()
  } catch (error) {
    throwSanitizedJsonError(
      error,
      `Greenhouse board returned invalid JSON for ${company.name} (${company.id})`,
    )
  }

  const fetchedAt = new Date().toISOString()
  return parseGreenhouseBoard(value, config, company, fetchedAt, locationOverrides)
}

export const greenhouseAdapter: BoardAdapter<GreenhouseBoardConfig> = {
  provider: PROVIDER,
  parseBoard: parseGreenhouseBoard,
  fetchBoard: fetchGreenhouseBoard,
}
