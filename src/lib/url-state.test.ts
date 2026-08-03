import { describe, expect, it } from 'vitest'
import { parseUrlState, serializeUrlState } from './url-state'


describe('URL search state', () => {
  it('parses supported values', () => {
    expect(parseUrlState('?q=designer&company=asana&view=map')).toEqual({
      query: 'designer',
      companyId: 'asana',
      view: 'map',
    })
  })

  it('ignores unsupported view values and blank parameters', () => {
    expect(parseUrlState('?q=%20&company=&view=grid')).toEqual({
      query: '',
      companyId: undefined,
      view: 'list',
    })
  })

  it('serializes only meaningful state', () => {
    expect(serializeUrlState({ query: ' product ', companyId: undefined, view: 'list' })).toBe('?q=product')
  })
})
