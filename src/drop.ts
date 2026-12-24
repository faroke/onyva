import { drivingTimes, driveBetween, firstArrival, stopsToward, type NearbyStop } from './api.ts'
import type { Position } from './geo.ts'
import { metersBetween } from './lib.ts'
import type { Itinerary, Place } from './types.ts'

const MINUTE = 60_000
const MAX_FROM_ROAD_METERS = 3000
const SAME_STOP_METERS = 250
const STREET_METERS = 350
/** A rough speed to leave the road, before the real detour is known. */
const DETOUR_METERS_PER_SECOND = 7
const MAX_DETOUR_SECONDS = 10 * 60
const MAX_COMPARED = 20
const MAX_CHECKED = 3
const MAX_SHOWN = 4
/** Time to get out, find the platform, and absorb a little traffic. */
export const BOARDING_MARGIN_MS = 5 * MINUTE
const ENOUGH_MARGIN_MS = 15 * MINUTE
const USEFUL_EXTRA_MARGIN_MS = 4 * MINUTE
const UNKNOWN_ONWARD_MS = 60 * MINUTE
/** How wrong the drive to a stop may be before its real detour is known. */
const GUESS_ERROR_MS = 5 * MINUTE
/** The API rounds these durations to the minute. */
const ROUNDING_MS = MINUTE
const FEWEST_MINUTES_SAVED = 3

export interface DropQuery {
  from: string
  to: string
  driver: string
  toName: string
  driverName: string
  time: number
}

export interface Drop {
  name: string
  position: Position
  /** Extra seconds for the driver. */
  detour: number
  dropTime: number
  arrival: number
  /** Between getting out of the car and having to leave for the platform. */
  margin: number
  itinerary: Itinerary | null
  walk: number
}

export interface DropResult {
  drops: Drop[]
  /** Arrival by public transport from the start, without the car. */
  alone: number | null
}

/** `onward` is the seconds from the stop to the destination, and `estimate` adds the car. */
export interface Candidate { name: string, position: Position, onward: number, estimate: number }

/** The stops close to the road, best guess first, each station once. */
export function stopsNearRoad(stops: NearbyStop[], road: Position[], drive: number): Candidate[] {
  const step = Math.max(1, Math.floor(road.length / 300))
  const points = road.filter((_, index) => index % step === 0)
  let length = 0
  const marks = points.map((position, index) => {
    if (index) length += metersBetween(points[index - 1]!, position)
    return { position, length }
  })
  const near = stops.flatMap(({ name, position, seconds }) => {
    let closest = { meters: Infinity, length: 0 }
    for (const mark of marks) {
      const meters = metersBetween(mark.position, position)
      if (meters < closest.meters) closest = { meters, length: mark.length }
    }
    if (closest.meters > MAX_FROM_ROAD_METERS) return []
    const driven = length ? drive * closest.length / length : 0
    return [{ name, position, onward: seconds, estimate: driven + closest.meters / DETOUR_METERS_PER_SECOND + seconds }]
  }).sort((a, b) => a.estimate - b.estimate)
  const kept: Candidate[] = []
  for (const stop of near) {
    if (!kept.some((k) => k.name === stop.name || metersBetween(k.position, stop.position) < SAME_STOP_METERS)) kept.push(stop)
  }
  return kept
}

/** After the fastest stop, the others must save the driver time, or give a margin worth the extra detour and wait. */
export function usefulDrops(drops: Drop[], alone: number | null) {
  const margin = (drop: Drop) => Math.min(drop.margin, ENOUGH_MARGIN_MS)
  const kept: Drop[] = []
  const sorted = drops
    .filter(({ arrival }) => alone === null || alone - arrival >= FEWEST_MINUTES_SAVED * MINUTE)
    .sort((a, b) => a.arrival - b.arrival || a.detour - b.detour)
  for (const drop of sorted) {
    const isCovered = kept.some((k) => {
      const extraDetour = (drop.detour - k.detour) * 1000
      const cost = extraDetour + drop.arrival - k.arrival
      return extraDetour > -MINUTE && margin(drop) - margin(k) < Math.max(USEFUL_EXTRA_MARGIN_MS, cost)
    })
    if (!isCovered) kept.push(drop)
  }
  return kept.slice(0, MAX_SHOWN)
}

interface Reached extends Candidate { drive: number, detour: number }

function closest(position: Position, others: Position[], limit: number) {
  let best: { other: Position, meters: number } | undefined
  for (const other of others) {
    const meters = metersBetween(position, other)
    if (meters < (best?.meters ?? limit)) best = { other, meters }
  }
  return best?.other
}

/** The slower way in and out, as a station beside a motorway would otherwise seem to be on it. */
export function slowerWay(ways: { drive?: number, rest?: number }[]) {
  const known = ways.flatMap(({ drive, rest }) => (drive === undefined || rest === undefined ? [] : [{ drive, rest }]))
  return known.sort((a, b) => b.drive + b.rest - a.drive - a.rest)[0]
}

/** The real detours, for the stops that are not too far off. */
async function reach(
  stops: Candidate[], busStops: Position[], road: Awaited<ReturnType<typeof driveBetween>>, signal: AbortSignal,
): Promise<Reached[]> {
  if (!stops.length) return []
  const streets = stops.map(({ position }) => closest(position, busStops, STREET_METERS) ?? position)
  const positions = [...stops.map(({ position }) => position), ...streets]
  const limit = road.seconds + MAX_DETOUR_SECONDS
  const [toStops, fromStops] = await Promise.all([
    drivingTimes(road.from, positions, limit, false, signal),
    drivingTimes(road.to, positions, limit, true, signal),
  ])
  return stops.flatMap((stop, index) => {
    const way = slowerWay([index, index + stops.length].map((i) => ({ drive: toStops[i], rest: fromStops[i] })))
    if (!way) return []
    const { drive, rest } = way
    const detour = Math.max(0, drive + rest - road.seconds)
    return detour > MAX_DETOUR_SECONDS ? [] : [{ ...stop, drive, detour }]
  })
}

/**
 * The API slows down after a few searches, so the driver's destination is tried first,
 * and then only the stations known to arrive before it.
 */
export async function findDrops(
  query: DropQuery, signal: AbortSignal, onFirst?: (result: DropResult) => void,
): Promise<DropResult> {
  const { from, to, driver, time } = query
  const dropAt = async (stop: Pick<Reached, 'name' | 'position' | 'drive' | 'detour'>, place: string): Promise<Drop[]> => {
    const dropTime = time + stop.drive * 1000
    const onward = await firstArrival(place, to, Math.ceil((dropTime + BOARDING_MARGIN_MS) / MINUTE) * MINUTE, signal)
    if (!onward) return []
    const { itinerary, arrival, walk } = onward
    const margin = itinerary ? Date.parse(itinerary.startTime) - dropTime : ENOUGH_MARGIN_MS
    const { name, position, detour } = stop
    return [{ name, position, detour, dropTime, arrival, margin, itinerary, walk }]
  }

  const [road, aloneTrip] = await Promise.all([driveBetween(from, driver, signal), firstArrival(from, to, time, signal)])
  const alone = aloneTrip?.arrival ?? null
  const drops = await dropAt({ name: query.driverName, position: road.to, drive: road.seconds, detour: 0 }, driver)
  onFirst?.({ drops: usefulDrops(drops, alone), alone })

  const known = [alone, ...drops.map(({ arrival }) => arrival)].filter((arrival) => arrival !== null)
  const toBeat = (known.length ? Math.min(...known) : time + road.seconds * 1000 + UNKNOWN_ONWARD_MS) - MINUTE
  const { stops, busStops, position: home } = await stopsToward(to, toBeat, signal)
  const spare = ({ onward }: Candidate, drive: number) => toBeat - time - (onward + drive) * 1000 - BOARDING_MARGIN_MS

  const homeStop = stopsNearRoad([{ name: query.toName, position: home, seconds: 0 }], road.path, road.seconds)
  const candidates = stopsNearRoad(stops, road.path, road.seconds)
    .filter((stop) => metersBetween(stop.position, road.to) > SAME_STOP_METERS)
    .filter((stop) => spare(stop, stop.estimate - stop.onward) >= -GUESS_ERROR_MS)
    .slice(0, MAX_COMPARED)
  const reached = await reach([...homeStop, ...candidates], busStops, road, signal)

  const atHome = homeStop.length > 0 && reached.find(({ position }) => position === homeStop[0]!.position)
  if (atHome) {
    const { name, position, detour } = atHome
    const arrival = time + atHome.drive * 1000
    drops.push({ name, position, detour, dropTime: arrival, arrival, margin: ENOUGH_MARGIN_MS, itinerary: null, walk: 0 })
    return { drops: usefulDrops(drops, alone), alone }
  }
  const promising = reached
    .filter((stop) => spare(stop, stop.drive) >= -ROUNDING_MS)
    .sort((a, b) => spare(b, b.drive) - b.detour * 1000 - spare(a, a.drive) + a.detour * 1000)
    .slice(0, MAX_CHECKED)
  const found = await Promise.all(promising.map((stop) => dropAt(stop, stop.position.toReversed().join(','))))
  return { drops: usefulDrops([...drops, ...found.flat()], alone), alone }
}

export const dropPlace = ({ name, position }: Drop): Place => ({ name, place: position.toReversed().join(',') })
