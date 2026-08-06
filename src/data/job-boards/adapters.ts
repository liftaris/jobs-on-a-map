import type { BoardConfig, Company } from '../types'
import { ashbyAdapter } from './ashby'
import { greenhouseAdapter } from './greenhouse'
import { leverAdapter } from './lever'
import type { BoardSnapshot } from './types'

function assertNever(value: never): never {
  throw new Error(`Unsupported job-board config: ${JSON.stringify(value)}`)
}

export function getBoardIdentity(config: BoardConfig): {
  boardId: string
  cacheKey: string
} {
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
  value: unknown,
  config: BoardConfig,
  company: Company,
  fetchedAt: string,
): BoardSnapshot {
  switch (config.provider) {
    case 'greenhouse':
      return greenhouseAdapter.parseBoard(value, config, company, fetchedAt)
    case 'ashby':
      return ashbyAdapter.parseBoard(value, config, company, fetchedAt)
    case 'lever':
      return leverAdapter.parseBoard(value, config, company, fetchedAt)
    default:
      return assertNever(config)
  }
}

export function fetchBoard(
  config: BoardConfig,
  company: Company,
  signal: AbortSignal,
): Promise<BoardSnapshot> {
  switch (config.provider) {
    case 'greenhouse':
      return greenhouseAdapter.fetchBoard(config, company, signal)
    case 'ashby':
      return ashbyAdapter.fetchBoard(config, company, signal)
    case 'lever':
      return leverAdapter.fetchBoard(config, company, signal)
    default:
      return assertNever(config)
  }
}

export { ashbyAdapter, greenhouseAdapter, leverAdapter }
export type { BoardAdapter, BoardProvider, BoardSnapshot } from './types'
