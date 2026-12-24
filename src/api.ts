import { HUB_METERS, type Position } from './geo.ts'
import { isRide, keyOf, slim } from './lib.ts'
import type { ApiItinerary, ApiMatch, ApiPlan, ApiStopTime, FoundPlace, Itinerary } from './types.ts'

const API = 'https://api.transitous.org/api'
const PARIS = '48.8566,2.3522'
const WINDOW_SECONDS = 2 * 3600
const SHAPES_WINDOW_SECONDS = 15 * 60
const SHAPES_TIMEOUT_MS = 4000
const MAX_ALTERNATIVES = 10
const DEPARTURES_WINDOW_SECONDS = 30 * 60
const FEWEST_DEPARTURES = 40
const DEPARTURES_TIMEOUT_MS = 10_000

export interface TripQuery {
  from: string
  to: string
  time: string
  directOnly: boolean
}

export interface TripPage {
  itineraries: Itinerary[]
  walk: number | null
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
    numLegAlternatives: String(MAX_ALTERNATIVES),
    // Shapes would make the answer four times heavier: the map asks for them when it opens.
    detailedLegs: 'false',
    ...(cursor && { pageCursor: cursor }),
  }, signal)
  return {
    itineraries: plan.itineraries.map(slim).filter((itinerary) => itinerary.legs.some(isRide)),
    walk: plan.direct?.[0]?.duration ?? null,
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
  const params = { searchWindow: String(SHAPES_WINDOW_SECONDS) }
  const plan = await planTrips({ ...query, time: startTime }, params, AbortSignal.timeout(SHAPES_TIMEOUT_MS))
  return plan.itineraries.map(slim)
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
