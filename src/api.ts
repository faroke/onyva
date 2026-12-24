import { isRide, slim } from './lib.ts'
import type { ApiMatch, ApiPlan, FoundPlace, Itinerary } from './types.ts'

const API = 'https://api.transitous.org/api'
const PARIS = '48.8566,2.3522'
const WINDOW_SECONDS = 2 * 3600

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

export async function searchTrips(query: TripQuery, signal: AbortSignal, cursor?: string): Promise<TripPage> {
  const plan = await get<ApiPlan>('/v6/plan', {
    fromPlace: query.from,
    toPlace: query.to,
    time: query.time,
    searchWindow: String(WINDOW_SECONDS),
    numItineraries: '5',
    language: 'fr',
    ...(query.directOnly && { maxTransfers: '0' }),
    ...(cursor && { pageCursor: cursor }),
  }, signal)
  return {
    itineraries: plan.itineraries.map(slim).filter((itinerary) => itinerary.legs.some(isRide)),
    walk: plan.direct?.[0]?.duration ?? null,
    earlier: plan.previousPageCursor || null,
    later: plan.nextPageCursor || null,
  }
}
