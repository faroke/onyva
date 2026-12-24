import type { Feature, FeatureCollection, LineString, MultiLineString, Point } from 'geojson'
import { isWalk, time } from './lib.ts'
import type { Section } from './sections.ts'
import type { Itinerary, Leg, Line, Stop, Trip } from './types.ts'

export type Position = [lon: number, lat: number]

const SHAPE_PRECISION = 1e6

export function decodeShape(shape: string): Position[] {
  const positions: Position[] = []
  let index = 0
  let lat = 0
  let lon = 0
  const next = () => {
    let result = 0
    let shift = 0
    let byte: number
    do {
      byte = shape.charCodeAt(index++) - 63
      result |= (byte & 31) << shift
      shift += 5
    } while (byte >= 32)
    return result & 1 ? ~(result >> 1) : result >> 1
  }
  while (index < shape.length) {
    lat += next()
    lon += next()
    positions.push([lon / SHAPE_PRECISION, lat / SHAPE_PRECISION])
  }
  return positions
}

const positionOf = (stop: Stop): Position[] =>
  (stop.lat === undefined || stop.lon === undefined ? [] : [[stop.lon, stop.lat]])

export function legPath(leg: Leg): Position[] {
  const shape = leg.shape ? decodeShape(leg.shape) : []
  if (shape.length > 1) return shape
  return [leg.from, ...(isWalk(leg) ? [] : leg.stops), leg.to].flatMap(positionOf)
}

export const isMappable = (itinerary: Itinerary) => itinerary.legs.every((leg) => legPath(leg).length > 1)

export interface LineProperties { walk: boolean, color: string | null }
export interface StopProperties { kind: 'pass' | 'change' | 'end' | 'station' | 'terminus', label: string, color: string | null }

/** What the map draws, for a journey as for a whole line. */
export interface Scene {
  lines: FeatureCollection<LineString | MultiLineString, LineProperties>
  stops: FeatureCollection<Point, StopProperties>
  positions: Position[]
}

function tripLines(itinerary: Itinerary): Scene['lines'] {
  return {
    type: 'FeatureCollection',
    features: itinerary.legs.map((leg) => ({
      type: 'Feature',
      properties: { walk: isWalk(leg), color: isWalk(leg) ? null : leg.color },
      geometry: { type: 'LineString', coordinates: legPath(leg) },
    })),
  }
}

export function tripStops(itinerary: Itinerary, trip: Trip): Scene['stops'] {
  const features: Feature<Point, StopProperties>[] = []
  const add = (stop: Stop, kind: StopProperties['kind'], label: string, color: string | null) => {
    for (const coordinates of positionOf(stop)) {
      features.push({ type: 'Feature', properties: { kind, label, color }, geometry: { type: 'Point', coordinates } })
    }
  }
  itinerary.legs.forEach((leg, index) => {
    if (isWalk(leg)) {
      if (index === 0) add(leg.from, 'end', trip.from.name, null)
      if (index === itinerary.legs.length - 1) add(leg.to, 'end', trip.to.name, null)
      return
    }
    leg.stops.forEach((stop) => add(stop, 'pass', stop.name, leg.color))
    add(leg.from, 'change', `${leg.from.name}\n${time(leg.startTime)}`, leg.color)
    add(leg.to, 'change', `${leg.to.name}\n${time(leg.endTime)}`, leg.color)
  })
  return { type: 'FeatureCollection', features }
}

export const tripScene = (itinerary: Itinerary, trip: Trip): Scene => ({
  lines: tripLines(itinerary),
  stops: tripStops(itinerary, trip),
  positions: itinerary.legs.flatMap(legPath),
})

export interface Station { name: string, position: Position }

/** What scripts/build-lines.ts writes for each line. Sections refer to stations by index. */
export interface LineFile {
  stations: Station[]
  sections: Section<number>[]
}

const SAME_STATION_METERS = 300
const METERS_PER_DEGREE = 111_320
const PARIS_LATITUDE = 48.85

/** Accurate enough across Île-de-France. */
function metersBetween([lon1, lat1]: Position, [lon2, lat2]: Position) {
  const x = (lon2 - lon1) * Math.cos(PARIS_LATITUDE * Math.PI / 180)
  return Math.hypot(x, lat2 - lat1) * METERS_PER_DEGREE
}

/** Makes one station out of the platforms or kerbs that share a name, usually one per direction. */
export function mergeStops(stops: Station[]) {
  const stations: Station[] = []
  const stationOf = new Map<Station, number>()
  for (const stop of new Set(stops)) {
    const known = stations.findIndex((station) =>
      station.name === stop.name && metersBetween(station.position, stop.position) < SAME_STATION_METERS)
    stationOf.set(stop, known === -1 ? stations.push(stop) - 1 : known)
  }
  return { stations, stationOf }
}

export function lineScene({ color }: Line, paths: Position[][], { stations, sections }: LineFile): Scene {
  const ends = new Set(sections.flatMap(({ stops, junctions }) =>
    [stops[0], stops.at(-1)].filter((stop) => stop !== undefined && !junctions.includes(stop))))
  return {
    lines: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { walk: false, color },
        geometry: { type: 'MultiLineString', coordinates: paths },
      }],
    },
    stops: {
      type: 'FeatureCollection',
      features: stations.map(({ name, position }, index) => ({
        type: 'Feature',
        properties: { kind: ends.has(index) ? 'terminus' : 'station', label: name, color },
        geometry: { type: 'Point', coordinates: position },
      })),
    },
    positions: [...paths.flat(), ...stations.map((station) => station.position)],
  }
}
