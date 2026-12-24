import { GeolocateControl, LngLatBounds, Map as MapView, setWorkerUrl, type SymbolLayerSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { legPath, tripLines, tripStops } from './geo.ts'
import type { Itinerary, Trip } from './types.ts'

setWorkerUrl(workerUrl)

const LOCALE = {
  'Map.Title': 'Carte du trajet',
  'AttributionControl.ToggleAttribution': 'Afficher les sources de la carte',
  'GeolocateControl.FindMyLocation': 'Me situer sur la carte',
  'GeolocateControl.LocationNotAvailable': 'Position indisponible',
}

export interface TripMap {
  /** Frames one leg, or the whole journey with null. */
  show: (leg: number | null) => void
  remove: () => void
}

interface Callbacks {
  onReady: () => void
  onUnavailable: () => void
}

export function showTrip(container: HTMLElement, itinerary: Itinerary, trip: Trip, callbacks: Callbacks): TripMap {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  const ink = dark ? '#eef1fa' : '#131a30'
  const paper = dark ? '#0a1022' : '#ffffff'
  const paths = itinerary.legs.map(legPath)
  const boundsOf = (leg: number | null) => {
    const bounds = new LngLatBounds()
    for (const position of leg === null ? paths.flat() : paths[leg] ?? []) bounds.extend(position)
    return bounds
  }
  const framing = { padding: { top: 48, bottom: 48, left: 80, right: 80 }, maxZoom: 17 }

  const map = new MapView({
    container,
    style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`,
    bounds: boundsOf(null),
    fitBoundsOptions: framing,
    attributionControl: { compact: true },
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
    map.addSource('lines', { type: 'geojson', data: tripLines(itinerary) })
    map.addSource('stops', { type: 'geojson', data: tripStops(itinerary, trip) })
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
        'circle-radius': ['match', ['get', 'kind'], 'pass', 3, 'change', 6, 7],
        'circle-color': ['match', ['get', 'kind'], 'end', ink, paper],
        'circle-stroke-width': ['match', ['get', 'kind'], 'pass', 1.5, 3],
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
      id: 'names', type: 'symbol', source: 'stops', filter: ['!=', ['get', 'kind'], 'pass'],
      layout: { ...label, 'text-font': [dark ? 'Noto Sans Regular' : 'Noto Sans Bold'], 'text-size': 14 }, paint: halo,
    })
    callbacks.onReady()
  })

  return {
    show: (leg) => { map.fitBounds(boundsOf(leg), framing) },
    remove: () => map.remove(),
  }
}
