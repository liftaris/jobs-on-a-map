export type MobileView = 'list' | 'map'

export type UrlState = {
  query: string
  companyId?: string
  view: MobileView
}

export function parseUrlState(search: string): UrlState {
  const params = new URLSearchParams(search)
  const query = (params.get('q') ?? '').trim()
  const companyId = (params.get('company') ?? '').trim() || undefined
  const requestedView = params.get('view')
  const view: MobileView = requestedView === 'map' ? 'map' : 'list'

  return { query, companyId, view }
}

export function serializeUrlState(state: UrlState): string {
  const params = new URLSearchParams()
  const query = state.query.trim()
  if (query) params.set('q', query)
  if (state.companyId) params.set('company', state.companyId)
  if (state.view === 'map') params.set('view', 'map')
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}
