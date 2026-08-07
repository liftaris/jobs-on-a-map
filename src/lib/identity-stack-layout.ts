export type IdentityPoint = {
  id: string
  x: number
  y: number
}

export type CompanyIdentityNode = {
  kind: 'company'
  id: string
  companyId: string
  memberIds: [string]
  x: number
  y: number
}

export type IdentityStackNode = {
  kind: 'stack'
  id: string
  memberIds: string[]
  x: number
  y: number
}

export type IdentityMapNode = CompanyIdentityNode | IdentityStackNode

export type IdentityStackLayoutOptions = {
  lowZoom: boolean
  collisionRadius?: number
  maxStackSize?: number
  expandedStackId?: string
}

class DisjointSet {
  private readonly parents: number[]

  constructor(size: number) {
    this.parents = Array.from({ length: size }, (_, index) => index)
  }

  find(index: number): number {
    const parent = this.parents[index]
    if (parent === undefined || parent === index) return index
    const root = this.find(parent)
    this.parents[index] = root
    return root
  }

  union(left: number, right: number): void {
    const leftRoot = this.find(left)
    const rightRoot = this.find(right)
    if (leftRoot === rightRoot) return
    this.parents[Math.max(leftRoot, rightRoot)] = Math.min(leftRoot, rightRoot)
  }
}

function companyNode(point: IdentityPoint): CompanyIdentityNode {
  return {
    kind: 'company',
    id: `company:${point.id}`,
    companyId: point.id,
    memberIds: [point.id],
    x: point.x,
    y: point.y,
  }
}

function stackId(memberIds: readonly string[]): string {
  return `stack:${memberIds.join('|')}`
}

function stackNode(points: readonly IdentityPoint[]): IdentityStackNode {
  const memberIds = points.map(({ id }) => id)
  return {
    kind: 'stack',
    id: stackId(memberIds),
    memberIds,
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  }
}

export function buildIdentityMapNodes(
  identityPoints: readonly IdentityPoint[],
  options: IdentityStackLayoutOptions,
): IdentityMapNode[] {
  const points = identityPoints.toSorted((left, right) => left.id.localeCompare(right.id))
  if (!options.lowZoom) return points.map(companyNode)

  const collisionRadius = options.collisionRadius ?? 92
  const maxStackSize = options.maxStackSize ?? 4
  if (!Number.isSafeInteger(maxStackSize) || maxStackSize < 2) {
    throw new Error('Identity stack size must be an integer of at least two.')
  }

  const sets = new DisjointSet(points.length)
  for (let left = 0; left < points.length; left += 1) {
    for (let right = left + 1; right < points.length; right += 1) {
      const a = points[left]
      const b = points[right]
      if (!a || !b) continue
      if (Math.hypot(a.x - b.x, a.y - b.y) <= collisionRadius) sets.union(left, right)
    }
  }

  const groups = new Map<number, IdentityPoint[]>()
  points.forEach((point, index) => {
    const root = sets.find(index)
    groups.set(root, [...(groups.get(root) ?? []), point])
  })

  const nodes: IdentityMapNode[] = []
  for (const group of groups.values()) {
    if (group.length === 1) {
      const only = group[0]
      if (only) nodes.push(companyNode(only))
      continue
    }

    for (let offset = 0; offset < group.length; offset += maxStackSize) {
      const chunk = group.slice(offset, offset + maxStackSize)
      const stack = stackNode(chunk)
      if (stack.id === options.expandedStackId) {
        nodes.push(...chunk.map(companyNode))
      } else {
        nodes.push(stack)
      }
    }
  }

  return nodes.toSorted((left, right) => left.id.localeCompare(right.id))
}