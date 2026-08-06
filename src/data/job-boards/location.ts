const NYC_LOCATION_PATTERN = /\b(?:new york|nyc|manhattan)\b/i

export function findEligibleNycLocation(labels: readonly string[]): string | undefined {
  return labels.find((label) => NYC_LOCATION_PATTERN.test(label))
}
