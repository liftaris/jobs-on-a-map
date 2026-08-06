import type { BoardCache, BoardSnapshot } from './types'
import { assertBoardSnapshot, isBoardSnapshot, isRecord } from './validation'

export type { BoardCache } from './types'

export const BOARD_CACHE_SCHEMA_VERSION = 1
export const BOARD_CACHE_NAME = `joam-job-boards-v${BOARD_CACHE_SCHEMA_VERSION}`

const CACHE_ENVELOPE_KEYS = ['schemaVersion', 'snapshot'] as const
const CACHE_REQUEST_PATH = `/__joam-cache__/job-boards/v${BOARD_CACHE_SCHEMA_VERSION}`

type BoardCacheEnvelope = {
  schemaVersion: typeof BOARD_CACHE_SCHEMA_VERSION
  snapshot: BoardSnapshot
}

function normalizeHttpOrigin(origin: string): string {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('Invalid cache origin')
    }
    return url.origin
  } catch {
    throw new Error('Cache origin must be an absolute HTTP(S) URL')
  }
}

function hasExactKeys(
  record: Record<string, unknown>,
  expectedKeys: readonly string[],
): boolean {
  const keys = Object.keys(record)
  return (
    keys.length === expectedKeys.length && expectedKeys.every((key) => Object.hasOwn(record, key))
  )
}

function isBoardCacheEnvelope(value: unknown): value is BoardCacheEnvelope {
  return (
    isRecord(value) &&
    hasExactKeys(value, CACHE_ENVELOPE_KEYS) &&
    value.schemaVersion === BOARD_CACHE_SCHEMA_VERSION &&
    isBoardSnapshot(value.snapshot)
  )
}

function boardCacheRequestUrlForOrigin(normalizedOrigin: string, cacheKey: string): string {
  return `${normalizedOrigin}${CACHE_REQUEST_PATH}/${encodeURIComponent(cacheKey)}`
}

export function getBoardCacheRequestUrl(origin: string, cacheKey: string): string {
  return boardCacheRequestUrlForOrigin(normalizeHttpOrigin(origin), cacheKey)
}

export function createCacheStorageBoardCache(
  cacheStorage: CacheStorage,
  origin: string,
): BoardCache {
  const normalizedOrigin = normalizeHttpOrigin(origin)
  let cachePromise: Promise<Cache> | undefined

  function openCache(): Promise<Cache> {
    cachePromise ??= cacheStorage.open(BOARD_CACHE_NAME)
    return cachePromise
  }

  function requestUrl(cacheKey: string): string {
    return boardCacheRequestUrlForOrigin(normalizedOrigin, cacheKey)
  }

  return {
    async read(cacheKey) {
      const cache = await openCache()
      const url = requestUrl(cacheKey)
      const response = await cache.match(url)
      if (response === undefined) return undefined

      let value: unknown
      try {
        value = await response.json()
      } catch {
        await cache.delete(url)
        return undefined
      }

      if (!isBoardCacheEnvelope(value) || value.snapshot.cacheKey !== cacheKey) {
        await cache.delete(url)
        return undefined
      }

      return value.snapshot
    },

    async write(snapshot) {
      const normalizedSnapshot = assertBoardSnapshot(snapshot)
      const envelope: BoardCacheEnvelope = {
        schemaVersion: BOARD_CACHE_SCHEMA_VERSION,
        snapshot: normalizedSnapshot,
      }
      const response = new Response(JSON.stringify(envelope), {
        headers: { 'Content-Type': 'application/json' },
      })
      const cache = await openCache()
      await cache.put(requestUrl(normalizedSnapshot.cacheKey), response)
    },

    async delete(cacheKey) {
      const cache = await openCache()
      await cache.delete(requestUrl(cacheKey))
    },
  }
}
