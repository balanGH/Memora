import { useCallback, useEffect, useRef, useState } from 'react'
import { personFaceUrl } from '../api/client'

export interface GNode {
  id: number
  name: string | null
  photo_count?: number
}
export interface GEdge {
  id: number
  a: number
  b: number
  label: string
  directed: boolean
  /** Precomputed colour (wins over the edgeColor callback). */
  color?: string
}

interface Props {
  nodes: GNode[]
  edges: GEdge[]
  onOpen: (id: number) => void
  edgeColor?: (label: string) => string
  /** People to ring (e.g. search matches). */
  highlight?: Set<number>
  /** person whose connections are pinned as highlighted (single click) */
  selectedId?: number | null
  /** single click selects / deselects (null = clear); double click opens */
  onSelect?: (id: number | null) => void
  /** Bump this to recenter the view (reset pan/zoom) and re-settle the layout. */
  resetSignal?: number
  /** 'force' = physics graph; 'tree' = layered generations (parent above child). */
  layout?: 'force' | 'tree'
  /** on-screen height in px (default: the native 620) */
  height?: number
}

/** Layered tree layout: directed (parent->child) edges set generations; nodes
 *  joined only by undirected links (spouse/sibling/friend) share a level. */
function treeLayout(nodes: GNode[], edges: GEdge[]): Map<number, { x: number; y: number }> {
  const ids = nodes.map((n) => n.id)
  const level = new Map<number, number>(ids.map((id) => [id, 0]))

  // Longest-path levelling along parent->child edges.
  for (let iter = 0; iter < ids.length + 1; iter++) {
    let changed = false
    for (const e of edges) {
      if (!e.directed) continue
      const nl = (level.get(e.a) ?? 0) + 1
      if (nl > (level.get(e.b) ?? 0)) {
        level.set(e.b, nl)
        changed = true
      }
    }
    if (!changed) break
  }
  // Pull same-level relations (friend/sibling/spouse) onto one row.
  for (let iter = 0; iter < ids.length + 1; iter++) {
    let changed = false
    for (const e of edges) {
      if (e.directed) continue
      const m = Math.max(level.get(e.a) ?? 0, level.get(e.b) ?? 0)
      if ((level.get(e.a) ?? 0) !== m) {
        level.set(e.a, m)
        changed = true
      }
      if ((level.get(e.b) ?? 0) !== m) {
        level.set(e.b, m)
        changed = true
      }
    }
    if (!changed) break
  }

  const byLevel = new Map<number, number[]>()
  ids.forEach((id) => {
    const l = level.get(id) ?? 0
    if (!byLevel.has(l)) byLevel.set(l, [])
    byLevel.get(l)!.push(id)
  })

  const ROW_H = 150
  const COL_W = 130
  const levels = [...byLevel.keys()].sort((a, b) => a - b)
  const maxL = levels.length ? levels[levels.length - 1] : 0
  const out = new Map<number, { x: number; y: number }>()
  // Order each row near parents' x to reduce edge crossings.
  for (const l of levels) {
    const row = byLevel.get(l)!
    row.sort((n1, n2) => {
      const px = (id: number): number => {
        const parents = edges
          .filter((e) => e.directed && e.b === id && out.has(e.a))
          .map((e) => out.get(e.a)!.x)
        return parents.length ? parents.reduce((s, x) => s + x, 0) / parents.length : 0
      }
      return px(n1) - px(n2)
    })
    row.forEach((id, i) => {
      out.set(id, {
        x: (i - (row.length - 1) / 2) * COL_W,
        y: (l - maxL / 2) * ROW_H
      })
    })
  }
  return out
}

interface P {
  x: number
  y: number
  vx: number
  vy: number
}

// default drawing size until the real box is measured
const DEF_W = 900
const DEF_H = 620
// simulation constants
const REPULSION = 9000
const SPRING = 0.015
const REST = 140
const CENTER = 0.006
// view fitting: margin around the graph (px) and the zoom range
const FIT_PAD = 40
const MIN_ZOOM = 0.15
const MAX_ZOOM = 3
const FIT_MAX_ZOOM = 1.4
const DAMP = 0.82
// Directed (parent->child) edges get a vertical bias so generations stack
// top-to-bottom, giving family chains a tree-like hierarchy.
const HIER_GAP = 100
const HIER_K = 0.07

function radiusOf(n: GNode): number {
  return 16 + Math.min(n.photo_count ?? 0, 12) * 1.4
}

/** Zoom and pan that fit every node (with its name label) inside a w x h box. */
export function fitTransform(
  items: { x: number; y: number; r: number }[],
  w: number,
  h: number
): { zoom: number; pan: { x: number; y: number } } {
  if (!items.length) return { zoom: 1, pan: { x: 0, y: 0 } }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const it of items) {
    x0 = Math.min(x0, it.x - it.r - 30) // name labels are wider than the photo
    x1 = Math.max(x1, it.x + it.r + 30)
    y0 = Math.min(y0, it.y - it.r)
    y1 = Math.max(y1, it.y + it.r + 20) // name label below the photo
  }
  const zoom = Math.min(
    Math.max(
      Math.min((w - 2 * FIT_PAD) / (x1 - x0), (h - 2 * FIT_PAD) / (y1 - y0)),
      MIN_ZOOM
    ),
    FIT_MAX_ZOOM
  )
  return { zoom, pan: { x: (-(x0 + x1) / 2) * zoom, y: (-(y0 + y1) / 2) * zoom } }
}

export default function ForceGraph({
  nodes,
  edges,
  onOpen,
  edgeColor,
  highlight,
  selectedId = null,
  onSelect,
  resetSignal = 0,
  layout = 'force',
  height
}: Props): JSX.Element {
  const svgRef = useRef<SVGSVGElement>(null)
  const pos = useRef<Map<number, P>>(new Map())
  const raf = useRef<number | null>(null)
  const alphaRef = useRef(1)
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  // The viewBox follows the element's real size, so the graph uses the whole
  // panel instead of being letterboxed into a fixed 900x620 box.
  const [size, setSize] = useState({ w: DEF_W, h: height ?? DEF_H })
  const sizeRef = useRef(size)
  sizeRef.current = size
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const ro = new ResizeObserver(() => {
      const r = svg.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        setSize((s) =>
          Math.round(s.w) === Math.round(r.width) && Math.round(s.h) === Math.round(r.height)
            ? s
            : { w: r.width, h: r.height }
        )
      }
    })
    ro.observe(svg)
    return () => ro.disconnect()
  }, [])
  const W = size.w
  const H = size.h

  const dragId = useRef<number | null>(null)
  const dragged = useRef(false)
  const panning = useRef<{ x: number; y: number } | null>(null)
  const [, setFrame] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [hover, setHover] = useState<number | null>(null)
  // Keep the whole graph in view while it settles, until the user pans or
  // zooms; the Fit button (resetSignal) turns it back on.
  const autoFit = useRef(true)

  const fit = useCallback(() => {
    const items: { x: number; y: number; r: number }[] = []
    nodes.forEach((n) => {
      const p = pos.current.get(n.id)
      if (p) items.push({ x: p.x, y: p.y, r: radiusOf(n) })
    })
    const t = fitTransform(items, sizeRef.current.w, sizeRef.current.h)
    setZoom(t.zoom)
    setPan(t.pan)
  }, [nodes])

  // Apply the static tree layout into the position map.
  const applyTree = useCallback(() => {
    if (raf.current !== null) {
      cancelAnimationFrame(raf.current)
      raf.current = null
    }
    const tl = treeLayout(nodes, edges)
    const map = pos.current
    tl.forEach((p, id) => map.set(id, { x: p.x, y: p.y, vx: 0, vy: 0 }))
    if (autoFit.current) fit()
    setFrame((f) => f + 1)
  }, [nodes, edges, fit])

  // seed new nodes on an ellipse shaped like the panel
  const seed = (i: number, count: number): { x: number; y: number } => {
    const ang = (2 * Math.PI * i) / Math.max(count, 1)
    const aspect = Math.min(Math.max(sizeRef.current.w / sizeRef.current.h, 0.5), 3)
    return { x: Math.cos(ang) * 160 * Math.sqrt(aspect), y: (Math.sin(ang) * 160) / Math.sqrt(aspect) }
  }

  // keep positions in sync with the node set
  useEffect(() => {
    const map = pos.current
    const ids = new Set(nodes.map((n) => n.id))
    for (const id of [...map.keys()]) if (!ids.has(id)) map.delete(id)
    nodes.forEach((n, i) => {
      if (!map.has(n.id)) map.set(n.id, { ...seed(i, nodes.length), vx: 0, vy: 0 })
    })
    autoFit.current = true
    if (layout === 'tree') {
      applyTree()
    } else {
      alphaRef.current = 1
      start()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, layout])

  const tick = useCallback(() => {
    const map = pos.current
    const list = nodes.map((n) => n.id)
    const fx = new Map<number, number>()
    const fy = new Map<number, number>()
    list.forEach((id) => {
      fx.set(id, 0)
      fy.set(id, 0)
    })

    // pairwise repulsion
    for (let i = 0; i < list.length; i++) {
      const a = map.get(list[i])!
      for (let j = i + 1; j < list.length; j++) {
        const b = map.get(list[j])!
        let dx = a.x - b.x
        let dy = a.y - b.y
        let d2 = dx * dx + dy * dy || 0.01
        const f = REPULSION / d2
        const d = Math.sqrt(d2)
        dx /= d
        dy /= d
        fx.set(list[i], fx.get(list[i])! + dx * f)
        fy.set(list[i], fy.get(list[i])! + dy * f)
        fx.set(list[j], fx.get(list[j])! - dx * f)
        fy.set(list[j], fy.get(list[j])! - dy * f)
      }
    }
    // edge springs
    for (const e of edges) {
      const a = map.get(e.a)
      const b = map.get(e.b)
      if (!a || !b) continue
      let dx = b.x - a.x
      let dy = b.y - a.y
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01
      const force = (d - REST) * SPRING
      dx = (dx / d) * force
      dy = (dy / d) * force
      fx.set(e.a, fx.get(e.a)! + dx)
      fy.set(e.a, fy.get(e.a)! + dy)
      fx.set(e.b, fx.get(e.b)! - dx)
      fy.set(e.b, fy.get(e.b)! - dy)
      // hierarchy: keep the child (e.b) about HIER_GAP below the parent (e.a)
      if (e.directed) {
        const err = b.y - a.y - HIER_GAP
        fy.set(e.a, fy.get(e.a)! + err * HIER_K)
        fy.set(e.b, fy.get(e.b)! - err * HIER_K)
      }
    }

    let maxV = 0
    const alpha = alphaRef.current
    // Pull towards the middle less along the panel's long side, so the graph
    // can spread into a wide panel (never squeeze the short side: that bends
    // the parent->child chains into an arc).
    const aspect = Math.min(Math.max(sizeRef.current.w / sizeRef.current.h, 0.5), 3)
    const cx = CENTER / Math.max(aspect, 1)
    const cy = CENTER * Math.min(aspect, 1)
    for (const id of list) {
      if (id === dragId.current) continue
      const p = map.get(id)!
      const ax = fx.get(id)! - p.x * cx
      const ay = fy.get(id)! - p.y * cy
      p.vx = (p.vx + ax) * DAMP
      p.vy = (p.vy + ay) * DAMP
      p.x += p.vx * alpha
      p.y += p.vy * alpha
      maxV = Math.max(maxV, Math.abs(p.vx), Math.abs(p.vy))
    }
    alphaRef.current = Math.max(alpha * 0.99, 0.05)

    if (autoFit.current && dragId.current === null) fit()
    setFrame((f) => f + 1)
    if (maxV < 0.08 && dragId.current === null) {
      raf.current = null // settled — stop looping
    } else {
      raf.current = requestAnimationFrame(tick)
    }
  }, [nodes, edges, fit])

  const start = useCallback(() => {
    if (layoutRef.current === 'tree') return // tree layout is static
    if (raf.current === null) raf.current = requestAnimationFrame(tick)
  }, [tick])

  useEffect(() => {
    return () => {
      // clear the id too: React StrictMode (dev) unmounts and remounts once,
      // and a stale id made start() think the layout was already running,
      // leaving everyone frozen on the starting ring
      if (raf.current !== null) cancelAnimationFrame(raf.current)
      raf.current = null
    }
  }, [])

  // panel resized (window, full screen): refit unless the user took over
  useEffect(() => {
    if (autoFit.current) fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size])

  // Recenter: reset pan/zoom, re-pull nodes toward the middle, and re-settle.
  useEffect(() => {
    if (resetSignal === 0) return
    autoFit.current = true
    if (layout === 'tree') {
      applyTree()
      return
    }
    const map = pos.current
    nodes.forEach((n, i) => {
      const p = map.get(n.id)
      if (p) {
        const s = seed(i, nodes.length)
        p.x = s.x
        p.y = s.y
        p.vx = 0
        p.vy = 0
      }
    })
    alphaRef.current = 1
    start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal])

  // ---- coordinate helpers -------------------------------------------------
  // The SVG letterboxes (preserveAspectRatio meet) when its box isn't 900x620,
  // so map pointer positions through the real screen transform.
  const toView = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current!
    const m = svg.getScreenCTM()
    if (m) {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(m.inverse())
      return { x: pt.x, y: pt.y }
    }
    const rect = svg.getBoundingClientRect()
    return { x: ((clientX - rect.left) / rect.width) * W, y: ((clientY - rect.top) / rect.height) * H }
  }
  const toGraph = (clientX: number, clientY: number): { x: number; y: number } => {
    const v = toView(clientX, clientY)
    return { x: (v.x - W / 2 - pan.x) / zoom, y: (v.y - H / 2 - pan.y) / zoom }
  }

  // ---- interactions -------------------------------------------------------
  const onNodeDown = (e: React.PointerEvent, id: number): void => {
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    dragId.current = id
    dragged.current = false
    alphaRef.current = 0.6
    start()
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    if (dragId.current !== null) {
      const g = toGraph(e.clientX, e.clientY)
      const p = pos.current.get(dragId.current)
      if (p) {
        p.x = g.x
        p.y = g.y
        p.vx = 0
        p.vy = 0
      }
      dragged.current = true
      setFrame((f) => f + 1)
    } else if (panning.current) {
      autoFit.current = false
      setPan({ x: e.clientX - panning.current.x, y: e.clientY - panning.current.y })
    }
  }
  const endDrag = (): void => {
    if (dragId.current !== null) {
      dragId.current = null
      alphaRef.current = Math.max(alphaRef.current, 0.4)
      start()
    }
    panning.current = null
  }
  // where a background press started, to tell a click (clear) from a pan
  const bgDown = useRef<{ x: number; y: number } | null>(null)
  const onBgDown = (e: React.PointerEvent): void => {
    panning.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
    bgDown.current = { x: e.clientX, y: e.clientY }
  }
  const onSvgUp = (e: React.PointerEvent): void => {
    const d = bgDown.current
    bgDown.current = null
    if (d && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 4) onSelect?.(null)
    endDrag()
  }
  const onWheel = (e: React.WheelEvent): void => {
    autoFit.current = false
    const factor = e.deltaY < 0 ? 1.12 : 0.89
    const next = Math.min(Math.max(zoom * factor, MIN_ZOOM), MAX_ZOOM)
    const v = toView(e.clientX, e.clientY)
    const cx = v.x - W / 2
    const cy = v.y - H / 2
    const gx = (cx - pan.x) / zoom
    const gy = (cy - pan.y) / zoom
    setPan({ x: cx - gx * next, y: cy - gy * next })
    setZoom(next)
  }

  const neighbors = (id: number): Set<number> => {
    const s = new Set<number>([id])
    edges.forEach((e) => {
      if (e.a === id) s.add(e.b)
      if (e.b === id) s.add(e.a)
    })
    return s
  }
  // the pinned selection (single click) wins over a passing hover
  const focusId = selectedId ?? hover
  const active = focusId !== null ? neighbors(focusId) : null
  const dim = (id: number): number => (active && !active.has(id) ? 0.15 : 1)
  const edgeDim = (e: GEdge): number =>
    active && !(active.has(e.a) && active.has(e.b)) ? 0.08 : 1

  const map = pos.current

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', height: height ?? DEF_H, display: 'block', touchAction: 'none', cursor: panning.current ? 'grabbing' : 'grab' }}
      onPointerDown={onBgDown}
      onPointerMove={onPointerMove}
      onPointerUp={onSvgUp}
      onPointerLeave={endDrag}
      onWheel={onWheel}
    >
      <defs>
        <marker
          id="arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
        </marker>
      </defs>

      <g transform={`translate(${W / 2 + pan.x},${H / 2 + pan.y}) scale(${zoom})`}>
        {/* edges */}
        {edges.map((e) => {
          const a = map.get(e.a)
          const b = map.get(e.b)
          if (!a || !b) return null
          const col = e.color ?? edgeColor?.(e.label) ?? '#8ab4f8'
          const mx = (a.x + b.x) / 2
          const my = (a.y + b.y) / 2
          return (
            <g key={e.id} opacity={edgeDim(e)}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={col}
                strokeWidth={2}
                strokeOpacity={0.75}
                markerEnd={e.directed ? 'url(#arrow)' : undefined}
              />
              {e.label && (
                <text
                  x={mx}
                  y={my - 4}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill={col}
                  style={{ pointerEvents: 'none' }}
                >
                  {e.label}
                </text>
              )}
            </g>
          )
        })}

        {/* nodes */}
        {nodes.map((n) => {
          const p = map.get(n.id)
          if (!p) return null
          const r = radiusOf(n)
          return (
            <g
              key={n.id}
              opacity={dim(n.id)}
              style={{ cursor: 'pointer' }}
              onPointerDown={(e) => onNodeDown(e, n.id)}
              onPointerUp={() => {
                if (dragged.current) return
                // single click: highlight connections (again to clear)
                if (onSelect) onSelect(selectedId === n.id ? null : n.id)
                else onOpen(n.id)
              }}
              onDoubleClick={(e) => {
                e.stopPropagation()
                onOpen(n.id)
              }}
              onPointerEnter={() => setHover(n.id)}
              onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
            >
              <clipPath id={`fg-clip-${n.id}`}>
                <circle cx={p.x} cy={p.y} r={r} />
              </clipPath>
              <circle cx={p.x} cy={p.y} r={r} fill="#5f6368" />
              <image
                href={personFaceUrl(n.id)}
                x={p.x - r}
                y={p.y - r}
                width={r * 2}
                height={r * 2}
                clipPath={`url(#fg-clip-${n.id})`}
                preserveAspectRatio="xMidYMid slice"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={r}
                fill="none"
                stroke={
                  selectedId === n.id ? '#1a73e8' : hover === n.id ? '#8ab4f8' : highlight?.has(n.id) ? '#fdd663' : '#ffffff'
                }
                strokeWidth={selectedId === n.id ? 5 : hover === n.id || highlight?.has(n.id) ? 3.5 : 2}
              />
              <text
                x={p.x}
                y={p.y + r + 14}
                textAnchor="middle"
                fontSize={12}
                fontWeight={600}
                fill="currentColor"
              >
                {(n.name ?? 'Unnamed').slice(0, 16)}
              </text>
            </g>
          )
        })}
      </g>
    </svg>
  )
}
