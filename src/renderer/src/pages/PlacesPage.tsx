import { useEffect, useRef, useState, useCallback } from 'react'
import {
  Alert,
  Box,
  Button,
  Typography,
  Chip,
  Stack,
  ToggleButton,
  ToggleButtonGroup
} from '@mui/material'
import PublicIcon from '@mui/icons-material/Public'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import PhotoViewer from '../components/PhotoViewer'
import { heatLayer, type HeatPoint } from '../components/heatLayer'
import { clusterPoints, countLabel } from '../components/photoClusters'
import {
  TILE_W,
  centredIndex,
  escapeHtml,
  geoCountLabel,
  scrollLeftFor,
  stripWidth,
  tileLeft,
  visibleRange
} from '../components/placesStrip'
import { LIBRARY_CHANGED, api, thumbUrl, tileUrlTemplate } from '../api/client'
import type { MediaItem } from '../api/types'
import { useColorMode } from '../context/ColorModeContext'

const BASE_STYLE: L.CircleMarkerOptions = {
  radius: 6,
  color: '#ffffff',
  weight: 1.5,
  fillColor: '#1a73e8',
  fillOpacity: 0.9
}
const ACTIVE_STYLE: L.CircleMarkerOptions = {
  radius: 10,
  color: '#ffffff',
  weight: 2,
  fillColor: '#ea4335',
  fillOpacity: 1
}
// Zero-footprint marker: invisible, but still anchors the photo-preview tooltip
// (used in pins mode where the red base dot already marks the spot).
const INVISIBLE_STYLE: L.CircleMarkerOptions = {
  radius: 0,
  weight: 0,
  opacity: 0,
  fillOpacity: 0
}
const STRIP_H = 132
// photos closer than this (screen px) share one bubble; more than the 52px
// bubble so neighbours never overlap
const BUBBLE_RADIUS = 60
const VIEW_KEY = 'memora.places.view'
type ViewMode = 'photos' | 'heat' | 'pins'
function readView(): ViewMode {
  const v = localStorage.getItem(VIEW_KEY)
  return v === 'heat' || v === 'pins' ? v : 'photos'
}
interface Bubble {
  marker: L.Marker
  cover: number
  members: number[]
}
function bubbleHtml(coverId: number, n: number, active: boolean): string {
  return `<div class="memora-bubble${active ? ' active' : ''}"><img src="${thumbUrl(coverId)}" alt="" draggable="false" />${
    n > 1 ? `<span class="memora-bubble-count">${countLabel(n)}</span>` : ''
  }</div>`
}
function bubbleIcon(coverId: number, n: number, active: boolean): L.DivIcon {
  // own class instead of leaflet-div-icon (which adds a white box)
  return L.divIcon({ className: 'memora-bubble-wrap', html: bubbleHtml(coverId, n, active), iconSize: [52, 52], iconAnchor: [26, 26] })
}

function dateLabel(taken: string | null): string {
  if (!taken) return ''
  const d = new Date(taken)
  return isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function PlacesPage(): JSX.Element {
  const { mode } = useColorMode()
  const mapElRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const markersRef = useRef<L.CircleMarker[]>([])
  const heatRef = useRef<L.Layer | null>(null)
  const activeMarkerRef = useRef<L.CircleMarker | null>(null)
  const bubblesRef = useRef<Bubble[]>([])
  const stripRef = useRef<HTMLDivElement>(null)
  const scrollRaf = useRef<number | null>(null)
  // true while the strip is being scrolled by code (not the user)
  const programmatic = useRef(false)
  const activeRef = useRef(-1)

  const [items, setItems] = useState<MediaItem[]>([])
  const [total, setTotal] = useState(0)
  const [active, setActive] = useState(-1)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest')
  const [viewMode, setViewMode] = useState<ViewMode>(readView)
  useEffect(() => localStorage.setItem(VIEW_KEY, viewMode), [viewMode])
  const [strip, setStrip] = useState({ left: 0, width: 1000 })
  activeRef.current = active

  // --- init map once -------------------------------------------------------
  useEffect(() => {
    if (mapRef.current || !mapElRef.current) return
    const map = L.map(mapElRef.current, {
      zoomControl: true,
      worldCopyJump: true,
      // canvas markers: thousands of pins stay fast (SVG markers don't)
      preferCanvas: true,
      // double-click opens a photo when it hits one; handled below
      doubleClickZoom: false
    }).setView([20, 0], 2)
    // Tiles come from the local caching proxy — downloaded once, then served
    // from disk (works offline on revisit). Blank tile shown when uncached +
    // offline, instead of a broken image.
    // Light and dark use the same tiles (dark is a CSS filter), so one URL: a
    // theme switch must not reload every tile. Built here, not at module load:
    // this module is imported before the backend port is known.
    L.tileLayer(tileUrlTemplate('light'), {
      maxZoom: 20,
      maxNativeZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      errorTileUrl:
        'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="%23e8eaed"/></svg>'
    }).addTo(map)
    mapRef.current = map
    // Leaflet only listens for window resizes; also follow the container
    // (sidebar / layout changes) so no grey band appears.
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(mapElRef.current)
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
    }
  }, [])

  // --- load geotagged photos ---------------------------------------------------
  const load = useCallback(() => {
    api
      .geoMedia(sort)
      .then((r) => {
        setItems(r.items)
        setTotal(r.total ?? r.items.length)
        setError(null)
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoaded(true))
  }, [sort])

  useEffect(() => {
    setActive(-1)
    load()
  }, [load])

  // Photos trashed / hidden / added elsewhere (e.g. from the viewer opened
  // here) must not linger on the map.
  useEffect(() => {
    const onChange = (): void => {
      setActive(-1)
      load()
    }
    window.addEventListener(LIBRARY_CHANGED, onChange)
    return () => window.removeEventListener(LIBRARY_CHANGED, onChange)
  }, [load])

  const highlightBubble = useCallback(() => {
    const a = activeRef.current
    for (const b of bubblesRef.current) {
      const on = a >= 0 && b.members.includes(a)
      const id = items[on ? a : b.cover]?.id
      if (id === undefined) continue
      b.marker.setIcon(bubbleIcon(id, b.members.length, on))
      b.marker.setZIndexOffset(on ? 1000 : 0)
    }
  }, [items])

  // --- selection drives both map and strip ---------------------------------
  const selectItem = useCallback(
    (i: number, opts: { fromScroll?: boolean } = {}) => {
      setActive(i)
      const map = mapRef.current
      const item = items[i]
      if (map && item) {
        const ll: L.LatLngExpression = [item.gps_lat!, item.gps_lon!]
        map.flyTo(ll, Math.max(map.getZoom(), 14), { duration: 0.6 })
        if (viewMode === 'pins') {
          const prev = markersRef.current[activeRef.current]
          prev?.setStyle(BASE_STYLE)
          markersRef.current[i]?.setStyle(ACTIVE_STYLE).bringToFront()
        }
        if (viewMode === 'photos') {
          // the bubble itself shows the photo; no separate preview
          activeRef.current = i
          highlightBubble()
        } else {
        // A marker at the active spot carries the photo preview tooltip. In heat
        // mode it's also the visible highlight; in pins mode it's invisible and
        // just holds the preview above the red dot.
        const style = viewMode === 'heat' ? ACTIVE_STYLE : INVISIBLE_STYLE
        if (!activeMarkerRef.current) {
          activeMarkerRef.current = L.circleMarker(ll, style).addTo(map)
        } else {
          activeMarkerRef.current.setLatLng(ll).setStyle(style)
        }
        const html = `<img src="${thumbUrl(item.id)}" alt="" /><div class="memora-map-thumb-date">${escapeHtml(
          dateLabel(item.taken_at)
        )}</div>`
        if (activeMarkerRef.current.getTooltip()) {
          activeMarkerRef.current.setTooltipContent(html)
        } else {
          activeMarkerRef.current.bindTooltip(html, {
            permanent: true,
            direction: 'top',
            offset: [0, -6],
            className: 'memora-map-thumb'
          })
        }
        activeMarkerRef.current.openTooltip()
        activeMarkerRef.current.bringToFront()
        }
      }
      // scroll the strip to this item (unless the scroll itself triggered us)
      const el = stripRef.current
      if (!opts.fromScroll && el) {
        const target = scrollLeftFor(i, el.clientWidth, items.length)
        if (Math.abs(el.scrollLeft - target) > 1) {
          // Ignore scroll events until this smooth scroll finishes; otherwise
          // a long scroll "selects" every photo it passes and the map jumps.
          programmatic.current = true
          el.scrollTo({ left: target, behavior: 'smooth' })
        }
      }
    },
    [items, viewMode, highlightBubble]
  )

  // --- overlays (heatmap / pins) --------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // clear every overlay so switching modes leaves nothing behind
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []
    if (heatRef.current) {
      heatRef.current.remove()
      heatRef.current = null
    }
    if (activeMarkerRef.current) {
      activeMarkerRef.current.remove()
      activeMarkerRef.current = null
    }
    if (items.length === 0) return

    let cleanup: (() => void) | undefined
    if (viewMode === 'photos') {
      const group = L.layerGroup().addTo(map)
      const draw = (): void => {
        group.clearLayers()
        const z = map.getZoom()
        const pts = items.map((it, i) => {
          const p = map.project([it.gps_lat!, it.gps_lon!], z)
          return { x: p.x, y: p.y, i }
        })
        bubblesRef.current = clusterPoints(pts, BUBBLE_RADIUS).map((c) => {
          const n = c.members.length
          const marker = L.marker(map.unproject([c.x, c.y], z), {
            icon: bubbleIcon(items[c.cover].id, n, false),
            title: n === 1 ? `${items[c.cover].filename} ${dateLabel(items[c.cover].taken_at)}` : `${n} photos`,
            riseOnHover: true
          }).addTo(group)
          marker.on('click', () => {
            const bounds = L.latLngBounds(c.members.map((i) => [items[i].gps_lat!, items[i].gps_lon!] as L.LatLngTuple))
            const zoomTo = map.getBoundsZoom(bounds.pad(0.4))
            // a group spread over the map: zoom in until it splits up;
            // one spot (or already at max zoom): pick its photo
            if (n > 1 && zoomTo > z && z < map.getMaxZoom()) map.flyToBounds(bounds.pad(0.4), { duration: 0.6, maxZoom: 18 })
            else selectItem(c.members.includes(activeRef.current) ? activeRef.current : c.cover)
          })
          marker.on('dblclick', (e) => {
            L.DomEvent.stop(e)
            setViewerIndex(c.members.includes(activeRef.current) ? activeRef.current : c.cover)
          })
          return { marker, cover: c.cover, members: c.members }
        })
        highlightBubble()
      }
      draw()
      map.on('zoomend', draw)
      cleanup = () => {
        map.off('zoomend', draw)
        group.remove()
        bubblesRef.current = []
      }
    } else if (viewMode === 'heat') {
      const points: HeatPoint[] = items.map((it) => ({
        lat: it.gps_lat!,
        lng: it.gps_lon!,
        value: 1
      }))
      heatRef.current = heatLayer(points, {
        radius: 15,
        blur: 10,
        minOpacity: 0.4
      }).addTo(map)
    } else {
      items.forEach((item, i) => {
        const marker = L.circleMarker([item.gps_lat!, item.gps_lon!], BASE_STYLE)
          .addTo(map)
          .on('click', () => selectItem(i))
          .on('dblclick', (e) => {
            L.DomEvent.stop(e)
            setViewerIndex(i)
          })
        // Leaflet inserts string tooltips as HTML: escape the file name.
        marker.bindTooltip(escapeHtml(item.filename), { direction: 'top' })
        markersRef.current.push(marker)
      })
    }
    map.fitBounds(
      L.latLngBounds(items.map((it) => [it.gps_lat!, it.gps_lon!] as L.LatLngTuple)).pad(0.2),
      { maxZoom: 12 }
    )
    return cleanup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, viewMode])

  // --- map clicks: heatmap selects the nearest photo; double-click opens it ----
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const nearest = (latlng: L.LatLng): number => {
      const target = map.latLngToContainerPoint(latlng)
      let best = -1
      let bestDist = 34 // px threshold — ignore clicks on empty map
      items.forEach((it, i) => {
        const p = map.latLngToContainerPoint([it.gps_lat!, it.gps_lon!])
        const dist = target.distanceTo(p)
        if (dist < bestDist) {
          bestDist = dist
          best = i
        }
      })
      return best
    }

    const onClick = (e: L.LeafletMouseEvent): void => {
      if (viewMode !== 'heat') return
      const idx = nearest(e.latlng)
      if (idx >= 0) selectItem(idx)
    }
    // Double-click on a photo opens it; anywhere else zooms in as usual (the
    // built-in double-click zoom is off so opening a photo doesn't also zoom).
    const onDbl = (e: L.LeafletMouseEvent): void => {
      const idx = viewMode === 'heat' ? nearest(e.latlng) : -1
      if (idx >= 0) setViewerIndex(idx)
      else map.setZoomAround(e.containerPoint, map.getZoom() + 1)
    }
    map.on('click', onClick)
    map.on('dblclick', onDbl)
    return () => {
      map.off('click', onClick)
      map.off('dblclick', onDbl)
    }
  }, [viewMode, items, selectItem])

  // --- filmstrip: virtualised; scrolling picks the photo -------------------
  const measure = useCallback(() => {
    const el = stripRef.current
    if (el) setStrip({ left: el.scrollLeft, width: el.clientWidth })
  }, [])

  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const onEnd = (): void => {
      programmatic.current = false
    }
    el.addEventListener('scrollend', onEnd)
    return () => {
      ro.disconnect()
      el.removeEventListener('scrollend', onEnd)
    }
  }, [measure])

  useEffect(() => {
    if (stripRef.current) stripRef.current.scrollLeft = 0
    measure()
  }, [items, measure])

  const onStripScroll = useCallback(() => {
    if (scrollRaf.current) cancelAnimationFrame(scrollRaf.current)
    scrollRaf.current = requestAnimationFrame(() => {
      const el = stripRef.current
      if (!el) return
      setStrip({ left: el.scrollLeft, width: el.clientWidth })
      if (programmatic.current) return
      const best = centredIndex(el.scrollLeft, el.clientWidth, items.length)
      if (best >= 0 && best !== activeRef.current) selectItem(best, { fromScroll: true })
    })
  }, [items.length, selectItem])

  const [first, last] = visibleRange(strip.left, strip.width, items.length)
  const visible: number[] = []
  for (let i = first; i <= last; i++) visible.push(i)

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ px: 3, pt: 2, pb: 1 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <PublicIcon color="primary" />
          <Typography variant="h5" sx={{ fontWeight: 600 }}>
            Places
          </Typography>
          {loaded && !error && <Chip size="small" label={geoCountLabel(items.length, total)} />}
          <Box sx={{ flex: 1 }} />
          <ToggleButtonGroup
            size="small"
            exclusive
            value={viewMode}
            onChange={(_, v) => v && setViewMode(v)}
            aria-label="Map style"
          >
            <ToggleButton value="photos">Photos</ToggleButton>
            <ToggleButton value="heat">Heatmap</ToggleButton>
            <ToggleButton value="pins">Pins</ToggleButton>
          </ToggleButtonGroup>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={sort}
            onChange={(_, v) => v && setSort(v)}
            aria-label="Timeline order"
          >
            <ToggleButton value="newest">Newest first</ToggleButton>
            <ToggleButton value="oldest">Oldest first</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {viewMode === 'photos'
            ? 'Nearby photos are grouped; click a group to zoom in, or a photo to select it. Double-click opens the photo.'
            : viewMode === 'heat'
            ? 'Warmer areas hold more photos. Click the heatmap or scroll the timeline to fly to a photo; double-click to open it.'
            : 'Scroll the timeline to fly the map to where each photo was taken. Click a pin to jump the timeline; double-click a pin or photo to open it.'}
        </Typography>
        {error && (
          <Alert
            severity="error"
            sx={{ mt: 1 }}
            action={
              <Button color="inherit" size="small" onClick={load}>
                Retry
              </Button>
            }
          >
            Couldn&apos;t load your places: {error}
          </Alert>
        )}
      </Box>

      {/* Interactive map */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          mx: 3,
          borderRadius: 3,
          overflow: 'hidden',
          // OSM has no keyless dark style: darken the base tiles only (markers,
          // heatmap and photo cards live in other panes and keep their colours).
          // Set here, not on the map element, whose classes Leaflet owns.
          '& .leaflet-tile-pane': {
            filter:
              mode === 'dark'
                ? 'invert(1) hue-rotate(180deg) brightness(0.95) contrast(0.85) saturate(0.6)'
                : 'none'
          },
          '& .leaflet-container': { bgcolor: mode === 'dark' ? '#1b1d22' : '#e8eaed' }
        }}
      >
        <Box ref={mapElRef} sx={{ position: 'absolute', inset: 0 }} />

        {/* Heatmap intensity legend */}
        {viewMode === 'heat' && items.length > 0 && (
          <Box
            sx={{
              position: 'absolute',
              left: 12,
              bottom: 12,
              zIndex: 500,
              px: 1.25,
              py: 1,
              borderRadius: 2,
              bgcolor: 'background.paper',
              boxShadow: 3,
              display: 'flex',
              flexDirection: 'column',
              gap: 0.5,
              width: 148
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 600 }}>
              Photo density
            </Typography>
            <Box
              sx={{
                height: 8,
                borderRadius: 1,
                background:
                  'linear-gradient(90deg, #2980b9, #16a085, #f1c40f, #e67e22, #e74c3c)'
              }}
            />
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="caption" color="text.secondary">
                Fewer
              </Typography>
              <Typography variant="caption" color="text.secondary">
                More
              </Typography>
            </Box>
          </Box>
        )}
        {loaded && !error && items.length === 0 && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'column',
              bgcolor: 'background.default',
              color: 'text.secondary',
              zIndex: 500,
              textAlign: 'center',
              px: 2
            }}
          >
            <Typography variant="h6">No geotagged photos yet</Typography>
            <Typography variant="body2">
              Photos need GPS EXIF (usually from a phone camera) to appear on the map.
            </Typography>
          </Box>
        )}
      </Box>

      {/* Timeline filmstrip (virtualised: only visible tiles are in the DOM) */}
      <Box
        ref={stripRef}
        onScroll={onStripScroll}
        role="listbox"
        aria-label="Geotagged photos timeline"
        sx={{
          height: STRIP_H,
          flexShrink: 0,
          position: 'relative',
          overflowX: 'auto',
          overflowY: 'hidden',
          borderTop: (t) => `1px solid ${t.palette.divider}`
        }}
      >
        <Box sx={{ position: 'relative', width: stripWidth(items.length), height: '100%' }}>
          {visible.map((i) => {
            const item = items[i]
            return (
              <Box
                key={item.id}
                role="option"
                aria-selected={i === active}
                aria-label={`${item.filename} ${dateLabel(item.taken_at)}`}
                onClick={() => selectItem(i)}
                onDoubleClick={() => setViewerIndex(i)}
                sx={{
                  position: 'absolute',
                  left: tileLeft(i),
                  top: 12,
                  width: TILE_W,
                  cursor: 'pointer',
                  textAlign: 'center'
                }}
              >
                <Box
                  sx={{
                    width: TILE_W,
                    height: 72,
                    borderRadius: 2,
                    overflow: 'hidden',
                    border: (t) =>
                      i === active ? `2px solid ${t.palette.error.main}` : `2px solid transparent`,
                    transition: 'transform 0.12s ease',
                    transform: i === active ? 'scale(1.04)' : 'none'
                  }}
                >
                  <img
                    src={thumbUrl(item.id)}
                    alt=""
                    loading="lazy"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </Box>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                  {dateLabel(item.taken_at)}
                </Typography>
              </Box>
            )
          })}
        </Box>
      </Box>

      {viewerIndex !== null && (
        <PhotoViewer
          items={items}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
        />
      )}
    </Box>
  )
}

