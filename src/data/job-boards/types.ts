import type { BoardConfig, Company, Job, ParsedJson } from '../types'
import type { LocationOverride } from '../company-seed/types'

export type BoardProvider = BoardConfig['provider']

export type GreenhouseBoardConfig = Extract<BoardConfig, { provider: 'greenhouse' }>
export type AshbyBoardConfig = Extract<BoardConfig, { provider: 'ashby' }>
export type LeverBoardConfig = Extract<BoardConfig, { provider: 'lever' }>

export type BoardSnapshot = {
  cacheKey: string
  companyId: string
  provider: BoardProvider
  fetchedAt: string
  jobs: Job[]
}

export type BoardParser<C extends BoardConfig> = (
  value: ParsedJson,
  config: C,
  company: Company,
  fetchedAt: string,
  locationOverrides?: readonly LocationOverride[],
) => BoardSnapshot

export type BoardAdapter<C extends BoardConfig> = {
  provider: C['provider']
  parseBoard: BoardParser<C>
  fetchBoard(
    config: C,
    company: Company,
    signal: AbortSignal,
    locationOverrides?: readonly LocationOverride[],
  ): Promise<BoardSnapshot>
}
