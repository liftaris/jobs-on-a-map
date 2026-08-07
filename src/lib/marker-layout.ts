export type MarkerPoint = {
  id: string
  x: number
  y: number
}

export type ViewportSize = {
  width: number
  height: number
}

export type MarkerLayoutOptions = {
  collisionRadius?: number
  selectedId?: string
  viewportPadding?: number
  reservedTopRight?: { width: number; height: number }
}

export type MarkerLayout = {
  id: string
  offsetX: number
  offsetY: number
  groupSize: number
  priority?: 'selected'
}

class DisjointSet {
  private readonly parent: number[]

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, index) => index)
  }

  find(value: number): number {
    const parent = this.parent[value]
    if (parent === undefined || parent === value) return value
    const root = this.find(parent)
    this.parent[value] = root
    return root
  }

  union(left: number, right: number): void {
    const leftRoot = this.find(left)
    const rightRoot = this.find(right)
    if (leftRoot === rightRoot) return
    this.parent[Math.max(leftRoot, rightRoot)] = Math.min(leftRoot, rightRoot)
  }
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100
}

type ConstellationPoint = { x: number; y: number }

function requiredRingRadius(count: number, spacing: number): number {
  if (count <= 1) return 0
  return spacing / (2 * Math.sin(Math.PI / count))
}

function makeRing(
  count: number,
  radius: number,
  startAngle = -Math.PI / 2,
): ConstellationPoint[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = startAngle + (index * Math.PI * 2) / count
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
  })
}

function constellationPoints(count: number, spacing = 100): ConstellationPoint[] {
  if (count <= 8) {
    return makeRing(count, requiredRingRadius(count, spacing))
  }

  const innerCount = count <= 12 ? 6 : 8
  const outerCount = count - innerCount
  const innerRadius = requiredRingRadius(innerCount, spacing)
  const outerRadius = Math.max(
    innerRadius + spacing,
    requiredRingRadius(outerCount, spacing),
  )

  return [
    ...makeRing(innerCount, innerRadius),
    ...makeRing(outerCount, outerRadius, -Math.PI / 2 + Math.PI / outerCount),
  ]
}

function resolveGlobalCollisions(
  layouts: MarkerLayout[],
  pointById: Map<string, MarkerPoint>,
  viewport: ViewportSize,
  _padding: number,
  reservedTopRight?: { width: number; height: number },
): MarkerLayout[] {
  const markerWidthWithGap = 88
  const markerHeightWithGap = 56
  const minimumX = 44
  const maximumX = Math.max(minimumX, viewport.width - 44)
  const minimumY = 25
  const maximumY = Math.max(minimumY, viewport.height - 45)
  const targets = layouts.map((layout) => {
    const anchor = pointById.get(layout.id)
    return {
      layout,
      anchor,
      preferredX: (anchor?.x ?? 0) + layout.offsetX,
      preferredY: (anchor?.y ?? 0) + layout.offsetY,
    }
  })
  const overlapsReservedControl = (x: number, y: number): boolean =>
    reservedTopRight !== undefined &&
    x + markerWidthWithGap / 2 > viewport.width - reservedTopRight.width &&
    y - markerHeightWithGap / 2 < reservedTopRight.height
  const needsPacking = targets.some((target, index) => {
    const outside =
      target.preferredX < minimumX ||
      target.preferredX > maximumX ||
      target.preferredY < minimumY ||
      target.preferredY > maximumY
    if (outside || overlapsReservedControl(target.preferredX, target.preferredY)) return true
    return targets.slice(index + 1).some(
      (other) =>
        Math.abs(target.preferredX - other.preferredX) < markerWidthWithGap &&
        Math.abs(target.preferredY - other.preferredY) < markerHeightWithGap,
    )
  })

  if (!needsPacking) {
    return layouts.toSorted((left, right) => left.id.localeCompare(right.id))
  }

  const grid: ConstellationPoint[] = []
  let row = 0
  for (let y = minimumY; y <= maximumY; y += markerHeightWithGap, row += 1) {
    const rowOffset = row % 2 === 0 ? 0 : markerWidthWithGap / 2
    for (let x = minimumX + rowOffset; x <= maximumX; x += markerWidthWithGap) {
      if (!overlapsReservedControl(x, y)) grid.push({ x, y })
    }
  }
  if (grid.length < targets.length) {
    throw new Error('Map viewport is too small to place every company marker without overlap.')
  }

  const usedGridIndexes = new Set<number>()
  const resolved = targets
    .toSorted((left, right) => {
      if (left.layout.priority === 'selected') return -1
      if (right.layout.priority === 'selected') return 1
      if (left.preferredY !== right.preferredY) return left.preferredY - right.preferredY
      if (left.preferredX !== right.preferredX) return left.preferredX - right.preferredX
      return left.layout.id.localeCompare(right.layout.id)
    })
    .map(({ layout, anchor, preferredX, preferredY }) => {
      const candidates = grid
        .map((candidate, index) => ({ candidate, index }))
        .filter(({ index }) => !usedGridIndexes.has(index))
        .toSorted((left, right) => {
          const leftDistance = Math.hypot(
            left.candidate.x - preferredX,
            left.candidate.y - preferredY,
          )
          const rightDistance = Math.hypot(
            right.candidate.x - preferredX,
            right.candidate.y - preferredY,
          )
          if (leftDistance !== rightDistance) return leftDistance - rightDistance
          return left.index - right.index
        })
      const chosen = candidates[0]!
      usedGridIndexes.add(chosen.index)
      return {
        ...layout,
        offsetX: rounded(chosen.candidate.x - (anchor?.x ?? 0)),
        offsetY: rounded(chosen.candidate.y - (anchor?.y ?? 0)),
      }
    })

  return resolved.toSorted((left, right) => left.id.localeCompare(right.id))
}

export function layoutMarkers(
  markerPoints: MarkerPoint[],
  viewport: ViewportSize,
  options: MarkerLayoutOptions = {},
): MarkerLayout[] {
  const points = markerPoints.toSorted((left, right) => left.id.localeCompare(right.id))
  const collisionRadius = options.collisionRadius ?? 58
  const padding = options.viewportPadding ?? 32
  const sets = new DisjointSet(points.length)

  for (let left = 0; left < points.length; left += 1) {
    for (let right = left + 1; right < points.length; right += 1) {
      const a = points[left]
      const b = points[right]
      if (!a || !b) continue
      if (Math.hypot(a.x - b.x, a.y - b.y) <= collisionRadius) sets.union(left, right)
    }
  }

  const groups = new Map<number, MarkerPoint[]>()
  points.forEach((point, index) => {
    const root = sets.find(index)
    groups.set(root, [...(groups.get(root) ?? []), point])
  })

  const output: MarkerLayout[] = []
  for (const group of groups.values()) {
    const ordered = group.toSorted((left, right) => {
      if (left.id === options.selectedId) return -1
      if (right.id === options.selectedId) return 1
      return left.id.localeCompare(right.id)
    })

    if (ordered.length === 1) {
      const only = ordered[0]
      if (only) output.push({ id: only.id, offsetX: 0, offsetY: 0, groupSize: 1 })
      continue
    }

    const centerX = ordered.reduce((sum, point) => sum + point.x, 0) / ordered.length
    const centerY = ordered.reduce((sum, point) => sum + point.y, 0) / ordered.length
    const constellation = constellationPoints(ordered.length)
    const rawTargets = constellation.map((position) => ({
      x: centerX + position.x,
      y: centerY + position.y,
    }))
    const minX = Math.min(...rawTargets.map((target) => target.x))
    const maxX = Math.max(...rawTargets.map((target) => target.x))
    const minY = Math.min(...rawTargets.map((target) => target.y))
    const maxY = Math.max(...rawTargets.map((target) => target.y))
    const shiftX =
      minX < padding
        ? padding - minX
        : maxX > viewport.width - padding
          ? viewport.width - padding - maxX
          : 0
    const shiftY =
      minY < padding
        ? padding - minY
        : maxY > viewport.height - padding
          ? viewport.height - padding - maxY
          : 0

    ordered.forEach((point, index) => {
      const target = rawTargets[index]
      if (!target) return
      const layout: MarkerLayout = {
        id: point.id,
        offsetX: rounded(target.x + shiftX - point.x),
        offsetY: rounded(target.y + shiftY - point.y),
        groupSize: ordered.length,
      }
      if (point.id === options.selectedId) layout.priority = 'selected'
      output.push(layout)
    })
  }

  return resolveGlobalCollisions(
    output,
    new Map(points.map((point) => [point.id, point])),
    viewport,
    padding,
    options.reservedTopRight,
  )
}
