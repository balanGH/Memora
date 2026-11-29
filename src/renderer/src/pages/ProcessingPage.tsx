import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  Typography
} from '@mui/material'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import PauseIcon from '@mui/icons-material/Pause'
import StopIcon from '@mui/icons-material/Stop'
import ReplayIcon from '@mui/icons-material/Replay'
import RefreshIcon from '@mui/icons-material/Refresh'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import VisibilityIcon from '@mui/icons-material/Visibility'
import ReportProblemIcon from '@mui/icons-material/ReportProblem'
import { api, emitLibraryChanged } from '../api/client'
import type { FailedMedia, MissingMedia, ProcessingSnapshot, ScanFailure } from '../api/types'
import { useNotify } from '../context/FeedbackContext'

/** Live view of scanning + AI work, with pause / resume / cancel / retry. */
export default function ProcessingPage(): JSX.Element {
  const [snap, setSnap] = useState<ProcessingSnapshot | null>(null)
  const [failed, setFailed] = useState<FailedMedia[]>([])
  const [error, setError] = useState<string | null>(null)
  const [aiErrors, setAiErrors] = useState<string[]>([])
  const [missing, setMissing] = useState<MissingMedia[] | null>(null)
  const [scanFails, setScanFails] = useState<ScanFailure[] | null>(null)
  const [confirm, setConfirm] = useState<'missing' | 'stub' | null>(null)
  const [busyAction, setBusyAction] = useState(false)
  const notify = useNotify()
  const navigate = useNavigate()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasBusy = useRef(false)

  const loadFailed = useCallback(() => {
    api.processingFailed().then((r) => setFailed(r.failed)).catch(() => {})
    api
      .system()
      .then((s) => setAiErrors(s.ai_init_errors ?? []))
      .catch(() => {})
  }, [])

  const refreshSnap = async (): Promise<void> => {
    try {
      setSnap(await api.processing())
    } catch (e) {
      setError(String(e))
    }
  }

  const toggleMissing = (): void => {
    if (missing) return setMissing(null)
    api
      .missingMedia()
      .then((r) => setMissing(r.items))
      .catch((e) => notify(`Couldn't load missing files: ${String(e)}`, { severity: 'error' }))
  }
  const toggleScanFails = (): void => {
    if (scanFails) return setScanFails(null)
    api
      .scanFailures()
      .then((r) => setScanFails(r.failures))
      .catch((e) => notify(`Couldn't load scan problems: ${String(e)}`, { severity: 'error' }))
  }

  const forgetMissing = async (): Promise<void> => {
    setBusyAction(true)
    try {
      const list = missing ?? (await api.missingMedia()).items
      const r = await api.forgetMissing(list.map((m) => m.id))
      notify(`Removed ${r.removed} missing item(s) from the library`)
      setMissing(null)
      emitLibraryChanged()
      await refreshSnap()
    } catch (e) {
      notify(`Couldn't remove: ${String(e)}`, { severity: 'error' })
    } finally {
      setBusyAction(false)
      setConfirm(null)
    }
  }

  const purgeStub = async (): Promise<void> => {
    setBusyAction(true)
    try {
      const r = await api.purgeStubResults()
      notify(
        `Removed ${r.removed.faces} placeholder faces, ${r.removed.tags} placeholder tags and ${r.removed.people} empty people`
      )
      emitLibraryChanged()
      await refreshSnap()
    } catch (e) {
      notify(`Couldn't remove placeholder results: ${String(e)}`, { severity: 'error' })
    } finally {
      setBusyAction(false)
      setConfirm(null)
    }
  }

  const retryScanFails = async (): Promise<void> => {
    try {
      const r = await api.retryScanFailures()
      notify(r.started ? 'Rescanning to retry the failed files' : 'A scan is already running', {
        severity: r.started ? 'success' : 'info'
      })
      setScanFails(null)
      await refreshSnap()
    } catch (e) {
      notify(`Couldn't retry: ${String(e)}`, { severity: 'error' })
    }
  }

  // Poll fast while work runs, slowly when idle.
  useEffect(() => {
    let cancelled = false
    const tick = async (): Promise<void> => {
      let busy = false
      try {
        const s = await api.processing()
        if (cancelled) return
        setSnap(s)
        setError(null)
        busy = s.scan.running || s.ai.running
        if (wasBusy.current && !busy) {
          loadFailed()
          emitLibraryChanged()
        }
        wasBusy.current = busy
      } catch (e) {
        if (!cancelled) setError(String(e))
      }
      if (!cancelled) timer.current = setTimeout(tick, busy ? 700 : 3000)
    }
    tick()
    loadFailed()
    return () => {
      cancelled = true
      if (timer.current) clearTimeout(timer.current)
    }
  }, [loadFailed])

  const act = async (action: 'start' | 'pause' | 'resume' | 'cancel' | 'retry'): Promise<void> => {
    let r: { ok?: boolean; retried?: number }
    try {
      r = await api.processingAction(action)
    } catch (e) {
      notify(`Couldn't ${action}: ${String(e)}`, { severity: 'error' })
      return
    }
    if (action === 'retry') {
      notify(r.retried ? `Retrying ${r.retried} failed item(s)` : 'Nothing to retry', {
        severity: r.retried ? 'success' : 'info'
      })
      loadFailed()
    } else if (action === 'start' && !r.ok) {
      notify('Already running, or nothing left to process', { severity: 'info' })
    }
    await refreshSnap()
  }

  if (!snap) {
    return (
      <Box sx={{ p: 3 }}>
        {error ? <Alert severity="error">{error}</Alert> : <LinearProgress />}
      </Box>
    )
  }

  const { ai, scan, stages, watch } = snap
  const pct = (n: number, d: number): number => (d ? Math.round((n / d) * 100) : 0)
  // The backend counts items whose results are missing or came from another
  // model version; fall back to the old estimate for older backends.
  const pending = stages.ai_pending ?? Math.max(stages.total - stages.ai_processed - stages.failed, 0)
  const models = stages.models
  const noModels = !!models && !Object.values(models).some(Boolean)
  const stub = stages.stub_results ?? { tags: 0, faces: 0 }
  const stubCount = stub.tags + stub.faces
  const attention =
    (stages.missing ?? 0) > 0 || (stages.scan_failures ?? 0) > 0 || stubCount > 0 || aiErrors.length > 0

  const STAGES: { label: string; done: number; of: number; hint?: string }[] = [
    { label: 'Thumbnails', done: stages.thumbnails, of: stages.total },
    { label: 'AI analysis', done: stages.ai_processed, of: stages.total },
    { label: 'Duplicate hashing', done: stages.hashed, of: stages.total },
    { label: 'Search embeddings', done: stages.embeddings, of: stages.total },
    {
      label: 'Photos with faces',
      done: stages.faces_media,
      of: stages.ai_processed,
      hint: `${stages.faces_total} faces found`
    }
  ]

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, maxWidth: 960 }}>
      <Typography variant="h5" sx={{ fontWeight: 600 }}>
        Processing
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Everything runs on this computer. You can pause AI work at any time.
      </Typography>

      {/* Live AI run */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 3 }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Typography variant="h6" sx={{ flex: 1 }}>
            AI processing
          </Typography>
          <Chip
            size="small"
            color={ai.running ? (ai.paused ? 'warning' : 'primary') : 'default'}
            label={
              ai.running
                ? ai.cancelling
                  ? 'Stopping…'
                  : ai.paused
                    ? 'Paused'
                    : 'Running'
                : 'Idle'
            }
          />
        </Stack>

        {ai.running ? (
          <>
            <Typography variant="body2" sx={{ mb: 0.5 }}>
              {ai.processed} of {ai.total} items
              {ai.failed > 0 ? ` · ${ai.failed} failed` : ''}
            </Typography>
            <LinearProgress
              variant="determinate"
              value={pct(ai.processed, ai.total)}
              color={ai.paused ? 'warning' : 'primary'}
              sx={{ height: 8, borderRadius: 4, mb: 1 }}
            />
            {ai.current && (
              <Typography variant="caption" color="text.secondary" noWrap component="div">
                Current: {ai.current}
              </Typography>
            )}
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {noModels
              ? 'No AI models are installed, so nothing is analysed. Real face recognition: run `npm run backend:install-ai` (see AI_SETUP).'
              : pending > 0
                ? `${pending} item(s) waiting for AI analysis.`
                : 'All media has been analyzed.'}
            {ai.finished_at && ` Last run finished ${new Date(ai.finished_at).toLocaleString()}.`}
          </Typography>
        )}

        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          {!ai.running && (
            <Button
              variant="contained"
              startIcon={<PlayArrowIcon />}
              onClick={() => act('start')}
              disabled={pending === 0}
            >
              Start
            </Button>
          )}
          {ai.running && !ai.paused && (
            <Button
              variant="outlined"
              startIcon={<PauseIcon />}
              onClick={() => act('pause')}
              disabled={ai.cancelling}
            >
              Pause
            </Button>
          )}
          {ai.running && ai.paused && (
            <Button variant="contained" startIcon={<PlayArrowIcon />} onClick={() => act('resume')}>
              Resume
            </Button>
          )}
          {ai.running && (
            <Button
              variant="outlined"
              color="error"
              startIcon={<StopIcon />}
              onClick={() => act('cancel')}
              disabled={ai.cancelling}
            >
              Cancel
            </Button>
          )}
        </Stack>
      </Paper>

      {/* Scan + watch */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 3 }}>
        <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" sx={{ flex: 1 }}>
            Scanning
          </Typography>
          {scan.running ? (
            <Button
              startIcon={<StopIcon />}
              variant="outlined"
              color="error"
              size="small"
              onClick={async () => {
                try {
                  await api.cancelScan()
                  notify('Stopping the scan after the current file', { severity: 'info' })
                } catch (e) {
                  notify(`Couldn't stop the scan: ${String(e)}`, { severity: 'error' })
                }
                await refreshSnap()
              }}
            >
              Cancel scan
            </Button>
          ) : (
            <Button
              startIcon={<RefreshIcon />}
              variant="outlined"
              size="small"
              onClick={async () => {
                try {
                  await api.scan()
                } catch (e) {
                  notify(`Couldn't start a scan: ${String(e)}`, { severity: 'error' })
                }
                await refreshSnap()
              }}
            >
              Scan now
            </Button>
          )}
        </Stack>
        {scan.running ? (
          <>
            <Typography variant="body2" sx={{ mb: 0.5 }}>
              {scan.processed} of {scan.total} files · {scan.added} new
              {scan.updated ? ` · ${scan.updated} changed` : ''}
              {scan.moved ? ` · ${scan.moved} moved` : ''}
              {scan.failed ? ` · ${scan.failed} failed` : ''}
            </Typography>
            <LinearProgress
              variant="determinate"
              value={pct(scan.processed, scan.total)}
              sx={{ height: 8, borderRadius: 4 }}
            />
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {stages.total} items in the library · {stages.images} photos · {stages.videos} videos
          </Typography>
        )}
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
          <VisibilityIcon fontSize="small" color={watch.watched ? 'primary' : 'disabled'} />
          <Typography variant="body2" color="text.secondary">
            {watch.watched
              ? `Watching ${watch.watched} folder(s) for new files${
                  watch.added_total ? ` · ${watch.added_total} imported this session` : ''
                }`
              : 'No folders are watched. Turn on auto-import for a folder in Settings.'}
          </Typography>
        </Stack>
      </Paper>

      {/* Stage breakdown */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 3 }}>
        <Typography variant="h6" sx={{ mb: 2 }}>
          Library status
        </Typography>
        <Stack spacing={1.75}>
          {STAGES.map((s) => (
            <Box key={s.label}>
              <Stack direction="row" sx={{ mb: 0.5 }}>
                <Typography variant="body2" sx={{ flex: 1 }}>
                  {s.label}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {s.hint ? `${s.hint} · ` : ''}
                  {s.done}/{s.of}
                </Typography>
              </Stack>
              <LinearProgress
                variant="determinate"
                value={pct(s.done, s.of)}
                sx={{ height: 6, borderRadius: 3 }}
              />
            </Box>
          ))}
        </Stack>
        {stages.duplicates > 0 && (
          <Alert
            severity="info"
            sx={{ mt: 2 }}
            icon={<ContentCopyIcon />}
            action={
              <Button color="inherit" size="small" onClick={() => navigate('/duplicates')}>
                Review
              </Button>
            }
          >
            {stages.duplicates} files are exact duplicates of another file.
          </Alert>
        )}
      </Paper>

      {/* Needs attention: problems the backend tracks, each with an action */}
      {attention && (
        <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <ReportProblemIcon color="warning" />
            <Typography variant="h6">Needs attention</Typography>
          </Stack>
          <Stack spacing={1.5}>
            {aiErrors.map((m) => (
              <Alert key={m} severity="error">
                {m}
              </Alert>
            ))}

            {(stages.missing ?? 0) > 0 && (
              <Box>
                <Alert
                  severity="warning"
                  action={
                    <Stack direction="row" spacing={1}>
                      <Button color="inherit" size="small" onClick={toggleMissing}>
                        {missing ? 'Hide' : 'Show'}
                      </Button>
                      <Button color="inherit" size="small" onClick={() => setConfirm('missing')}>
                        Remove from library
                      </Button>
                    </Stack>
                  }
                >
                  {stages.missing} item(s) point to files that no longer exist (deleted, or moved
                  outside your library folders). Memora never removes them on its own.
                </Alert>
                <Collapse in={!!missing}>
                  <List dense disablePadding sx={{ maxHeight: 240, overflow: 'auto', mt: 0.5 }}>
                    {(missing ?? []).map((m) => (
                      <ListItem key={m.id} disableGutters divider>
                        <ListItemText
                          primary={m.filename}
                          secondary={`${m.path}${m.missing_since ? ` · missing since ${new Date(m.missing_since + 'Z').toLocaleString()}` : ''}`}
                          secondaryTypographyProps={{ sx: { wordBreak: 'break-all' } }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </Collapse>
              </Box>
            )}

            {(stages.scan_failures ?? 0) > 0 && (
              <Box>
                <Alert
                  severity="warning"
                  action={
                    <Stack direction="row" spacing={1}>
                      <Button color="inherit" size="small" onClick={toggleScanFails}>
                        {scanFails ? 'Hide' : 'Show'}
                      </Button>
                      <Button color="inherit" size="small" onClick={retryScanFails} disabled={scan.running}>
                        Retry
                      </Button>
                    </Stack>
                  }
                >
                  {stages.scan_failures} file(s) couldn&apos;t be read during scanning (corrupt or
                  unsupported). The rest of the library was indexed normally.
                </Alert>
                <Collapse in={!!scanFails}>
                  <List dense disablePadding sx={{ maxHeight: 240, overflow: 'auto', mt: 0.5 }}>
                    {(scanFails ?? []).map((f) => (
                      <ListItem key={f.path} disableGutters divider>
                        <ListItemText
                          primary={f.path.split(/[\\/]/).pop()}
                          secondary={`${f.error} · ${f.attempts} attempt(s)`}
                          secondaryTypographyProps={{ sx: { wordBreak: 'break-word' } }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </Collapse>
              </Box>
            )}

            {stubCount > 0 && (
              <Alert
                severity="info"
                action={
                  <Button color="inherit" size="small" onClick={() => setConfirm('stub')} disabled={ai.running}>
                    Remove
                  </Button>
                }
              >
                {stub.faces} faces and {stub.tags} tags were created by the placeholder AI (not real
                recognition) in an older version. They are hidden from search; remove them to clean
                up People.
              </Alert>
            )}
          </Stack>
        </Paper>
      )}

      {/* Failures */}
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 3 }}>
        <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" sx={{ flex: 1 }}>
            Failed items {failed.length > 0 && `(${failed.length})`}
          </Typography>
          <Button
            startIcon={<ReplayIcon />}
            variant="outlined"
            size="small"
            disabled={failed.length === 0}
            onClick={() => act('retry')}
          >
            Retry all
          </Button>
        </Stack>
        {failed.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No failures.
          </Typography>
        ) : (
          <List dense disablePadding>
            {failed.map((f) => (
              <ListItem key={f.id} disableGutters divider>
                <ListItemText
                  primary={f.filename}
                  secondary={f.ai_error}
                  secondaryTypographyProps={{ sx: { wordBreak: 'break-word' } }}
                />
              </ListItem>
            ))}
          </List>
        )}
      </Paper>

      <Dialog open={confirm !== null} onClose={() => !busyAction && setConfirm(null)} maxWidth="xs">
        <DialogTitle>
          {confirm === 'missing' ? 'Remove missing files from the library?' : 'Remove placeholder AI results?'}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirm === 'missing'
              ? `This forgets ${stages.missing ?? 0} item(s) whose files are already gone from disk, together with their favorites, album entries and tags. No file on disk is touched; if a file comes back, the next scan re-imports it.`
              : `This deletes ${stub.faces} placeholder faces and ${stub.tags} placeholder tags, and people left without faces. Your photos, favorites, albums, manual tags and real AI results are kept.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} disabled={busyAction}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busyAction}
            onClick={confirm === 'missing' ? forgetMissing : purgeStub}
          >
            {busyAction ? 'Removing…' : 'Remove'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
