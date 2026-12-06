import { describe, expect, it } from 'vitest'
import { fitTransform } from './ForceGraph'

describe('fitTransform', () => {
  it('centres the graph and fits it inside the box', () => {
    const items = [
      { x: -500, y: -100, r: 20 },
      { x: 700, y: 300, r: 20 }
    ]
    const { zoom, pan } = fitTransform(items, 1200, 600)
    // every node (plus label margin) lands inside the box
    for (const it of items) {
      const sx = 600 + pan.x + it.x * zoom
      const sy = 300 + pan.y + it.y * zoom
      expect(sx).toBeGreaterThan(0)
      expect(sx).toBeLessThan(1200)
      expect(sy).toBeGreaterThan(0)
      expect(sy).toBeLessThan(600)
    }
    // midpoint of the content sits at the centre of the box
    expect(pan.x + 100 * zoom).toBeCloseTo(0)
  })

  it('does not blow a tiny graph up past the max zoom', () => {
    expect(fitTransform([{ x: 0, y: 0, r: 16 }], 1200, 600).zoom).toBe(1.4)
  })

  it('handles an empty graph', () => {
    expect(fitTransform([], 800, 600)).toEqual({ zoom: 1, pan: { x: 0, y: 0 } })
  })
})
