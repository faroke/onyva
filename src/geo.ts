import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import { isWalk, time } from './lib.ts'
import type { Itinerary, Leg, Stop, Trip } from './types.ts'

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
export interface StopProperties { kind: 'pass' | 'change' | 'end', label: string, color: string | null }

export function tripLines(itinerary: Itinerary): FeatureCollection<LineString, LineProperties> {
  return {
    type: 'FeatureCollection',
    features: itinerary.legs.map((leg) => ({
      type: 'Feature',
      properties: { walk: isWalk(leg), color: isWalk(leg) ? null : leg.color },
      geometry: { type: 'LineString', coordinates: legPath(leg) },
    })),
  }
}

export function tripStops(itinerary: Itinerary, trip: Trip): FeatureCollection<Point, StopProperties> {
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
