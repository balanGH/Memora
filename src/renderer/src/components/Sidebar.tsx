import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import {
  Badge,
  Box,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
  Divider,
  Chip,
  CircularProgress,
  Tooltip
} from '@mui/material'
import MenuOpenIcon from '@mui/icons-material/MenuOpen'
import MenuIcon from '@mui/icons-material/Menu'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import PeopleIcon from '@mui/icons-material/People'
import SearchIcon from '@mui/icons-material/Search'
import PublicIcon from '@mui/icons-material/Public'
import FamilyRestroomIcon from '@mui/icons-material/FamilyRestroom'
import HubIcon from '@mui/icons-material/Hub'
import CollectionsBookmarkIcon from '@mui/icons-material/CollectionsBookmark'
import FavoriteIcon from '@mui/icons-material/Favorite'
import ArchiveIcon from '@mui/icons-material/Archive'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import DeleteIcon from '@mui/icons-material/Delete'
import SettingsIcon from '@mui/icons-material/Settings'
import TuneIcon from '@mui/icons-material/Tune'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import { api, LIBRARY_CHANGED } from '../api/client'
import { useScanStatus } from '../hooks/useScanStatus'
import type { LibraryStats } from '../api/types'

const WIDTH = 236
const RAIL = 72 // collapsed: icons only
const STORE_KEY = 'memora.sidebar.collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORE_KEY) === '1'
  } catch {
    return false
  }
}

interface NavEntry {
  to: string
  label: string
  icon: JSX.Element
  countKey?: keyof LibraryStats
}

const NAV: NavEntry[] = [
  { to: '/photos', label: 'Photos', icon: <PhotoLibraryIcon />, countKey: 'total' },
  { to: '/people', label: 'People', icon: <PeopleIcon />, countKey: 'people' },
  { to: '/search', label: 'Search', icon: <SearchIcon /> },
  { to: '/places', label: 'Places', icon: <PublicIcon /> },
  { to: '/family', label: 'Family', icon: <FamilyRestroomIcon /> },
  { to: '/relations', label: 'People graph', icon: <HubIcon /> },
  { to: '/albums', label: 'Albums', icon: <CollectionsBookmarkIcon /> },
  { to: '/favorites', label: 'Favorites', icon: <FavoriteIcon />, countKey: 'favorites' },
  { to: '/archive', label: 'Archive', icon: <ArchiveIcon />, countKey: 'archived' },
  { to: '/hidden', label: 'Hidden', icon: <VisibilityOffIcon />, countKey: 'hidden' },
  { to: '/trash', label: 'Trash', icon: <DeleteIcon />, countKey: 'trashed' }
]

export default function Sidebar(): JSX.Element {
  const [stats, setStats] = useState<LibraryStats | null>(null)
  const location = useLocation()
  const status = useScanStatus()
  const busy = !!(status?.scan.running || status?.ai.running)
  const wasBusy = useRef(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const width = collapsed ? RAIL : WIDTH

  const toggle = (): void =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(STORE_KEY, c ? '0' : '1')
      } catch {
        // storage unavailable: still toggles for this session
      }
      return !c
    })

  // Ctrl+B collapses / expands the sidebar (not while typing in a field)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !typing) {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const refresh = (): void => {
    api.stats().then(setStats).catch(() => setStats(null))
  }

  // Refresh counts on navigation, after flag changes anywhere in the app,
  // and whenever a scan or AI run finishes.
  useEffect(refresh, [location.pathname])
  useEffect(() => {
    window.addEventListener(LIBRARY_CHANGED, refresh)
    return () => window.removeEventListener(LIBRARY_CHANGED, refresh)
  }, [])
  useEffect(() => {
    if (wasBusy.current && !busy) refresh()
    wasBusy.current = busy
  }, [busy])

  return (
    <Drawer
      variant="permanent"
      sx={{
        width,
        flexShrink: 0,
        transition: (t) => t.transitions.create('width', { duration: t.transitions.duration.shorter }),
        '& .MuiDrawer-paper': {
          width,
          boxSizing: 'border-box',
          overflowX: 'hidden',
          borderRight: (t) => `1px solid ${t.palette.divider}`,
          transition: (t) => t.transitions.create('width', { duration: t.transitions.duration.shorter })
        }
      }}
    >
      <Box
        sx={{
          px: collapsed ? 0 : 2.5,
          py: 2.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'flex-start',
          gap: 1
        }}
      >
        {!collapsed && (
          <>
            <Box
              sx={{
                width: 30,
                height: 30,
                flexShrink: 0,
                borderRadius: '50%',
                background: 'linear-gradient(135deg,#4285f4,#a142f4,#ea4335)'
              }}
            />
            <Typography variant="h6" sx={{ fontWeight: 700, letterSpacing: 0.3, flex: 1 }}>
              Memora
            </Typography>
          </>
        )}
        <Tooltip title={`${collapsed ? 'Expand' : 'Collapse'} sidebar (Ctrl+B)`} placement="right">
          <IconButton
            onClick={toggle}
            size="small"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
          >
            {collapsed ? <MenuIcon /> : <MenuOpenIcon />}
          </IconButton>
        </Tooltip>
      </Box>
      <Divider />
      <List sx={{ px: 1, py: 1 }} aria-label="Library">
        {NAV.map((item) => {
          const count = item.countKey && stats ? stats[item.countKey] : 0
          return (
          <Tooltip key={item.to} title={collapsed ? item.label : ''} placement="right">
          <ListItemButton
            component={NavLink}
            to={item.to}
            aria-label={collapsed ? item.label : undefined}
            sx={{
              borderRadius: 3,
              mb: 0.25,
              justifyContent: collapsed ? 'center' : 'flex-start',
              px: collapsed ? 0 : 2,
              '&.active': {
                bgcolor: (t) =>
                  t.palette.mode === 'dark' ? 'rgba(138,180,248,0.16)' : 'rgba(26,115,232,0.1)',
                color: 'primary.main',
                '& .MuiListItemIcon-root': { color: 'primary.main' }
              }
            }}
          >
            <ListItemIcon sx={{ minWidth: collapsed ? 0 : 40, justifyContent: 'center' }}>
              {collapsed ? (
                <Badge badgeContent={count} max={999} color="primary" invisible={!count}>
                  {item.icon}
                </Badge>
              ) : (
                item.icon
              )}
            </ListItemIcon>
            {!collapsed && <ListItemText primary={item.label} />}
            {!collapsed && count > 0 && <Chip label={count} size="small" variant="outlined" />}
          </ListItemButton>
          </Tooltip>
          )
        })}
      </List>
      <Box sx={{ flex: 1 }} />
      <Divider />
      <List sx={{ px: 1, py: 1 }} aria-label="Library tools">
        <Tooltip title={collapsed ? 'Processing' : ''} placement="right">
        <ListItemButton
          component={NavLink}
          to="/processing"
          aria-label={collapsed ? 'Processing' : undefined}
          sx={{
            borderRadius: 3,
            justifyContent: collapsed ? 'center' : 'flex-start',
            px: collapsed ? 0 : 2,
            '&.active': { color: 'primary.main' }
          }}
        >
          <ListItemIcon sx={{ minWidth: collapsed ? 0 : 40, justifyContent: 'center' }}>
            {collapsed && busy ? (
              <Badge variant="dot" color="primary"><TuneIcon /></Badge>
            ) : (
              <TuneIcon />
            )}
          </ListItemIcon>
          {!collapsed && <ListItemText primary="Processing" />}
          {!collapsed && busy && <CircularProgress size={16} aria-label="Processing in progress" />}
        </ListItemButton>
        </Tooltip>
        <Tooltip title={collapsed ? 'Duplicates' : ''} placement="right">
        <ListItemButton
          component={NavLink}
          to="/duplicates"
          aria-label={collapsed ? 'Duplicates' : undefined}
          sx={{
            borderRadius: 3,
            justifyContent: collapsed ? 'center' : 'flex-start',
            px: collapsed ? 0 : 2,
            '&.active': { color: 'primary.main' }
          }}
        >
          <ListItemIcon sx={{ minWidth: collapsed ? 0 : 40, justifyContent: 'center' }}>
            <ContentCopyIcon />
          </ListItemIcon>
          {!collapsed && <ListItemText primary="Duplicates" />}
        </ListItemButton>
        </Tooltip>
        <Tooltip title={collapsed ? 'Settings' : ''} placement="right">
        <ListItemButton
          component={NavLink}
          to="/settings"
          aria-label={collapsed ? 'Settings' : undefined}
          sx={{
            borderRadius: 3,
            justifyContent: collapsed ? 'center' : 'flex-start',
            px: collapsed ? 0 : 2,
            '&.active': { color: 'primary.main' }
          }}
        >
          <ListItemIcon sx={{ minWidth: collapsed ? 0 : 40, justifyContent: 'center' }}>
            <SettingsIcon />
          </ListItemIcon>
          {!collapsed && <ListItemText primary="Settings" />}
        </ListItemButton>
        </Tooltip>
      </List>
    </Drawer>
  )
}
