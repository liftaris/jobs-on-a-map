const streetTokens = new Map([
  ['avenue', 'ave'],
  ['boulevard', 'blvd'],
  ['court', 'ct'],
  ['drive', 'dr'],
  ['east', 'e'],
  ['lane', 'ln'],
  ['parkway', 'pkwy'],
  ['place', 'pl'],
  ['plaza', 'plz'],
  ['road', 'rd'],
  ['street', 'st'],
  ['west', 'w'],
  ['north', 'n'],
  ['south', 's'],
])

type AddressComponents = {
  houseNumber: string
  street: string
  locality: string
  postalCode: string
}

function normalizedWords(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((token) => streetTokens.get(token) ?? token)
    .join(' ')
}

function addressComponents(value: string): AddressComponents | null {
  const segments = value
    .split(',')
    .map((segment) => segment.trim())
    .filter(Boolean)
  const streetMatch = segments[0]?.match(/^(\d+(?:-\d+)?[a-z]?)\s+(.+)$/i)
  if (!streetMatch?.[1] || !streetMatch[2]) return null

  const stateIndex = segments.findIndex((segment) => /^(?:ny|new york)\s+\d{5}(?:-\d{4})?$/i.test(segment))
  if (stateIndex < 1) return null
  const postalCode = segments[stateIndex]?.match(/\b(\d{5})(?:-\d{4})?\b/)?.[1]
  const locality = segments[stateIndex - 1]
  if (!postalCode || !locality) return null

  const street = streetMatch[2]
    .replace(/\b(?:suite|ste|floor|fl)\s+[a-z0-9-]+.*$/i, '')
    .trim()
  if (!street) return null

  return {
    houseNumber: streetMatch[1].toLowerCase(),
    street: normalizedWords(street),
    locality: normalizedWords(locality),
    postalCode,
  }
}

export function addressesAgree(left: string, right: string): boolean {
  const leftAddress = addressComponents(left)
  const rightAddress = addressComponents(right)
  return leftAddress !== null && rightAddress !== null && (
    leftAddress.houseNumber === rightAddress.houseNumber &&
    leftAddress.street === rightAddress.street &&
    leftAddress.locality === rightAddress.locality &&
    leftAddress.postalCode === rightAddress.postalCode
  )
}
