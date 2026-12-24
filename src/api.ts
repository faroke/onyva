import { decodeShape, HUB_METERS, type Position } from './geo.ts'
import { isRide, keyOf, rides, slim } from './lib.ts'
import type {
  ApiItinerary, ApiMatch, ApiPlan, ApiReachable, ApiStop, ApiStopTime, FoundPlace, Itinerary,
} from './types.ts'

const API = 'https://api.transitous.org/api'
const PARIS = '48.8566,2.3522'
const WINDOW_SECONDS = 2 * 3600
const SHAPES_WINDOW_SECONDS = 15 * 60
const SHAPES_TIMEOUT_MS = 4000
const MAX_ALTERNATIVES = 10
const MAX_WALK_SECONDS = 3600
const DEPARTURES_WINDOW_SECONDS = 30 * 60
const FEWEST_DEPARTURES = 40
const DEPARTURES_TIMEOUT_MS = 10_000
const MAX_DRIVE_SECONDS = 2 * 3600
const MAX_ONWARD_MINUTES = 90
const ROAD_METERS = 250
const STATION_MODES = ['REGIONAL_RAIL', 'REGIONAL_FAST_RAIL', 'SUBURBAN', 'SUBWAY', 'TRAM']

export interface TripQuery {
  from: string
  to: string
  time: string
  directOnly: boolean
}

export interface TripPage {
  itineraries: Itinerary[]
  /** The whole way on foot, when it is short enough. */
  walk: Itinerary | null
  earlier: string | null
  later: string | null
}

async function get<T>(path: string, params: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
    signal, referrerPolicy: 'no-referrer-when-downgrade',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json() as Promise<T>
}

export async function searchPlaces(text: string, near: string | null, signal: AbortSignal): Promise<FoundPlace[]> {
  const matches = await get<ApiMatch[]>('/v1/geocode', {
    text, language: 'fr', place: near ?? PARIS, placeBias: '3',
  }, signal)
  const seen = new Set<string>()
  return matches.map((match): FoundPlace => {
    const areas = match.areas ?? []
    const city = (areas.find((area) => area.default) ?? areas.find((area) => area.matched))?.name ?? ''
    const number = match.type === 'ADDRESS' && match.houseNumber && !match.name.includes(match.houseNumber)
    return {
      name: number ? `${match.houseNumber} ${match.name}` : match.name,
      city,
      kind: match.type,
      modes: match.modes ?? [],
      place: match.type === 'STOP' ? match.id : `${match.lat},${match.lon}`,
    }
  }).filter((place) => {
    const key = `${place.kind}|${place.name.toLowerCase()}|${place.city}`
    return !seen.has(key) && seen.add(key)
  })
}

const planTrips = (query: TripQuery, params: Record<string, string>, signal: AbortSignal) =>
  get<ApiPlan>('/v6/plan', {
    fromPlace: query.from,
    toPlace: query.to,
    time: query.time,
    numItineraries: '5',
    language: 'fr',
    ...(query.directOnly && { maxTransfers: '0' }),
    ...params,
  }, signal)

export async function searchTrips(query: TripQuery, signal: AbortSignal, cursor?: string): Promise<TripPage> {
  const plan = await planTrips(query, {
    searchWindow: String(WINDOW_SECONDS),
    maxDirectTime: String(MAX_WALK_SECONDS),
    numLegAlternatives: String(MAX_ALTERNATIVES),
    // Shapes would make the answer four times heavier: the map asks for them when it opens.
    detailedLegs: 'false',
    ...(cursor && { pageCursor: cursor }),
  }, signal)
  const walk = plan.direct?.[0]
  return {
    itineraries: plan.itineraries.map(slim).filter((itinerary) => itinerary.legs.some(isRide)),
    walk: walk ? slim(walk) : null,
    earlier: plan.previousPageCursor || null,
    later: plan.nextPageCursor || null,
  }
}

/** Light, but the API marks it as experimental: it may change or vanish without notice. */
async function reloadWithShapes({ id }: Itinerary) {
  if (!id) return []
  const params = { itineraryId: id, language: 'fr' }
  return [slim(await get<ApiItinerary>('/v6/refresh-itinerary', params, AbortSignal.timeout(SHAPES_TIMEOUT_MS)))]
}

async function searchWithShapes({ startTime }: Itinerary, query: TripQuery) {
  const params = { searchWindow: String(SHAPES_WINDOW_SECONDS), maxDirectTime: String(MAX_WALK_SECONDS) }
  const plan = await planTrips({ ...query, time: startTime }, params, AbortSignal.timeout(SHAPES_TIMEOUT_MS))
  return [...plan.itineraries, ...(plan.direct ?? [])].map(slim)
}

/** The same journey with the shapes the map draws, or as it was when they cannot be found. */
export async function withShapes(itinerary: Itinerary, query: TripQuery): Promise<Itinerary> {
  for (const load of [reloadWithShapes, searchWithShapes]) {
    try {
      const found = (await load(itinerary, query)).find((other) => keyOf(other) === keyOf(itinerary))
      if (found) return found
    } catch (error) {
      console.warn('Tracés indisponibles', error)
    }
  }
  return itinerary
}

/** The next half hour around a point, or more when few vehicles run. */
export async function departuresNear([lon, lat]: Position, modes?: string): Promise<ApiStopTime[]> {
  const { stopTimes } = await get<{ stopTimes: ApiStopTime[] }>('/v6/stoptimes', {
    center: `${lat},${lon}`,
    radius: String(HUB_METERS),
    n: String(FEWEST_DEPARTURES),
    window: String(DEPARTURES_WINDOW_SECONDS),
    language: 'fr',
    ...(modes && { mode: modes }),
  }, AbortSignal.timeout(DEPARTURES_TIMEOUT_MS))
  return stopTimes
}

const positionOf = ({ lat, lon }: ApiStop): Position => [lon, lat]

export interface Onward {
  arrival: number
  /** Null when walking is faster. */
  itinerary: Itinerary | null
  walk: number
}

/** The journey that arrives first, leaving as late as possible. */
export async function firstArrival(from: string, to: string, start: number, signal: AbortSignal): Promise<Onward | null> {
  const query = { from, to, time: new Date(start).toISOString(), directOnly: false }
  const plan = await planTrips(query, { numItineraries: '3', detailedLegs: 'false' }, signal)
  const [best] = plan.itineraries.map(slim)
    .filter((itinerary) => rides(itinerary).length > 0 && !rides(itinerary).some(({ cancelled }) => cancelled))
    .sort((a, b) => Date.parse(a.endTime) - Date.parse(b.endTime) || Date.parse(b.startTime) - Date.parse(a.startTime))
  const arrival = best ? Date.parse(best.endTime) : Infinity
  const walk = plan.direct?.[0]?.duration
  if (walk !== undefined && start + walk * 1000 <= arrival) return { arrival: start + walk * 1000, itinerary: null, walk }
  return best ? { arrival, itinerary: best, walk: 0 } : null
}

/** The road by car, without traffic jams. */
export async function driveBetween(from: string, to: string, signal: AbortSignal) {
  const plan = await get<ApiPlan>('/v6/plan', {
    fromPlace: from, toPlace: to, directModes: 'CAR', transitModes: '', maxDirectTime: String(MAX_DRIVE_SECONDS),
  }, signal)
  const drive = plan.direct?.[0]
  if (!drive) throw new Error('Aucune route')
  return {
    seconds: drive.duration,
    path: drive.legs.flatMap((leg) => (leg.legGeometry ? decodeShape(leg.legGeometry.points) : [])),
    from: positionOf(plan.from),
    to: positionOf(plan.to),
  }
}

export interface NearbyStop { name: string, position: Position, seconds: number }

/** Every station from which the place can be reached by the given time, and the bus stops, which show where cars can stop. */
export async function stopsToward(place: string, arriveBy: number, signal: AbortSignal) {
  const { one, all } = await get<ApiReachable>('/v6/one-to-all', {
    one: place, time: new Date(arriveBy).toISOString(), arriveBy: 'true', maxTravelTime: String(MAX_ONWARD_MINUTES),
  }, signal)
  const stops = all
    .filter(({ place: { modes } }) => modes?.some((mode) => STATION_MODES.includes(mode)))
    .map(({ place: stop, duration }): NearbyStop => ({ name: stop.name, position: positionOf(stop), seconds: duration * 60 }))
  const busStops = all.filter(({ place: { modes } }) => modes?.every((mode) => mode === 'BUS')).map(({ place: stop }) => positionOf(stop))
  return { position: positionOf(one), stops, busStops }
}

/** Seconds by car between one place and each of the others. A high limit makes the API much slower. */
export async function drivingTimes(
  one: Position, many: Position[], limit: number, toOne: boolean, signal: AbortSignal,
) {
  const write = ([lon, lat]: Position) => `${lat};${lon}`
  const found = await get<{ duration?: number }[]>('/v1/one-to-many', {
    one: write(one), many: many.map(write).join(','), mode: 'CAR', arriveBy: String(toOne),
    max: String(Math.ceil(limit)), maxMatchingDistance: String(ROAD_METERS),
  }, signal)
  return found.map(({ duration }) => duration)
}
