import type { BoardConfig, Company, ParsedJson } from '../types'
import type { LocationOverride } from '../company-seed/types'
import { ashbyAdapter } from './ashby'
import { greenhouseAdapter } from './greenhouse'
import { leverAdapter } from './lever'
import type { BoardSnapshot } from './types'

export type BoardIdentity = {
  boardId: string
  cacheKey: string
}

function assertNever(value: never): never {
  throw new Error(`Unsupported job-board config: ${JSON.stringify(value)}`)
}

export function getBoardIdentity(config: BoardConfig): BoardIdentity {
  switch (config.provider) {
    case 'greenhouse':
      return {
        boardId: config.boardToken,
        cacheKey: `greenhouse:${config.boardToken}`,
      }
    case 'ashby':
      return {
        boardId: config.boardName,
        cacheKey: `ashby:${config.boardName}`,
      }
    case 'lever':
      return {
        boardId: config.site,
        cacheKey: `lever:${config.site}`,
      }
    default:
      return assertNever(config)
  }
}

export function parseBoard(
  value: ParsedJson,
  config: BoardConfig,
  company: Company,
  fetchedAt: string,
  locationOverrides: readonly LocationOverride[] = [],
): BoardSnapshot {
  switch (config.provider) {
    case 'greenhouse':
      return greenhouseAdapter.parseBoard(value, config, company, fetchedAt, locationOverrides)
    case 'ashby':
      return ashbyAdapter.parseBoard(value, config, company, fetchedAt, locationOverrides)
    case 'lever':
      return leverAdapter.parseBoard(value, config, company, fetchedAt, locationOverrides)
    default:
      return assertNever(config)
  }
}

export function fetchBoard(
  config: BoardConfig,
  company: Company,
  signal: AbortSignal,
  locationOverrides: readonly LocationOverride[] = [],
): Promise<BoardSnapshot> {
  switch (config.provider) {
    case 'greenhouse':
      return greenhouseAdapter.fetchBoard(config, company, signal, locationOverrides)
    case 'ashby':
      return ashbyAdapter.fetchBoard(config, company, signal, locationOverrides)
    case 'lever':
      return leverAdapter.fetchBoard(config, company, signal, locationOverrides)
    default:
      return assertNever(config)
  }
}

export { ashbyAdapter, greenhouseAdapter, leverAdapter }
export type { BoardAdapter, BoardProvider, BoardSnapshot } from './types'
