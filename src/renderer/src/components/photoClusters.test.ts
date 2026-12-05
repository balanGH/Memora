import { describe, expect, it } from 'vitest'
import { clusterPoints, countLabel } from './photoClusters'

describe('clusterPoints', () => {
  it('groups photos closer than the radius; the first in order is the cover', () => {
    const c = clusterPoints(
      [
        { x: 100, y: 100, i: 0 },
        { x: 400, y: 100, i: 1 },
        { x: 110, y: 104, i: 2 },
        { x: 95, y: 98, i: 3 }
      ],
      30
    )
    expect(c).toHaveLength(2)
    const big = c.find((x) => x.members.length === 3)!
    expect(big.cover).toBe(0)
    expect(big.members).toEqual([0, 2, 3])
    expect(big.x).toBeCloseTo((100 + 110 + 95) / 3)
    expect(c.find((x) => x.members.length === 1)!.cover).toBe(1)
  })

  it('joins neighbours across grid cell borders', () => {
    const c = clusterPoints(
      [
        { x: 59, y: 59, i: 0 },
        { x: 61, y: 61, i: 1 }
      ],
      30
    )
    expect(c).toHaveLength(1)
  })

  it('keeps photos apart when they are further than the radius', () => {
    expect(clusterPoints([{ x: 0, y: 0, i: 0 }, { x: 31, y: 0, i: 1 }], 30)).toHaveLength(2)
    expect(clusterPoints([], 30)).toEqual([])
  })

  it('stays linear for many photos at one spot', () => {
    const pts = Array.from({ length: 20000 }, (_, i) => ({ x: 500 + (i % 7), y: 500, i }))
    const t = performance.now()
    const c = clusterPoints(pts, 40)
    expect(c).toHaveLength(1)
    expect(c[0].members).toHaveLength(20000)
    expect(performance.now() - t).toBeLessThan(500)
  })
})

describe('countLabel', () => {
  it('shortens big counts', () => {
    expect(countLabel(7)).toBe('7')
    expect(countLabel(999)).toBe('999')
    expect(countLabel(1000)).toBe('1k')
    expect(countLabel(1250)).toBe('1.3k')
    expect(countLabel(23400)).toBe('23k')
  })
})
