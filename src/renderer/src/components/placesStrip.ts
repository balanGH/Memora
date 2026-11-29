/**
 * Pure helpers for the Places filmstrip (virtualised: only the visible tiles
 * are rendered, so libraries with tens of thousands of geotagged photos stay
 * fast) and for safe Leaflet tooltip HTML. Tested in placesStrip.test.ts.
 */

/** Every filmstrip tile has the same footprint, which makes windowing exact. */
export const TILE_W = 92
export const TILE_GAP = 8
export const STEP = TILE_W + TILE_GAP
export const STRIP_PAD = 24

/** Total scrollable width for n tiles. */
export function stripWidth(n: number): number {
  return n <= 0 ? 0 : STRIP_PAD * 2 + n * STEP - TILE_GAP
}

/** Left offset of tile i inside the strip. */
export function tileLeft(i: number): number {
  return STRIP_PAD + i * STEP
}

/** Index range [first, last] to render for the viewport, plus overscan. */
export function visibleRange(
  scrollLeft: number,
  viewportWidth: number,
  n: number,
  overscan = 8
): [number, number] {
  if (n <= 0) return [0, -1]
  const first = Math.floor((scrollLeft - STRIP_PAD) / STEP) - overscan
  const last = Math.ceil((scrollLeft + viewportWidth - STRIP_PAD) / STEP) + overscan
  return [Math.min(n - 1, Math.max(0, first)), Math.min(n - 1, Math.max(0, last))]
}

/**
 * The "current" photo for a scroll position. Mapped across the whole scroll
 * range (not "tile under the centre line"): at the far left nothing can be
 * centred, so a centre-based pick would make the first few photos
 * unreachable by scrolling. Fully left = first photo, fully right = last,
 * roughly centred in between. Inverse of ``scrollLeftFor``.
 */
export function centredIndex(scrollLeft: number, viewportWidth: number, n: number): number {
  if (n <= 0) return -1
  const max = stripWidth(n) - viewportWidth
  if (max <= 0 || n === 1) {
    const i = Math.round((scrollLeft + viewportWidth / 2 - STRIP_PAD - TILE_W / 2) / STEP)
    return Math.min(n - 1, Math.max(0, i))
  }
  const t = Math.min(1, Math.max(0, scrollLeft / max))
  return Math.round(t * (n - 1))
}

/** scrollLeft that selects/shows tile i (clamped to the scrollable range). */
export function scrollLeftFor(i: number, viewportWidth: number, n: number): number {
  const max = stripWidth(n) - viewportWidth
  if (max <= 0 || n <= 1) return 0
  return (Math.min(n - 1, Math.max(0, i)) / (n - 1)) * max
}

/** Escape text for Leaflet tooltips, which treat string content as HTML. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Chip text: never hide that the map shows fewer photos than exist. */
export function geoCountLabel(shown: number, total: number): string {
  return total > shown ? `${shown.toLocaleString()} of ${total.toLocaleString()} geotagged` : `${shown.toLocaleString()} geotagged`
}
