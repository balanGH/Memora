import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Typography,
  Button,
  Stack,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  MenuItem,
  Menu,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  IconButton,
  Chip,
  Divider,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Avatar,
  Alert,
  Checkbox,
  Autocomplete,
  Paper,
  FormControlLabel,
  Switch,
  InputAdornment,
  CircularProgress
} from '@mui/material'
import HubIcon from '@mui/icons-material/Hub'
import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh'
import FitScreenIcon from '@mui/icons-material/FitScreen'
import FullscreenIcon from '@mui/icons-material/Fullscreen'
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit'
import FamilyRestroomIcon from '@mui/icons-material/FamilyRestroom'
import SearchIcon from '@mui/icons-material/Search'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import GridViewIcon from '@mui/icons-material/GridView'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import ForceGraph from '../components/ForceGraph'
import FamilyTree from '../components/FamilyTree'
import { ApiError, api, personFaceUrl } from '../api/client'
import type {
  FamilySuggestion,
  Person,
  RelationEdge,
  RelationGraph,
  RelationKind,
  RelationSuggestion
} from '../api/types'
import { useNotify } from '../context/FeedbackContext'
import {
  PRESETS,
  type Draft,
  draftError,
  draftToBatch,
  draftToInput,
  edgeColor,
  edgeKind,
  edgeLabel,
  edgeToDraft,
  filterGraph,
  pathSteps,
  searchPeople,
  presetFor,
  relationPhrase,
  toggleTarget
} from '../relations/relationTypes'

const LEGEND = [
  ...PRESETS.filter((p) => p.kind !== 'custom' && p.kind !== 'child').map((p) => ({
    c: p.color,
    t: p.kind === 'parent' ? 'Parent/child' : p.title
  })),
  { c: '#8ab4f8', t: 'Other' }
]

// Relationship list groups, in display order.
const FAMILY_KINDS = ['parent', 'child', 'spouse', 'sibling', 'relative']
const isAutoLink = (e: RelationEdge): boolean =>
  edgeKind(e) === 'custom' && (e.label || '').trim().toLowerCase() === 'appears with'
const RELATION_GROUPS: { key: string; title: string; hint: string; match: (e: RelationEdge) => boolean }[] = [
  { key: 'family', title: 'Family', hint: 'parents, children, spouses, siblings, relatives', match: (e) => FAMILY_KINDS.includes(edgeKind(e)) },
  { key: 'social', title: 'Friends & colleagues', hint: 'friends and people you work with', match: (e) => ['friend', 'colleague'].includes(edgeKind(e)) },
  { key: 'other', title: 'Other', hint: 'custom relationships', match: (e) => edgeKind(e) === 'custom' && !isAutoLink(e) },
  { key: 'auto', title: 'Photographed together', hint: 'from auto-connect: set the real relationship', match: isAutoLink }
]

/** Two people with their photos: "[photo] Arjun → [photo] Kavya". */
function PairLabel(props: {
  a: number
  aName: string | null
  b: number
  bName: string | null
  sep: string
}): JSX.Element {
  const name = (id: number, n: string | null): string => n ?? `Unnamed #${id}`
  return (
    <Stack direction="row" alignItems="center" spacing={0.75} component="span">
      <Avatar src={personFaceUrl(props.a)} sx={{ width: 24, height: 24 }} />
      <span>{name(props.a, props.aName)}</span>
      <Typography component="span" color="text.secondary" sx={{ px: 0.25 }}>
        {props.sep}
      </Typography>
      <Avatar src={personFaceUrl(props.b)} sx={{ width: 24, height: 24 }} />
      <span>{name(props.b, props.bName)}</span>
    </Stack>
  )
}

const EMPTY_DRAFT: Draft = { a: null, b: [], kind: 'friend', label: '', directed: false }

function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.detail as { message?: string } | string
    return typeof d === 'string' ? d : (d?.message ?? e.message)
  }
  return String(e)
}

export default function RelationsPage(): JSX.Element {
  const navigate = useNavigate()
  const notify = useNotify()
  const [graph, setGraph] = useState<RelationGraph>({ nodes: [], edges: [] })
  const [people, setPeople] = useState<Person[]>([])
  const [suggestions, setSuggestions] = useState<RelationSuggestion[]>([])
  const [family, setFamily] = useState<FamilySuggestion[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // editor
  const [dialog, setDialog] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<RelationEdge | null>(null)
  const [targetFilter, setTargetFilter] = useState('')
  // multi-add: pairs that already had a real relationship (offer Replace)
  const [batchConflicts, setBatchConflicts] = useState<{ person: number; existing: RelationEdge }[] | null>(null)
  // per-person menu in the family tree (✎ button / right-click)
  const [personMenu, setPersonMenu] = useState<{ id: number; anchor: Element } | null>(null)

  // graph view
  const [resetSignal, setResetSignal] = useState(0)
  // Full screen: the graph covers the window (and the screen, when allowed).
  // Dialogs and menus still work because they render above it.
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
  const toggleFull = useCallback(() => {
    if (full) {
      setFull(false)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    } else {
      setFull(true)
      document.documentElement.requestFullscreen?.().catch(() => {})
    }
  }, [full])
  useEffect(() => {
    if (!full) return
    // Esc leaves full screen (Electron doesn't do it for page full screen),
    // but not while a dialog or menu is open: there Esc closes that first.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector('.MuiModal-root')) return
      setFull(false)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])
  const [graphMode, setGraphMode] = useState<'force' | 'tree'>('tree')
  // person whose connections are pinned as highlighted (single click in the
  // graph); shared by both views so switching keeps the highlight
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [showOthers, setShowOthers] = useState(true)
  // people picked in the search box (suggested from the library as you type)
  const [searchIds, setSearchIds] = useState<number[]>([])
  const [kinds, setKinds] = useState<RelationKind[]>([])
  const [selEdges, setSelEdges] = useState<Set<number>>(new Set())

  // auto-connect (preview → confirm)
  const [autoOpen, setAutoOpen] = useState(false)
  const [minShared, setMinShared] = useState('2')
  const [autoBusy, setAutoBusy] = useState(false)
  const [proposals, setProposals] = useState<RelationSuggestion[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    try {
      const [g, s, f, p] = await Promise.all([
        api.relations(),
        api.relationSuggestions(),
        api.familySuggestions(),
        api.people(true)
      ])
      setGraph(g)
      setSuggestions(s.suggestions)
      setFamily(f.suggestions)
      setPeople(p.people)
      setLoadError(null)
    } catch (e) {
      setLoadError(describeError(e))
    } finally {
      setLoaded(true)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const nameOf = useCallback(
    (id: number): string => {
      const n = graph.nodes.find((x) => x.id === id) ?? people.find((x) => x.id === id)
      return n?.name ?? `Unnamed #${id}`
    },
    [graph.nodes, people]
  )

  // ---- editor -------------------------------------------------------------

  const openDialog = (init: Partial<Draft> = {}): void => {
    setEditingId(null)
    setDraft({ ...EMPTY_DRAFT, ...init })
    setSaveError(null)
    setConflict(null)
    setBatchConflicts(null)
    setTargetFilter('')
    setDialog(true)
  }

  const openEdit = (edge: RelationEdge): void => {
    setEditingId(edge.id)
    setDraft(edgeToDraft(edge))
    setSaveError(null)
    setConflict(null)
    setTargetFilter('')
    setDialog(true)
  }

  // Adding to several people at once (one transaction). Auto-connect
  // "appears with" links are upgraded by the backend; pairs with a real
  // relationship are reported so the user can choose to replace them.
  const saveBatch = async (replace = false): Promise<void> => {
    const r = await api.addRelationsBatch({ ...draftToBatch(draft), replace })
    const what = presetFor(draft.kind).kind === 'custom' ? draft.label.trim() : presetFor(draft.kind).title
    const upgraded = r.replaced.length
    const failed = r.errors.map((x) => `${nameOf(x.person)}: ${x.error}`)
    if (r.created.length > 0) load()
    if (r.conflicts.length > 0) {
      // keep the dialog open, narrowed to just the conflicting people
      setBatchConflicts(r.conflicts)
      setDraft((d) => ({ ...d, b: r.conflicts.map((c) => c.person) }))
      setSaveError(
        [
          r.created.length
            ? `Added ${r.created.length} × “${what}”${upgraded ? ` (${upgraded} replaced “appears with”)` : ''}.`
            : '',
          `Already linked: ${r.conflicts
            .map((c) => `${nameOf(c.person)} (${edgeLabel(c.existing)})`)
            .join(', ')}. Replace those too?`,
          ...failed
        ]
          .filter(Boolean)
          .join(' ')
      )
      return
    }
    if (r.created.length === 0) {
      setSaveError(['Nothing was added.', ...failed].join(' '))
      return
    }
    setDialog(false)
    setBatchConflicts(null)
    const msg =
      `Added ${r.created.length} × “${what}” for ${nameOf(draft.a as number)}` +
      (upgraded ? ` · ${upgraded} “appears with” link${upgraded === 1 ? '' : 's'} upgraded` : '')
    notify(failed.length ? `${msg} · skipped ${failed.join(', ')}` : msg, {
      severity: failed.length ? 'warning' : 'success'
    })
  }

  const save = async (replace = false): Promise<void> => {
    const problem = draftError(draft)
    if (problem) {
      setSaveError(problem)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      if (editingId === null && (draft.b.length > 1 || batchConflicts)) {
        await saveBatch(replace)
        return
      }
      const input = { ...draftToInput(draft), replace }
      if (editingId !== null) await api.updateRelation(editingId, input)
      else await api.addRelation(input)
      setDialog(false)
      setConflict(null)
      notify(editingId !== null ? 'Relationship updated' : 'Relationship saved')
      load()
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const existing = (e.detail as { existing?: RelationEdge })?.existing ?? null
        setConflict(existing)
        setSaveError(
          existing
            ? `${nameOf(existing.person_a)} and ${nameOf(existing.person_b)} are already linked as “${edgeLabel(existing)}”.`
            : describeError(e)
        )
      } else {
        setSaveError(describeError(e))
      }
    } finally {
      setSaving(false)
    }
  }

  const removeRelation = async (id: number): Promise<void> => {
    try {
      await api.deleteRelation(id)
      setSelEdges((prev) => {
        const n = new Set(prev)
        n.delete(id)
        return n
      })
      load()
    } catch (e) {
      notify(`Couldn't delete: ${describeError(e)}`, { severity: 'error' })
    }
  }

  const deleteWithUndo = async (edge: RelationEdge): Promise<void> => {
    try {
      await api.deleteRelation(edge.id)
    } catch (e) {
      notify(`Couldn't delete: ${describeError(e)}`, { severity: 'error' })
      return
    }
    load()
    const { phrase, other } = relationPhrase(edge, edge.person_a)
    notify(`Removed: ${nameOf(edge.person_a)} · ${phrase.toLowerCase()} · ${nameOf(other)}`, {
      undo: async () => {
        await api.addRelation(draftToInput(edgeToDraft(edge)))
        load()
      }
    })
  }

  const deleteMany = async (ids: number[]): Promise<void> => {
    try {
      await Promise.all(ids.map((id) => api.deleteRelation(id)))
      notify(`Deleted ${ids.length} relationship${ids.length === 1 ? '' : 's'}`)
    } catch (e) {
      notify(`Some deletions failed: ${describeError(e)}`, { severity: 'error' })
    }
    setSelEdges(new Set())
    load()
  }

  useEffect(() => {
    if (selectedId === null) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !dialog && !personMenu) setSelectedId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId, dialog, personMenu])
  useEffect(() => {
    if (selectedId !== null && !graph.nodes.some((n) => n.id === selectedId)) setSelectedId(null)
  }, [graph, selectedId])

  // ---- filtering ----------------------------------------------------------

  // type filter first, then the people search: 1 person = their connections,
  // 2+ people = only the shortest chains that connect them
  const search = useMemo(
    () => searchPeople(filterGraph(graph, { query: '', kinds }), searchIds),
    [graph, kinds, searchIds]
  )
  const view = search.graph
  const highlight = useMemo(() => new Set(searchIds), [searchIds])
  const filtering = searchIds.length > 0 || kinds.length > 0
  // people offered as suggestions: everyone in the graph, A-Z
  const searchOptions = useMemo(
    () => [...graph.nodes].sort((x, y) => (x.name ?? '~').localeCompare(y.name ?? '~')).map((n) => n.id),
    [graph.nodes]
  )
  const toggleKind = (k: RelationKind): void =>
    setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))

  const toggleEdgeSel = (id: number): void => {
    setSelEdges((prev) => {
      const n = new Set(prev)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }
  const allSelected = view.edges.length > 0 && view.edges.every((e) => selEdges.has(e.id))
  const toggleSelectAll = (): void => {
    setSelEdges(allSelected ? new Set() : new Set(view.edges.map((e) => e.id)))
  }

  const clearAll = async (): Promise<void> => {
    if (graph.edges.length === 0) return
    if (!window.confirm(`Delete all ${graph.edges.length} relationships? This can't be undone.`))
      return
    await deleteMany(graph.edges.map((e) => e.id))
  }

  // ---- auto-connect -------------------------------------------------------

  const pairKey = (p: { a: number; b: number }): string => `${p.a}-${p.b}`

  const previewAuto = async (): Promise<void> => {
    setAutoBusy(true)
    try {
      const r = await api.autoConnectPreview(Math.max(1, Number(minShared) || 2))
      setProposals(r.pairs)
      setChosen(new Set())
    } catch (e) {
      notify(`Couldn't load proposals: ${describeError(e)}`, { severity: 'error' })
    } finally {
      setAutoBusy(false)
    }
  }

  const confirmAuto = async (): Promise<void> => {
    const pairs = (proposals ?? []).filter((p) => chosen.has(pairKey(p)))
    if (pairs.length === 0) return
    setAutoBusy(true)
    try {
      const r = await api.autoConnectConfirm(pairs.map((p) => ({ a: p.a, b: p.b })))
      closeAuto()
      notify(`Connected ${r.created} pair${r.created === 1 ? '' : 's'} as “appears with”, edit them to set the type`)
      load()
    } catch (e) {
      notify(`Couldn't connect: ${describeError(e)}`, { severity: 'error' })
    } finally {
      setAutoBusy(false)
    }
  }

  const closeAuto = (): void => {
    setAutoOpen(false)
    setProposals(null)
    setChosen(new Set())
  }

  // ---- rendering helpers --------------------------------------------------

  // Grid of selectable people (avatar + name) used in the editor.
  const renderPeopleGrid = (
    selected: number[],
    onPick: (v: number) => void,
    exclude: number | null,
    multi = false,
    filter = ''
  ): JSX.Element => (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))',
        gap: 1,
        mt: 0.5,
        maxHeight: 200,
        overflow: 'auto',
        p: 0.5
      }}
    >
      {people
        .filter((p) => p.id !== exclude)
        .filter((p) =>
          (p.name ?? `unnamed #${p.id}`).toLowerCase().includes(filter.trim().toLowerCase())
        )
        .map((p) => {
          const on = selected.includes(p.id)
          return (
            <Box
              key={p.id}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              onClick={() => onPick(p.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onPick(p.id)
                }
              }}
              sx={{
                position: 'relative',
                cursor: 'pointer',
                textAlign: 'center',
                p: 0.75,
                borderRadius: 2,
                border: (t) =>
                  on ? `2px solid ${t.palette.primary.main}` : `1px solid ${t.palette.divider}`,
                bgcolor: (t) => (on ? t.palette.action.selected : 'transparent')
              }}
            >
              {multi && on && (
                <CheckCircleIcon
                  color="primary"
                  sx={{ position: 'absolute', top: 4, right: 4, fontSize: 18, bgcolor: 'background.paper', borderRadius: '50%' }}
                />
              )}
              <Avatar src={personFaceUrl(p.id)} sx={{ width: 44, height: 44, mx: 'auto', mb: 0.5 }} />
              <Typography variant="caption" noWrap sx={{ display: 'block' }}>
                {p.name ?? `Unnamed #${p.id}`}
              </Typography>
            </Box>
          )
        })}
    </Box>
  )

  const gnodes = view.nodes.map((n) => ({ id: n.id, name: n.name, photo_count: n.photo_count }))
  // Network view: "A child of B" is drawn as "B parent of A" so every
  // parent/child arrow (and the layout's hierarchy bias) points downwards.
  const gedges = view.edges.map((e) => {
    const child = edgeKind(e) === 'child'
    return {
      id: e.id,
      a: child ? e.person_b : e.person_a,
      b: child ? e.person_a : e.person_b,
      label: child ? 'parent' : edgeLabel(e),
      directed: !!e.directed,
      color: edgeColor(e)
    }
  })
  // Family tree view: raw edges with their kind; the layout normalises them.
  const fedges = view.edges.map((e) => ({
    id: e.id,
    a: e.person_a,
    b: e.person_b,
    kind: edgeKind(e),
    label: e.label,
    directed: !!e.directed
  }))
  const preset = presetFor(draft.kind)
  const draftProblem = draftError(draft)

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: { xs: 2, md: 3 } }}>
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ mb: 0.5, flexWrap: 'wrap', rowGap: 1 }}
      >
        <HubIcon color="primary" />
        <Typography variant="h5" sx={{ fontWeight: 600, flex: 1 }}>
          People graph
        </Typography>
        <ToggleButtonGroup size="small" exclusive value="graph" aria-label="People view">
          <ToggleButton value="people" onClick={() => navigate('/people')}>
            <GridViewIcon fontSize="small" sx={{ mr: 0.5 }} /> People
          </ToggleButton>
          <ToggleButton value="graph">
            <HubIcon fontSize="small" sx={{ mr: 0.5 }} /> Graph
          </ToggleButton>
          <ToggleButton
            value="family"
            onClick={() => navigate(selectedId !== null ? `/family?focus=${selectedId}` : '/family')}
          >
            <FamilyRestroomIcon fontSize="small" sx={{ mr: 0.5 }} /> Family
          </ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="Propose links between people photographed together. You choose which to save.">
          <span>
            <Button
              variant="outlined"
              startIcon={<AutoFixHighIcon />}
              onClick={() => setAutoOpen(true)}
              disabled={people.length < 2}
            >
              Auto-connect
            </Button>
          </span>
        </Tooltip>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => openDialog()}
          disabled={people.length < 2}
        >
          Add relation
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Family tree (parents above children) or Network view · click a person to highlight their
        connections · double-click to open their photos · scroll to zoom · drag to pan. Nothing is
        linked unless you save it.
      </Typography>

      {loadError && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => load()}>
              Retry
            </Button>
          }
        >
          Couldn&apos;t load relationships: {loadError}
        </Alert>
      )}

      {/* Family (parent/child) hints from estimated ages: open the editor to confirm */}
      {family.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 0.5 }}>
            <FamilyRestroomIcon fontSize="small" color="primary" />
            <Typography variant="subtitle2">Possible parent → child (by age)</Typography>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
            {family.map((f) => (
              <Tooltip
                key={`${f.parent}-${f.child}`}
                title={`Estimated ages ${f.parent_age} and ${f.child_age} · ${f.shared} photo${f.shared === 1 ? '' : 's'} together`}
              >
                <Chip
                  onClick={() => openDialog({ a: f.parent, b: [f.child], kind: 'parent' })}
                  label={<PairLabel a={f.parent} aName={f.parent_name} b={f.child} bName={f.child_name} sep="→" />}
                  variant="outlined"
                  color="primary"
                  icon={<AddIcon />}
                  sx={{ height: 36 }}
                />
              </Tooltip>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            Guessed from face age estimates. Click to review and confirm; nothing is saved
            automatically.
          </Typography>
        </Box>
      )}

      {/* Co-occurrence hints */}
      {suggestions.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 0.5 }}>
            <AutoAwesomeIcon fontSize="small" color="primary" />
            <Typography variant="subtitle2">Often photographed together</Typography>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
            {suggestions.map((s) => (
              <Tooltip key={`${s.a}-${s.b}`} title={`${s.shared} photo${s.shared === 1 ? '' : 's'} together`}>
                <Chip
                  onClick={() => openDialog({ a: s.a, b: [s.b] })}
                  label={<PairLabel a={s.a} aName={s.a_name} b={s.b} bName={s.b_name} sep="+" />}
                  variant="outlined"
                  icon={<AddIcon />}
                  sx={{ height: 36 }}
                />
              </Tooltip>
            ))}
          </Stack>
        </Box>
      )}

      {!loaded ? (
        <Box sx={{ height: 300, display: 'grid', placeItems: 'center' }}>
          <CircularProgress />
        </Box>
      ) : graph.edges.length === 0 ? (
        <Box
          sx={{
            height: 300,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'text.secondary',
            gap: 1,
            textAlign: 'center'
          }}
        >
          <Typography variant="h6">No relationships yet</Typography>
          <Typography variant="body2">
            {people.length < 2
              ? 'You need at least two people. Let AI processing finish first.'
              : 'Add a relation, or pick a suggestion above.'}
          </Typography>
        </Box>
      ) : (
        <>
          {/* Search + type filters */}
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            alignItems={{ sm: 'center' }}
            sx={{ mb: 1.5 }}
          >
            <Autocomplete
              multiple
              size="small"
              autoHighlight
              filterSelectedOptions
              options={searchOptions}
              value={searchIds}
              onChange={(_, v) => setSearchIds(v)}
              getOptionLabel={(id) => nameOf(id)}
              noOptionsText="No one by that name in the graph"
              renderOption={({ key, ...props }, id) => (
                <Box component="li" key={key} {...props} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Avatar src={personFaceUrl(id)} sx={{ width: 26, height: 26 }} />
                  {nameOf(id)}
                </Box>
              )}
              renderTags={(ids, getTagProps) =>
                ids.map((id, i) => {
                  const { key, ...tagProps } = getTagProps({ index: i })
                  return (
                    <Chip
                      key={key}
                      {...tagProps}
                      size="small"
                      avatar={<Avatar src={personFaceUrl(id)} />}
                      label={nameOf(id)}
                    />
                  )
                })
              }
              renderInput={(params) => (
                <TextField
                  {...params}
                  placeholder={searchIds.length === 0 ? 'Search people' : searchIds.length === 1 ? 'Add someone to see how they connect' : ''}
                  inputProps={{ ...params.inputProps, 'aria-label': 'Search people in the graph' }}
                  InputProps={{
                    ...params.InputProps,
                    startAdornment: (
                      <>
                        <InputAdornment position="start" sx={{ ml: 0.5 }}>
                          <SearchIcon fontSize="small" />
                        </InputAdornment>
                        {params.InputProps.startAdornment}
                      </>
                    )
                  }}
                />
              )}
              sx={{ minWidth: 260, flex: { sm: '0 1 460px' } }}
            />
            <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
              {PRESETS.map((p) => {
                const on = kinds.includes(p.kind)
                return (
                  <Chip
                    key={p.kind}
                    size="small"
                    label={p.kind === 'custom' ? 'Custom' : p.title.replace(' of', '')}
                    onClick={() => toggleKind(p.kind)}
                    variant={on ? 'filled' : 'outlined'}
                    aria-pressed={on}
                    sx={on ? { bgcolor: p.color, color: '#111' } : { borderColor: p.color }}
                  />
                )
              })}
              {filtering && (
                <Chip
                  size="small"
                  label="Clear filters"
                  onClick={() => {
                    setSearchIds([])
                    setKinds([])
                  }}
                />
              )}
            </Stack>
          </Stack>

          {search.paths.length > 0 && (
            <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5, borderRadius: 3 }}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                How they&apos;re connected
              </Typography>
              <Stack spacing={1}>
                {search.paths.map((pth) =>
                  pth.edges === null ? (
                    <Alert key={`${pth.from}-${pth.to}`} severity="info" sx={{ py: 0 }}>
                      No chain of relationships connects {nameOf(pth.from)} and {nameOf(pth.to)}
                      {kinds.length ? ' with the selected types' : ''}.
                    </Alert>
                  ) : (
                    <Stack
                      key={`${pth.from}-${pth.to}`}
                      direction="row"
                      alignItems="center"
                      sx={{ flexWrap: 'wrap', rowGap: 1, columnGap: 0.75 }}
                    >
                      <Chip avatar={<Avatar src={personFaceUrl(pth.from)} />} label={nameOf(pth.from)} />
                      {pathSteps(pth.edges, pth.from).map((st) => (
                        <Stack key={st.edge.id} direction="row" alignItems="center" sx={{ columnGap: 0.75 }}>
                          <Typography variant="caption" sx={{ fontWeight: 600, color: edgeColor(st.edge) }}>
                            → {st.phrase.toLowerCase()} →
                          </Typography>
                          <Chip avatar={<Avatar src={personFaceUrl(st.to)} />} label={nameOf(st.to)} />
                        </Stack>
                      ))}
                      <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                        {pth.edges.length === 1 ? 'directly related' : `${pth.edges.length} steps`}
                      </Typography>
                    </Stack>
                  )
                )}
              </Stack>
            </Paper>
          )}

          <Box
            data-testid="relation-graph"
            sx={{
              border: (t) => `1px solid ${t.palette.divider}`,
              borderRadius: 3,
              overflow: 'hidden',
              position: 'relative',
              bgcolor: (t) => (t.palette.mode === 'dark' ? '#15171c' : '#fafafa'),
              ...(full && {
                position: 'fixed',
                inset: 0,
                zIndex: (t) => t.zIndex.drawer + 1, // below dialogs and menus
                border: 'none',
                borderRadius: 0
              })
            }}
          >
            {view.edges.length === 0 ? (
              <Box sx={{ height: 300, display: 'grid', placeItems: 'center', color: 'text.secondary' }}>
                <Typography variant="body2">No relationships match these filters.</Typography>
              </Box>
            ) : (
              graphMode === 'tree' ? (
                <FamilyTree
                  nodes={gnodes}
                  edges={fedges}
                  onOpen={(id) => navigate(`/people/${id}`)}
                  colorOf={(e) => edgeColor({ ...e, directed: e.directed ? 1 : 0 })}
                  labelOf={(e) => edgeLabel({ ...e, directed: e.directed ? 1 : 0 })}
                  highlight={highlight}
                  showOthers={showOthers}
                  resetSignal={resetSignal}
                  height={full ? winH : undefined}
                  onPersonMenu={(id, anchor) => setPersonMenu({ id, anchor })}
                  onEditEdge={(id) => {
                    const edge = graph.edges.find((x) => x.id === id)
                    if (edge) openEdit(edge)
                  }}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              ) : (
                <ForceGraph
                  nodes={gnodes}
                  edges={gedges}
                  onOpen={(id) => navigate(`/people/${id}`)}
                  highlight={highlight}
                  resetSignal={resetSignal}
                  height={full ? winH : undefined}
                  layout="force"
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              )
            )}
            {selectedId !== null && view.nodes.some((n) => n.id === selectedId) && (
              <Chip
                avatar={<Avatar src={personFaceUrl(selectedId)} />}
                label={`Showing ${nameOf(selectedId)}'s connections (${
                  view.edges.filter((e) => e.person_a === selectedId || e.person_b === selectedId).length
                }) · double-click to open photos`}
                onDelete={() => setSelectedId(null)}
                color="primary"
                // in the toolbar strip (which the layouts keep free of cards),
                // left of the Recenter button
                sx={{
                  position: 'absolute',
                  top: 12,
                  right: 112,
                  zIndex: 1,
                  boxShadow: 3,
                  maxWidth: { xs: 'calc(100% - 80px)', md: 'calc(100% - 520px)' }
                }}
              />
            )}
            <Stack
              direction="row"
              spacing={1}
              alignItems="center"
              sx={{ position: 'absolute', top: 10, left: 10 }}
            >
              <ToggleButtonGroup
                size="small"
                exclusive
                value={graphMode}
                onChange={(_, v) => v && setGraphMode(v)}
                aria-label="Graph layout"
                sx={{ bgcolor: 'background.paper', boxShadow: 3 }}
              >
                <ToggleButton value="tree">Family tree</ToggleButton>
                <ToggleButton value="force">Network</ToggleButton>
              </ToggleButtonGroup>
              {graphMode === 'tree' && (
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={showOthers}
                      onChange={(e) => setShowOthers(e.target.checked)}
                    />
                  }
                  label="Friends & other links"
                  sx={{
                    m: 0,
                    pl: 0.5,
                    pr: 1.5,
                    py: 0.25,
                    borderRadius: 2,
                    bgcolor: 'background.paper',
                    boxShadow: 3,
                    '& .MuiFormControlLabel-label': { fontSize: 13 }
                  }}
                />
              )}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ position: 'absolute', top: 10, right: 10 }}>
              <Tooltip title="Fit to screen">
                <IconButton
                  aria-label="Fit to screen"
                  onClick={() => setResetSignal((n) => n + 1)}
                  sx={{ bgcolor: 'background.paper', boxShadow: 3, '&:hover': { bgcolor: 'background.paper' } }}
                >
                  <FitScreenIcon />
                </IconButton>
              </Tooltip>
              <Tooltip title={full ? 'Exit full screen (Esc)' : 'Full screen'}>
                <IconButton
                  aria-label={full ? 'Exit full screen' : 'Full screen'}
                  aria-pressed={full}
                  onClick={toggleFull}
                  sx={{ bgcolor: 'background.paper', boxShadow: 3, '&:hover': { bgcolor: 'background.paper' } }}
                >
                  {full ? <FullscreenExitIcon /> : <FullscreenIcon />}
                </IconButton>
              </Tooltip>
            </Stack>
            <Box
              sx={{
                position: 'absolute',
                left: 10,
                bottom: 10,
                px: 1.25,
                py: 1,
                borderRadius: 2,
                bgcolor: 'background.paper',
                boxShadow: 3,
                display: 'flex',
                flexWrap: 'wrap',
                gap: 1,
                maxWidth: { xs: 300, md: 620 }
              }}
            >
              {LEGEND.map((l) => (
                <Stack key={l.t} direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 12, height: 3, borderRadius: 1, bgcolor: l.c }} />
                  <Typography variant="caption" color="text.secondary">
                    {l.t}
                  </Typography>
                </Stack>
              ))}
            </Box>
          </Box>

          {/* Relationship list: edit / delete / bulk delete */}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 3, mb: 1, flexWrap: 'wrap' }}>
            <Typography variant="subtitle2" sx={{ flex: 1 }}>
              Relationships ({filtering ? `${view.edges.length} of ${graph.edges.length}` : graph.edges.length})
            </Typography>
            <Button
              size="small"
              color="error"
              startIcon={<DeleteIcon />}
              disabled={selEdges.size === 0}
              onClick={() => deleteMany([...selEdges])}
            >
              Delete selected ({selEdges.size})
            </Button>
            <Button size="small" color="error" variant="outlined" onClick={clearAll}>
              Clear all
            </Button>
          </Stack>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ pl: 0.5 }}>
            <Checkbox
              size="small"
              checked={allSelected}
              indeterminate={selEdges.size > 0 && !allSelected}
              onChange={toggleSelectAll}
              inputProps={{ 'aria-label': 'Select all shown relationships' }}
            />
            <Typography variant="caption" color="text.secondary">
              Select all shown
            </Typography>
          </Stack>
          {RELATION_GROUPS.map((g) => {
            const list = view.edges.filter((e) => g.match(e))
            if (list.length === 0) return null
            return (
              <Box key={g.key} sx={{ mt: 2 }}>
                <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 1 }}>
                  <Typography variant="subtitle2">{g.title}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {list.length} · {g.hint}
                  </Typography>
                </Stack>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                    gap: 1
                  }}
                >
                  {list.map((e) => {
                    const { phrase } = relationPhrase(e, e.person_a)
                    const on = selEdges.has(e.id)
                    const person = (id: number): JSX.Element => (
                      <Stack
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(id)}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') setSelectedId(id)
                        }}
                        aria-label={`Highlight ${nameOf(id)} in the graph`}
                        sx={{ minWidth: 0, flex: 1, cursor: 'pointer', borderRadius: 2, '&:hover .name': { textDecoration: 'underline' } }}
                      >
                        <Avatar src={personFaceUrl(id)} sx={{ width: 36, height: 36 }} />
                        <Typography className="name" variant="body2" noWrap sx={{ fontWeight: 500 }}>
                          {nameOf(id)}
                        </Typography>
                      </Stack>
                    )
                    return (
                      <Paper
                        key={e.id}
                        variant="outlined"
                        sx={{
                          p: 1,
                          pl: 0.5,
                          borderRadius: 3,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 0.5,
                          borderColor: on ? 'primary.main' : 'divider',
                          bgcolor: on ? 'action.selected' : 'background.paper',
                          '&:hover .actions': { opacity: 1 }
                        }}
                      >
                        <Checkbox
                          size="small"
                          checked={on}
                          onChange={() => toggleEdgeSel(e.id)}
                          inputProps={{ 'aria-label': `Select ${nameOf(e.person_a)} – ${nameOf(e.person_b)}` }}
                        />
                        {person(e.person_a)}
                        <Chip
                          size="small"
                          label={phrase}
                          sx={{ bgcolor: edgeColor(e), color: '#111', fontWeight: 600, flexShrink: 0, mx: 0.5 }}
                        />
                        {person(e.person_b)}
                        <Stack direction="row" className="actions" sx={{ opacity: { xs: 1, md: 0.55 }, transition: 'opacity .15s', flexShrink: 0 }}>
                          {g.key === 'auto' ? (
                            <Button size="small" onClick={() => openEdit(e)} sx={{ minWidth: 0, px: 1 }}>
                              Set type
                            </Button>
                          ) : (
                            <Tooltip title="Edit this relation">
                              <IconButton size="small" aria-label="Edit relation" onClick={() => openEdit(e)}>
                                <EditIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          <Tooltip title="Delete this relation">
                            <IconButton size="small" aria-label="Delete relation" onClick={() => removeRelation(e.id)}>
                              <DeleteIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      </Paper>
                    )
                  })}
                </Box>
              </Box>
            )
          })}
        </>
      )}


      {/* Person menu (family tree): add / edit / delete this person's relationships */}
      <Menu
        open={!!personMenu}
        anchorEl={personMenu?.anchor}
        onClose={() => setPersonMenu(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: { minWidth: 280, maxWidth: 360 } } }}
      >
        {personMenu && [
          <ListSubheader key="h" sx={{ lineHeight: '36px', fontWeight: 600 }}>
            {nameOf(personMenu.id)}
          </ListSubheader>,
          <MenuItem
            key="add"
            onClick={() => {
              const id = personMenu.id
              setPersonMenu(null)
              openDialog({ a: id })
            }}
          >
            <ListItemIcon>
              <AddIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary="Add relationship…" secondary="Pick one or more people" />
          </MenuItem>,
          ...(() => {
            const mine = graph.edges.filter(
              (e) => e.person_a === personMenu.id || e.person_b === personMenu.id
            )
            if (mine.length === 0) return []
            return [
              <Divider key="d1" />,
              ...mine.map((e) => {
                const { phrase, other } = relationPhrase(e, personMenu.id)
                return (
                  <MenuItem
                    key={e.id}
                    onClick={() => {
                      setPersonMenu(null)
                      openEdit(e)
                    }}
                  >
                    <ListItemIcon>
                      <Avatar src={personFaceUrl(other)} sx={{ width: 26, height: 26 }} />
                    </ListItemIcon>
                    <ListItemText
                      // a full statement avoids "Arjun · Child of" reading
                      // as "Arjun is the child"
                      primary={
                        /( of| →| ←)$/.test(phrase)
                          ? `${phrase} ${nameOf(other)}`
                          : `${phrase} · ${nameOf(other)}`
                      }
                      primaryTypographyProps={{ sx: { color: edgeColor(e), fontWeight: 500 } }}
                    />
                    <EditIcon fontSize="small" sx={{ color: 'text.secondary', ml: 1 }} />
                    <IconButton
                      size="small"
                      aria-label={`Delete relationship with ${nameOf(other)}`}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setPersonMenu(null)
                        deleteWithUndo(e)
                      }}
                      sx={{ ml: 0.5 }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </MenuItem>
                )
              })
            ]
          })(),
          <Divider key="d2" />,
          <MenuItem
            key="photos"
            onClick={() => {
              const id = personMenu.id
              setPersonMenu(null)
              navigate(`/people/${id}`)
            }}
          >
            <ListItemIcon>
              <PhotoLibraryIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary="Open photos" />
          </MenuItem>
        ]}
      </Menu>

      {/* Add / edit relation dialog */}
      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingId !== null ? 'Edit relation' : 'Add relation'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Person
              </Typography>
              {renderPeopleGrid(
                draft.a === null ? [] : [draft.a],
                (a) => setDraft((d) => ({ ...d, a, b: d.b.filter((x) => x !== a) })),
                null
              )}
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Relationship
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' },
                  gap: 1,
                  mt: 0.5
                }}
              >
                {PRESETS.map((p) => {
                  const on = draft.kind === p.kind
                  return (
                    <Button
                      key={p.kind}
                      onClick={() => setDraft((d) => ({ ...d, kind: p.kind }))}
                      variant={on ? 'contained' : 'outlined'}
                      size="small"
                      aria-pressed={on}
                      startIcon={
                        <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: p.color }} />
                      }
                      sx={{
                        justifyContent: 'flex-start',
                        textTransform: 'none',
                        ...(on && { bgcolor: p.color, color: '#111', '&:hover': { bgcolor: p.color } })
                      }}
                    >
                      {p.title}
                    </Button>
                  )
                })}
              </Box>
            </Box>

            {draft.kind === 'custom' && (
              <Stack direction="row" spacing={1} alignItems="center">
                <TextField
                  label="Label"
                  placeholder="cousin, mentor…"
                  value={draft.label}
                  onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                  inputProps={{ maxLength: 60 }}
                  fullWidth
                />
                <Tooltip title="Directed (Person → Related to)">
                  <ToggleButton
                    size="small"
                    value="dir"
                    selected={draft.directed}
                    aria-label="Directed relationship"
                    onChange={() => setDraft((d) => ({ ...d, directed: !d.directed }))}
                  >
                    →
                  </ToggleButton>
                </Tooltip>
              </Stack>
            )}

            <Box>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                  {preset.kind === 'parent'
                    ? 'Is a parent of'
                    : preset.kind === 'child'
                      ? 'Is a child of'
                      : 'Related to'}
                  {editingId === null
                    ? draft.b.length > 1
                      ? ` · ${draft.b.length} people selected`
                      : ' · pick one or more'
                    : ''}
                </Typography>
                {editingId === null && (() => {
                  const f = targetFilter.trim().toLowerCase()
                  const shown = people
                    .filter((p) => p.id !== draft.a)
                    .filter((p) => (p.name ?? `unnamed #${p.id}`).toLowerCase().includes(f))
                    .map((p) => p.id)
                  const allOn = shown.length > 0 && shown.every((id) => draft.b.includes(id))
                  return (
                    <Button
                      size="small"
                      disabled={shown.length === 0 || allOn}
                      onClick={() =>
                        setDraft((d) => ({ ...d, b: [...new Set([...d.b, ...shown])] }))
                      }
                    >
                      {f ? `Select ${shown.length} shown` : 'Select all'}
                    </Button>
                  )
                })()}
                {editingId === null && draft.b.length > 0 && (
                  <Button size="small" onClick={() => setDraft((d) => ({ ...d, b: [] }))}>
                    Clear
                  </Button>
                )}
                {people.length > 8 && (
                  <TextField
                    size="small"
                    placeholder="Filter names"
                    value={targetFilter}
                    onChange={(e) => setTargetFilter(e.target.value)}
                    inputProps={{ 'aria-label': 'Filter people to relate to' }}
                    sx={{ width: 170 }}
                  />
                )}
              </Stack>
              {/* the grids scroll: keep the whole selection visible */}
              {editingId === null && draft.a !== null && draft.b.length > 0 && (
                <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5, mt: 0.75 }}>
                  <Chip
                    size="small"
                    avatar={<Avatar src={personFaceUrl(draft.a)} />}
                    label={nameOf(draft.a)}
                    color="primary"
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center', mx: 0.5 }}>
                    {preset.kind === 'custom' ? draft.label.trim() || 'custom' : preset.title.toLowerCase()} →
                  </Typography>
                  {draft.b.map((id) => (
                    <Chip
                      key={id}
                      size="small"
                      avatar={<Avatar src={personFaceUrl(id)} />}
                      label={nameOf(id)}
                      onDelete={() => setDraft((d) => ({ ...d, b: d.b.filter((x) => x !== id) }))}
                    />
                  ))}
                </Stack>
              )}
              {renderPeopleGrid(
                draft.b,
                (b) =>
                  setDraft((d) => ({
                    ...d,
                    // add: several people at once; edit: exactly one
                    b: editingId === null ? toggleTarget(d.b, b) : [b]
                  })),
                draft.a,
                editingId === null,
                targetFilter
              )}
            </Box>

            {saveError && (
              <Alert
                severity={conflict || batchConflicts ? 'warning' : 'error'}
                action={
                  (conflict || batchConflicts) && editingId === null ? (
                    <Button color="inherit" size="small" onClick={() => save(true)} disabled={saving}>
                      {batchConflicts ? `Replace ${batchConflicts.length}` : 'Replace'}
                    </Button>
                  ) : undefined
                }
              >
                {saveError}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(false)} disabled={saving}>
            Cancel
          </Button>
          <Tooltip title={draftProblem ?? ''}>
            <span>
              <Button variant="contained" onClick={() => save(false)} disabled={!!draftProblem || saving}>
                {saving
                  ? 'Saving…'
                  : editingId !== null
                    ? 'Save'
                    : draft.b.length > 1
                      ? `Add ${draft.b.length}`
                      : 'Add'}
              </Button>
            </span>
          </Tooltip>
        </DialogActions>
      </Dialog>

      {/* Auto-connect: preview, then the user picks which pairs to save */}
      <Dialog open={autoOpen} onClose={() => !autoBusy && closeAuto()} maxWidth="sm" fullWidth>
        <DialogTitle>Auto-connect people</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Finds people who appear together in your photos. Photos can&apos;t tell the
            relationship type, so confirmed pairs are saved as “appears with”; edit them
            afterwards. Only the pairs you tick are saved.
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField
              select
              size="small"
              label="Minimum shared photos"
              value={minShared}
              onChange={(e) => {
                setMinShared(e.target.value)
                setProposals(null)
              }}
              sx={{ minWidth: 200 }}
            >
              {['1', '2', '3', '5'].map((v) => (
                <MenuItem key={v} value={v}>
                  {v}
                </MenuItem>
              ))}
            </TextField>
            <Button onClick={previewAuto} disabled={autoBusy}>
              {proposals ? 'Refresh' : 'Find pairs'}
            </Button>
          </Stack>
          {proposals && (
            <Box sx={{ mt: 2 }}>
              {proposals.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  No unconnected pairs at this threshold.
                </Typography>
              ) : (
                <>
                  <Stack direction="row" alignItems="center">
                    <Checkbox
                      size="small"
                      checked={chosen.size === proposals.length}
                      indeterminate={chosen.size > 0 && chosen.size < proposals.length}
                      onChange={() =>
                        setChosen(
                          chosen.size === proposals.length
                            ? new Set()
                            : new Set(proposals.map(pairKey))
                        )
                      }
                      inputProps={{ 'aria-label': 'Select all pairs' }}
                    />
                    <Typography variant="caption" color="text.secondary">
                      {chosen.size} of {proposals.length} selected
                    </Typography>
                  </Stack>
                  <Stack sx={{ maxHeight: 280, overflow: 'auto' }}>
                    {proposals.map((p) => {
                      const k = pairKey(p)
                      return (
                        <Stack key={k} direction="row" alignItems="center" spacing={1}>
                          <Checkbox
                            size="small"
                            checked={chosen.has(k)}
                            onChange={() =>
                              setChosen((prev) => {
                                const n = new Set(prev)
                                if (n.has(k)) n.delete(k)
                                else n.add(k)
                                return n
                              })
                            }
                            inputProps={{ 'aria-label': `Connect ${p.a_name ?? p.a} and ${p.b_name ?? p.b}` }}
                          />
                          <Avatar src={personFaceUrl(p.a)} sx={{ width: 24, height: 24 }} />
                          <Typography variant="body2">{p.a_name ?? `Unnamed #${p.a}`}</Typography>
                          <Typography variant="body2" color="text.secondary">
                            +
                          </Typography>
                          <Avatar src={personFaceUrl(p.b)} sx={{ width: 24, height: 24 }} />
                          <Typography variant="body2">{p.b_name ?? `Unnamed #${p.b}`}</Typography>
                          <Box sx={{ flex: 1 }} />
                          <Typography variant="caption" color="text.secondary">
                            {p.shared} photos
                          </Typography>
                        </Stack>
                      )
                    })}
                  </Stack>
                </>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeAuto} disabled={autoBusy}>
            Cancel
          </Button>
          <Button variant="contained" onClick={confirmAuto} disabled={autoBusy || chosen.size === 0}>
            {autoBusy ? 'Working…' : `Connect ${chosen.size || ''}`.trim()}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
