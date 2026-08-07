import { describe, expect, it } from 'vitest'
import { layoutMarkers } from './marker-layout'
import { buildIdentityMapNodes, type IdentityPoint } from './identity-stack-layout'

function point(id: string, x: number, y: number): IdentityPoint {
  return { id, x, y }
}

describe('identity-aware map nodes', () => {
  it('keeps isolated low-zoom identities individual', () => {
    expect(
      buildIdentityMapNodes([point('a', 40, 40), point('b', 300, 300)], { lowZoom: true }),
    ).toEqual([
      { kind: 'company', id: 'company:a', companyId: 'a', memberIds: ['a'], x: 40, y: 40 },
      { kind: 'company', id: 'company:b', companyId: 'b', memberIds: ['b'], x: 300, y: 300 },
    ])
  })

  it('groups colliding identities into visible bounded sibling stacks', () => {
    const points = Array.from({ length: 10 }, (_, index) =>
      point(`company-${String(index).padStart(2, '0')}`, 200 + index, 200),
    )
    const nodes = buildIdentityMapNodes(points, { lowZoom: true, maxStackSize: 4 })

    expect(nodes.map((node) => node.kind)).toEqual(['stack', 'stack', 'stack'])
    expect(nodes.map((node) => node.memberIds.length)).toEqual([4, 4, 2])
    expect(nodes.flatMap((node) => node.memberIds).toSorted()).toEqual(
      points.map(({ id }) => id).toSorted(),
    )
    expect(nodes.every((node) => !node.id.includes('+'))).toBe(true)
  })

  it('is deterministic under reversed input order', () => {
    const points = [point('charlie', 100, 100), point('alpha', 103, 102), point('beta', 105, 99)]
    expect(buildIdentityMapNodes(points, { lowZoom: true })).toEqual(
      buildIdentityMapNodes([...points].reverse(), { lowZoom: true }),
    )
  })

  it('returns individual nodes at high zoom', () => {
    const nodes = buildIdentityMapNodes(
      [point('alpha', 100, 100), point('beta', 102, 102)],
      { lowZoom: false },
    )
    expect(nodes.map((node) => node.kind)).toEqual(['company', 'company'])
  })

  it('expands one low-zoom stack into its individual members', () => {
    const points = [point('alpha', 100, 100), point('beta', 102, 102)]
    const collapsed = buildIdentityMapNodes(points, { lowZoom: true })
    const stack = collapsed[0]
    expect(stack?.kind).toBe('stack')

    const expanded = buildIdentityMapNodes(points, {
      lowZoom: true,
      expandedStackId: stack?.id,
    })
    expect(expanded).toEqual([
      { kind: 'company', id: 'company:alpha', companyId: 'alpha', memberIds: ['alpha'], x: 100, y: 100 },
      { kind: 'company', id: 'company:beta', companyId: 'beta', memberIds: ['beta'], x: 102, y: 102 },
    ])
  })

  it('compresses an exact co-tenant set below the narrow viewport capacity', () => {
    const points = Array.from({ length: 20 }, (_, index) =>
      point(String(index).padStart(2, '0'), 160, 220),
    )
    const nodes = buildIdentityMapNodes(points, { lowZoom: true, maxStackSize: 4 })
    expect(nodes).toHaveLength(5)

    const layouts = layoutMarkers(
      nodes.map(({ id, x, y }) => ({ id, x, y })),
      { width: 320, height: 440 },
      { collisionRadius: 92, viewportPadding: 50 },
    )
    const anchors = new Map(nodes.map((node) => [node.id, node]))
    const centers = layouts.map((layout) => ({
      x: anchors.get(layout.id)!.x + layout.offsetX,
      y: anchors.get(layout.id)!.y + layout.offsetY,
    }))

    for (const center of centers) {
      expect(center.x).toBeGreaterThanOrEqual(43.99)
      expect(center.x).toBeLessThanOrEqual(276.01)
      expect(center.y).toBeGreaterThanOrEqual(24.99)
      expect(center.y).toBeLessThanOrEqual(395.01)
    }
    for (let left = 0; left < centers.length; left += 1) {
      for (let right = left + 1; right < centers.length; right += 1) {
        const a = centers[left]!
        const b = centers[right]!
        expect(Math.abs(a.x - b.x) >= 87.98 || Math.abs(a.y - b.y) >= 49.98).toBe(true)
      }
    }
  })
})
