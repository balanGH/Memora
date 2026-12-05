/**
 * Kinship engine. Only basic facts are stored (parent, child, spouse,
 * sibling); every other relationship — sister, mother-in-law, Periyappa,
 * Machan… — is derived by following those links from the person in focus.
 *
 * Pure and deterministic (kinship.test.ts). Terms that depend on gender or
 * on who is older fall back to both options ("Annan / Thambi") when the
 * person's gender or birth year is not set, instead of guessing.
 */
import type { RelationKind } from '../api/types'

export type Gender = 'male' | 'female'

export interface KinPerson {
  id: number
  name: string | null
  gender?: string | null
  birth_year?: number | null
}

export interface KinEdge {
  id: number
  a: number
  b: number
  kind: RelationKind
}

/** P parent, C child, S spouse, B sibling */
export type Step = 'P' | 'C' | 'S' | 'B'

export interface Hop {
  step: Step
  /** the person this hop arrives at */
  to: number
  edgeId: number
}

export type KinGroup =
  | 'self'
  | 'parents'
  | 'spouse'
  | 'siblings'
  | 'children'
  | 'grandparents'
  | 'grandchildren'
  | 'inlaws'
  | 'extended'

export interface Kin {
  id: number
  /** reduced step code, e.g. "PB" = parent's sibling */
  code: string
  /** shortest path as stored (before reduction) */
  hops: Hop[]
  en: string
  /** Tamil script */
  ta: string
  /** Tamil in Latin letters */
  taLatin: string
  group: KinGroup
  /** "father's sister's son" */
  path: string
}

export const GROUP_ORDER: KinGroup[] = [
  'self',
  'parents',
  'spouse',
  'siblings',
  'children',
  'grandparents',
  'grandchildren',
  'inlaws',
  'extended'
]

export const GROUP_TITLE: Record<KinGroup, string> = {
  self: 'Centre',
  parents: 'Parents',
  spouse: 'Spouse',
  siblings: 'Brothers & sisters',
  children: 'Children',
  grandparents: 'Grandparents',
  grandchildren: 'Grandchildren',
  inlaws: 'In-laws',
  extended: 'Extended family'
}

/** Relationship kinds that build the family tree. */
export const KIN_KINDS: RelationKind[] = ['parent', 'child', 'spouse', 'sibling']

// ------------------------------------------------------------- graph ------

function adjacency(edges: KinEdge[]): Map<number, Hop[]> {
  const adj = new Map<number, Hop[]>()
  const add = (from: number, hop: Hop): void => {
    if (!adj.has(from)) adj.set(from, [])
    adj.get(from)!.push(hop)
  }
  for (const e of edges) {
    if (e.a === e.b) continue
    if (e.kind === 'parent') {
      add(e.a, { step: 'C', to: e.b, edgeId: e.id })
      add(e.b, { step: 'P', to: e.a, edgeId: e.id })
    } else if (e.kind === 'child') {
      add(e.a, { step: 'P', to: e.b, edgeId: e.id })
      add(e.b, { step: 'C', to: e.a, edgeId: e.id })
    } else if (e.kind === 'spouse' || e.kind === 'sibling') {
      const step: Step = e.kind === 'spouse' ? 'S' : 'B'
      add(e.a, { step, to: e.b, edgeId: e.id })
      add(e.b, { step, to: e.a, edgeId: e.id })
    }
  }
  return adj
}

/**
 * Shortest family path from `focus` to everyone reachable. Fewer hops win;
 * on a tie, the path with fewer marriages (blood before in-law).
 */
export function kinPaths(focus: number, edges: KinEdge[], maxHops = 6): Map<number, Hop[]> {
  const adj = adjacency(edges)
  const best = new Map<number, { cost: number; hops: Hop[] }>([[focus, { cost: 0, hops: [] }]])
  const queue: number[] = [focus]
  // Small graphs: a simple label-correcting search is plenty.
  while (queue.length) {
    const cur = queue.shift()!
    const { cost, hops } = best.get(cur)!
    if (hops.length >= maxHops) continue
    for (const h of adj.get(cur) ?? []) {
      if (h.to === focus) continue
      const c = cost + 10 + (h.step === 'S' ? 1 : 0)
      const prev = best.get(h.to)
      if (!prev || c < prev.cost) {
        best.set(h.to, { cost: c, hops: [...hops, h] })
        queue.push(h.to)
      }
    }
  }
  const out = new Map<number, Hop[]>()
  best.forEach((v, id) => out.set(id, v.hops))
  return out
}

/** Pairs of steps that mean one simpler step (the second hop's person kept). */
const RULES: Record<string, Step> = {
  PC: 'B', // parent's child = sibling
  BB: 'B', // sibling's sibling
  BP: 'P', // sibling's parent = parent
  CB: 'C', // child's sibling = child
  PS: 'P', // parent's spouse = (step-)parent
  SC: 'C', // spouse's child = (step-)child
  CP: 'S' // child's other parent
}

export function reduceHops(hops: Hop[]): Hop[] {
  let cur = hops.slice()
  let changed = true
  while (changed) {
    changed = false
    for (let i = 0; i + 1 < cur.length; i++) {
      const r = RULES[cur[i].step + cur[i + 1].step]
      if (r) {
        cur = [...cur.slice(0, i), { ...cur[i + 1], step: r }, ...cur.slice(i + 2)]
        changed = true
        break
      }
    }
  }
  return cur
}

// ------------------------------------------------------------- terms ------

interface Term {
  en: string
  ta: string
  taLatin: string
}
const t = (en: string, ta: string, taLatin: string): Term => ({ en, ta, taLatin })
/** "A / B" when we can't tell which applies. */
const either = (a: Term, b: Term, en?: string): Term =>
  t(en ?? `${a.en} / ${b.en}`, `${a.ta} / ${b.ta}`, `${a.taLatin} / ${b.taLatin}`)
const pick = (cond: boolean | null, yes: Term, no: Term, en?: string): Term =>
  cond === null ? either(yes, no, en) : cond ? yes : no

function genderOf(p: KinPerson | undefined): Gender | null {
  return p?.gender === 'male' || p?.gender === 'female' ? p.gender : null
}
/** true if a is older than b; null if unknown or the same year */
function older(a: KinPerson | undefined, b: KinPerson | undefined): boolean | null {
  if (!a?.birth_year || !b?.birth_year || a.birth_year === b.birth_year) return null
  return a.birth_year < b.birth_year
}
const byGender = (g: Gender | null, m: Term, f: Term, n: Term): Term =>
  g === 'male' ? m : g === 'female' ? f : n

const WORD: Record<Step, [string, string, string]> = {
  P: ['father', 'mother', 'parent'],
  C: ['son', 'daughter', 'child'],
  S: ['husband', 'wife', 'spouse'],
  B: ['brother', 'sister', 'sibling']
}
function pathText(hops: Hop[], people: Map<number, KinPerson>): string {
  return hops
    .map((h) => {
      const g = genderOf(people.get(h.to))
      return WORD[h.step][g === 'male' ? 0 : g === 'female' ? 1 : 2]
    })
    .join("'s ")
}

const PARENT = (g: Gender | null): Term =>
  byGender(g, t('father', 'அப்பா', 'Appa'), t('mother', 'அம்மா', 'Amma'), t('father / mother', 'அப்பா / அம்மா', 'Appa / Amma'))
const CHILD = (g: Gender | null): Term =>
  byGender(g, t('son', 'மகன்', 'Magan'), t('daughter', 'மகள்', 'Magal'), t('son / daughter', 'மகன் / மகள்', 'Magan / Magal'))
const NEPHEW = (g: Gender | null): Term =>
  byGender(g, t('nephew', 'மருமகன்', 'Marumagan'), t('niece', 'மருமகள்', 'Marumagal'), t('nephew / niece', 'மருமகன் / மருமகள்', 'Marumagan / Marumagal'))

/** Brother/sister terms by gender and who is older than `ego`. */
function siblingTerm(sib: KinPerson | undefined, ego: KinPerson | undefined, en = ''): Term {
  const g = genderOf(sib)
  const o = older(sib, ego)
  const pre = en ? `${en} ` : ''
  if (g === 'male')
    return pick(o, t(`${pre || 'elder '}brother`.trim(), 'அண்ணன்', 'Annan'), t(`${pre || 'younger '}brother`.trim(), 'தம்பி', 'Thambi'), `${pre}brother`)
  if (g === 'female')
    return pick(o, t(`${pre || 'elder '}sister`.trim(), 'அக்கா', 'Akka'), t(`${pre || 'younger '}sister`.trim(), 'தங்கை', 'Thangai'), `${pre}sister`)
  const o2 = older(sib, ego)
  if (o2 === true) return t(`${pre || 'elder '}brother / sister`.trim(), 'அண்ணன் / அக்கா', 'Annan / Akka')
  if (o2 === false) return t(`${pre || 'younger '}brother / sister`.trim(), 'தம்பி / தங்கை', 'Thambi / Thangai')
  return t(`${pre}brother / sister`.trim(), 'உடன்பிறப்பு', 'Udanpirappu')
}

/** Father's/mother's sibling, by side and by age relative to that parent. */
function uncleAunt(parent: KinPerson | undefined, u: KinPerson | undefined): Term {
  const pg = genderOf(parent)
  const ug = genderOf(u)
  const o = older(u, parent)
  if (pg === 'male') {
    if (ug === 'male') return pick(o, t('uncle', 'பெரியப்பா', 'Periyappa'), t('uncle', 'சித்தப்பா', 'Chithappa'), 'uncle')
    if (ug === 'female') return t('aunt', 'அத்தை', 'Athai')
  }
  if (pg === 'female') {
    if (ug === 'male') return t('uncle', 'மாமா', 'Mama')
    if (ug === 'female') return pick(o, t('aunt', 'பெரியம்மா', 'Periyamma'), t('aunt', 'சித்தி', 'Chithi'), 'aunt')
  }
  return byGender(ug, t('uncle', 'மாமா', 'Mama'), t('aunt', 'அத்தை', 'Athai'), t('uncle / aunt', 'மாமா / அத்தை', 'Mama / Athai'))
}

/** The spouse of an uncle/aunt takes the paired term. */
const SPOUSE_OF: Record<string, Term> = {
  Periyappa: t('aunt', 'பெரியம்மா', 'Periyamma'),
  Chithappa: t('aunt', 'சித்தி', 'Chithi'),
  Athai: t('uncle', 'மாமா', 'Mama'),
  Mama: t('aunt', 'அத்தை', 'Athai'),
  Periyamma: t('uncle', 'பெரியப்பா', 'Periyappa'),
  Chithi: t('uncle', 'சித்தப்பா', 'Chithappa')
}

function termFor(
  code: string,
  r: Hop[],
  ego: KinPerson | undefined,
  people: Map<number, KinPerson>
): Term & { group: KinGroup } {
  const at = (i: number): KinPerson | undefined => people.get(r[i]?.to)
  const target = at(r.length - 1)
  const g = genderOf(target)
  const side = (): string => {
    const pg = genderOf(at(0))
    return pg === 'male' ? ' (father’s side)' : pg === 'female' ? ' (mother’s side)' : ''
  }
  const G = (group: KinGroup, x: Term): Term & { group: KinGroup } => ({ ...x, group })

  switch (code) {
    case '':
      return G('self', t('centre', 'நான்', 'Naan'))
    case 'P':
      return G('parents', PARENT(g))
    case 'C':
      return G('children', CHILD(g))
    case 'S':
      return G('spouse', byGender(g, t('husband', 'கணவர்', 'Kanavar'), t('wife', 'மனைவி', 'Manaivi'), t('husband / wife', 'கணவர் / மனைவி', 'Kanavar / Manaivi')))
    case 'B':
      return G('siblings', siblingTerm(target, ego))
    case 'PP': {
      const x = byGender(g, t('grandfather', 'தாத்தா', 'Thatha'), t('grandmother', 'பாட்டி', 'Paati'), t('grandfather / grandmother', 'தாத்தா / பாட்டி', 'Thatha / Paati'))
      return G('grandparents', { ...x, en: x.en + side() })
    }
    case 'PPP':
      return G('grandparents', byGender(g, t('great-grandfather', 'கொள்ளுத் தாத்தா', 'Kollu thatha'), t('great-grandmother', 'கொள்ளுப் பாட்டி', 'Kollu paati'), t('great-grandparent', 'கொள்ளுத் தாத்தா / பாட்டி', 'Kollu thatha / paati')))
    case 'CC':
      return G('grandchildren', byGender(g, t('grandson', 'பேரன்', 'Peran'), t('granddaughter', 'பேத்தி', 'Pethi'), t('grandson / granddaughter', 'பேரன் / பேத்தி', 'Peran / Pethi')))
    case 'CCC':
      return G('grandchildren', byGender(g, t('great-grandson', 'கொள்ளுப் பேரன்', 'Kollu peran'), t('great-granddaughter', 'கொள்ளுப் பேத்தி', 'Kollu pethi'), t('great-grandchild', 'கொள்ளுப் பேரன் / பேத்தி', 'Kollu peran / pethi')))
    case 'PB': {
      const x = uncleAunt(at(0), at(1))
      return G('extended', { ...x, en: x.en + side() })
    }
    case 'PBS': {
      const u = uncleAunt(at(0), at(1))
      const x = SPOUSE_OF[u.taLatin] ?? byGender(g, t('uncle', 'மாமா', 'Mama'), t('aunt', 'அத்தை', 'Athai'), t('uncle / aunt', 'உறவினர்', 'Uravinar'))
      return G('extended', { ...x, en: `${x.en} (by marriage)${side()}` })
    }
    case 'PPB': {
      // grandparent's brother/sister: Periya (elder) / Chinna (younger) thatha-paati
      const o = older(target, at(1))
      const x =
        g === 'male'
          ? pick(o, t('great-uncle', 'பெரிய தாத்தா', 'Periya thatha'), t('great-uncle', 'சின்ன தாத்தா', 'Chinna thatha'), 'great-uncle')
          : g === 'female'
            ? pick(o, t('great-aunt', 'பெரிய பாட்டி', 'Periya paati'), t('great-aunt', 'சின்ன பாட்டி', 'Chinna paati'), 'great-aunt')
            : t('great-uncle / great-aunt', 'தாத்தா / பாட்டி', 'Thatha / Paati')
      return G('extended', { ...x, en: x.en + side() })
    }
    case 'PPBS': {
      const o = older(at(2), at(1))
      const x =
        g === 'male'
          ? pick(o, t('great-uncle (by marriage)', 'பெரிய தாத்தா', 'Periya thatha'), t('great-uncle (by marriage)', 'சின்ன தாத்தா', 'Chinna thatha'), 'great-uncle (by marriage)')
          : g === 'female'
            ? pick(o, t('great-aunt (by marriage)', 'பெரிய பாட்டி', 'Periya paati'), t('great-aunt (by marriage)', 'சின்ன பாட்டி', 'Chinna paati'), 'great-aunt (by marriage)')
            : t('great-uncle / great-aunt', 'தாத்தா / பாட்டி', 'Thatha / Paati')
      return G('extended', { ...x, en: x.en + side() })
    }
    case 'PBC': {
      const pg = genderOf(at(0))
      const ug = genderOf(at(1))
      if (pg && ug && pg === ug) {
        // parallel cousin (father's brother's / mother's sister's child):
        // called brother / sister in Tamil
        return G('extended', siblingTerm(target, ego, 'cousin'))
      }
      if (pg && ug) {
        // cross cousin (father's sister's / mother's brother's child)
        if (g === 'male')
          return G('extended', pick(older(target, ego), t('cousin', 'அத்தான்', 'Athan'), t('cousin', 'மச்சான்', 'Machan'), 'cousin'))
        if (g === 'female') return G('extended', t('cousin', 'மைத்துனி', 'Maithuni'))
      }
      return G('extended', t('cousin', 'உறவினர்', 'Uravinar'))
    }
    case 'BC':
    case 'SBC': {
      // brother's child for a man (or sister's for a woman) is a son/daughter
      // in Tamil; the cross relation is Marumagan / Marumagal
      const via = code === 'BC' ? ego : at(0)
      const sib = code === 'BC' ? at(0) : at(1)
      const eg = genderOf(via)
      const sg = genderOf(sib)
      const base = NEPHEW(g)
      if (eg && sg && eg === sg) {
        const c = CHILD(g)
        return G(code === 'BC' ? 'extended' : 'inlaws', { ...c, en: base.en })
      }
      return G(code === 'BC' ? 'extended' : 'inlaws', base)
    }
    case 'BCC':
      return G('extended', byGender(g, t('grandnephew', 'பேரன்', 'Peran'), t('grandniece', 'பேத்தி', 'Pethi'), t('grandnephew / niece', 'பேரன் / பேத்தி', 'Peran / Pethi')))
    case 'SP':
      return G('inlaws', byGender(g, t('father-in-law', 'மாமனார்', 'Mamanar'), t('mother-in-law', 'மாமியார்', 'Mamiyar'), t('father-in-law / mother-in-law', 'மாமனார் / மாமியார்', 'Mamanar / Mamiyar')))
    case 'SPP':
      return G('inlaws', byGender(g, t('grandfather-in-law', 'தாத்தா', 'Thatha'), t('grandmother-in-law', 'பாட்டி', 'Paati'), t('grandparent-in-law', 'தாத்தா / பாட்டி', 'Thatha / Paati')))
    case 'CS':
      return G('inlaws', byGender(g, t('son-in-law', 'மருமகன்', 'Marumagan'), t('daughter-in-law', 'மருமகள்', 'Marumagal'), t('son-in-law / daughter-in-law', 'மருமகன் / மருமகள்', 'Marumagan / Marumagal')))
    case 'CSP':
      return G('inlaws', t('co-parent-in-law', 'சம்பந்தி', 'Sambandhi'))
    case 'BS': {
      // sibling's spouse
      const sib = at(0)
      const sg = genderOf(sib)
      const o = older(sib, ego)
      if (sg === 'male') return G('inlaws', pick(o, t('sister-in-law', 'அண்ணி', 'Anni'), t('sister-in-law', 'தம்பி மனைவி', 'Thambi manaivi'), 'sister-in-law'))
      if (sg === 'female') return G('inlaws', pick(o, t('brother-in-law', 'அத்தான்', 'Athan'), t('brother-in-law', 'மாப்பிள்ளை', 'Mappillai'), 'brother-in-law'))
      return G('inlaws', byGender(g, t('brother-in-law', 'மைத்துனர்', 'Maithunar'), t('sister-in-law', 'அண்ணி', 'Anni'), t('brother-in-law / sister-in-law', 'மைத்துனர் / அண்ணி', 'Maithunar / Anni')))
    }
    case 'SB': {
      // spouse's sibling
      const sp = at(0)
      const spg = genderOf(sp)
      const o = older(target, sp)
      if (spg === 'female') {
        if (g === 'male') return G('inlaws', t('brother-in-law', 'மச்சான்', 'Machan'))
        if (g === 'female') return G('inlaws', pick(o, t('sister-in-law', 'அண்ணி', 'Anni'), t('sister-in-law', 'கொழுந்தியாள்', 'Kozhundhiyal'), 'sister-in-law'))
      }
      if (spg === 'male') {
        if (g === 'female') return G('inlaws', t('sister-in-law', 'நாத்தனார்', 'Nathanar'))
        if (g === 'male') return G('inlaws', pick(o, t('brother-in-law', 'மைத்துனர்', 'Maithunar'), t('brother-in-law', 'கொழுந்தன்', 'Kozhundhan'), 'brother-in-law'))
      }
      return G('inlaws', byGender(g, t('brother-in-law', 'மைத்துனர்', 'Maithunar'), t('sister-in-law', 'நாத்தனார்', 'Nathanar'), t('brother-in-law / sister-in-law', 'மைத்துனர் / நாத்தனார்', 'Maithunar / Nathanar')))
    }
    case 'SBS': {
      // spouse's sibling's spouse: wife's sister's husband / husband's brother's wife
      const spg = genderOf(at(0))
      const sg = genderOf(at(1))
      if (spg === 'female' && sg === 'female' && g !== 'female') return G('inlaws', t('co-brother-in-law', 'சகலை', 'Sagalai'))
      if (spg === 'male' && sg === 'male' && g !== 'male') return G('inlaws', t('co-sister-in-law', 'ஓரகத்தி', 'Oragathi'))
      return G('inlaws', t('in-law', 'உறவினர்', 'Uravinar'))
    }
    case 'BSP':
    case 'SBP':
      return G('inlaws', t('in-law', 'சம்பந்தி', 'Sambandhi'))
  }
  return G('extended', t('relative', 'உறவினர்', 'Uravinar'))
}

/**
 * Gender to use for terms: the one set on the person, else the opposite of a
 * spouse whose gender is set. Returns the guesses separately so the UI can
 * ask to confirm them.
 */
export function guessGenders(people: KinPerson[], edges: KinEdge[]): Map<number, Gender> {
  const set = new Map<number, Gender>()
  for (const p of people) {
    const g = genderOf(p)
    if (g) set.set(p.id, g)
  }
  const guess = new Map<number, Gender>()
  for (const e of edges) {
    if (e.kind !== 'spouse') continue
    for (const [x, y] of [[e.a, e.b], [e.b, e.a]]) {
      const gy = set.get(y)
      if (!set.has(x) && gy && !guess.has(x)) guess.set(x, gy === 'male' ? 'female' : 'male')
    }
  }
  return guess
}

/** Everyone in `focus`'s family with their relationship to `focus`. */
export function kinshipFrom(focus: number, people: KinPerson[], edges: KinEdge[]): Map<number, Kin> {
  const guessed = guessGenders(people, edges)
  const byId = new Map(
    people.map((p) => [p.id, guessed.has(p.id) ? { ...p, gender: guessed.get(p.id)! } : p])
  )
  const ego = byId.get(focus)
  const out = new Map<number, Kin>()
  kinPaths(focus, edges).forEach((hops, id) => {
    const r = reduceHops(hops)
    const code = r.map((h) => h.step).join('')
    const term = termFor(code, r, ego, byId)
    out.set(id, {
      id,
      code,
      hops,
      en: term.en,
      ta: term.ta,
      taLatin: term.taLatin,
      group: term.group,
      path: pathText(hops, byId)
    })
  })
  return out
}

// ---------------------------------------------------------- clean-up ------

export interface KinSuggestion {
  edgeId: number
  a: number
  b: number
  /** what the stored link says */
  stored: string
  /** what the family tree already says (b relative to a) */
  kin: Kin
  /** a basic kind the link can become, if one fits exactly */
  fix: 'sibling' | 'spouse' | null
}

/**
 * Vague links ("relative", custom) between people whose exact relationship
 * the tree already knows — e.g. a "relative" link between two children of
 * the same parent, who are siblings.
 */
export function cleanupSuggestions(people: KinPerson[], edges: (KinEdge & { label?: string })[]): KinSuggestion[] {
  const out: KinSuggestion[] = []
  const cache = new Map<number, Map<number, Kin>>()
  for (const e of edges) {
    if (e.kind !== 'relative' && e.kind !== 'custom') continue
    if (!cache.has(e.a)) cache.set(e.a, kinshipFrom(e.a, people, edges))
    const kin = cache.get(e.a)!.get(e.b)
    if (!kin || !kin.code) continue
    out.push({
      edgeId: e.id,
      a: e.a,
      b: e.b,
      stored: e.label || e.kind,
      kin,
      fix: kin.code === 'B' ? 'sibling' : kin.code === 'S' ? 'spouse' : null
    })
  }
  return out
}

/** Family members (people reachable through family links) of `focus`. */
export function familyOf(focus: number, edges: KinEdge[]): Set<number> {
  return new Set(kinPaths(focus, edges).keys())
}

// ------------------------------------------------------- missing links ----

export interface MissingParent {
  parent: number
  child: number
  /** the person the guess comes from (the other parent, or a sibling) */
  via: number
  why: 'spouse-of-parent' | 'parent-of-sibling'
}

/**
 * Parent links the family implies but that aren't saved, so the tree can draw
 * them: a parent's spouse is usually the other parent, and siblings share
 * parents. Only for children with fewer than two parents, never more.
 */
export function missingParentLinks(edges: KinEdge[]): MissingParent[] {
  // Follow the chain through: a link suggested in one round (e.g. Grandma as
  // Dad's mother) can imply more (Grandma as mother of Dad's siblings),
  // so one "Add all" completes the family.
  const all: MissingParent[] = []
  let current = edges
  for (let round = 0; round < 10; round++) {
    const found = missingParentRound(current)
    if (!found.length) break
    all.push(...found)
    current = [...current, ...found.map((m, i) => ({ id: -1 - all.length - i, a: m.parent, b: m.child, kind: 'parent' as const }))]
  }
  return all
}

function missingParentRound(edges: KinEdge[]): MissingParent[] {
  const parentsOf = new Map<number, Set<number>>()
  const addP = (p: number, c: number): void => {
    if (!parentsOf.has(c)) parentsOf.set(c, new Set())
    parentsOf.get(c)!.add(p)
  }
  const spouses = new Map<number, number[]>()
  const siblings = new Map<number, number[]>()
  const linked = new Set<string>()
  const pair = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`)
  for (const e of edges) {
    linked.add(pair(e.a, e.b))
    if (e.kind === 'parent') addP(e.a, e.b)
    else if (e.kind === 'child') addP(e.b, e.a)
    else if (e.kind === 'spouse' || e.kind === 'sibling') {
      const m = e.kind === 'spouse' ? spouses : siblings
      for (const [x, y] of [[e.a, e.b], [e.b, e.a]]) {
        if (!m.has(x)) m.set(x, [])
        m.get(x)!.push(y)
      }
    }
  }
  const out: MissingParent[] = []
  const proposed = new Map<number, Set<number>>()
  const propose = (parent: number, child: number, via: number, why: MissingParent['why']): void => {
    const have = parentsOf.get(child) ?? new Set<number>()
    const prop = proposed.get(child) ?? new Set<number>()
    if (parent === child || have.has(parent) || prop.has(parent)) return
    if (have.size + prop.size >= 2) return
    // already linked some other way (e.g. "relative"): the tidy-up handles it
    if (linked.has(pair(parent, child))) return
    prop.add(parent)
    proposed.set(child, prop)
    out.push({ parent, child, via, why })
  }
  for (const [child, ps] of [...parentsOf.entries()].sort((a, b) => a[0] - b[0])) {
    if (ps.size !== 1) continue
    const [p] = [...ps]
    const sp = spouses.get(p) ?? []
    if (sp.length === 1) propose(sp[0], child, p, 'spouse-of-parent')
  }
  for (const [child, sibs] of [...siblings.entries()].sort((a, b) => a[0] - b[0])) {
    for (const s of sibs) {
      for (const p of [...(parentsOf.get(s) ?? [])].sort((a, b) => a - b)) propose(p, child, s, 'parent-of-sibling')
    }
  }
  return out
}
