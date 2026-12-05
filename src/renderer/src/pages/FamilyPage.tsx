import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert,
  Autocomplete,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography
} from '@mui/material'
import FamilyRestroomIcon from '@mui/icons-material/FamilyRestroom'
import HubIcon from '@mui/icons-material/Hub'
import FitScreenIcon from '@mui/icons-material/FitScreen'
import FullscreenIcon from '@mui/icons-material/Fullscreen'
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh'
import { api, personFaceUrl } from '../api/client'
import type { Person, PersonEstimates, RelationEdge, RelationKind } from '../api/types'
import FamilyTree from '../components/FamilyTree'
import type { FEdge } from '../relations/familyLayout'
import {
  cleanupSuggestions,
  familyOf,
  GROUP_ORDER,
  GROUP_TITLE,
  guessGenders,
  KIN_KINDS,
  missingParentLinks,
  kinshipFrom,
  type Kin,
  type KinEdge,
  type KinPerson
} from '../relations/kinship'
import { useNotify } from '../context/FeedbackContext'

type Lang = 'en' | 'ta' | 'both'
const LANG_KEY = 'memora.family.lang'
const FOCUS_KEY = 'memora.family.focus'
const AUTO_KEY = 'memora.family.autoParents'
/** parent links the user undid or deleted: never auto-added again */
const NO_AUTO_KEY = 'memora.family.noAutoParents'
const linkKey = (parent: number, child: number): string => `${parent}-${child}`
function readNoAuto(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(NO_AUTO_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

interface PersonInfo extends KinPerson {
  photo_count?: number
}

const nameOf = (p: PersonInfo | undefined, id: number): string => p?.name || `Unnamed #${id}`
const kindOf = (e: RelationEdge): RelationKind => e.kind ?? 'custom'
const isPlaceholder = (e: RelationEdge): boolean => kindOf(e) === 'custom' && e.label === 'appears with'

/** How a stored link reads from `me`'s side, for the editor list. */
function linkPhrase(e: RelationEdge, me: number): string {
  const k = kindOf(e)
  if (k === 'parent') return e.person_a === me ? 'Parent of' : 'Child of'
  if (k === 'child') return e.person_a === me ? 'Child of' : 'Parent of'
  if (k === 'spouse') return 'Spouse of'
  if (k === 'sibling') return 'Sibling of'
  if (k === 'custom') return e.label || 'Custom'
  return k.charAt(0).toUpperCase() + k.slice(1)
}

/** Choices in "Add relationship": label, stored kind, and helper text. */
const ADD_KINDS: { key: string; kind: RelationKind; title: string }[] = [
  { key: 'parent', kind: 'parent', title: 'Father / mother of…' },
  { key: 'child', kind: 'child', title: 'Son / daughter of…' },
  { key: 'spouse', kind: 'spouse', title: 'Husband / wife of…' },
  { key: 'sibling', kind: 'sibling', title: 'Brother / sister of…' },
  { key: 'friend', kind: 'friend', title: 'Friend of…' },
  { key: 'colleague', kind: 'colleague', title: 'Colleague of…' },
  { key: 'relative', kind: 'relative', title: 'Relative (other) of…' }
]

function errorText(e: unknown): string {
  return e instanceof Error ? e.message.replace(/^\d+:\s*/, '') : String(e)
}

export default function FamilyPage(): JSX.Element {
  const navigate = useNavigate()
  const notify = useNotify()
  const [params, setParams] = useSearchParams()
  const [people, setPeople] = useState<Map<number, PersonInfo>>(new Map())
  const [edges, setEdges] = useState<RelationEdge[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem(LANG_KEY) as Lang) || 'both')
  const [editing, setEditing] = useState<number | null>(null)
  const [resetSignal, setResetSignal] = useState(0)

  const load = useCallback(async () => {
    try {
      const [g, p] = await Promise.all([api.relations(), api.people(true)])
      const map = new Map<number, PersonInfo>()
      for (const x of p.people as Person[]) map.set(x.id, x)
      for (const n of g.nodes) if (!map.has(n.id)) map.set(n.id, n)
      setPeople(map)
      setEdges(g.edges)
      setLoadError(null)
    } catch (e) {
      setLoadError(errorText(e))
    } finally {
      setLoaded(true)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => localStorage.setItem(LANG_KEY, lang), [lang])

  const kinEdges: KinEdge[] = useMemo(
    () => edges.map((e) => ({ id: e.id, a: e.person_a, b: e.person_b, kind: kindOf(e) })),
    [edges]
  )
  const peopleList = useMemo(() => [...people.values()], [people])

  // ---- focus: ?focus=, then last used, then "Me", then the biggest family
  const focus = useMemo(() => {
    const fromUrl = Number(params.get('focus'))
    if (fromUrl && people.has(fromUrl)) return fromUrl
    const saved = Number(localStorage.getItem(FOCUS_KEY))
    if (saved && people.has(saved)) return saved
    const me = peopleList.find((p) => p.name?.trim().toLowerCase() === 'me')
    if (me) return me.id
    let best: number | null = null
    let size = 0
    for (const e of kinEdges) {
      if (!KIN_KINDS.includes(e.kind)) continue
      const n = familyOf(e.a, kinEdges).size
      if (n > size) {
        size = n
        best = e.a
      }
    }
    return best ?? peopleList[0]?.id ?? null
  }, [params, people, peopleList, kinEdges])

  const setFocus = useCallback(
    (id: number) => {
      localStorage.setItem(FOCUS_KEY, String(id))
      setParams({ focus: String(id) }, { replace: true })
    },
    [setParams]
  )

  const kin = useMemo(
    () => (focus === null ? new Map<number, Kin>() : kinshipFrom(focus, peopleList, kinEdges)),
    [focus, peopleList, kinEdges]
  )
  // parent links the family implies (a parent's spouse, a sibling's parents).
  // Added automatically (with Undo) unless the user turned that off; links
  // the user undid or deleted are never re-added.
  const [autoParents, setAutoParents] = useState(() => localStorage.getItem(AUTO_KEY) !== '0')
  useEffect(() => localStorage.setItem(AUTO_KEY, autoParents ? '1' : '0'), [autoParents])
  const [noAuto, setNoAuto] = useState<Set<string>>(readNoAuto)
  const dismiss = useCallback((keys: string[]) => {
    setNoAuto((prev) => {
      const next = new Set([...prev, ...keys])
      localStorage.setItem(NO_AUTO_KEY, JSON.stringify([...next]))
      return next
    })
  }, [])
  const missing = useMemo(
    () => missingParentLinks(kinEdges).filter((m) => !noAuto.has(linkKey(m.parent, m.child))),
    [kinEdges, noAuto]
  )
  const [addingMissing, setAddingMissing] = useState(false)
  const tried = useRef(new Set<string>()) // never retry a link that failed
  const addMissing = useCallback(
    async (list: typeof missing, auto = false): Promise<void> => {
      setAddingMissing(true)
      const created: { id: number; key: string }[] = []
      const failed: string[] = []
      for (const m of list) {
        tried.current.add(linkKey(m.parent, m.child))
        try {
          const r = await api.addRelation({ person_a: m.parent, person_b: m.child, kind: 'parent' })
          created.push({ id: r.relation.id, key: linkKey(m.parent, m.child) })
        } catch (e) {
          failed.push(`${nameOf(people.get(m.parent), m.parent)}: ${errorText(e)}`)
        }
      }
      setAddingMissing(false)
      const first = list[0]
      const what =
        created.length === 1 && first
          ? `Linked ${nameOf(people.get(first.parent), first.parent)} as ${nameOf(people.get(first.child), first.child)}’s parent`
          : `Linked ${created.length} implied parents`
      if (created.length || failed.length) {
        notify(
          (auto ? `${what} automatically` : what) + (failed.length ? ` · ${failed.length} failed (${failed[0]})` : ''),
          {
            severity: failed.length ? 'warning' : 'success',
            undo: created.length
              ? async () => {
                  dismiss(created.map((c) => c.key))
                  for (const c of created) await api.deleteRelation(c.id).catch(() => {})
                  load()
                }
              : undefined
          }
        )
      }
      load()
    },
    [people, notify, dismiss, load]
  )
  useEffect(() => {
    if (!loaded || !autoParents || addingMissing) return
    const todo = missing.filter((m) => !tried.current.has(linkKey(m.parent, m.child)))
    if (todo.length) addMissing(todo, true)
  }, [loaded, autoParents, addingMissing, missing, addMissing])
  const suggestions = useMemo(() => cleanupSuggestions(peopleList, edges.map((e) => ({
    id: e.id, a: e.person_a, b: e.person_b, kind: kindOf(e), label: e.label
  }))), [peopleList, edges])

  // tree: the focus person's family only; friends are listed separately
  const treeNodes = useMemo(
    () =>
      [...kin.keys()].map((id) => {
        const p = people.get(id)
        return { id, name: p?.name ?? null, photo_count: p?.photo_count }
      }),
    [kin, people]
  )
  const treeEdges: FEdge[] = useMemo(
    () =>
      edges
        .filter((e) => KIN_KINDS.includes(kindOf(e)) && kin.has(e.person_a) && kin.has(e.person_b))
        .map((e) => ({
          id: e.id,
          a: e.person_a,
          b: e.person_b,
          kind: kindOf(e),
          label: e.label,
          directed: !!e.directed
        })),
    [edges, kin]
  )

  const termLine = useCallback(
    (k: Kin | undefined): string | null => {
      if (!k) return null
      if (!k.code) return lang === 'ta' ? 'மையம்' : 'Centre'
      return lang === 'ta' ? k.taLatin : k.en
    },
    [lang]
  )
  const tagLine = useCallback(
    (k: Kin | undefined): string | null => {
      if (!k || !k.code || lang === 'en') return null
      // long terms: Tamil script only, so the pill stays within the card
      const both = `${k.ta} · ${k.taLatin}`
      return lang === 'ta' || both.length > 20 ? k.ta : both
    },
    [lang]
  )

  // family members whose gender isn't set (terms may be a guess or show
  // both options): offer one-click Male / Female
  const guessed = useMemo(() => guessGenders(peopleList, kinEdges), [peopleList, kinEdges])
  const uncertain = useMemo(
    () =>
      [...kin.values()].filter(
        (k) => k.code && (!people.get(k.id)?.gender || k.taLatin.includes(' / '))
      ),
    [kin, people]
  )
  const setGender = async (id: number, gender: 'male' | 'female'): Promise<void> => {
    try {
      await api.setPersonDetails(id, { gender })
      load()
    } catch (e) {
      notify(errorText(e), { severity: 'error' })
    }
  }
  const others = useMemo(() => {
    if (focus === null) return []
    return edges
      .filter((e) => !KIN_KINDS.includes(kindOf(e)) && (e.person_a === focus || e.person_b === focus))
      .map((e) => ({ edge: e, other: e.person_a === focus ? e.person_b : e.person_a }))
  }, [edges, focus])
  const othersByKind = useMemo(() => {
    const m = new Map<string, typeof others>()
    for (const o of others) {
      const label = isPlaceholder(o.edge) ? 'Appears with' : linkPhrase(o.edge, focus ?? -1)
      if (!m.has(label)) m.set(label, [])
      m.get(label)!.push(o)
    }
    return [...m.entries()]
  }, [others, focus])

  // ---- full screen (window + screen when allowed; dialogs still on top)
  const [full, setFull] = useState(false)
  const [winH, setWinH] = useState(() => window.innerHeight)
  useEffect(() => {
    const onResize = (): void => setWinH(window.innerHeight)
    const onFs = (): void => {
      if (!document.fullscreenElement) setFull(false)
    }
    window.addEventListener('resize', onResize)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      window.removeEventListener('resize', onResize)
      document.removeEventListener('fullscreenchange', onFs)
    }
  }, [])
  const toggleFull = (): void => {
    if (full) {
      setFull(false)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    } else {
      setFull(true)
      document.documentElement.requestFullscreen?.().catch(() => {})
    }
  }
  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector('.MuiModal-root')) return
      setFull(false)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])

  const applyFix = async (edgeId: number, fix: 'sibling' | 'spouse' | null): Promise<void> => {
    const e = edges.find((x) => x.id === edgeId)
    if (!e) return
    try {
      if (fix) await api.updateRelation(edgeId, { person_a: e.person_a, person_b: e.person_b, kind: fix })
      else await api.deleteRelation(edgeId)
      notify(fix ? `Saved as ${fix}` : 'Link removed — the tree already shows it', { severity: 'success' })
      load()
    } catch (err) {
      notify(errorText(err), { severity: 'error' })
    }
  }

  if (loaded && loadError) {
    return (
      <Alert severity="error" action={<Button onClick={load}>Retry</Button>} sx={{ m: 3 }}>
        Couldn’t load your family: {loadError}
      </Alert>
    )
  }

  const focusName = focus !== null ? nameOf(people.get(focus), focus) : ''
  const groups = GROUP_ORDER.filter((g) => g !== 'self')
    .map((g) => ({ g, items: [...kin.values()].filter((k) => k.group === g) }))
    .filter((x) => x.items.length)
  const named = peopleList
    .filter((p) => p.name)
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))

  return (
    <Box sx={{ height: '100%', overflow: 'auto', px: 3, pt: 2, pb: 4 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
        <FamilyRestroomIcon color="primary" />
        <Typography variant="h5" sx={{ fontWeight: 600, mr: 1 }}>
          Family
        </Typography>
        <Autocomplete
          size="small"
          sx={{ width: 280 }}
          options={named}
          value={focus !== null ? people.get(focus) ?? null : null}
          getOptionLabel={(p) => nameOf(p, p.id)}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          onChange={(_, p) => p && setFocus(p.id)}
          renderOption={(props, p) => (
            <li {...props} key={p.id}>
              <Avatar src={personFaceUrl(p.id)} sx={{ width: 24, height: 24, mr: 1 }} />
              {nameOf(p, p.id)}
            </li>
          )}
          renderInput={(ps) => <TextField {...ps} label="Centred on" />}
        />
        <ToggleButtonGroup size="small" exclusive value={lang} onChange={(_, v) => v && setLang(v)} aria-label="Language">
          <ToggleButton value="en">English</ToggleButton>
          <ToggleButton value="ta">தமிழ்</ToggleButton>
          <ToggleButton value="both">Both</ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="A parent's spouse becomes the other parent, and brothers and sisters share parents. Each addition can be undone.">
          <FormControlLabel
            control={<Switch size="small" checked={autoParents} onChange={(e) => setAutoParents(e.target.checked)} />}
            label="Auto-complete parents"
            sx={{ ml: 0.5, '& .MuiFormControlLabel-label': { fontSize: 14 } }}
          />
        </Tooltip>
        <Box sx={{ flex: 1 }} />
        <Tooltip describeChild title="Everyone: friends, colleagues and family in one graph">
          <Button startIcon={<HubIcon />} onClick={() => navigate('/relations')}>
            People graph
          </Button>
        </Tooltip>
        {focus !== null && (
          <Button startIcon={<EditIcon />} onClick={() => setEditing(focus)}>
            Edit {focusName}
          </Button>
        )}
      </Stack>

      {suggestions.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <AutoFixHighIcon fontSize="small" color="primary" />
            <Typography variant="subtitle2">The tree already knows these — tidy up?</Typography>
          </Stack>
          <Stack spacing={1}>
            {suggestions.map((s) => (
              <Stack key={s.edgeId} direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                <Chip size="small" avatar={<Avatar src={personFaceUrl(s.a)} />} label={nameOf(people.get(s.a), s.a)} />
                <Typography variant="body2" color="text.secondary">
                  is saved as “{s.stored}” with
                </Typography>
                <Chip size="small" avatar={<Avatar src={personFaceUrl(s.b)} />} label={nameOf(people.get(s.b), s.b)} />
                <Typography variant="body2">
                  — but the tree says <b>{s.kin.en}</b>
                  {lang !== 'en' && ` (${s.kin.taLatin})`} ({s.kin.path})
                </Typography>
                {s.fix && (
                  <Button size="small" variant="contained" onClick={() => applyFix(s.edgeId, s.fix)}>
                    Save as {s.fix}
                  </Button>
                )}
                <Button size="small" onClick={() => applyFix(s.edgeId, null)}>
                  Remove link
                </Button>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      {missing.length > 0 && !(autoParents && missing.every((m) => !tried.current.has(linkKey(m.parent, m.child)))) && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 3 }} data-testid="missing-links">
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <AutoFixHighIcon fontSize="small" color="primary" />
            <Typography variant="subtitle2" sx={{ flex: 1 }}>
              Complete the family? These parent links follow from what you’ve added
            </Typography>
            {missing.length > 1 && (
              <Button size="small" variant="contained" disabled={addingMissing} onClick={() => addMissing(missing)}>
                Add all ({missing.length})
              </Button>
            )}
          </Stack>
          <Stack spacing={0.75}>
            {missing.map((m) => {
              const pg = people.get(m.parent)?.gender ?? guessed.get(m.parent)
              const role = pg === 'male' ? 'father' : pg === 'female' ? 'mother' : 'parent'
              return (
                <Stack key={`${m.parent}-${m.child}`} direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                  <Chip size="small" avatar={<Avatar src={personFaceUrl(m.parent)} />} label={nameOf(people.get(m.parent), m.parent)} />
                  <Typography variant="body2">
                    is {nameOf(people.get(m.child), m.child)}’s {role}?
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {m.why === 'spouse-of-parent'
                      ? `spouse of ${nameOf(people.get(m.via), m.via)}, their parent`
                      : `parent of ${nameOf(people.get(m.via), m.via)}, their sibling`}
                  </Typography>
                  <Button size="small" disabled={addingMissing} onClick={() => addMissing([m])}>
                    Add
                  </Button>
                </Stack>
              )
            })}
          </Stack>
        </Paper>
      )}

      <Box
        data-testid="family-graph"
        sx={{
          border: (t) => `1px solid ${t.palette.divider}`,
          borderRadius: 3,
          overflow: 'hidden',
          position: 'relative',
          bgcolor: (t) => (t.palette.mode === 'dark' ? '#15171c' : '#fafafa'),
          ...(full && {
            position: 'fixed',
            inset: 0,
            zIndex: (t) => t.zIndex.drawer + 1,
            border: 'none',
            borderRadius: 0
          })
        }}
      >
        {!loaded ? (
          <Box sx={{ height: 360 }} />
        ) : treeNodes.length <= 1 ? (
          <Stack sx={{ height: 360 }} alignItems="center" justifyContent="center" spacing={1.5}>
            <Typography color="text.secondary">
              {focus === null ? 'No people yet.' : `No family links for ${focusName} yet.`}
            </Typography>
            {focus !== null && (
              <Button variant="contained" onClick={() => setEditing(focus)}>
                Add parents, spouse, brothers & sisters
              </Button>
            )}
          </Stack>
        ) : (
          <FamilyTree
            key={focus ?? 0}
            nodes={treeNodes}
            edges={treeEdges}
            onOpen={(id) => navigate(`/people/${id}`)}
            colorOf={(e) => (e.kind === 'sibling' ? '#4fc3f7' : '#ba68c8')}
            labelOf={(e) => (e.kind === 'sibling' ? 'sibling' : e.label)}
            showOthers
            resetSignal={resetSignal}
            height={full ? winH : undefined}
            selectedId={focus}
            onSelect={(id) => id !== null && id !== focus && setFocus(id)}
            onPersonMenu={(id) => setEditing(id)}
            onEditEdge={(edgeId) => {
              const e = edges.find((x) => x.id === edgeId)
              if (e) setEditing(e.person_a)
            }}
            subtitleOf={(id) => termLine(kin.get(id))}
            tagOf={(id) => tagLine(kin.get(id))}
            storageKey={`memora.family.offsets.${focus}`}
            dimUnselected={false}
            wheelZoom={full ? 'always' : 'ctrl'}
          />
        )}
        <Stack direction="row" spacing={1} sx={{ position: 'absolute', top: 10, right: 10 }}>
          <Tooltip title="Fit to screen">
            <IconButton aria-label="Fit to screen" onClick={() => setResetSignal((n) => n + 1)}
              sx={{ bgcolor: 'background.paper', boxShadow: 3, '&:hover': { bgcolor: 'background.paper' } }}>
              <FitScreenIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title={full ? 'Exit full screen (Esc)' : 'Full screen'}>
            <IconButton aria-label={full ? 'Exit full screen' : 'Full screen'} aria-pressed={full} onClick={toggleFull}
              sx={{ bgcolor: 'background.paper', boxShadow: 3, '&:hover': { bgcolor: 'background.paper' } }}>
              {full ? <FullscreenExitIcon /> : <FullscreenIcon />}
            </IconButton>
          </Tooltip>
        </Stack>
        {treeNodes.length > 1 && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ position: 'absolute', top: 16, left: 14, bgcolor: 'background.paper', px: 1, py: 0.25, borderRadius: 1, boxShadow: 1 }}
          >
            Relationships as seen by <b>{focusName}</b> · click a person to centre on them · double-click opens photos ·{' '}
            {full ? 'scroll' : 'Ctrl + scroll'} to zoom
          </Typography>
        )}
      </Box>

      {uncertain.length > 0 && (
        <Alert severity="info" sx={{ mt: 2, borderRadius: 3, '& .MuiAlert-message': { width: '100%' } }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            Confirm gender (and add a birth year in Edit) to get exact terms — e.g. Mamanar vs Mamiyar, Akka vs Thangai:
          </Typography>
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))' }}>
            {uncertain.map((k) => {
              const p = people.get(k.id)
              const g = guessed.get(k.id)
              return (
                <Stack key={k.id} direction="row" spacing={1} alignItems="center" data-testid={`gender-${k.id}`}
                  sx={{ p: 0.75, borderRadius: 2, bgcolor: 'background.paper' }}>
                  <Avatar src={personFaceUrl(k.id)} sx={{ width: 32, height: 32 }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                      {nameOf(p, k.id)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap component="div">
                      {k.en}
                      {g && !p?.gender && ` · guessed ${g} from spouse`}
                    </Typography>
                  </Box>
                  {!p?.gender ? (
                    <ToggleButtonGroup size="small" exclusive value={g ?? null} aria-label={`Gender of ${nameOf(p, k.id)}`}
                      onChange={(_, v) => v && setGender(k.id, v)}>
                      <ToggleButton value="male" aria-label="Male" onClick={() => g === 'male' && setGender(k.id, 'male')}>Male</ToggleButton>
                      <ToggleButton value="female" aria-label="Female" onClick={() => g === 'female' && setGender(k.id, 'female')}>Female</ToggleButton>
                    </ToggleButtonGroup>
                  ) : null}
                  <Tooltip title="Edit details and links">
                    <IconButton size="small" aria-label={`Edit ${nameOf(p, k.id)}`} onClick={() => setEditing(k.id)}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              )
            })}
          </Box>
        </Alert>
      )}

      {/* family list, grouped */}
      {groups.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
            {focusName}’s family
          </Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
            {groups.map(({ g, items }) => (
              // big groups take the full row and flow into columns instead of
              // one long list
              <Paper key={g} variant="outlined" data-testid={`group-${g}`}
                sx={{ p: 1.5, borderRadius: 3, minWidth: 0, gridColumn: items.length > 3 ? '1 / -1' : undefined }}>
                <Typography variant="overline" color="text.secondary">
                  {GROUP_TITLE[g]} ({items.length})
                </Typography>
                <Box sx={{ display: 'grid', gap: 0.5, gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
                  {items.map((k) => (
                    <Stack
                      key={k.id}
                      direction="row"
                      spacing={1.25}
                      alignItems="center"
                      role="button"
                      tabIndex={0}
                      onClick={() => setFocus(k.id)}
                      onKeyDown={(e) => e.key === 'Enter' && setFocus(k.id)}
                      sx={{ p: 0.75, borderRadius: 2, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
                    >
                      <Avatar src={personFaceUrl(k.id)} />
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                          {nameOf(people.get(k.id), k.id)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" component="div" sx={{ lineHeight: 1.35 }}>
                          {lang !== 'ta' && k.en}
                          {lang === 'both' && ' · '}
                          {lang !== 'en' && `${k.ta} (${k.taLatin})`}
                        </Typography>
                        {k.hops.length > 1 && (
                          <Typography variant="caption" color="text.disabled" noWrap component="div">
                            {k.path}
                          </Typography>
                        )}
                      </Box>
                    </Stack>
                  ))}
                </Box>
              </Paper>
            ))}
          </Box>
        </Box>
      )}

      {/* friends & other links: not part of the family tree */}
      {othersByKind.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
            {focusName}’s friends & others
          </Typography>
          <Stack spacing={1.5}>
            {othersByKind.map(([label, list]) => (
              <Box key={label}>
                <Typography variant="overline" color="text.secondary">
                  {label} ({list.length})
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                  {list.map(({ edge, other }) => (
                    <Chip
                      key={edge.id}
                      avatar={<Avatar src={personFaceUrl(other)} />}
                      label={nameOf(people.get(other), other)}
                      onClick={() => setFocus(other)}
                    />
                  ))}
                </Stack>
              </Box>
            ))}
          </Stack>
        </Box>
      )}

      {editing !== null && (
        <PersonEditor
          personId={editing}
          people={people}
          named={named}
          edges={edges}
          onClose={() => setEditing(null)}
          onChanged={load}
          onParentLinkRemoved={(parent, child) => dismiss([linkKey(parent, child)])}
        />
      )}
    </Box>
  )
}

// ----------------------------------------------------------------- editor --

function PersonEditor({
  personId,
  people,
  named,
  edges,
  onClose,
  onChanged,
  onParentLinkRemoved
}: {
  personId: number
  people: Map<number, PersonInfo>
  named: PersonInfo[]
  edges: RelationEdge[]
  onClose: () => void
  onChanged: () => void
  onParentLinkRemoved: (parent: number, child: number) => void
}): JSX.Element {
  const notify = useNotify()
  const p = people.get(personId)
  const [gender, setGender] = useState<string>(p?.gender ?? '')
  const [est, setEst] = useState<PersonEstimates | null>(null)
  useEffect(() => {
    let live = true
    api.personEstimates(personId).then((r) => live && setEst(r)).catch(() => {})
    return () => {
      live = false
    }
  }, [personId])
  const [year, setYear] = useState<string>(p?.birth_year ? String(p.birth_year) : '')
  const [addKind, setAddKind] = useState('parent')
  const [targets, setTargets] = useState<PersonInfo[]>([])
  const [busy, setBusy] = useState(false)
  const mine = edges.filter((e) => e.person_a === personId || e.person_b === personId)
  const yearNum = year.trim() ? Number(year) : null
  const yearBad = yearNum !== null && (!Number.isInteger(yearNum) || yearNum < 1850 || yearNum > new Date().getFullYear())
  const detailsChanged = (gender || null) !== (p?.gender ?? null) || yearNum !== (p?.birth_year ?? null)

  const saveDetails = async (): Promise<void> => {
    setBusy(true)
    try {
      await api.setPersonDetails(personId, {
        gender: (gender || null) as 'male' | 'female' | null,
        birth_year: yearNum
      })
      notify('Details saved', { severity: 'success' })
      onChanged()
    } catch (e) {
      notify(errorText(e), { severity: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const add = async (): Promise<void> => {
    const k = ADD_KINDS.find((x) => x.key === addKind)!
    setBusy(true)
    try {
      const r = await api.addRelationsBatch({ person_a: personId, targets: targets.map((x) => x.id), kind: k.kind })
      const parts = [`${r.created.length + r.replaced.length} added`]
      if (r.conflicts.length) parts.push(`${r.conflicts.length} already linked (change or delete that link first)`)
      if (r.errors.length) parts.push(`${r.errors.length} failed: ${r.errors[0].error}`)
      notify(parts.join(' · '), { severity: r.conflicts.length || r.errors.length ? 'warning' : 'success' })
      setTargets([])
      onChanged()
    } catch (e) {
      notify(errorText(e), { severity: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const remove = async (id: number): Promise<void> => {
    try {
      const e = edges.find((x) => x.id === id)
      await api.deleteRelation(id)
      if (e && kindOf(e) === 'parent') onParentLinkRemoved(e.person_a, e.person_b)
      if (e && kindOf(e) === 'child') onParentLinkRemoved(e.person_b, e.person_a)
      onChanged()
    } catch (e) {
      notify(errorText(e), { severity: 'error' })
    }
  }

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <Avatar src={personFaceUrl(personId)} />
        {nameOf(p, personId)}
      </DialogTitle>
      <DialogContent>
        <Typography variant="overline" color="text.secondary">
          Details (for exact relationship terms)
        </Typography>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1, flexWrap: 'wrap', rowGap: 1 }}>
          <ToggleButtonGroup size="small" exclusive value={gender} onChange={(_, v) => v !== null && setGender(v)} aria-label="Gender">
            <ToggleButton value="male">Male</ToggleButton>
            <ToggleButton value="female">Female</ToggleButton>
            <ToggleButton value="">Not set</ToggleButton>
          </ToggleButtonGroup>
          <TextField
            size="small"
            label="Birth year"
            value={year}
            onChange={(e) => setYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            error={yearBad}
            helperText={yearBad ? 'Enter a year like 1998' : 'Tells elder from younger'}
            sx={{ width: 150 }}
            inputProps={{ inputMode: 'numeric' }}
          />
          <Button variant="contained" disabled={!detailsChanged || yearBad || busy} onClick={saveDetails}>
            Save details
          </Button>
        </Stack>
        {est && est.faces > 0 && (
          <Alert severity="info" icon={false} data-testid="face-estimates" sx={{ mb: 1, py: 0.25, borderRadius: 2 }}>
            <Typography variant="caption" component="div" sx={{ fontWeight: 600 }}>
              From {est.faces} photo{est.faces === 1 ? '' : 's'} (the face model’s guesses — check before using)
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap' }}>
              <Typography variant="caption">
                {est.gender.suggestion
                  ? `Looks ${est.gender.suggestion} (${Math.max(est.gender.male, est.gender.female)} of ${est.gender.male + est.gender.female} photos)`
                  : `Gender unclear (${est.gender.male} male, ${est.gender.female} female — need 3+ photos that agree)`}
              </Typography>
              {est.gender.suggestion && gender !== est.gender.suggestion && (
                <Button size="small" onClick={() => setGender(est.gender.suggestion!)}>
                  Use
                </Button>
              )}
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap' }}>
              <Typography variant="caption">
                {est.birth_year
                  ? `Age guess: born around ${est.birth_year.estimate} (from ${est.birth_year.photos} dated photo${est.birth_year.photos === 1 ? '' : 's'}). Often 10–20 years off — type the real year if you know it.`
                  : 'No dated photos to guess an age from'}
              </Typography>
            </Stack>
          </Alert>
        )}

        <Divider sx={{ my: 1.5 }} />
        <Typography variant="overline" color="text.secondary">
          Add relationship
        </Typography>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
          Add only parents, spouse, brothers/sisters and children — uncles, cousins and in-laws are worked out
          automatically.
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="flex-start">
          <TextField select size="small" label={`${nameOf(p, personId)} is…`} value={addKind}
            onChange={(e) => setAddKind(e.target.value)} sx={{ minWidth: 200 }}>
            {ADD_KINDS.map((k) => (
              <MenuItem key={k.key} value={k.key}>
                {k.title}
              </MenuItem>
            ))}
          </TextField>
          <Autocomplete
            multiple
            size="small"
            sx={{ flex: 1, minWidth: 220 }}
            options={named.filter((x) => x.id !== personId)}
            value={targets}
            onChange={(_, v) => setTargets(v)}
            getOptionLabel={(x) => nameOf(x, x.id)}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, x) => (
              <li {...props} key={x.id}>
                <Avatar src={personFaceUrl(x.id)} sx={{ width: 24, height: 24, mr: 1 }} />
                {nameOf(x, x.id)}
              </li>
            )}
            renderInput={(ps) => <TextField {...ps} label="People" />}
          />
          <Button variant="contained" disabled={!targets.length || busy} onClick={add}>
            Add
          </Button>
        </Stack>

        <Divider sx={{ my: 1.5 }} />
        <Typography variant="overline" color="text.secondary">
          Saved links ({mine.length})
        </Typography>
        <Stack spacing={0.5}>
          {mine.map((e) => {
            const other = e.person_a === personId ? e.person_b : e.person_a
            return (
              <Stack key={e.id} direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" sx={{ width: 110, color: 'text.secondary' }}>
                  {isPlaceholder(e) ? 'Appears with' : linkPhrase(e, personId)}
                </Typography>
                <Avatar src={personFaceUrl(other)} sx={{ width: 28, height: 28 }} />
                <Typography variant="body2" sx={{ flex: 1 }}>
                  {nameOf(people.get(other), other)}
                </Typography>
                <Tooltip title="Delete this link">
                  <IconButton size="small" aria-label={`Delete link with ${nameOf(people.get(other), other)}`} onClick={() => remove(e.id)}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Stack>
            )
          })}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  )
}
