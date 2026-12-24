import { GeolocateControl, LngLatBounds, Map as MapView, setWorkerUrl, type SymbolLayerSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { Position, Scene } from './geo.ts'

setWorkerUrl(workerUrl)

const LOCALE = {
  'Map.Title': 'Carte',
  'AttributionControl.ToggleAttribution': 'Afficher les sources de la carte',
  'GeolocateControl.FindMyLocation': 'Me situer sur la carte',
  'GeolocateControl.LocationNotAvailable': 'Position indisponible',
}

export interface MapHandle {
  frame: (positions: Position[]) => void
  remove: () => void
}

interface Callbacks {
  onReady: () => void
  onUnavailable: () => void
}

function boundsOf(positions: Position[]) {
  const bounds = new LngLatBounds()
  positions.forEach((position) => bounds.extend(position))
  return bounds
}

export function draw(container: HTMLElement, scene: Scene, callbacks: Callbacks): MapHandle {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  const ink = dark ? '#eef1fa' : '#131a30'
  const paper = dark ? '#0a1022' : '#ffffff'
  const framing = { padding: { top: 48, bottom: 48, left: 80, right: 80 }, maxZoom: 16 }

  const map = new MapView({
    container,
    style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`,
    bounds: boundsOf(scene.positions),
    fitBoundsOptions: framing,
    attributionControl: { compact: true, customAttribution: 'Lignes © Île-de-France Mobilités (ODbL)' },
    locale: LOCALE,
    dragRotate: false,
    pitchWithRotate: false,
  })
  map.touchZoomRotate.disableRotation()
  map.addControl(new GeolocateControl({ trackUserLocation: true, showAccuracyCircle: true }), 'top-right')

  let ready = false
  map.on('error', ({ error }) => {
    console.error(error)
    if (!ready) callbacks.onUnavailable()
  })
  map.on('style.load', () => {
    ready = true
    map.addSource('lines', { type: 'geojson', data: scene.lines })
    map.addSource('stops', { type: 'geojson', data: scene.stops })
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const
    map.addLayer({
      id: 'casing', type: 'line', source: 'lines', filter: ['!', ['get', 'walk']], layout: round,
      paint: { 'line-color': '#ffffff', 'line-width': dark ? 7 : 9 },
    })
    map.addLayer({
      id: 'rides', type: 'line', source: 'lines', filter: ['!', ['get', 'walk']], layout: round,
      paint: { 'line-color': ['coalesce', ['get', 'color'], ink], 'line-width': 5 },
    })
    map.addLayer({
      id: 'walks', type: 'line', source: 'lines', filter: ['get', 'walk'], layout: round,
      paint: { 'line-color': ink, 'line-width': 4, 'line-dasharray': [0, 2] },
    })
    map.addLayer({
      id: 'stops', type: 'circle', source: 'stops',
      paint: {
        'circle-radius': ['match', ['get', 'kind'], 'pass', 3, ['station', 'terminus'], 4, 'change', 6, 7],
        'circle-color': ['match', ['get', 'kind'], 'end', ink, paper],
        'circle-stroke-width': ['match', ['get', 'kind'], 'pass', 1.5, ['station', 'terminus'], 2, 3],
        'circle-stroke-color': ['match', ['get', 'kind'], 'end', paper, ['coalesce', ['get', 'color'], ink]],
      },
    })
    const label: SymbolLayerSpecification['layout'] = {
      'text-field': ['get', 'label'],
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
      'text-radial-offset': 0.9,
      'text-justify': 'auto',
    }
    const halo = { 'text-color': ink, 'text-halo-color': paper, 'text-halo-width': 2 }
    map.addLayer({
      id: 'pass-names', type: 'symbol', source: 'stops', minzoom: 11, filter: ['==', ['get', 'kind'], 'pass'],
      layout: { ...label, 'text-font': ['Noto Sans Regular'], 'text-size': 12 }, paint: halo,
    })
    map.addLayer({
      id: 'station-names', type: 'symbol', source: 'stops', minzoom: 10.5, filter: ['==', ['get', 'kind'], 'station'],
      layout: { ...label, 'text-font': ['Noto Sans Regular'], 'text-size': 13 }, paint: halo,
    })
    map.addLayer({
      id: 'names', type: 'symbol', source: 'stops', filter: ['in', ['get', 'kind'], ['literal', ['change', 'end', 'terminus']]],
      layout: { ...label, 'text-font': [dark ? 'Noto Sans Regular' : 'Noto Sans Bold'], 'text-size': 14 }, paint: halo,
    })
    callbacks.onReady()
  })

  return {
    frame: (positions) => { map.fitBounds(boundsOf(positions), framing) },
    remove: () => map.remove(),
  }
}
