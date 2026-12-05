import { describe, expect, it } from 'vitest'
import type { RelationEdge, RelationGraph } from '../api/types'
import {
  KIND_KEYS,
  PRESETS,
  draftError,
  draftToBatch,
  draftToInput,
  edgeColor,
  edgeKind,
  edgeLabel,
  edgeToDraft,
  filterGraph,
  matchingIds,
  pathSteps,
  relationPhrase,
  searchPeople,
  shortestPath,
  toggleTarget
} from './relationTypes'

const edge = (o: Partial<RelationEdge>): RelationEdge => ({
  id: 1,
  person_a: 1,
  person_b: 2,
  label: 'friend',
  directed: 0,
  ...o
})

describe('relationship types', () => {
  it('offers exactly the types the backend accepts', () => {
    // Must match RELATION_KINDS in backend/app/db.py
    expect(KIND_KEYS.sort()).toEqual(
      ['child', 'colleague', 'custom', 'friend', 'parent', 'relative', 'sibling', 'spouse'].sort()
    )
  })

  it('parent and child are directional, others symmetric, custom user-chosen', () => {
    const dir = Object.fromEntries(PRESETS.map((p) => [p.kind, p.directed]))
    expect(dir).toMatchObject({
      parent: true,
      child: true,
      spouse: false,
      sibling: false,
      relative: false,
      friend: false,
      colleague: false,
      custom: null
    })
  })
})

describe('edge display', () => {
  it('uses the stored kind', () => {
    expect(edgeKind(edge({ kind: 'relative', label: 'relative' }))).toBe('relative')
    expect(edgeLabel(edge({ kind: 'spouse', label: 'spouse' }))).toBe('spouse')
  })

  it('infers the kind for edges saved before kinds existed', () => {
    expect(edgeKind(edge({ label: 'Sibling' }))).toBe('sibling')
    expect(edgeKind(edge({ label: 'parent', directed: 1 }))).toBe('parent')
    // a directed "friend" is not the symmetric preset
    expect(edgeKind(edge({ label: 'friend', directed: 1 }))).toBe('custom')
    expect(edgeKind(edge({ label: 'appears with' }))).toBe('custom')
  })

  it('shows custom labels verbatim and colours known words', () => {
    expect(edgeLabel(edge({ kind: 'custom', label: 'mentor' }))).toBe('mentor')
    expect(edgeLabel(edge({ kind: 'custom', label: '' }))).toBe('related')
    expect(edgeColor(edge({ kind: 'custom', label: 'Cousin' }))).toBe('#4dd0e1')
    expect(edgeColor(edge({ kind: 'parent', label: 'parent' }))).toBe('#e57373')
  })
})

describe('drafts', () => {
  const base = { a: 1, b: [2], kind: 'friend' as const, label: '', directed: false }

  it('validates like the backend', () => {
    expect(draftError(base)).toBeNull()
    expect(draftError({ ...base, a: null })).toMatch(/Pick the person/)
    expect(draftError({ ...base, b: [] })).toMatch(/related to/)
    expect(draftError({ ...base, b: [3, 1] })).toMatch(/themselves/)
    expect(draftError({ ...base, kind: 'custom', label: '   ' })).toMatch(/label/)
    expect(draftError({ ...base, kind: 'custom', label: 'x'.repeat(61) })).toMatch(/too long/)
    expect(draftError({ ...base, kind: 'custom', label: 'mentor' })).toBeNull()
  })

  it('sends label/direction only for custom types', () => {
    expect(draftToInput(base)).toEqual({ person_a: 1, person_b: 2, kind: 'friend' })
    expect(draftToInput({ ...base, kind: 'custom', label: ' mentor ', directed: true })).toEqual({
      person_a: 1,
      person_b: 2,
      kind: 'custom',
      label: 'mentor',
      directed: true
    })
  })

  it('round-trips an existing edge into the editor', () => {
    expect(edgeToDraft(edge({ id: 5, kind: 'parent', label: 'parent', directed: 1 }))).toEqual({
      a: 1,
      b: [2],
      kind: 'parent',
      label: '',
      directed: true
    })
    expect(edgeToDraft(edge({ kind: 'custom', label: 'mentor', directed: 1 })).label).toBe('mentor')
  })
})

describe('multi-select (several people at once)', () => {
  const base = { a: 1, b: [2, 3, 4], kind: 'friend' as const, label: '', directed: false }

  it('toggles people in and out, keeping order', () => {
    expect(toggleTarget([], 5)).toEqual([5])
    expect(toggleTarget([5, 6], 5)).toEqual([6])
    expect(toggleTarget([5], 7)).toEqual([5, 7])
  })

  it('builds one batch request for all chosen people', () => {
    expect(draftToBatch(base)).toEqual({ person_a: 1, targets: [2, 3, 4], kind: 'friend' })
    expect(draftToBatch({ ...base, b: [2, 2, 3] }).targets).toEqual([2, 3])
  })

  it('carries custom label and direction in batch mode', () => {
    expect(
      draftToBatch({ ...base, kind: 'custom', label: ' cousin ', directed: false })
    ).toEqual({ person_a: 1, targets: [2, 3, 4], kind: 'custom', label: 'cousin', directed: false })
  })

  it('validates multi-selection', () => {
    expect(draftError(base)).toBeNull()
    expect(draftError({ ...base, b: [2, 1] })).toMatch(/themselves/)
  })
})

describe('search and filtering', () => {
  const graph: RelationGraph = {
    nodes: [
      { id: 1, name: 'Ann', cover_media_id: null },
      { id: 2, name: 'Bob', cover_media_id: null },
      { id: 3, name: 'Cara', cover_media_id: null },
      { id: 4, name: null, cover_media_id: null }
    ],
    edges: [
      edge({ id: 10, person_a: 1, person_b: 2, kind: 'spouse', label: 'spouse' }),
      edge({ id: 11, person_a: 1, person_b: 3, kind: 'parent', label: 'parent', directed: 1 }),
      edge({ id: 12, person_a: 3, person_b: 4, kind: 'friend', label: 'friend' })
    ]
  }

  it('returns everything without filters', () => {
    expect(filterGraph(graph, { query: '', kinds: [] })).toEqual(graph)
  })

  it('filters by relationship type and drops unconnected people', () => {
    const r = filterGraph(graph, { query: '', kinds: ['spouse'] })
    expect(r.edges.map((e) => e.id)).toEqual([10])
    expect(r.nodes.map((n) => n.id)).toEqual([1, 2])
  })

  it('name search keeps matches with their direct connections', () => {
    const r = filterGraph(graph, { query: 'bo', kinds: [] })
    expect(r.edges.map((e) => e.id)).toEqual([10])
    expect(r.nodes.map((n) => n.id).sort()).toEqual([1, 2])
    expect([...matchingIds(graph, 'bo')]).toEqual([2])
  })

  it('search is case-insensitive and finds unnamed people by id', () => {
    expect(filterGraph(graph, { query: 'CARA', kinds: [] }).edges.map((e) => e.id)).toEqual([11, 12])
    expect([...matchingIds(graph, 'unnamed #4')]).toEqual([4])
  })

  it('combines search and type filters', () => {
    const r = filterGraph(graph, { query: 'cara', kinds: ['friend'] })
    expect(r.edges.map((e) => e.id)).toEqual([12])
  })
})

describe('relationPhrase (one person\'s point of view)', () => {
  it('reads parent/child links from either side', () => {
    const parentOf = edge({ person_a: 1, person_b: 2, kind: 'parent', label: 'parent', directed: 1 })
    expect(relationPhrase(parentOf, 1)).toEqual({ phrase: 'Parent of', other: 2 })
    expect(relationPhrase(parentOf, 2)).toEqual({ phrase: 'Child of', other: 1 })
    const childOf = edge({ person_a: 3, person_b: 4, kind: 'child', label: 'child', directed: 1 })
    expect(relationPhrase(childOf, 3)).toEqual({ phrase: 'Child of', other: 4 })
    expect(relationPhrase(childOf, 4)).toEqual({ phrase: 'Parent of', other: 3 })
  })

  it('uses the type title for symmetric links and arrows for directed custom', () => {
    expect(relationPhrase(edge({ kind: 'spouse', label: 'spouse' }), 2)).toEqual({ phrase: 'Spouse', other: 1 })
    const mentor = edge({ person_a: 5, person_b: 6, kind: 'custom', label: 'mentor', directed: 1 })
    expect(relationPhrase(mentor, 5).phrase).toBe('mentor →')
    expect(relationPhrase(mentor, 6).phrase).toBe('mentor ←')
  })
})

describe('people search: connection paths', () => {
  // 1 Ann ─spouse─ 2 Bob ; 1 parent of 3 Cara ; 3 friend 4 Dan ; 5 Eve alone ; 2 colleague 4 Dan
  const g: RelationGraph = {
    nodes: [1, 2, 3, 4, 5].map((id) => ({ id, name: ['Ann', 'Bob', 'Cara', 'Dan', 'Eve'][id - 1], cover_media_id: null })),
    edges: [
      edge({ id: 10, person_a: 1, person_b: 2, kind: 'spouse', label: 'spouse' }),
      edge({ id: 11, person_a: 1, person_b: 3, kind: 'parent', label: 'parent', directed: 1 }),
      edge({ id: 12, person_a: 3, person_b: 4, kind: 'friend', label: 'friend' }),
      edge({ id: 13, person_a: 2, person_b: 4, kind: 'colleague', label: 'colleague' })
    ]
  }

  it('finds the shortest chain, either direction', () => {
    expect(shortestPath(g.edges, 1, 4)!.map((e) => e.id)).toEqual([10, 13]) // ties: edge order
    expect(shortestPath(g.edges, 3, 2)!.map((e) => e.id)).toEqual([11, 10])
    expect(shortestPath(g.edges, 1, 1)).toEqual([])
    expect(shortestPath(g.edges, 1, 5)).toBeNull()
  })

  it('reads a chain from the first person\'s side', () => {
    const steps = pathSteps(shortestPath(g.edges, 3, 2)!, 3)
    expect(steps.map((s) => [s.from, s.phrase, s.to])).toEqual([
      [3, 'Child of', 1],
      [1, 'Spouse', 2]
    ])
  })

  it('one person: them and their direct connections', () => {
    const r = searchPeople(g, [3])
    expect(r.graph.edges.map((e) => e.id).sort()).toEqual([11, 12])
    expect(r.graph.nodes.map((n) => n.id).sort()).toEqual([1, 3, 4])
    expect(r.paths).toEqual([])
  })

  it('two people: only the connecting chain', () => {
    const r = searchPeople(g, [3, 2])
    expect(r.graph.edges.map((e) => e.id)).toEqual([11, 10])
    expect(r.graph.nodes.map((n) => n.id).sort()).toEqual([1, 2, 3])
  })

  it('three people: chains between each consecutive pair', () => {
    const r = searchPeople(g, [3, 2, 4])
    expect(r.paths.map((p) => p.edges!.map((e) => e.id))).toEqual([[11, 10], [13]])
  })

  it('reports people who are not connected, but still shows them', () => {
    const r = searchPeople(g, [1, 5])
    expect(r.paths).toEqual([{ from: 1, to: 5, edges: null }])
    expect(r.graph.nodes.map((n) => n.id).sort()).toEqual([1, 5])
  })

  it('no one picked: the whole graph', () => {
    expect(searchPeople(g, []).graph).toBe(g)
  })
})
