import L from 'leaflet'

/** One weighted point on the heatmap. `value` defaults to 1; overlapping
 *  points accumulate, so denser places (more photos) glow hotter. */
export interface HeatPoint {
  lat: number
  lng: number
  value?: number
}

export interface HeatOptions {
  radius?: number
  blur?: number
  minOpacity?: number
  max?: number
  /** Zoom at which `radius` is used as-is. Below it the brush shrinks, above it
   *  it grows, so a point covers a consistent area on the ground instead of a
   *  fixed pixel size (which looks like a giant bubble when zoomed out). */
  refZoom?: number
  /** Clamp the zoom scaling so points never vanish or balloon. */
  minScale?: number
  maxScale?: number
  /** offset 0..1 -> CSS color stops, low intensity to high. */
  gradient?: Record<number, string>
}

const DEFAULT_GRADIENT: Record<number, string> = {
  0.0: 'rgba(41,128,185,0)',
  0.2: '#2980b9',
  0.4: '#16a085',
  0.6: '#f1c40f',
  0.8: '#e67e22',
  1.0: '#e74c3c'
}

// A minimal, dependency-free heatmap layer for Leaflet (canvas overlay). The
// approach mirrors simpleheat: stamp a soft radial brush per point into an
// alpha-accumulating canvas, then recolor by mapping alpha -> gradient palette.
const HeatLayerClass = (L.Layer as unknown as { extend: (o: object) => unknown }).extend({
  initialize(this: any, points: HeatPoint[], options?: HeatOptions) {
    this._points = points || []
    L.Util.setOptions(this, {
      radius: 28,
      blur: 18,
      minOpacity: 0.3,
      max: 1,
      refZoom: 14,
      minScale: 0.25,
      maxScale: 1.4,
      gradient: DEFAULT_GRADIENT,
      ...options
    })
  },

  setPoints(this: any, points: HeatPoint[]) {
    this._points = points || []
    this._redraw()
    return this
  },

  onAdd(this: any, map: L.Map) {
    this._map = map
    if (!this._canvas) this._initCanvas()
    map.getPanes().overlayPane.appendChild(this._canvas)
    map.on('moveend', this._reset, this)
    map.on('resize', this._reset, this) // container resized (invalidateSize)
    // flyTo / dragging move and zoom frame by frame without 'zoomanim': follow
    // them, or the old heatmap trails along at the wrong scale until the end
    map.on('move zoom', this._follow, this)
    if (map.options.zoomAnimation && L.Browser.any3d) {
      map.on('zoomanim', this._animateZoom, this)
    }
    this._reset()
  },

  onRemove(this: any, map: L.Map) {
    map.getPanes().overlayPane.removeChild(this._canvas)
    map.off('moveend', this._reset, this)
    map.off('resize', this._reset, this)
    map.off('zoomanim', this._animateZoom, this)
    map.off('move zoom', this._follow, this)
    if (this._frame) cancelAnimationFrame(this._frame)
    this._frame = null
    this._stopZoomAnim()
  },

  /** Redraw once per animation frame while the map moves. Skipped during a
   *  CSS zoom animation (wheel / +/-), which scales the canvas itself. */
  _follow(this: any) {
    if (this._frame || (this._map as any)._animatingZoom) return
    this._frame = requestAnimationFrame(() => {
      this._frame = null
      if (this._map && !(this._map as any)._animatingZoom) this._reset()
    })
  },

  _initCanvas(this: any) {
    const canvas = (this._canvas = L.DomUtil.create(
      'canvas',
      'leaflet-heat-layer leaflet-layer'
    ) as HTMLCanvasElement)
    const size = this._map.getSize()
    canvas.width = size.x
    canvas.height = size.y
    // No 'leaflet-zoom-animated': zoom animations are redrawn frame by frame
    // (_animateZoom), not stretched with a CSS transform.
    this._ctx = canvas.getContext('2d')
    this._brush = this._buildBrush()
    this._grad = this._buildGradient()
  },

  _buildBrush(this: any): HTMLCanvasElement {
    const r = this.options.radius + this.options.blur
    const brush = document.createElement('canvas')
    brush.width = brush.height = r * 2
    const ctx = brush.getContext('2d')!
    const g = ctx.createRadialGradient(r, r, 0, r, r, r)
    g.addColorStop(0, 'rgba(0,0,0,1)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(r, r, r, 0, Math.PI * 2, true)
    ctx.fill()
    return brush
  },

  _buildGradient(this: any): Uint8ClampedArray {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 256
    const ctx = canvas.getContext('2d')!
    const g = ctx.createLinearGradient(0, 0, 0, 256)
    const stops = this.options.gradient as Record<number, string>
    for (const stop of Object.keys(stops)) g.addColorStop(Number(stop), stops[Number(stop)])
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 1, 256)
    return ctx.getImageData(0, 0, 1, 256).data
  },

  _reset(this: any) {
    const topLeft = this._map.containerPointToLayerPoint([0, 0])
    L.DomUtil.setPosition(this._canvas, topLeft)
    const size = this._map.getSize()
    if (this._canvas.width !== size.x) this._canvas.width = size.x
    if (this._canvas.height !== size.y) this._canvas.height = size.y
    this._redraw()
  },

  /** Wheel / +/- zoom. Leaflet stretches tile layers with a CSS transition;
   *  stretching the heatmap the same way scales the blobs with the zoom and
   *  they jump back to their real size at the end (the brush size is clamped).
   *  Instead redraw every frame: each point moves on the same eased path as
   *  the tiles, and the brush size eases between its start and end sizes. */
  _animateZoom(this: any, e: { zoom: number; center: L.LatLng }) {
    this._stopZoomAnim()
    const map = this._map as L.Map
    const size = map.getSize()
    const half = size.divideBy(2)
    const c1 = map.project(e.center, e.zoom)
    const pts = (this._points as HeatPoint[]).map((p) => {
      const a = map.latLngToContainerPoint([p.lat, p.lng])
      const b = map.project([p.lat, p.lng], e.zoom).subtract(c1).add(half)
      return { ax: a.x, ay: a.y, bx: b.x, by: b.y, p }
    })
    const r0 = this._radiusAt(map.getZoom())
    const r1 = this._radiusAt(e.zoom)
    // Leaflet's zoom transition: 0.25s cubic-bezier(0,0,0.25,1)
    const duration = 250
    const ease = (t: number): number => 1 - Math.pow(1 - t, 3)
    const start = performance.now()
    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / duration)
      const k = ease(t)
      this._draw(
        pts.map((q) => ({ x: q.ax + (q.bx - q.ax) * k, y: q.ay + (q.by - q.ay) * k, p: q.p })),
        r0 + (r1 - r0) * k
      )
      this._zoomFrame = t < 1 ? requestAnimationFrame(step) : null
    }
    this._zoomFrame = requestAnimationFrame(step)
  },

  _stopZoomAnim(this: any) {
    if (this._zoomFrame) cancelAnimationFrame(this._zoomFrame)
    this._zoomFrame = null
  },

  /** Brush radius (px) at a zoom: a point covers a consistent ground area
   *  (each zoom level doubles pixels per metre), clamped so points never
   *  disappear or balloon. */
  _radiusAt(this: any, zoom: number): number {
    const scale = Math.min(
      Math.max(Math.pow(2, zoom - this.options.refZoom), this.options.minScale),
      this.options.maxScale
    )
    return (this.options.radius + this.options.blur) * scale
  },

  _redraw(this: any) {
    if (!this._map || !this._ctx) return
    this._stopZoomAnim()
    const map = this._map as L.Map
    this._draw(
      (this._points as HeatPoint[]).map((p) => {
        const pt = map.latLngToContainerPoint([p.lat, p.lng])
        return { x: pt.x, y: pt.y, p }
      }),
      this._radiusAt(map.getZoom())
    )
  },

  /** Paint points at container positions with brush radius r, then colourise. */
  _draw(this: any, pts: { x: number; y: number; p: HeatPoint }[], r: number) {
    if (!this._map || !this._ctx) return
    const ctx = this._ctx as CanvasRenderingContext2D
    const size = this._map.getSize()
    ctx.clearRect(0, 0, size.x, size.y)
    const max = this.options.max || 1
    const d = r * 2

    for (const { x, y, p } of pts) {
      if (x < -r || y < -r || x > size.x + r || y > size.y + r) continue
      ctx.globalAlpha = Math.min(Math.max((p.value ?? 1) / max, this.options.minOpacity), 1)
      ctx.drawImage(this._brush, x - r, y - r, d, d)
    }
    ctx.globalAlpha = 1

    const img = ctx.getImageData(0, 0, size.x, size.y)
    const data = img.data
    const grad = this._grad as Uint8ClampedArray
    for (let i = 0, len = data.length; i < len; i += 4) {
      const a = data[i + 3]
      if (a) {
        const j = a * 4
        data[i] = grad[j]
        data[i + 1] = grad[j + 1]
        data[i + 2] = grad[j + 2]
      }
    }
    ctx.putImageData(img, 0, 0)
  }
})

export function heatLayer(points: HeatPoint[], options?: HeatOptions): L.Layer {
  return new (HeatLayerClass as any)(points, options)
}
