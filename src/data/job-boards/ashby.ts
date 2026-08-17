import type { Company, Job, JsonField, ParsedJson, WorkplaceType } from '../types'
import type { LocationOverride } from '../company-seed/types'
import { classifyNycLocation } from './location'
import type { AshbyBoardConfig, BoardAdapter, BoardSnapshot } from './types'
import {
  dateOnlyFromIso,
  expectArray,
  expectBoolean,
  expectCanonicalJobUrl,
  expectFullIsoTimestamp,
  expectOptionalString,
  expectOptionalTimestamp,
  expectRecord,
  expectString,
  expectStringId,
  throwSanitizedJsonError,
} from './validation'

const PROVIDER = 'ashby'

function mapWorkplaceType(value: JsonField, context: string): WorkplaceType {
  const workplaceType = expectOptionalString(value, context)
  switch (workplaceType) {
    case 'OnSite':
      return 'onsite'
    case 'Remote':
      return 'remote'
    case 'Hybrid':
      return 'hybrid'
    default:
      return 'unknown'
  }
}

export function parseAshbyBoard(
  value: ParsedJson,
  config: AshbyBoardConfig,
  company: Company,
  fetchedAt: string,
  locationOverrides: readonly LocationOverride[] = [],
): BoardSnapshot {
  const boardName = expectString(config.boardName, 'Ashby board name')
  const companyId = expectString(company.id, 'Company id')
  const companyDomain = expectString(company.domain, 'Company domain')
  const normalizedFetchedAt = expectFullIsoTimestamp(fetchedAt, 'Ashby fetchedAt')
  const capturedAt = dateOnlyFromIso(normalizedFetchedAt, 'Ashby fetchedAt')
  const response = expectRecord(value, 'Ashby response')
  const records = expectArray(response.jobs, 'Ashby response jobs')
  const jobs: Job[] = []

  for (const [index, rawRecord] of records.entries()) {
    const context = `Ashby job ${index}`
    const record = expectRecord(rawRecord, context)
    const providerJobId = expectStringId(record.id, `${context} id`)
    const title = expectString(record.title, `${context} title`)
    const sourceUrl = expectCanonicalJobUrl(
      record.jobUrl,
      `${context} jobUrl`,
      companyDomain,
      ['jobs.ashbyhq.com'],
    )
    const primaryLocation = expectString(record.location, `${context} location`)
    const rawSecondaryLocations = expectArray(
      record.secondaryLocations,
      `${context} secondaryLocations`,
    )
    const secondaryLocations = rawSecondaryLocations.map((rawLocation, locationIndex) => {
      const location = expectRecord(
        rawLocation,
        `${context} secondaryLocations[${locationIndex}]`,
      )
      return expectString(
        location.location,
        `${context} secondaryLocations[${locationIndex}].location`,
      )
    })
    const isListed = expectBoolean(record.isListed, `${context} isListed`)
    const workplaceType = mapWorkplaceType(record.workplaceType, `${context} workplaceType`)
    const publishedAt = expectOptionalTimestamp(record.publishedAt, `${context} publishedAt`)
    const team = expectOptionalString(record.team, `${context} team`)
    const department = expectOptionalString(record.department, `${context} department`)
    const locationDecision = classifyNycLocation(
      [primaryLocation, ...secondaryLocations],
      locationOverrides,
    )

    if (!isListed || !locationDecision.eligible) continue

    const job: Job = {
      id: `${PROVIDER}:${boardName}:${providerJobId}`,
      companyId,
      title,
      locationLabel: locationDecision.label,
      workplaceType,
      source: PROVIDER,
      sourceUrl,
      capturedAt,
      borough: locationDecision.borough,
      locationRuleId: locationDecision.ruleId,
      locationRuleVersion: locationDecision.ruleVersion,
    }
    if (team !== undefined) job.team = team
    if (department !== undefined) job.department = department
    if (publishedAt !== undefined) job.publishedAt = publishedAt
    jobs.push(job)
  }

  return {
    cacheKey: `${PROVIDER}:${boardName}`,
    companyId,
    provider: PROVIDER,
    fetchedAt: normalizedFetchedAt,
    jobs,
  }
}

export async function fetchAshbyBoard(
  config: AshbyBoardConfig,
  company: Company,
  signal: AbortSignal,
  locationOverrides: readonly LocationOverride[] = [],
): Promise<BoardSnapshot> {
  const boardName = expectString(config.boardName, 'Ashby board name')
  const response = await fetch(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(boardName)}`,
    {
      signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'JobOnAMap/0.1',
      },
    },
  )

  if (!response.ok) {
    throw new Error(
      `Ashby board fetch failed for ${company.name} (${company.id}): HTTP ${response.status}`,
    )
  }

  let value: ParsedJson
  try {
    value = await response.json()
  } catch (error) {
    throwSanitizedJsonError(
      error,
      `Ashby board returned invalid JSON for ${company.name} (${company.id})`,
    )
  }

  const fetchedAt = new Date().toISOString()
  return parseAshbyBoard(value, config, company, fetchedAt, locationOverrides)
}

export const ashbyAdapter: BoardAdapter<AshbyBoardConfig> = {
  provider: PROVIDER,
  parseBoard: parseAshbyBoard,
  fetchBoard: fetchAshbyBoard,
}
