import { describe, expect, it } from 'vitest'
import { layoutMarkers, type MarkerPoint } from './marker-layout'

const viewport = { width: 1200, height: 800 }

function point(id: string, x: number, y: number): MarkerPoint {
  return { id, x, y }
}

describe('layoutMarkers', () => {
  it('keeps isolated markers on their geographic anchors', () => {
    expect(layoutMarkers([point('a', 100, 100), point('b', 500, 500)], viewport)).toEqual([
      { id: 'a', offsetX: 0, offsetY: 0, groupSize: 1 },
      { id: 'b', offsetX: 0, offsetY: 0, groupSize: 1 },
    ])
  })

  it('fans colliding markers into a visible constellation', () => {
    const result = layoutMarkers(
      [point('a', 100, 100), point('b', 105, 104), point('c', 110, 108)],
      viewport,
    )
    expect(result.every((item) => item.groupSize === 3)).toBe(true)
    expect(new Set(result.map((item) => `${item.offsetX},${item.offsetY}`)).size).toBe(3)
  })

  it('is deterministic regardless of input order', () => {
    const points = [point('c', 103, 106), point('a', 100, 100), point('b', 105, 103)]
    expect(layoutMarkers(points, viewport)).toEqual(layoutMarkers([...points].reverse(), viewport))
  })

  it('keeps the selected marker first in the constellation', () => {
    const result = layoutMarkers(
      [point('a', 100, 100), point('b', 105, 103)],
      viewport,
      { selectedId: 'b' },
    )
    expect(result.find((item) => item.id === 'b')?.priority).toBe('selected')
  })

  it('uses two rings for large collision groups', () => {
    const points = Array.from({ length: 12 }, (_, index) => point(String(index), 400 + index, 300))
    const result = layoutMarkers(points, viewport)
    expect(result).toHaveLength(12)
    expect(Math.max(...result.map((item) => Math.hypot(item.offsetX, item.offsetY)))).toBeGreaterThan(50)
  })

  it('keeps dense logo/count marker rectangles separated', () => {
    const points = Array.from({ length: 12 }, (_, index) => point(String(index), 400, 300))
    const result = layoutMarkers(points, viewport)
    const targets = result.map((item) => ({
      x: 400 + item.offsetX,
      y: 300 + item.offsetY,
    }))

    for (let left = 0; left < targets.length; left += 1) {
      for (let right = left + 1; right < targets.length; right += 1) {
        const a = targets[left]!
        const b = targets[right]!
        const separatedHorizontally = Math.abs(a.x - b.x) >= 88
        const separatedVertically = Math.abs(a.y - b.y) >= 56
        expect(separatedHorizontally || separatedVertically).toBe(true)
      }
    }
  })

  it('resolves collisions introduced between neighboring constellation groups', () => {
    const points = [
      point('a', 300, 300),
      point('b', 305, 300),
      point('c', 390, 300),
      point('d', 395, 300),
    ]
    const byId = new Map(points.map((item) => [item.id, item]))
    const result = layoutMarkers(points, viewport, { collisionRadius: 58 })
    const targets = result.map((item) => ({
      id: item.id,
      x: byId.get(item.id)!.x + item.offsetX,
      y: byId.get(item.id)!.y + item.offsetY,
    }))

    for (let left = 0; left < targets.length; left += 1) {
      for (let right = left + 1; right < targets.length; right += 1) {
        const a = targets[left]!
        const b = targets[right]!
        expect(
          Math.abs(a.x - b.x) >= 87.98 || Math.abs(a.y - b.y) >= 49.98,
        ).toBe(true)
      }
    }
  })

  it('packs twenty co-tenants without overlap in a mobile viewport', () => {
    const mobileViewport = { width: 412, height: 750 }
    const points = Array.from({ length: 20 }, (_, index) =>
      point(String(index).padStart(2, '0'), 206, 375),
    )
    const result = layoutMarkers(points, mobileViewport, {
      collisionRadius: 92,
      viewportPadding: 50,
    })
    const targets = result.map((item) => ({
      x: 206 + item.offsetX,
      y: 375 + item.offsetY,
    }))

    for (let left = 0; left < targets.length; left += 1) {
      for (let right = left + 1; right < targets.length; right += 1) {
        const a = targets[left]!
        const b = targets[right]!
        expect(
          Math.abs(a.x - b.x) >= 87.98 || Math.abs(a.y - b.y) >= 49.98,
        ).toBe(true)
      }
    }
  })

  it('keeps marker geometry clear of a reserved top-right control region', () => {
    const mobileViewport = { width: 412, height: 750 }
    const anchor = point('near-controls', 390, 30)
    const [layout] = layoutMarkers([anchor], mobileViewport, {
      reservedTopRight: { width: 72, height: 100 },
    })
    const target = {
      x: anchor.x + (layout?.offsetX ?? 0),
      y: anchor.y + (layout?.offsetY ?? 0),
    }

    expect(target.x + 44 <= 340 || target.y - 25 >= 100).toBe(true)
  })

  it('keeps randomized mobile camera layouts in-bounds and non-overlapping', () => {
    const mobileViewport = { width: 412, height: 750 }
    let seed = 0x5eed1234
    const random = () => {
      seed = (1_664_525 * seed + 1_013_904_223) >>> 0
      return seed / 4_294_967_296
    }

    for (let trial = 0; trial < 120; trial += 1) {
      const points = Array.from({ length: 20 }, (_, index) =>
        point(
          String(index).padStart(2, '0'),
          50 + random() * 312,
          50 + random() * 650,
        ),
      )
      const anchors = new Map(points.map((item) => [item.id, item]))
      const result = layoutMarkers(points, mobileViewport, {
        collisionRadius: 92,
        viewportPadding: 50,
      })
      const targets = result.map((item) => ({
        x: anchors.get(item.id)!.x + item.offsetX,
        y: anchors.get(item.id)!.y + item.offsetY,
      }))

      for (const target of targets) {
        expect(target.x).toBeGreaterThanOrEqual(43.99)
        expect(target.x).toBeLessThanOrEqual(368.01)
        expect(target.y).toBeGreaterThanOrEqual(24.99)
        expect(target.y).toBeLessThanOrEqual(705.01)
      }
      for (let left = 0; left < targets.length; left += 1) {
        for (let right = left + 1; right < targets.length; right += 1) {
          const a = targets[left]!
          const b = targets[right]!
          expect(
            Math.abs(a.x - b.x) >= 87.98 || Math.abs(a.y - b.y) >= 49.98,
          ).toBe(true)
        }
      }
    }
  })
})
