import type { JsonField, JsonRecord } from '../../src/data/types'

export type RefreshQueueMessage = {
  runId: string
  companyId: string
}

export class RefreshQueueMessageValidationError extends Error {
  constructor() {
    super('Invalid refresh Queue message')
    this.name = 'RefreshQueueMessageValidationError'
  }
}

function isPlainRecord(value: JsonField): value is JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isIdentifier(value: JsonField): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128
}

export function parseRefreshQueueMessage(value: JsonField): RefreshQueueMessage {
  if (!isPlainRecord(value)) throw new RefreshQueueMessageValidationError()
  const keys = Object.keys(value)
  if (
    keys.length !== 2 ||
    !keys.includes('runId') ||
    !keys.includes('companyId') ||
    !isIdentifier(value.runId) ||
    !isIdentifier(value.companyId)
  ) {
    throw new RefreshQueueMessageValidationError()
  }

  return { runId: value.runId, companyId: value.companyId }
}
