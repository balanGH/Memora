import { describe, expect, it } from 'vitest'
import type { RelationKind } from '../api/types'
import {
  DEFAULT_LAYOUT,
  type FEdge,
  type FNode,
  layoutFamily,
  parentChildPairs,
  solveSpacing,
  applyOffsets,
  connectedTo,
  pruneOffsets
} from './familyLayout'

const people = (...ids: number[]): FNode[] => ids.map((id) => ({ id, name: `P${id}` }))
let nextId = 1
const e = (a: number, b: number, kind: RelationKind, directed = kind === 'parent' || kind === 'child'): FEdge => ({
  id: nextId++,
  a,
  b,
  kind,
  label: kind,
  directed
})
const { cardW, gapX, coupleGap } = DEFAULT_LAYOUT

function noOverlaps(layout: ReturnType<typeof layoutFamily>): void {
  const rows = new Map<number, number[]>()
  for (const p of layout.nodes.values()) {
    if (!rows.has(p.y)) rows.set(p.y, [])
    rows.get(p.y)!.push(p.x)
  }
  for (const xs of rows.values()) {
    xs.sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(cardW + Math.min(gapX, coupleGap) - 1e-6)
    }
  }
}

describe('parent/child direction', () => {
  it('"Parent of" and "Child of" both put the parent above the child', () => {
    // 1 parent of 2;  3 child of 4  (so 4 is the parent)
    expect(parentChildPairs([e(1, 2, 'parent'), e(3, 4, 'child')])).toEqual([
      [1, 2],
      [4, 3]
    ])
    const l = layoutFamily(people(1, 2, 3, 4), [e(1, 2, 'parent'), e(3, 4, 'child')])
    expect(l.nodes.get(1)!.y).toBeLessThan(l.nodes.get(2)!.y)
    expect(l.nodes.get(4)!.y).toBeLessThan(l.nodes.get(3)!.y)
  })

  it('stacks three generations', () => {
    const l = layoutFamily(people(1, 2, 3), [e(1, 2, 'parent'), e(3, 2, 'child')])
    expect([1, 2, 3].map((id) => l.nodes.get(id)!.gen)).toEqual([0, 1, 2])
  })
})

describe('couples and children', () => {
  // 1 + 2 married, children 3 and 4; 5 married to 3 (in-law); 6 child of 3+5
  const edges = [
    e(1, 2, 'spouse'),
    e(1, 3, 'parent'),
    e(2, 3, 'parent'),
    e(1, 4, 'parent'),
    e(2, 4, 'parent'),
    e(3, 5, 'spouse'),
    e(3, 6, 'parent'),
    e(6, 5, 'child')
  ]
  const l = layoutFamily(people(1, 2, 3, 4, 5, 6), edges)

  it('puts spouses side by side on one row', () => {
    expect(l.nodes.get(1)!.y).toBe(l.nodes.get(2)!.y)
    expect(Math.abs(l.nodes.get(1)!.x - l.nodes.get(2)!.x)).toBeCloseTo(cardW + coupleGap)
    expect(l.couples.map((c) => [...c].sort())).toEqual(
      expect.arrayContaining([
        [1, 2],
        [3, 5]
      ])
    )
  })

  it('places a married-in partner on their spouse\'s row', () => {
    expect(l.nodes.get(5)!.gen).toBe(l.nodes.get(3)!.gen)
  })

  it('centres parents over their children', () => {
    const parents = (l.nodes.get(1)!.x + l.nodes.get(2)!.x) / 2
    const kids = (l.nodes.get(3)!.x + l.nodes.get(4)!.x) / 2
    expect(Math.abs(parents - kids)).toBeLessThan(cardW)
  })

  it('groups children of one couple into a single family', () => {
    const fam = l.families.find((f) => f.parents.includes(1))!
    expect(fam.parents.sort()).toEqual([1, 2])
    expect(fam.children.sort()).toEqual([3, 4])
  })

  it('never overlaps cards', () => noOverlaps(l))
})

describe('other relationships', () => {
  it('friends and colleagues do not change generations', () => {
    const l = layoutFamily(people(1, 2, 3), [e(1, 2, 'parent'), e(3, 2, 'friend'), e(1, 3, 'colleague')])
    expect(l.nodes.get(2)!.gen).toBe(1)
    expect(l.outsiders).toEqual([3])
    expect(l.others.map((x) => x.kind).sort()).toEqual(['colleague', 'friend'])
  })

  it('custom directed links (e.g. mentor) do not create generations', () => {
    const l = layoutFamily(people(1, 2), [e(1, 2, 'custom', true)])
    expect(l.outsiders.sort()).toEqual([1, 2])
    expect(l.nodes.get(1)!.y).toBe(l.nodes.get(2)!.y)
  })

  it('siblings sharing parents need no extra line; others do', () => {
    const l = layoutFamily(people(1, 2, 3, 4, 5), [
      e(1, 2, 'parent'),
      e(1, 3, 'parent'),
      e(2, 3, 'sibling'),
      e(4, 5, 'sibling')
    ])
    expect(l.others.map((x) => [x.a, x.b])).toEqual([[4, 5]])
    expect(l.nodes.get(4)!.y).toBe(l.nodes.get(5)!.y)
  })

  it('puts people with only non-family links in a row below the tree', () => {
    const l = layoutFamily(people(1, 2, 9), [e(1, 2, 'parent'), e(9, 1, 'friend')])
    expect(l.outsiders).toEqual([9])
    expect(l.nodes.get(9)!.y).toBeGreaterThan(l.nodes.get(2)!.y)
    expect(l.outsiderY).toBe(l.nodes.get(9)!.y)
  })
})

describe('robustness', () => {
  it('survives a parent/child cycle without hanging', () => {
    const l = layoutFamily(people(1, 2), [e(1, 2, 'parent'), e(2, 1, 'parent')])
    expect(l.nodes.size).toBe(2)
  })

  it('ignores edges to unknown or deleted people', () => {
    const l = layoutFamily(people(1), [e(1, 99, 'parent')])
    expect(l.nodes.size).toBe(1)
    expect(l.families).toEqual([])
  })

  it('handles an empty graph', () => {
    const l = layoutFamily([], [])
    expect(l.nodes.size).toBe(0)
  })

  it('keeps a wide generation free of overlaps', () => {
    const kids = Array.from({ length: 12 }, (_, i) => i + 2)
    const l = layoutFamily(people(1, ...kids), kids.map((k) => e(1, k, 'parent')))
    noOverlaps(l)
    const xs = kids.map((k) => l.nodes.get(k)!.x)
    expect(Math.abs(l.nodes.get(1)!.x - (Math.min(...xs) + Math.max(...xs)) / 2)).toBeLessThan(1)
  })
})

describe('solveSpacing', () => {
  it('keeps desired positions when they already fit', () => {
    expect(solveSpacing([0, 100, 300], [50, 50])).toEqual([0, 100, 300])
  })
  it('pushes colliding items apart symmetrically', () => {
    expect(solveSpacing([0, 0], [100])).toEqual([-50, 50])
  })
})

describe('manual card offsets', () => {
  it('moves only the dragged card and grows the bounds to include it', () => {
    const l = layoutFamily(people(1, 2), [e(1, 2, 'parent')])
    const moved = applyOffsets(l, { 2: { dx: 500, dy: 40 } })
    expect(moved.nodes.get(1)).toEqual(l.nodes.get(1))
    expect(moved.nodes.get(2)!.x).toBe(l.nodes.get(2)!.x + 500)
    expect(moved.nodes.get(2)!.y).toBe(l.nodes.get(2)!.y + 40)
    expect(moved.bounds.maxX).toBe(moved.nodes.get(2)!.x + DEFAULT_LAYOUT.cardW / 2)
    expect(l.nodes.get(2)!.x).not.toBe(moved.nodes.get(2)!.x) // layout itself untouched
  })
  it('without offsets keeps the layout bounds', () => {
    const l = layoutFamily(people(1, 2, 3), [e(1, 2, 'parent'), e(1, 3, 'parent')])
    expect(applyOffsets(l, {}).bounds).toEqual(l.bounds)
  })
  it('prunes people who left the tree and zero nudges', () => {
    expect(pruneOffsets({ 1: { dx: 5, dy: 0 }, 2: { dx: 9, dy: 9 }, 3: { dx: 0.2, dy: 0.1 } }, [1, 3])).toEqual({
      1: { dx: 5, dy: 0 }
    })
  })
})

describe('connectedTo (hover highlight)', () => {
  it('includes siblings through shared parents, not just stored links', () => {
    // Grandpa(4) + Grandma(5) parents of Dad(2), Aunt(9), Uncle(10); Aunt's son Cousin(11)
    const es = [
      e(4, 2, 'parent'), e(5, 2, 'parent'), e(4, 9, 'parent'), e(5, 9, 'parent'),
      e(4, 10, 'parent'), e(5, 10, 'parent'), e(4, 5, 'spouse'), e(11, 9, 'child')
    ]
    expect([...connectedTo(9, es)].sort((a, b) => a - b)).toEqual([2, 4, 5, 9, 10, 11])
    // a parent's other children aren't their "siblings"
    expect(connectedTo(4, es).has(11)).toBe(false)
  })
})
