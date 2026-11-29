import { describe, expect, it } from 'vitest'
import {
  STEP,
  STRIP_PAD,
  TILE_W,
  centredIndex,
  escapeHtml,
  geoCountLabel,
  scrollLeftFor,
  stripWidth,
  tileLeft,
  visibleRange
} from './placesStrip'

describe('filmstrip windowing', () => {
  it('renders only the visible tiles (plus overscan), not all of them', () => {
    const [first, last] = visibleRange(0, 1000, 50000, 0)
    expect(first).toBe(0)
    expect(last - first + 1).toBeLessThan(15) // ~10 tiles fit in 1000px
  })

  it('moves the window with the scroll position', () => {
    const [first] = visibleRange(tileLeft(1000), 800, 50000, 0)
    expect(first).toBe(1000)
  })

  it('clamps at both ends', () => {
    expect(visibleRange(0, 800, 5)).toEqual([0, 4])
    expect(visibleRange(1e9, 800, 5)).toEqual([4, 4])
    expect(visibleRange(0, 800, 0)).toEqual([0, -1])
  })

  it('every photo is reachable by scrolling, including the first and last', () => {
    const vw = 900
    for (const n of [12, 10000]) {
      for (const i of [0, 1, 3, Math.floor(n / 2), n - 2, n - 1]) {
        expect(centredIndex(scrollLeftFor(i, vw, n), vw, n)).toBe(i)
      }
      expect(centredIndex(0, vw, n)).toBe(0)
      expect(centredIndex(stripWidth(n) - vw, vw, n)).toBe(n - 1)
    }
  })

  it('keeps the selected tile on screen', () => {
    const vw = 900
    for (const i of [0, 5, 500, 9999]) {
      const left = scrollLeftFor(i, vw, 10000)
      expect(tileLeft(i)).toBeGreaterThanOrEqual(left)
      expect(tileLeft(i) + TILE_W).toBeLessThanOrEqual(left + vw)
    }
  })

  it('never scrolls past the ends', () => {
    expect(scrollLeftFor(0, 900, 100)).toBe(0)
    expect(scrollLeftFor(99, 900, 100)).toBeCloseTo(stripWidth(100) - 900)
    expect(scrollLeftFor(3, 900, 3)).toBe(0) // everything fits
  })

  it('has consistent geometry', () => {
    expect(tileLeft(0)).toBe(STRIP_PAD)
    expect(tileLeft(2) - tileLeft(1)).toBe(STEP)
    expect(stripWidth(1)).toBe(STRIP_PAD * 2 + TILE_W)
  })
})

describe('escapeHtml (Leaflet tooltips are innerHTML)', () => {
  it('neutralises markup in file names', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>.jpg')).toBe(
      '&lt;img src=x onerror=alert(1)&gt;.jpg'
    )
    expect(escapeHtml(`a&b "c" 'd'`)).toBe('a&amp;b &quot;c&quot; &#39;d&#39;')
    expect(escapeHtml('IMG_2021.jpg')).toBe('IMG_2021.jpg')
  })
})

describe('geoCountLabel', () => {
  it('says when not every photo is shown', () => {
    expect(geoCountLabel(5000, 7400)).toMatch(/5,?000 of 7,?400 geotagged/)
    expect(geoCountLabel(12, 12)).toBe('12 geotagged')
  })
})
