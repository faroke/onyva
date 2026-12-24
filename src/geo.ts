import type { Feature, FeatureCollection, LineString, MultiLineString, Point } from 'geojson'
import { isSameStation, isWalk, metersBetween, time } from './lib.ts'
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

/** Makes one station out of the platforms or kerbs that share a name, usually one per direction. */
export function mergeStops(stops: Station[]) {
  const stations: Station[] = []
  const stationOf = new Map<Station, number>()
  for (const stop of new Set(stops)) {
    const known = stations.findIndex((station) =>
      station.name === stop.name && isSameStation(station.position, stop.position))
    stationOf.set(stop, known === -1 ? stations.push(stop) - 1 : known)
  }
  return { stations, stationOf }
}

export const HUB_METERS = 300
const HUB_MARGIN_METERS = 50
const REGULAR_SHARE = 0.25

export interface ServedStation { position: Position, trips: number }

/** The fewest stations that see every line regularly, to ask for the state of the whole network. */
export function pickHubs(lines: ServedStation[][]): Position[] {
  const regular = lines.map((stations) => {
    const most = Math.max(...stations.map(({ trips }) => trips))
    return stations.filter(({ trips }) => trips >= most * REGULAR_SHARE).map(({ position }) => position)
  })
  const candidates = regular.flat().map((position) => ({
    position,
    seen: regular.flatMap((stations, line) =>
      (stations.some((station) => metersBetween(station, position) < HUB_METERS - HUB_MARGIN_METERS) ? [line] : [])),
  }))
  const left = new Set(regular.keys())
  const hubs: Position[] = []
  while (left.size) {
    const count = ({ seen }: { seen: number[] }) => seen.filter((line) => left.has(line)).length
    const best = candidates.reduce((a, b) => (count(b) > count(a) ? b : a))
    hubs.push(best.position)
    best.seen.forEach((line) => left.delete(line))
  }
  return hubs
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
