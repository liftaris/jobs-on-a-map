import { GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION } from './constants'

type AttributionSource = {
  asset?: unknown
  attributions?: unknown
  credits?: unknown
}

const ATTRIBUTION_FIELDS = [
  'attributions',
  'credits',
  'attribution',
  'copyright',
  'html',
  'text',
] as const

function plainText(value: string): string {
  if (typeof DOMParser === 'undefined') {
    return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  }

  const parsed = new DOMParser().parseFromString(value, 'text/html')
  for (const unsafeElement of parsed.querySelectorAll('script, style, template')) {
    unsafeElement.remove()
  }
  return (parsed.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function collectAttributions(value: unknown, output: string[], seen: Set<unknown>): void {
  if (typeof value === 'string') {
    const text = plainText(value)
    if (text) output.push(text)
    return
  }

  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)

  if (Array.isArray(value)) {
    for (const item of value) collectAttributions(item, output, seen)
    return
  }

  const record = value as Record<string, unknown>
  for (const field of ATTRIBUTION_FIELDS) {
    if (field in record) collectAttributions(record[field], output, seen)
  }
}

export function extractTilesetAttribution(tileset: AttributionSource): string {
  const values: string[] = []
  const seen = new Set<unknown>()
  collectAttributions(tileset.asset, values, seen)
  collectAttributions(tileset.attributions, values, seen)
  collectAttributions(tileset.credits, values, seen)

  const unique = values.filter((value, index) =>
    values.findIndex((candidate) => candidate.toLocaleLowerCase() === value.toLocaleLowerCase()) === index,
  )

  return unique.join(' · ') || GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION
}
