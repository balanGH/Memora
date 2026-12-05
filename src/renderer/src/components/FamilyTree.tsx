import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Box, IconButton, Stack, Tooltip, useTheme } from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import RemoveIcon from '@mui/icons-material/Remove'
import RestartAltIcon from '@mui/icons-material/RestartAlt'
import { personFaceUrl } from '../api/client'
import {
  applyOffsets,
  DEFAULT_LAYOUT,
  type FEdge,
  type FNode,
  layoutFamily,
  type Offsets,
  pruneOffsets
} from '../relations/familyLayout'

interface Props {
  nodes: FNode[]
  edges: FEdge[]
  onOpen: (id: number) => void
  /** colour for a non-family link (friend, colleague, …) */
  colorOf: (e: FEdge) => string
  /** short label for a non-family link */
  labelOf: (e: FEdge) => string
  highlight?: Set<number>
  /** draw friend / colleague / relative / custom links */
  showOthers?: boolean
  /** bump to re-fit the view */
  resetSignal?: number
  height?: number
  /** open the add/edit-relationships menu for a person (✎ button, right-click) */
  onPersonMenu?: (id: number, anchor: Element) => void
  /** edit one relationship (click a couple ring or a dashed link) */
  onEditEdge?: (edgeId: number) => void
  /** person whose connections are pinned as highlighted (single click) */
  selectedId?: number | null
  /** single click selects / deselects (null = clear); double click opens */
  onSelect?: (id: number | null) => void
  /** second line on a card instead of the photo count (e.g. "younger sister") */
  subtitleOf?: (id: number) => string | null
  /** pill on the card's top edge (e.g. "தங்கை · Thangai") */
  tagOf?: (id: number) => string | null
  /** where dragged card positions are saved */
  storageKey?: string
  /** dim people not linked to the selected person (hover always does) */
  dimUnselected?: boolean
  /** 'ctrl': the wheel scrolls the page and Ctrl+wheel zooms (tree inside a
   *  scrolling page); 'always': the wheel zooms */
  wheelZoom?: 'always' | 'ctrl'
}

const { cardW: CW, cardH: CH, rowH: ROW } = DEFAULT_LAYOUT
const AV = 56 // avatar diameter
const R = 12 // connector corner radius
const ARC_MAX = 90 // tallest arc above a row (same-row links)
const MIN_K = 0.25
const MAX_K = 2.2
const OFFSETS_KEY = 'memora.familyTree.offsets'
const NUDGE = 20 // Alt+arrow step

function readOffsets(key: string): Offsets {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}')
    return v && typeof v === 'object' ? (v as Offsets) : {}
  } catch {
    return {}
  }
}

/** Orthogonal connector from (x1,y1) down to (x2,y2) via a horizontal bus at
 *  busY, with rounded corners. */
function elbow(x1: number, y1: number, x2: number, y2: number, busY: number): string {
  if (Math.abs(x1 - x2) < 0.5) return `M${x1},${y1} V${y2}`
  const dir = x2 > x1 ? 1 : -1
  const r = Math.min(R, Math.abs(x2 - x1) / 2, Math.abs(busY - y1), Math.abs(y2 - busY))
  return [
    `M${x1},${y1}`,
    `V${busY - r}`,
    `Q${x1},${busY} ${x1 + dir * r},${busY}`,
    `H${x2 - dir * r}`,
    `Q${x2},${busY} ${x2},${busY + r}`,
    `V${y2}`
  ].join(' ')
}

export default function FamilyTree({
  nodes,
  edges,
  onOpen,
  colorOf,
  labelOf,
  highlight,
  showOthers = true,
  resetSignal = 0,
  height: fixedHeight,
  onPersonMenu,
  onEditEdge,
  selectedId = null,
  onSelect,
  subtitleOf,
  tagOf,
  storageKey = OFFSETS_KEY,
  dimUnselected = true,
  wheelZoom = 'always'
}: Props): JSX.Element {
  // Fit the window (header + toolbar take ~320px) unless a height is given.
  const [winH, setWinH] = useState(() => window.innerHeight)
  useEffect(() => {
    const onResize = (): void => setWinH(window.innerHeight)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const height = fixedHeight ?? Math.max(420, Math.min(820, winH - 330))
  const theme = useTheme()
  const dark = theme.palette.mode === 'dark'
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0 })
  const [hover, setHover] = useState<number | null>(null)
  // a press on the canvas pans; a press on a card (card set) moves that card
  const drag = useRef<{
    x: number
    y: number
    tx: number
    ty: number
    moved: boolean
    card?: number
    ox?: number
    oy?: number
  } | null>(null)

  const auto = useMemo(() => layoutFamily(nodes, edges), [nodes, edges])
  // Cards the user dragged keep their place (saved across sessions).
  const [offsets, setOffsets] = useState<Offsets>(() => readOffsets(storageKey))
  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(offsets))
  }, [offsets, storageKey])
  const moved = useMemo(() => applyOffsets(auto, offsets), [auto, offsets])
  const layout = useMemo(() => ({ ...auto, nodes: moved.nodes, bounds: moved.bounds }), [auto, moved])
  const hasOffsets = nodes.some((n) => offsets[n.id])
  // the card last grabbed is drawn on top, so dropping it on another card
  // never hides it
  const [topId, setTopId] = useState<number | null>(null)
  const drawOrder = useMemo(
    () => (topId === null ? nodes : [...nodes.filter((n) => n.id !== topId), ...nodes.filter((n) => n.id === topId)]),
    [nodes, topId]
  )
  const nudge = (id: number, dx: number, dy: number): void =>
    setOffsets((o) => {
      const cur = o[id] ?? { dx: 0, dy: 0 }
      return pruneOffsets({ ...o, [id]: { dx: cur.dx + dx, dy: cur.dy + dy } }, nodes.map((n) => n.id))
    })
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

  // track container width (responsive)
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(320, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = useCallback(() => {
    const b = layout.bounds
    const pad = 50
    // room above the top row for same-row arcs, and for the overlay toolbar
    // + room for the term pills above the top row
    const top = (showOthers && layout.others.length ? ARC_MAX : 0) + 50 + (tagOf ? 24 : 0)
    const minY = b.minY - top
    // the legend overlays the bottom of the canvas: fit into the space above
    // it, in screen pixels (independent of the zoom level)
    const legendPx = 64
    const usableH = Math.max(120, height - legendPx)
    const maxY = b.maxY + pad / 2
    const w = b.maxX - b.minX + pad * 2
    const h = maxY - minY
    const k = Math.min(MAX_K, Math.max(MIN_K, Math.min(width / w, usableH / h, 1.15)))
    setView({
      k,
      tx: width / 2 - ((b.minX + b.maxX) / 2) * k,
      ty: usableH / 2 - ((minY + maxY) / 2) * k
    })
  }, [layout, width, height, showOthers, tagOf])

  // Auto-fit on first display, on resize and on Recenter. Not on every data
  // change: adding or deleting a relationship must not throw away the user's
  // zoom/pan (and move what they were about to click).
  const fitted = useRef(false)
  const fitRef = useRef(fit)
  fitRef.current = fit
  useEffect(() => {
    if (!fitted.current && layout.nodes.size > 0) {
      fitted.current = true
      fitRef.current()
    }
  }, [layout])
  useEffect(() => {
    if (fitted.current) fitRef.current()
  }, [width, height, resetSignal, showOthers])

  const zoomAt = (factor: number, cx = width / 2, cy = height / 2): void => {
    setView((v) => {
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor))
      const gx = (cx - v.tx) / v.k
      const gy = (cy - v.ty) / v.k
      return { k, tx: cx - gx * k, ty: cy - gy * k }
    })
  }

  // Native, non-passive listener: zooming must stop the page from scrolling
  // (and Ctrl+wheel from zooming the whole window), which React's passive
  // wheel handler can't do.
  const zoomRef = useRef(zoomAt)
  zoomRef.current = zoomAt
  const svgRef = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (wheelZoom === 'ctrl' && !e.ctrlKey) return // let the page scroll
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoomRef.current(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left, e.clientY - rect.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [wheelZoom])
  const onDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return // right-click opens the person menu
    drag.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false }
  }
  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 3) {
      d.moved = true
      // Capture only once a real drag starts: capturing on press would
      // retarget the click of a simple tap to the canvas, so cards and
      // buttons would never receive it.
      ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
      // raise the card only now: re-ordering it on press would cancel the click
      if (d.card !== undefined) setTopId(d.card)
    }
    if (!d.moved) return
    if (d.card !== undefined) {
      const id = d.card
      const k = view.k
      setOffsets((o) => ({ ...o, [id]: { dx: d.ox! + dx / k, dy: d.oy! + dy / k } }))
    } else setView((v) => ({ ...v, tx: d.tx + dx, ty: d.ty + dy }))
  }
  const onUp = (): void => {
    const d = drag.current
    if (d?.card !== undefined && d.moved) setOffsets((o) => pruneOffsets(o, nodes.map((n) => n.id)))
    // keep the moved flag until the click handlers have run
    setTimeout(() => (drag.current = null), 0)
  }
  const onCardDown = (e: React.PointerEvent, id: number): void => {
    if (e.button !== 0) return
    e.stopPropagation() // move the card, not the canvas
    const o = offsets[id] ?? { dx: 0, dy: 0 }
    drag.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false, card: id, ox: o.dx, oy: o.dy }
  }

  // People directly linked to the focused person: the pinned selection
  // (single click) wins over a passing hover.
  // with dimUnselected off, hovering the selected card (right after clicking
  // it) doesn't dim anyone either
  const focusId = dimUnselected ? (selectedId ?? hover) : hover === selectedId ? null : hover
  const focus = useMemo(() => {
    if (focusId === null) return null
    const s = new Set<number>([focusId])
    for (const e of edges) {
      if (e.a === focusId) s.add(e.b)
      if (e.b === focusId) s.add(e.a)
    }
    return s
  }, [focusId, edges])
  const dimNode = (id: number): number => (focus && !focus.has(id) ? 0.35 : 1)
  const dimLink = (ids: number[]): number =>
    focus && !ids.every((id) => focus.has(id)) ? 0.15 : 1

  const ink = dark ? 'rgba(232,234,237,0.55)' : 'rgba(60,64,67,0.55)'
  const spouseColor = '#ba68c8'
  const cardFill = theme.palette.background.paper
  const cardStroke = theme.palette.divider
  const P = layout.nodes

  return (
    <Box ref={wrapRef} sx={{ position: 'relative', width: '100%', height }}>
      <svg
        ref={svgRef}
        width={width}
        height={height}
        role="img"
        aria-label="Family tree"
        style={{ display: 'block', touchAction: 'none', cursor: drag.current?.moved ? 'grabbing' : 'grab' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={onUp}
        // a click on empty canvas (not the end of a drag) clears the selection
        onClick={(ev) => {
          if (ev.target === ev.currentTarget && !drag.current?.moved) onSelect?.(null)
        }}
      >
        <defs>
          <marker id="ft-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
          </marker>
          <filter id="ft-shadow" x="-20%" y="-20%" width="140%" height="160%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" floodOpacity={dark ? 0.5 : 0.18} />
          </filter>
          {nodes.map((n) => {
            const p = P.get(n.id)
            if (!p) return null
            return (
              <clipPath key={n.id} id={`ft-av-${n.id}`}>
                <circle cx={p.x} cy={p.y - CH / 2 + 14 + AV / 2} r={AV / 2} />
              </clipPath>
            )
          })}
        </defs>

        <g transform={`translate(${view.tx},${view.ty}) scale(${view.k})`}>
          {/* outsiders section label */}
          {layout.outsiderY !== null && layout.outsiders.length > 0 && (
            <text
              x={layout.bounds.minX}
              y={layout.outsiderY - CH / 2 - 18}
              fontSize={13}
              fontWeight={600}
              fill={theme.palette.text.secondary}
            >
              Other connections
            </text>
          )}

          {/* non-family links: soft dashed arcs, beneath everything */}
          {showOthers &&
            layout.others.map((e) => {
              const a = P.get(e.a)
              const b = P.get(e.b)
              if (!a || !b) return null
              const col = colorOf(e)
              const label = labelOf(e)
              let d: string
              let lx: number
              let ly: number
              if (Math.abs(a.y - b.y) < 1) {
                // same row: arc over the cards
                const ay = a.y - CH / 2
                const cy = ay - Math.min(ARC_MAX, 30 + Math.abs(a.x - b.x) * 0.18)
                d = `M${a.x},${ay} Q${(a.x + b.x) / 2},${cy} ${b.x},${ay}`
                lx = (a.x + b.x) / 2
                ly = (ay + cy) / 2
              } else {
                // different rows: S-curve from the upper card's bottom to the
                // lower card's top, so it never cuts across the upper card
                const [u, l] = a.y < b.y ? [a, b] : [b, a]
                const y1 = u.y + CH / 2
                const y2 = l.y - CH / 2
                const my = (y1 + y2) / 2
                d = `M${u.x},${y1} C${u.x},${my} ${l.x},${my} ${l.x},${y2}`
                lx = (u.x + l.x) / 2
                ly = my
              }
              const focused = focus?.has(e.a) && focus?.has(e.b)
              // cross-row labels would collide mid-gap: show them on hover only
              const showLabel = Math.abs(a.y - b.y) < 1 || !!focused
              return (
                <g key={`o${e.id}`} opacity={focus ? (focused ? 1 : 0.1) : 0.75}>
                  <path
                    d={d}
                    fill="none"
                    stroke={col}
                    strokeWidth={2}
                    strokeDasharray="6 5"
                    strokeOpacity={0.85}
                    markerEnd={e.directed ? 'url(#ft-arrow)' : undefined}
                  />
                  {onEditEdge && (
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      pointerEvents="stroke"
                      style={{ cursor: 'pointer' }}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        if (!drag.current?.moved) onEditEdge(e.id)
                      }}
                    >
                      <title>{`Edit “${label}”`}</title>
                    </path>
                  )}
                  {showLabel && <g transform={`translate(${lx},${ly})`}>
                    <rect x={-label.length * 3.6 - 8} y={-10} width={label.length * 7.2 + 16} height={20} rx={10} fill={col} />
                    <text textAnchor="middle" y={4} fontSize={11} fontWeight={600} fill="#111">
                      {label}
                    </text>
                  </g>}
                </g>
              )
            })}

          {/* parent → children: elbow connectors from the couple's midpoint */}
          {layout.families.map((f, fi) => {
            const ps = f.parents.map((id) => P.get(id)!).filter(Boolean)
            const kids = f.children.map((id) => P.get(id)!).filter(Boolean)
            if (!ps.length || !kids.length) return null
            const py = ps[0].y
            const isCouple =
              ps.length === 2 && Math.abs(ps[0].y - ps[1].y) < 1 &&
              layout.couples.some(([a, b]) => f.parents.includes(a) && f.parents.includes(b))
            const ox = ps.reduce((s, p) => s + p.x, 0) / ps.length
            const oy = isCouple ? py : py + CH / 2
            const childTop = Math.min(...kids.map((k) => k.y)) - CH / 2
            // stagger buses of different families sharing the gap
            const busY = childTop - (ROW - CH) / 2 + ((fi % 3) - 1) * 8
            return (
              <g key={`f${fi}`} opacity={dimLink([...f.parents, ...f.children])}>
                {kids.map((k) => (
                  <path
                    key={k.id}
                    d={elbow(ox, oy, k.x, k.y - CH / 2, busY)}
                    fill="none"
                    stroke={ink}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                ))}
                {!isCouple && ps.length > 1 &&
                  ps.map((p) => (
                    <path key={`pp${p.id}`} d={elbow(p.x, p.y + CH / 2, ox, busY, busY)} fill="none" stroke={ink} strokeWidth={2.2} />
                  ))}
              </g>
            )
          })}

          {/* couples: horizontal link with a ring marker */}
          {layout.couples.map(([a, b]) => {
            const pa = P.get(a)
            const pb = P.get(b)
            if (!pa || !pb) return null
            const [l, r] = pa.x < pb.x ? [pa, pb] : [pb, pa]
            const mx = (l.x + r.x) / 2
            const my = (l.y + r.y) / 2
            const sp = edges.find(
              (x) => x.kind === 'spouse' && ((x.a === a && x.b === b) || (x.a === b && x.b === a))
            )
            const editable = !!(onEditEdge && sp)
            return (
              <g key={`c${a}-${b}`} opacity={dimLink([a, b])}>
                <line x1={l.x + CW / 2} y1={l.y} x2={r.x - CW / 2} y2={r.y} stroke={spouseColor} strokeWidth={3} strokeLinecap="round" />
                <g
                  style={{ cursor: editable ? 'pointer' : 'default' }}
                  onClick={(ev) => {
                    ev.stopPropagation()
                    if (editable && !drag.current?.moved) onEditEdge!(sp!.id)
                  }}
                >
                  {/* generous invisible hit area: the ring is small on screen */}
                  <circle cx={mx} cy={my} r={20} fill="transparent" />
                  <circle cx={mx} cy={my} r={11} fill={cardFill} stroke={spouseColor} strokeWidth={2} />
                  <text x={mx} y={my + 4} textAnchor="middle" fontSize={12} fill={spouseColor} pointerEvents="none">
                    ♥
                  </text>
                  {editable && <title>Edit spouse relationship</title>}
                </g>
              </g>
            )
          })}

          {/* person cards */}
          {drawOrder.map((n) => {
            const p = P.get(n.id)
            if (!p) return null
            const hot = hover === n.id
            const hit = highlight?.has(n.id)
            const picked = selectedId === n.id
            const name = n.name ?? `Unnamed #${n.id}`
            const avCy = p.y - CH / 2 + 14 + AV / 2
            // single click: highlight this person's connections (again to
            // clear); double click: open their photos
            const select = (): void => {
              if (drag.current?.moved) return
              if (onSelect) onSelect(picked ? null : n.id)
              else onOpen(n.id)
            }
            return (
              <g
                key={n.id}
                opacity={dimNode(n.id)}
                role="button"
                tabIndex={0}
                aria-pressed={onSelect ? picked : undefined}
                aria-label={
                  `${name}. ${onSelect ? 'Space shows connections; ' : ''}Enter opens photos; Alt+arrows move the card` +
                  (onPersonMenu ? '; Menu key or Shift+F10 edits relationships' : '')
                }
                style={{ cursor: drag.current?.card === n.id && drag.current.moved ? 'grabbing' : 'pointer', outline: 'none' }}
                onPointerDown={(ev) => onCardDown(ev, n.id)}
                onPointerEnter={() => setHover(n.id)}
                onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                onFocus={() => setHover(n.id)}
                onBlur={() => setHover((h) => (h === n.id ? null : h))}
                onClick={(ev) => {
                  ev.stopPropagation()
                  select()
                }}
                onDoubleClick={(ev) => {
                  ev.stopPropagation()
                  if (!drag.current?.moved) onOpen(n.id)
                }}
                onContextMenu={(ev) => {
                  if (!onPersonMenu) return
                  ev.preventDefault()
                  onPersonMenu(n.id, ev.currentTarget)
                }}
                onKeyDown={(ev) => {
                  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key]
                  if (ev.altKey && step) {
                    ev.preventDefault()
                    nudge(n.id, step[0] * NUDGE, step[1] * NUDGE)
                  } else if (ev.key === 'Enter') {
                    ev.preventDefault()
                    onOpen(n.id)
                  } else if (ev.key === ' ') {
                    ev.preventDefault()
                    if (onSelect) onSelect(picked ? null : n.id)
                    else onOpen(n.id)
                  } else if (onPersonMenu && (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) {
                    ev.preventDefault()
                    onPersonMenu(n.id, ev.currentTarget)
                  }
                }}
              >
                <rect
                  x={p.x - CW / 2}
                  y={p.y - CH / 2}
                  width={CW}
                  height={CH}
                  rx={16}
                  fill={cardFill}
                  stroke={
                    picked ? theme.palette.primary.main : hit ? '#fdd663' : hot ? theme.palette.primary.light : cardStroke
                  }
                  strokeWidth={picked ? 4 : hit || hot ? 2.5 : 1}
                  filter="url(#ft-shadow)"
                />
                <circle cx={p.x} cy={avCy} r={AV / 2} fill={dark ? '#3c4043' : '#dadce0'} />
                <text x={p.x} y={avCy + 8} textAnchor="middle" fontSize={22} fontWeight={600} fill={theme.palette.text.secondary}>
                  {(n.name ?? '?').trim().charAt(0).toUpperCase() || '?'}
                </text>
                <image
                  href={personFaceUrl(n.id)}
                  x={p.x - AV / 2}
                  y={avCy - AV / 2}
                  width={AV}
                  height={AV}
                  clipPath={`url(#ft-av-${n.id})`}
                  preserveAspectRatio="xMidYMid slice"
                />
                <circle cx={p.x} cy={avCy} r={AV / 2} fill="none" stroke={hot ? theme.palette.primary.main : cardStroke} strokeWidth={2} />
                <text x={p.x} y={p.y + CH / 2 - 30} textAnchor="middle" fontSize={14} fontWeight={600} fill={theme.palette.text.primary}>
                  {name.length > 17 ? `${name.slice(0, 16)}…` : name}
                </text>
                {(() => {
                  const sub = subtitleOf?.(n.id)
                  return (
                    <text
                      x={p.x}
                      y={p.y + CH / 2 - 13}
                      textAnchor="middle"
                      fontSize={sub && sub.length > 18 ? 10.5 : 12}
                      fontWeight={sub ? 600 : 400}
                      fill={sub ? theme.palette.primary.main : theme.palette.text.secondary}
                    >
                      {sub
                        ? sub.length > 25 ? `${sub.slice(0, 24)}…` : sub
                        : (n.photo_count ?? 0) === 1 ? '1 photo' : `${n.photo_count ?? 0} photos`}
                    </text>
                  )
                })()}
                {(() => {
                  const tag = tagOf?.(n.id)
                  if (!tag) return null
                  const w = Math.min(CW + 24, tag.length * 7.4 + 18)
                  return (
                    <g pointerEvents="none">
                      <rect x={p.x - w / 2} y={p.y - CH / 2 - 11} width={w} height={22} rx={11}
                        fill={picked ? theme.palette.primary.main : dark ? '#2d3a4f' : '#e8f0fe'}
                        stroke={theme.palette.primary.main} strokeWidth={1} />
                      <text x={p.x} y={p.y - CH / 2 + 4} textAnchor="middle" fontSize={12} fontWeight={600}
                        fill={picked ? theme.palette.primary.contrastText : theme.palette.primary.main}>
                        {tag}
                      </text>
                    </g>
                  )
                })()}
                <title>{subtitleOf?.(n.id) ? `${name} — ${subtitleOf(n.id)}` : name}</title>
                {onPersonMenu && hot && (
                  <g
                    style={{ cursor: 'pointer' }}
                    onClick={(ev) => {
                      ev.stopPropagation()
                      // anchor on the card: this button unmounts when the
                      // pointer moves into the menu
                      onPersonMenu(n.id, (ev.currentTarget.parentNode as Element) ?? ev.currentTarget)
                    }}
                  >
                    <circle
                      cx={p.x + CW / 2 - 18}
                      cy={p.y - CH / 2 + 18}
                      r={14}
                      fill={theme.palette.primary.main}
                    />
                    <path
                      transform={`translate(${p.x + CW / 2 - 26},${p.y - CH / 2 + 10}) scale(0.667)`}
                      d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z"
                      fill={theme.palette.primary.contrastText}
                      pointerEvents="none"
                    />
                    <title>Add or edit relationships</title>
                  </g>
                )}
              </g>
            )
          })}
        </g>
      </svg>

      {/* zoom controls */}
      <Stack
        direction="column"
        sx={{
          position: 'absolute',
          right: 10,
          bottom: 10,
          bgcolor: 'background.paper',
          borderRadius: 2,
          boxShadow: 3
        }}
      >
        <Tooltip title="Zoom in" placement="left">
          <IconButton size="small" aria-label="Zoom in" onClick={() => zoomAt(1.25)}>
            <AddIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Zoom out" placement="left">
          <IconButton size="small" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.25)}>
            <RemoveIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {hasOffsets && (
          <Tooltip title="Reset card positions" placement="left">
            <IconButton size="small" aria-label="Reset card positions" onClick={() => setOffsets({})}>
              <RestartAltIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
    </Box>
  )
}
