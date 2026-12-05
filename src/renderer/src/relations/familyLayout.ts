/**
 * Family-tree layout: generations as rows (parents above children), spouses
 * side by side, children centred under their parents. Pure and deterministic
 * so it can be unit-tested (familyLayout.test.ts); FamilyTree.tsx draws it.
 *
 * Only parent/child and spouse/sibling links shape the tree. Friends,
 * colleagues, relatives and custom links never move anyone; people who only
 * have such links are placed in a separate row below the tree.
 */
import type { RelationKind } from '../api/types'

export interface FNode {
  id: number
  name: string | null
  photo_count?: number
}

export interface FEdge {
  id: number
  a: number
  b: number
  kind: RelationKind
  label: string
  directed: boolean
}

export interface Placed {
  id: number
  /** card centre */
  x: number
  y: number
  gen: number
}

export interface Family {
  parents: number[]
  children: number[]
}

export interface FamilyLayout {
  nodes: Map<number, Placed>
  /** spouse pairs drawn as a couple link (adjacent on the same row) */
  couples: [number, number][]
  families: Family[]
  /** links drawn as optional dashed curves (friend, colleague, …) */
  others: FEdge[]
  /** ids placed in the "other connections" row */
  outsiders: number[]
  /** y of the outsiders row (null if none) */
  outsiderY: number | null
  bounds: { minX: number; maxX: number; minY: number; maxY: number }
}

export interface LayoutOptions {
  cardW: number
  cardH: number
  gapX: number
  coupleGap: number
  rowH: number
  outsiderCols: number
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  cardW: 136,
  cardH: 124,
  gapX: 40,
  coupleGap: 30,
  rowH: 184,
  outsiderCols: 8
}

/** [parent, child] for every parent/child link, whichever way it was entered. */
export function parentChildPairs(edges: FEdge[]): [number, number][] {
  const out: [number, number][] = []
  for (const e of edges) {
    if (e.kind === 'parent') out.push([e.a, e.b]) // a is a parent of b
    else if (e.kind === 'child') out.push([e.b, e.a]) // a is a child of b
  }
  return out
}

/** Assign generation numbers (0 = oldest). Cycle-safe: iteration is capped. */
function generations(
  ids: number[],
  pc: [number, number][],
  sameRow: [number, number][]
): Map<number, number> {
  const gen = new Map<number, number>(ids.map((id) => [id, 0]))
  const cap = ids.length * 2 + 4
  const g = (id: number): number => gen.get(id) ?? 0

  const settle = (): void => {
    for (let i = 0; i < cap; i++) {
      let changed = false
      for (const [p, c] of pc) {
        if (g(c) < g(p) + 1) {
          gen.set(c, g(p) + 1)
          changed = true
        }
      }
      for (const [a, b] of sameRow) {
        const m = Math.max(g(a), g(b))
        if (g(a) !== m || g(b) !== m) {
          gen.set(a, m)
          gen.set(b, m)
          changed = true
        }
      }
      if (!changed) break
    }
  }
  settle()

  // Pull parentless ancestors (e.g. an in-law's parents) down so they sit
  // directly above their children instead of at the very top.
  const hasParent = new Set(pc.map(([, c]) => c))
  for (let round = 0; round < 4; round++) {
    let moved = false
    for (const id of ids) {
      if (hasParent.has(id)) continue
      const kids = pc.filter(([p]) => p === id).map(([, c]) => g(c))
      if (!kids.length) continue
      const target = Math.min(...kids) - 1
      if (target > g(id)) {
        gen.set(id, target)
        moved = true
      }
    }
    if (!moved) break
    settle()
  }
  const min = Math.min(...ids.map(g))
  ids.forEach((id) => gen.set(id, g(id) - min))
  return gen
}

/**
 * Order-preserving placement: positions as close as possible (least squares)
 * to ``desired`` while keeping ``pos[i+1] - pos[i] >= sep[i]``. Pool-adjacent-
 * violators on the shifted problem (isotonic regression).
 */
export function solveSpacing(desired: number[], sep: number[]): number[] {
  const n = desired.length
  if (n === 0) return []
  const offset = [0]
  for (let i = 1; i < n; i++) offset.push(offset[i - 1] + sep[i - 1])
  const target = desired.map((d, i) => d - offset[i])
  // PAV for non-decreasing fit
  const blocks: { sum: number; count: number }[] = []
  for (const t of target) {
    blocks.push({ sum: t, count: 1 })
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1]
      const prev = blocks[blocks.length - 2]
      if (prev.sum / prev.count <= last.sum / last.count) break
      prev.sum += last.sum
      prev.count += last.count
      blocks.pop()
    }
  }
  const fitted: number[] = []
  for (const b of blocks) for (let k = 0; k < b.count; k++) fitted.push(b.sum / b.count)
  return fitted.map((y, i) => y + offset[i])
}

const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length

export function layoutFamily(
  nodes: FNode[],
  edges: FEdge[],
  opts: LayoutOptions = DEFAULT_LAYOUT
): FamilyLayout {
  const known = new Set(nodes.map((n) => n.id))
  const valid = edges.filter((e) => known.has(e.a) && known.has(e.b) && e.a !== e.b)
  const pc = parentChildPairs(valid)
  const spouseEdges = valid.filter((e) => e.kind === 'spouse')
  const siblingEdges = valid.filter((e) => e.kind === 'sibling')

  const inTree = new Set<number>()
  for (const [p, c] of pc) inTree.add(p).add(c)
  for (const e of [...spouseEdges, ...siblingEdges]) inTree.add(e.a).add(e.b)
  const treeIds = nodes.map((n) => n.id).filter((id) => inTree.has(id))
  const outsiders = nodes.map((n) => n.id).filter((id) => !inTree.has(id))

  const sameRow: [number, number][] = [...spouseEdges, ...siblingEdges].map((e) => [e.a, e.b])
  const gen = generations(treeIds, pc, sameRow)

  const parentsOf = new Map<number, number[]>()
  for (const [p, c] of pc) {
    if (!parentsOf.has(c)) parentsOf.set(c, [])
    if (!parentsOf.get(c)!.includes(p)) parentsOf.get(c)!.push(p)
  }

  // ---- units: spouses on the same row stay together ------------------------
  const unitOf = new Map<number, number[]>()
  for (const id of treeIds) unitOf.set(id, [id])
  for (const e of spouseEdges) {
    if (gen.get(e.a) !== gen.get(e.b)) continue
    const ua = unitOf.get(e.a)!
    const ub = unitOf.get(e.b)!
    if (ua === ub) continue
    const merged = [...ua, ...ub]
    merged.forEach((id) => unitOf.set(id, merged))
  }
  const rows = new Map<number, number[][]>()
  const seen = new Set<number[]>()
  for (const id of treeIds) {
    const u = unitOf.get(id)!
    if (seen.has(u)) continue
    seen.add(u)
    const g = gen.get(id)!
    if (!rows.has(g)) rows.set(g, [])
    rows.get(g)!.push(u)
  }
  const gens = [...rows.keys()].sort((a, b) => a - b)

  const unitWidth = (u: number[]): number =>
    u.length * opts.cardW + (u.length - 1) * opts.coupleGap
  const x = new Map<number, number>()

  /** Place a row's units at the given desired centres (order kept). */
  const placeRow = (units: number[][], desired: number[]): void => {
    const widths = units.map(unitWidth)
    const lefts = desired.map((c, i) => c - widths[i] / 2)
    const sep = widths.slice(0, -1).map((w) => w + opts.gapX)
    const solved = solveSpacing(lefts, sep)
    units.forEach((u, i) => {
      u.forEach((id, k) => {
        x.set(id, solved[i] + k * (opts.cardW + opts.coupleGap) + opts.cardW / 2)
      })
    })
  }
  const parentCentre = (id: number): number | null => {
    const ps = (parentsOf.get(id) ?? []).filter((p) => x.has(p))
    return ps.length ? mean(ps.map((p) => x.get(p)!)) : null
  }
  const unitCentre = (u: number[]): number => mean(u.map((id) => x.get(id)!))

  // ---- initial top-down ordering ------------------------------------------------
  for (const g of gens) {
    const units = rows.get(g)!
    // inside a couple: the person whose parents are in the tree goes towards
    // their parents' side; married-in partners sit next to them
    for (const u of units) {
      u.sort((a, b) => (parentCentre(a) ?? Infinity) - (parentCentre(b) ?? Infinity))
    }
    const key = (u: number[]): number => {
      const cs = u.map(parentCentre).filter((c): c is number => c !== null)
      return cs.length ? mean(cs) : Number.POSITIVE_INFINITY
    }
    const indexed = units.map((u, i) => ({ u, i, k: key(u) }))
    indexed.sort((a, b) => (a.k === b.k ? a.i - b.i : a.k - b.k))
    const ordered = indexed.map((v) => v.u)
    rows.set(g, ordered)
    // desired centre: under parents, else packed after the previous unit
    let cursor = 0
    const desired = ordered.map((u) => {
      const k = key(u)
      const c = Number.isFinite(k) ? k : cursor + unitWidth(u) / 2
      cursor = c + unitWidth(u) / 2 + opts.gapX
      return c
    })
    placeRow(ordered, desired)
  }

  // ---- refine: centre parents over children, children under parents ----------
  const childrenOfUnit = (u: number[]): number[] =>
    pc.filter(([p]) => u.includes(p)).map(([, c]) => c).filter((c) => x.has(c))
  for (let pass = 0; pass < 6; pass++) {
    for (const g of [...gens].reverse()) {
      const units = rows.get(g)!
      placeRow(
        units,
        units.map((u) => {
          const kids = childrenOfUnit(u)
          return kids.length ? mean(kids.map((c) => x.get(c)!)) : unitCentre(u)
        })
      )
    }
    for (const g of gens) {
      const units = rows.get(g)!
      placeRow(
        units,
        units.map((u) => {
          const cs = u.map(parentCentre).filter((c): c is number => c !== null)
          return cs.length ? mean(cs) : unitCentre(u)
        })
      )
    }
  }

  // ---- outsiders row ------------------------------------------------------------
  const placed = new Map<number, Placed>()
  for (const id of treeIds) {
    placed.set(id, { id, x: x.get(id)!, y: gen.get(id)! * opts.rowH, gen: gen.get(id)! })
  }
  const treeXs = treeIds.map((id) => x.get(id)!)
  const centreX = treeXs.length ? (Math.min(...treeXs) + Math.max(...treeXs)) / 2 : 0
  const lastGen = gens.length ? gens[gens.length - 1] : -1
  let outsiderY: number | null = null
  if (outsiders.length) {
    outsiderY = (lastGen + 1) * opts.rowH + (gens.length ? opts.rowH * 0.25 : 0)
    const cols = Math.min(opts.outsiderCols, outsiders.length)
    const step = opts.cardW + opts.gapX
    outsiders.forEach((id, i) => {
      const r = Math.floor(i / opts.outsiderCols)
      const c = i % opts.outsiderCols
      const inRow = Math.min(cols, outsiders.length - r * opts.outsiderCols)
      placed.set(id, {
        id,
        x: centreX + (c - (inRow - 1) / 2) * step,
        y: outsiderY! + r * (opts.cardH + opts.gapX),
        gen: lastGen + 1 + r
      })
    })
  }

  // ---- what to draw ------------------------------------------------------------
  const couples: [number, number][] = []
  const coupleKey = new Set<string>()
  for (const e of spouseEdges) {
    const ua = unitOf.get(e.a)
    if (ua && ua === unitOf.get(e.b)) {
      couples.push([e.a, e.b])
      coupleKey.add([e.a, e.b].sort((p, q) => p - q).join('-'))
    }
  }
  const famMap = new Map<string, Family>()
  for (const [c, ps] of parentsOf) {
    const k = [...ps].sort((p, q) => p - q).join(',')
    if (!famMap.has(k)) famMap.set(k, { parents: [...ps].sort((p, q) => x.get(p)! - x.get(q)!), children: [] })
    famMap.get(k)!.children.push(c)
  }
  const families = [...famMap.values()]
  families.forEach((f) => f.children.sort((p, q) => x.get(p)! - x.get(q)!))

  const parentKey = (id: number): string => [...(parentsOf.get(id) ?? [])].sort().join(',')
  const others = valid.filter((e) => {
    if (e.kind === 'parent' || e.kind === 'child') return false
    if (e.kind === 'spouse') return !coupleKey.has([e.a, e.b].sort((p, q) => p - q).join('-'))
    // siblings who already hang from the same parents need no extra line
    if (e.kind === 'sibling') return !(parentKey(e.a) && parentKey(e.a) === parentKey(e.b))
    return true
  })

  const all = [...placed.values()]
  const bounds = all.length
    ? {
        minX: Math.min(...all.map((p) => p.x)) - opts.cardW / 2,
        maxX: Math.max(...all.map((p) => p.x)) + opts.cardW / 2,
        minY: Math.min(...all.map((p) => p.y)) - opts.cardH / 2,
        maxY: Math.max(...all.map((p) => p.y)) + opts.cardH / 2
      }
    : { minX: 0, maxX: 0, minY: 0, maxY: 0 }

  return { nodes: placed, couples, families, others, outsiders, outsiderY, bounds }
}

/** Manual nudges the user dragged cards by, keyed by person id. */
export type Offsets = Record<number, { dx: number; dy: number }>

/** Card positions after the user's manual drags, with recomputed bounds. */
export function applyOffsets(
  layout: Pick<FamilyLayout, 'nodes' | 'bounds'>,
  offsets: Offsets,
  opts: Pick<LayoutOptions, 'cardW' | 'cardH'> = DEFAULT_LAYOUT
): { nodes: Map<number, Placed>; bounds: FamilyLayout['bounds'] } {
  const nodes = new Map<number, Placed>()
  layout.nodes.forEach((p, id) => {
    const o = offsets[id]
    nodes.set(id, o ? { ...p, x: p.x + o.dx, y: p.y + o.dy } : p)
  })
  if (!nodes.size) return { nodes, bounds: layout.bounds }
  const all = [...nodes.values()]
  return {
    nodes,
    bounds: {
      minX: Math.min(...all.map((p) => p.x)) - opts.cardW / 2,
      maxX: Math.max(...all.map((p) => p.x)) + opts.cardW / 2,
      minY: Math.min(...all.map((p) => p.y)) - opts.cardH / 2,
      maxY: Math.max(...all.map((p) => p.y)) + opts.cardH / 2
    }
  }
}

/** Drop offsets for people no longer in the tree and near-zero nudges. */
export function pruneOffsets(offsets: Offsets, ids: Iterable<number>): Offsets {
  const keep = new Set(ids)
  const out: Offsets = {}
  for (const [k, o] of Object.entries(offsets)) {
    const id = Number(k)
    if (keep.has(id) && Math.abs(o.dx) + Math.abs(o.dy) >= 1) out[id] = o
  }
  return out
}

/**
 * People to highlight with `id`: everyone directly linked to them, plus
 * brothers and sisters who share a parent with them (siblings are usually
 * related through their parents, not by a stored sibling link).
 */
export function connectedTo(id: number, edges: FEdge[]): Set<number> {
  const s = new Set<number>([id])
  for (const e of edges) {
    if (e.a === id) s.add(e.b)
    if (e.b === id) s.add(e.a)
  }
  const pc = parentChildPairs(edges)
  const myParents = new Set(pc.filter(([, c]) => c === id).map(([p]) => p))
  for (const [p, c] of pc) if (myParents.has(p)) s.add(c)
  return s
}
