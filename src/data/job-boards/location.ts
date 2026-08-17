import type { NycBorough } from '../types'
import type { LocationOverride } from '../company-seed/types'

export type { LocationOverride } from '../company-seed/types'

export const LOCATION_RULE_VERSION = '2026-08-06.1'

const LABEL_WHITESPACE_PATTERN = /\s+/g
const ZIP_PATTERN = /\b\d{5}\b/g
const REMOTE_NEW_YORK_PATTERN = /\bremote\b.*\bnew york\b|\bnew york\b.*\bremote\b/i
const NEW_YORK_STATE_PATTERN = /\b(?:new york state|state of new york|ny state)\b/i
const NEW_YORK_METRO_PATTERN = /\b(?:greater new york|new york(?: city)? metro|new york metropolitan)\b/i
const OUTSIDE_CITY_PATTERN = /\b(?:new jersey|jersey city|nassau county|suffolk county)\b/i
const LONG_ISLAND_PATTERN = /\blong island\b/i
const LONG_ISLAND_CITY_PATTERN = /\blong island city\b/i
const STATEN_ISLAND_PATTERN = /\b(?:staten island|richmond county)\b/i
const BRONX_PATTERN = /\b(?:the bronx|bronx county|bronx)\b/i
const QUEENS_PATTERN = /\b(?:long island city|queens county|queens)\b/i
const BROOKLYN_PATTERN = /\b(?:kings county|brooklyn)\b/i
const MANHATTAN_PATTERN = /\b(?:manhattan|new york county|new york city|nyc)\b/i
const NEW_YORK_CITY_STATE_PATTERN = /\bnew york\s*,\s*(?:ny|new york)(?:\b|\s*,)/i

export type LocationDecision =
  | {
      eligible: true
      borough: NycBorough
      label: string
      ruleId: string
      ruleVersion: typeof LOCATION_RULE_VERSION
    }
  | {
      eligible: false
      ruleId: string
      ruleVersion: typeof LOCATION_RULE_VERSION
    }

// Source: NYC Open Data, "ZIP Code Tabulation Areas" (35j5-n34v) and
// "Borough Boundaries" (gthc-hcne), retrieved 2026-08-06. ZIPs are the
// ZCTAs whose Census internal point falls inside one of the five boroughs.
const NYC_ZIPS = {
  manhattan: new Set(
    '10001 10002 10003 10004 10005 10006 10007 10009 10010 10011 10012 10013 10014 10016 10017 10018 10019 10020 10021 10022 10023 10024 10025 10026 10027 10028 10029 10030 10031 10032 10033 10034 10035 10036 10037 10038 10039 10040 10044 10065 10069 10075 10103 10110 10111 10112 10115 10119 10128 10152 10153 10154 10162 10165 10167 10168 10169 10170 10171 10172 10173 10174 10177 10199 10271 10278 10279 10280 10282'.split(
      ' ',
    ),
  ),
  brooklyn: new Set(
    '11201 11203 11204 11205 11206 11207 11208 11209 11210 11211 11212 11213 11214 11215 11216 11217 11218 11219 11220 11221 11222 11223 11224 11225 11226 11228 11229 11230 11231 11232 11233 11234 11235 11236 11237 11238 11239 11249'.split(
      ' ',
    ),
  ),
  queens: new Set(
    '11004 11005 11101 11102 11103 11104 11105 11106 11109 11354 11355 11356 11357 11358 11359 11360 11361 11362 11363 11364 11365 11366 11367 11368 11369 11370 11371 11372 11373 11374 11375 11377 11378 11379 11385 11411 11412 11413 11414 11415 11416 11417 11418 11419 11420 11421 11422 11423 11424 11426 11427 11428 11429 11430 11432 11433 11434 11435 11436 11439 11451 11691 11692 11693 11694 11697'.split(
      ' ',
    ),
  ),
  bronx: new Set(
    '10451 10452 10453 10454 10455 10456 10457 10458 10459 10460 10461 10462 10463 10464 10465 10466 10467 10468 10469 10470 10471 10472 10473 10474 10475'.split(
      ' ',
    ),
  ),
  'staten-island': new Set(
    '10301 10302 10303 10304 10305 10306 10307 10308 10309 10310 10311 10312 10314'.split(
      ' ',
    ),
  ),
} satisfies Readonly<Record<NycBorough, ReadonlySet<string>>>

const BOROUGH_ORDER = [
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten-island',
] as const satisfies readonly NycBorough[]

function normalizedLabel(label: string): string {
  return label.trim().toLowerCase().replace(LABEL_WHITESPACE_PATTERN, ' ')
}

function eligible(
  borough: NycBorough,
  label: string,
  ruleId: string,
): LocationDecision {
  return { eligible: true, borough, label, ruleId, ruleVersion: LOCATION_RULE_VERSION }
}

function excluded(ruleId: string): LocationDecision {
  return { eligible: false, ruleId, ruleVersion: LOCATION_RULE_VERSION }
}

function classifyZip(label: string): NycBorough | undefined {
  const zipMatches = label.match(ZIP_PATTERN) ?? []
  for (const zip of zipMatches) {
    for (const borough of BOROUGH_ORDER) {
      if (NYC_ZIPS[borough].has(zip)) return borough
    }
  }
  return undefined
}

function classifyOne(label: string, normalized: string): LocationDecision {
  if (REMOTE_NEW_YORK_PATTERN.test(normalized)) {
    return excluded('exclude.remote-new-york')
  }
  if (NEW_YORK_STATE_PATTERN.test(normalized)) {
    return excluded('exclude.state-only')
  }
  if (NEW_YORK_METRO_PATTERN.test(normalized)) {
    return excluded('exclude.metro')
  }
  if (
    OUTSIDE_CITY_PATTERN.test(normalized) ||
    (LONG_ISLAND_PATTERN.test(normalized) && !LONG_ISLAND_CITY_PATTERN.test(normalized))
  ) {
    return excluded('exclude.outside-city')
  }

  const zipBorough = classifyZip(normalized)
  if (zipBorough) return eligible(zipBorough, label, `zip.${zipBorough}`)

  if (STATEN_ISLAND_PATTERN.test(normalized)) {
    return eligible('staten-island', label, 'alias.staten-island')
  }
  if (BRONX_PATTERN.test(normalized)) {
    return eligible('bronx', label, 'alias.bronx')
  }
  if (QUEENS_PATTERN.test(normalized)) {
    return eligible('queens', label, 'alias.queens')
  }
  if (BROOKLYN_PATTERN.test(normalized)) {
    return eligible('brooklyn', label, 'alias.brooklyn')
  }
  if (
    MANHATTAN_PATTERN.test(normalized) ||
    NEW_YORK_CITY_STATE_PATTERN.test(normalized)
  ) {
    return eligible('manhattan', label, 'alias.manhattan')
  }
  if (normalized === 'new york') return excluded('exclude.ambiguous-new-york')
  return excluded('exclude.no-five-borough-evidence')
}

export function classifyNycLocation(
  labels: readonly string[],
  overrides: readonly LocationOverride[] = [],
): LocationDecision {
  const normalizedLabels = labels.map((label) => ({ label, normalized: normalizedLabel(label) }))
  const overrideByLabel = new Map(
    overrides.map((override) => [normalizedLabel(override.label), override] as const),
  )
  let firstEligible: LocationDecision | undefined
  let firstExclusion: LocationDecision | undefined

  for (const { label, normalized } of normalizedLabels) {
    const override = overrideByLabel.get(normalized)
    if (override) return eligible(override.borough, label, 'override.reviewed-label')
  }
  for (const { label, normalized } of normalizedLabels) {
    const decision = classifyOne(label, normalized)
    if (decision.eligible) firstEligible ??= decision
    else {
      if (decision.ruleId === 'exclude.remote-new-york') return decision
      firstExclusion ??= decision
    }
  }

  return firstEligible ?? firstExclusion ?? excluded('exclude.no-five-borough-evidence')
}

export function findEligibleNycLocation(
  labels: readonly string[],
  overrides: readonly LocationOverride[] = [],
): string | undefined {
  const decision = classifyNycLocation(labels, overrides)
  return decision.eligible ? decision.label : undefined
}
