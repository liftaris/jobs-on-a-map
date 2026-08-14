import { describe, expect, it } from 'vitest'
import { addressesAgree } from './address-match'

describe('addressesAgree', () => {
  it('accepts equivalent complete addresses', () => {
    expect(addressesAgree(
      '120 Broadway, New York, NY 10271, USA',
      '120 Broadway, New York, NY 10271',
    )).toBe(true)
    expect(addressesAgree(
      '114 Crosby St, New York, NY 10012',
      '114 Crosby Street, New York, NY 10012',
    )).toBe(true)
  })

  it.each([
    ['120 Broadway, New York, NY 10271', '20 Broadway, New York, NY 10271'],
    ['120 Broadway, New York, NY 10271', '120 Broadway, New York, NY 10012'],
    ['120 Broadway, Brooklyn, NY 10271', '120 Broadway, New York, NY 10271'],
    ['120 Broad Street, New York, NY 10271', '120 Broadway, New York, NY 10271'],
  ])('rejects a component mismatch between %s and %s', (actual, expected) => {
    expect(addressesAgree(actual, expected)).toBe(false)
  })

  it.each([
    'Broadway, New York, NY 10271',
    '120 Broadway, New York, NY',
    '120 Broadway, NY 10271',
  ])('rejects an incomplete address: %s', (actual) => {
    expect(addressesAgree(actual, '120 Broadway, New York, NY 10271')).toBe(false)
  })
})
