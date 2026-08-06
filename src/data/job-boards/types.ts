import type { BoardConfig, Company, Job } from '../types'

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

export type BoardCache = {
  read(cacheKey: string): Promise<BoardSnapshot | undefined>
  write(snapshot: BoardSnapshot): Promise<void>
  delete(cacheKey: string): Promise<void>
}

export type BoardParser<C extends BoardConfig> = (
  value: unknown,
  config: C,
  company: Company,
  fetchedAt: string,
) => BoardSnapshot

export type BoardAdapter<C extends BoardConfig> = {
  provider: C['provider']
  parseBoard: BoardParser<C>
  fetchBoard(config: C, company: Company, signal: AbortSignal): Promise<BoardSnapshot>
}
