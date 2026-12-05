import { describe, expect, it } from 'vitest'
import type { RelationKind } from '../api/types'
import { cleanupSuggestions, guessGenders, kinshipFrom, missingParentLinks, reduceHops, type KinEdge, type KinPerson } from './kinship'

let nextEdge = 1
const e = (a: number, b: number, kind: RelationKind): KinEdge & { label: string } => ({
  id: nextEdge++,
  a,
  b,
  kind,
  label: kind
})
const P = (id: number, name: string, gender?: 'male' | 'female', birth_year?: number): KinPerson => ({
  id,
  name,
  gender: gender ?? null,
  birth_year: birth_year ?? null
})

// A sample family, plus in-laws and cousins.
const ME = 1, DAD = 2, SISTER = 3, WIFE = 4, AMMA = 5
const L_FATHER = 6, L_MOTHER = 7, L_BROTHER = 8, L_SISTER = 9, L_SISTER_HUSBAND = 10
const PERIYAPPA = 11, CHITHAPPA = 12, ATHAI = 13, MAMA = 14, MAMA_WIFE = 15
const MAMA_SON = 16, MAMA_DAUGHTER = 17, CHITHAPPA_SON = 18, GRANDPA = 19
const SON = 20, SON_WIFE = 21, SON_WIFE_FATHER = 22, SISTER_HUSBAND = 23, SISTER_SON = 24

const people: KinPerson[] = [
  P(ME, 'Me', 'male', 1990),
  P(DAD, 'Dad', 'male', 1960),
  P(SISTER, 'Sister', 'female', 1993),
  P(WIFE, 'Wife', 'female', 1992),
  P(AMMA, 'Amma', 'female', 1963),
  P(L_FATHER, 'L father', 'male'),
  P(L_MOTHER, 'L mother', 'female'),
  P(L_BROTHER, 'L brother', 'male'),
  P(L_SISTER, 'L younger sister', 'female', 1995),
  P(L_SISTER_HUSBAND, 'L sister husband', 'male'),
  P(PERIYAPPA, 'Periyappa', 'male', 1955),
  P(CHITHAPPA, 'Chithappa', 'male', 1965),
  P(ATHAI, 'Athai', 'female'),
  P(MAMA, 'Mama', 'male'),
  P(MAMA_WIFE, 'Mama wife', 'female'),
  P(MAMA_SON, 'Mama son', 'male', 1987),
  P(MAMA_DAUGHTER, 'Mama daughter', 'female'),
  P(CHITHAPPA_SON, 'Chithappa son', 'male', 1992),
  P(GRANDPA, 'Thatha', 'male'),
  P(SON, 'Son', 'male'),
  P(SON_WIFE, 'Son wife', 'female'),
  P(SON_WIFE_FATHER, 'Son wife father', 'male'),
  P(SISTER_HUSBAND, 'Sister husband', 'male'),
  P(SISTER_SON, 'Sister son', 'male')
]
const edges = [
  e(DAD, ME, 'parent'),
  e(DAD, SISTER, 'parent'),
  e(AMMA, ME, 'parent'),
  e(DAD, AMMA, 'spouse'),
  e(ME, WIFE, 'spouse'),
  e(L_FATHER, WIFE, 'parent'),
  e(L_MOTHER, WIFE, 'parent'),
  e(WIFE, L_BROTHER, 'sibling'),
  e(WIFE, L_SISTER, 'sibling'),
  e(L_SISTER, L_SISTER_HUSBAND, 'spouse'),
  e(DAD, PERIYAPPA, 'sibling'),
  e(DAD, CHITHAPPA, 'sibling'),
  e(DAD, ATHAI, 'sibling'),
  e(AMMA, MAMA, 'sibling'),
  e(MAMA, MAMA_WIFE, 'spouse'),
  e(MAMA, MAMA_SON, 'parent'),
  e(MAMA, MAMA_DAUGHTER, 'parent'),
  e(CHITHAPPA, CHITHAPPA_SON, 'parent'),
  e(GRANDPA, DAD, 'parent'),
  e(ME, SON, 'parent'),
  e(SON, SON_WIFE, 'spouse'),
  e(SON_WIFE_FATHER, SON_WIFE, 'parent'),
  e(SISTER, SISTER_HUSBAND, 'spouse'),
  e(SISTER_SON, SISTER, 'child'),
  e(ME, 99, 'friend') // ignored: friends aren't family
]

const kin = kinshipFrom(ME, people, edges)
const term = (id: number): string => `${kin.get(id)!.en} | ${kin.get(id)!.taLatin}`

describe('kinship from Me', () => {
  it('derives the sister through the shared parent (no sibling link stored)', () => {
    expect(kin.get(SISTER)!.code).toBe('B')
    expect(term(SISTER)).toBe('younger sister | Thangai')
    expect(kin.get(SISTER)!.ta).toBe('தங்கை')
    expect(kin.get(SISTER)!.path).toBe("father's daughter")
    expect(kin.get(SISTER)!.group).toBe('siblings')
  })

  it('parents, spouse, grandparent', () => {
    expect(term(DAD)).toBe('father | Appa')
    expect(term(AMMA)).toBe('mother | Amma')
    expect(term(WIFE)).toBe('wife | Manaivi')
    expect(term(GRANDPA)).toBe('grandfather (father’s side) | Thatha')
  })

  it('in-laws: MIL/FIL, wife’s siblings, co-brother', () => {
    expect(term(L_FATHER)).toBe('father-in-law | Mamanar')
    expect(term(L_MOTHER)).toBe('mother-in-law | Mamiyar')
    expect(term(L_BROTHER)).toBe('brother-in-law | Machan')
    expect(term(L_SISTER)).toBe('sister-in-law | Kozhundhiyal')
    expect(term(L_SISTER_HUSBAND)).toBe('co-brother-in-law | Sagalai')
    expect(kin.get(L_FATHER)!.group).toBe('inlaws')
  })

  it('uncles and aunts by side and age', () => {
    expect(term(PERIYAPPA)).toBe('uncle (father’s side) | Periyappa')
    expect(term(CHITHAPPA)).toBe('uncle (father’s side) | Chithappa')
    expect(term(ATHAI)).toBe('aunt (father’s side) | Athai')
    expect(term(MAMA)).toBe('uncle (mother’s side) | Mama')
    expect(term(MAMA_WIFE)).toBe('aunt (by marriage) (mother’s side) | Athai')
  })

  it('cross and parallel cousins', () => {
    expect(term(MAMA_SON)).toBe('cousin | Athan') // older cross cousin
    expect(term(MAMA_DAUGHTER)).toBe('cousin | Maithuni')
    expect(term(CHITHAPPA_SON)).toBe('cousin brother | Thambi') // parallel: younger brother
  })

  it('children, DIL, sambandhi; sister’s family', () => {
    expect(term(SON)).toBe('son | Magan')
    expect(term(SON_WIFE)).toBe('daughter-in-law | Marumagal')
    expect(term(SON_WIFE_FATHER)).toBe('co-parent-in-law | Sambandhi')
    expect(term(SISTER_HUSBAND)).toBe('brother-in-law | Mappillai') // younger sister's husband
    expect(term(SISTER_SON)).toBe('nephew | Marumagan') // sister's son for a man
  })

  it('excludes friends', () => {
    expect(kin.has(99)).toBe(false)
  })
})

describe('re-centring changes every term', () => {
  it('from the wife: Dad is father-in-law, Sister is Nathanar', () => {
    const k = kinshipFrom(WIFE, people, edges)
    expect(k.get(DAD)!.en).toBe('father-in-law')
    expect(k.get(SISTER)!.taLatin).toBe('Nathanar')
    expect(k.get(ME)!.en).toBe('husband')
  })
  it('from the sister: Me is elder brother (Annan), the wife is Anni', () => {
    const k = kinshipFrom(SISTER, people, edges)
    expect(k.get(ME)!.taLatin).toBe('Annan')
    expect(k.get(WIFE)!.taLatin).toBe('Anni')
  })
})

describe('unknown gender or age gives both options instead of guessing', () => {
  it('sibling with no birth years', () => {
    const ps = [P(1, 'Me', 'male'), P(2, 'Dad', 'male'), P(3, 'Sis', 'female')]
    const k = kinshipFrom(1, ps, [e(2, 1, 'parent'), e(2, 3, 'parent')])
    expect(k.get(3)!.en).toBe('sister')
    expect(k.get(3)!.taLatin).toBe('Akka / Thangai')
  })
  it('no gender at all: both options, never a vague "parent-in-law"', () => {
    const ps = [P(1, 'Me'), P(2, 'X'), P(3, 'Y'), P(4, 'W'), P(5, 'WDad')]
    const k = kinshipFrom(1, ps, [e(2, 1, 'parent'), e(2, 3, 'parent'), e(1, 4, 'spouse'), e(5, 4, 'parent')])
    expect(k.get(2)!.en).toBe('father / mother')
    expect(k.get(3)!.en).toBe('brother / sister')
    expect(k.get(3)!.taLatin).toBe('Udanpirappu')
    expect(k.get(4)!.en).toBe('husband / wife')
    expect(k.get(5)!.en).toBe('father-in-law / mother-in-law')
    expect(k.get(5)!.taLatin).toBe('Mamanar / Mamiyar')
  })
  it('age known, gender not: elder / younger still shown', () => {
    const ps = [P(1, 'Me', undefined, 1990), P(2, 'Dad'), P(3, 'Y', undefined, 1994)]
    const k = kinshipFrom(1, ps, [e(2, 1, 'parent'), e(2, 3, 'parent')])
    expect(k.get(3)!.taLatin).toBe('Thambi / Thangai')
  })
})

describe('reduceHops', () => {
  it('collapses parent→child to sibling and sibling→parent to parent', () => {
    const h = (step: 'P' | 'C' | 'S' | 'B', to: number) => ({ step, to, edgeId: to })
    expect(reduceHops([h('P', 2), h('C', 3)]).map((x) => x.step + x.to)).toEqual(['B3'])
    expect(reduceHops([h('B', 2), h('P', 3), h('C', 4)]).map((x) => x.step + x.to)).toEqual(['B4'])
    expect(reduceHops([h('S', 2), h('P', 3)]).map((x) => x.step)).toEqual(['S', 'P'])
  })
})

describe('cleanupSuggestions', () => {
  it('flags the "relative" link between siblings and offers "sibling"', () => {
    const ps = [P(1, 'Me', 'male'), P(2, 'Dad', 'male'), P(3, 'Sister', 'female'), P(4, 'Friend', 'female')]
    const rel = e(1, 3, 'relative')
    const vague = e(1, 4, 'relative') // no family path: nothing to suggest
    const s = cleanupSuggestions(ps, [e(2, 1, 'parent'), e(2, 3, 'parent'), rel, vague])
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ edgeId: rel.id, fix: 'sibling', stored: 'relative' })
    expect(s[0].kin.en).toBe('sister')
  })
})

describe('gender guessed from a spouse', () => {
  it('wife set as female makes the husband male (and his parents in-laws for her)', () => {
    // Dad - Mom spouses, only Mom's gender set
    const ps = [P(1, 'Me', 'male', 1990), P(2, 'Dad', undefined, 1960), P(3, 'Mom', 'female', 1965), P(4, 'Wife', 'female')]
    const es = [e(2, 1, 'parent'), e(3, 1, 'parent'), e(2, 3, 'spouse'), e(1, 4, 'spouse')]
    expect(guessGenders(ps, es)).toEqual(new Map([[2, 'male']]))
    const k = kinshipFrom(4, ps, es)
    expect(k.get(2)!.en).toBe('father-in-law')
    expect(k.get(3)!.en).toBe('mother-in-law')
    expect(k.get(3)!.taLatin).toBe('Mamiyar')
  })
})

describe("grandparents and grandma's sister", () => {
  // Me, Dad, Mom, Grandpa + Grandma (dad's parents),
  // MomsMom (mom's mom), GreatAunt (MomsMom's younger sister)
  const ps = [
    P(1, 'Me', 'male', 1990), P(2, 'Dad', 'male', 1960), P(3, 'Mom', 'female', 1965),
    P(4, 'Grandpa', 'male'), P(5, 'Grandma', 'female'), P(6, 'MomsMom', 'female', 1935),
    P(7, 'GreatAunt', 'female', 1940), P(8, 'Sister', 'female', 1994)
  ]
  const es = [
    e(2, 1, 'parent'), e(3, 1, 'parent'), e(2, 8, 'parent'), e(3, 8, 'parent'), e(2, 3, 'spouse'),
    e(4, 2, 'parent'), e(5, 2, 'parent'), e(4, 5, 'spouse'),
    e(6, 3, 'parent'), e(6, 7, 'sibling')
  ]
  const k = kinshipFrom(1, ps, es)
  it('Thatha / Paati on each side', () => {
    expect(`${k.get(4)!.en} | ${k.get(4)!.taLatin}`).toBe('grandfather (father’s side) | Thatha')
    expect(`${k.get(5)!.en} | ${k.get(5)!.taLatin}`).toBe('grandmother (father’s side) | Paati')
    expect(`${k.get(6)!.en} | ${k.get(6)!.taLatin}`).toBe('grandmother (mother’s side) | Paati')
  })
  it("grandma's younger sister is Chinna paati for Me, Chithi for Mom", () => {
    expect(`${k.get(7)!.en} | ${k.get(7)!.taLatin}`).toBe('great-aunt (mother’s side) | Chinna paati')
    expect(k.get(7)!.path).toBe("mother's mother's sister")
    expect(kinshipFrom(3, ps, es).get(7)!.taLatin).toBe('Chithi')
  })
  it('the sister is younger sister through both parents', () => {
    expect(k.get(8)!.taLatin).toBe('Thangai')
  })
})

describe('missingParentLinks', () => {
  it("a father's wife is suggested as the mother", () => {
    const s = missingParentLinks([e(4, 2, 'parent'), e(4, 5, 'spouse')])
    expect(s).toEqual([{ parent: 5, child: 2, via: 4, why: 'spouse-of-parent' }])
  })
  it("a sibling's parents are suggested for a child with none", () => {
    const s = missingParentLinks([e(2, 1, 'parent'), e(3, 1, 'parent'), e(1, 8, 'sibling')])
    expect(s.map((x) => [x.parent, x.child, x.why])).toEqual([
      [2, 8, 'parent-of-sibling'],
      [3, 8, 'parent-of-sibling']
    ])
  })
  it('follows the chain: a suggested mother is also suggested for the siblings', () => {
    // Grandpa(4) parent of Dad(2); spouse Grandma(5); Dad's sibling Aunt(9)
    const s = missingParentLinks([e(4, 2, 'parent'), e(4, 5, 'spouse'), e(2, 9, 'sibling')])
    expect(s.map((x) => [x.parent, x.child])).toEqual([[5, 2], [4, 9], [5, 9]])
  })
  it('never proposes a third parent, a duplicate, or over an existing link', () => {
    expect(missingParentLinks([e(2, 1, 'parent'), e(3, 1, 'parent'), e(2, 4, 'spouse')])).toEqual([])
    expect(missingParentLinks([e(4, 2, 'parent'), e(4, 5, 'spouse'), e(5, 2, 'relative')])).toEqual([])
    expect(missingParentLinks([e(4, 2, 'parent'), e(4, 5, 'spouse'), e(4, 6, 'spouse')])).toEqual([])
    expect(missingParentLinks([e(2, 4, 'child'), e(4, 5, 'spouse')])).toEqual([
      { parent: 5, child: 2, via: 4, why: 'spouse-of-parent' }
    ])
  })
})
