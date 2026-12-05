import { useEffect, useState } from 'react'
import { Alert, Box, Button, Collapse, Stack, Typography } from '@mui/material'
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline'

interface BackendStatus {
  running: boolean
  error: string | null
  detail: string
}

/** Plain-language explanation (and what to do) for a backend start failure. */
export function explainBackendError(error: string): { title: string; body: string } {
  if (/newer than this Memora build/i.test(error)) {
    return {
      title: 'This library was upgraded by a newer version of Memora',
      body:
        'Your library database was opened with a newer Memora (for example a feature branch) ' +
        'and upgraded. This version can’t read it safely, so it has not touched it. Open it ' +
        'with the newer version, or restore an older copy from the “backups” folder in ' +
        'Memora’s data directory.'
    }
  }
  if (/database is locked|unable to open database|disk I\/O/i.test(error)) {
    return {
      title: 'Memora couldn’t open its database',
      body: 'Another program may be using it, or the disk isn’t available. Close other Memora windows and try again.'
    }
  }
  return {
    title: 'Memora’s background service stopped',
    body: 'Your photos are safe; nothing was changed. Try restarting it. If it keeps stopping, the details below help diagnose why.'
  }
}

/**
 * Shows a clear explanation instead of an empty app when the local backend
 * stopped (e.g. the library is from a newer version), with a Restart button.
 */
export default function BackendGate({ children }: { children: React.ReactNode }): JSX.Element {
  const [status, setStatus] = useState<BackendStatus | null>(null)
  const [showDetail, setShowDetail] = useState(false)
  const [restarting, setRestarting] = useState(false)

  useEffect(() => {
    const m = window.memora
    if (!m?.getBackendStatus) return // plain browser dev: nothing to watch
    m.getBackendStatus().then(setStatus).catch(() => {})
    return m.onBackendStatus((s) => {
      setStatus(s)
      setRestarting(false)
    })
  }, [])

  if (!status || status.running || !status.error) return <>{children}</>

  const { title, body } = explainBackendError(status.error)
  return (
    <Box
      role="alertdialog"
      aria-labelledby="backend-gate-title"
      sx={{ height: '100vh', display: 'grid', placeItems: 'center', p: 3, bgcolor: 'background.default' }}
    >
      <Stack spacing={2} sx={{ maxWidth: 620 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <ErrorOutlineIcon color="error" fontSize="large" />
          <Typography id="backend-gate-title" variant="h5" sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
        </Stack>
        <Typography color="text.secondary">{body}</Typography>
        <Alert severity="error" sx={{ wordBreak: 'break-word' }}>
          {status.error}
        </Alert>
        <Stack direction="row" spacing={1}>
          <Button
            variant="contained"
            disabled={restarting}
            onClick={() => {
              setRestarting(true)
              window.memora.restartBackend().catch(() => setRestarting(false))
            }}
          >
            {restarting ? 'Restarting…' : 'Restart'}
          </Button>
          <Button onClick={() => setShowDetail((v) => !v)}>
            {showDetail ? 'Hide details' : 'Show details'}
          </Button>
        </Stack>
        <Collapse in={showDetail}>
          <Box
            component="pre"
            sx={{
              m: 0,
              p: 1.5,
              borderRadius: 2,
              bgcolor: 'action.hover',
              fontSize: 12,
              maxHeight: 260,
              overflow: 'auto',
              whiteSpace: 'pre-wrap'
            }}
          >
            {status.detail || '(no output)'}
          </Box>
        </Collapse>
      </Stack>
    </Box>
  )
}
