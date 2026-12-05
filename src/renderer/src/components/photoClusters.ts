/** Groups photos that would overlap on the map into one bubble.
 *
 *  Points are in world pixels at the current zoom (map.project), so the
 *  result does not change while panning; recompute on zoom. Greedy and
 *  grid-bucketed: O(n) for thousands of photos. The first point of a cluster
 *  (in input order, i.e. the timeline order) is its cover photo. */
export interface ClusterPoint {
  x: number
  y: number
  /** index into the caller's photo list */
  i: number
}

export interface PhotoCluster {
  /** cover photo: the first member in input order */
  cover: number
  members: number[]
  /** centre of the members, world pixels */
  x: number
  y: number
}

export function clusterPoints(points: ClusterPoint[], radius: number): PhotoCluster[] {
  const cell = Math.max(1, radius)
  const grid = new Map<string, number[]>() // cell -> cluster ids
  const anchors: { x: number; y: number }[] = [] // first member's position
  const out: (PhotoCluster & { sx: number; sy: number })[] = []
  const r2 = radius * radius

  for (const p of points) {
    const cx = Math.floor(p.x / cell)
    const cy = Math.floor(p.y / cell)
    let hit = -1
    let best = Infinity
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const id of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          const a = anchors[id]
          const d = (a.x - p.x) ** 2 + (a.y - p.y) ** 2
          if (d <= r2 && d < best) {
            best = d
            hit = id
          }
        }
      }
    }
    if (hit >= 0) {
      const c = out[hit]
      c.members.push(p.i)
      c.sx += p.x
      c.sy += p.y
    } else {
      const id = out.length
      out.push({ cover: p.i, members: [p.i], x: p.x, y: p.y, sx: p.x, sy: p.y })
      anchors.push({ x: p.x, y: p.y })
      const key = `${cx},${cy}`
      const list = grid.get(key)
      if (list) list.push(id)
      else grid.set(key, [id])
    }
  }
  return out.map(({ sx, sy, ...c }) => ({ ...c, x: sx / c.members.length, y: sy / c.members.length }))
}

/** Bubble label: "12", or "1.2k" for big groups. */
export function countLabel(n: number): string {
  if (n < 1000) return String(n)
  const k = n / 1000
  return `${k < 10 ? k.toFixed(1).replace(/\.0$/, '') : Math.round(k)}k`
}
