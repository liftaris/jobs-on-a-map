import type { Company, Job, JsonField, ParsedJson, WorkplaceType } from '../types'
import type { LocationOverride } from '../company-seed/types'
import { classifyNycLocation } from './location'
import type { BoardAdapter, BoardSnapshot, LeverBoardConfig } from './types'
import {
  dateOnlyFromIso,
  expectArray,
  expectCanonicalJobUrl,
  expectFullIsoTimestamp,
  expectOptionalString,
  expectRecord,
  expectString,
  expectStringId,
  throwSanitizedJsonError,
} from './validation'

const PROVIDER = 'lever'

function mapWorkplaceType(value: JsonField, context: string): WorkplaceType {
  const workplaceType = expectOptionalString(value, context)
  switch (workplaceType) {
    case 'on-site':
    case 'onsite':
      return 'onsite'
    case 'remote':
      return 'remote'
    case 'hybrid':
      return 'hybrid'
    case 'unspecified':
    default:
      return 'unknown'
  }
}

export function parseLeverBoard(
  value: ParsedJson,
  config: LeverBoardConfig,
  company: Company,
  fetchedAt: string,
  locationOverrides: readonly LocationOverride[] = [],
): BoardSnapshot {
  const site = expectString(config.site, 'Lever site')
  const companyId = expectString(company.id, 'Company id')
  const companyDomain = expectString(company.domain, 'Company domain')
  const normalizedFetchedAt = expectFullIsoTimestamp(fetchedAt, 'Lever fetchedAt')
  const capturedAt = dateOnlyFromIso(normalizedFetchedAt, 'Lever fetchedAt')
  const records = expectArray(value, 'Lever response')
  const jobs: Job[] = []

  for (const [index, rawRecord] of records.entries()) {
    const context = `Lever job ${index}`
    const record = expectRecord(rawRecord, context)
    const providerJobId = expectStringId(record.id, `${context} id`)
    const title = expectString(record.text, `${context} text`)
    const sourceUrl = expectCanonicalJobUrl(
      record.hostedUrl,
      `${context} hostedUrl`,
      companyDomain,
      ['jobs.lever.co'],
    )
    const categories = expectRecord(record.categories, `${context} categories`)
    const primaryLocation = expectOptionalString(
      categories.location,
      `${context} categories.location`,
    )
    const rawAllLocations = expectArray(
      categories.allLocations,
      `${context} categories.allLocations`,
    )
    const allLocations = rawAllLocations.map((location, locationIndex) =>
      expectString(location, `${context} categories.allLocations[${locationIndex}]`),
    )
    const workplaceType = mapWorkplaceType(record.workplaceType, `${context} workplaceType`)
    const team = expectOptionalString(categories.team, `${context} categories.team`)
    const department = expectOptionalString(
      categories.department,
      `${context} categories.department`,
    )
    const locationCandidates =
      primaryLocation === undefined ? allLocations : [primaryLocation, ...allLocations]
    const locationDecision = classifyNycLocation(locationCandidates, locationOverrides)

    if (!locationDecision.eligible) continue

    const job: Job = {
      id: `${PROVIDER}:${site}:${providerJobId}`,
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
    jobs.push(job)
  }

  return {
    cacheKey: `${PROVIDER}:${site}`,
    companyId,
    provider: PROVIDER,
    fetchedAt: normalizedFetchedAt,
    jobs,
  }
}

export async function fetchLeverBoard(
  config: LeverBoardConfig,
  company: Company,
  signal: AbortSignal,
  locationOverrides: readonly LocationOverride[] = [],
): Promise<BoardSnapshot> {
  const site = expectString(config.site, 'Lever site')
  const response = await fetch(
    `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`,
    { signal },
  )

  if (!response.ok) {
    throw new Error(
      `Lever board fetch failed for ${company.name} (${company.id}): HTTP ${response.status}`,
    )
  }

  let value: ParsedJson
  try {
    value = await response.json()
  } catch (error) {
    throwSanitizedJsonError(
      error,
      `Lever board returned invalid JSON for ${company.name} (${company.id})`,
    )
  }

  const fetchedAt = new Date().toISOString()
  return parseLeverBoard(value, config, company, fetchedAt, locationOverrides)
}

export const leverAdapter: BoardAdapter<LeverBoardConfig> = {
  provider: PROVIDER,
  parseBoard: parseLeverBoard,
  fetchBoard: fetchLeverBoard,
}
