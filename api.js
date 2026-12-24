import { slim } from './lib.js'

const API = 'https://api.transitous.org/api'
const PARIS = '48.8566,2.3522'
export const WINDOW_SECONDS = 2 * 3600

async function get(path, params, signal) {
  const response = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
    signal, referrerPolicy: 'no-referrer-when-downgrade',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

export async function searchPlaces(text, near, signal) {
  const matches = await get('/v1/geocode', {
    text, language: 'fr', place: near ?? PARIS, placeBias: 3,
  }, signal)
  const seen = new Set()
  return matches.map((match) => {
    const areas = match.areas ?? []
    const city = (areas.find((area) => area.default) ?? areas.find((area) => area.matched))?.name ?? ''
    const address = match.type === 'ADDRESS' && match.houseNumber && !match.name.includes(match.houseNumber)
    return {
      name: address ? `${match.houseNumber} ${match.name}` : match.name,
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

export async function searchTrips({ from, to, time, directOnly, cursor }, signal) {
  const result = await get('/v6/plan', {
    fromPlace: from,
    toPlace: to,
    time,
    searchWindow: WINDOW_SECONDS,
    numItineraries: 5,
    detailedLegs: false,
    language: 'fr',
    ...(directOnly && { maxTransfers: 0 }),
    ...(cursor && { pageCursor: cursor }),
  }, signal)
  return {
    itineraries: result.itineraries.map(slim).filter((i) => i.legs.some((leg) => leg.mode !== 'WALK')),
    walk: result.direct?.[0]?.duration ?? null,
    earlier: result.previousPageCursor || null,
    later: result.nextPageCursor || null,
  }
}
