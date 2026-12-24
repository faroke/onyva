import type { Itinerary, Line, Traffic, Trip } from './types.ts'

interface Saved {
  itineraries: Itinerary[]
  fetchedAt: number
}

interface SavedLines {
  lines: Line[]
  fetchedAt: number
}

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(`onyva:${key}`) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(`onyva:${key}`, JSON.stringify(value))
  } catch (error) {
    console.warn('Enregistrement impossible sur cet appareil', error)
  }
}

const MAX_RECENT = 6
const MAX_OFFLINE = 8

const tripKey = ({ from, to }: Trip) => `${from.place}>${to.place}`

export const favorites = () => read<Trip[]>('favorites', [])
export const recents = () => read<Trip[]>('recents', [])
export const isFavorite = (trip: Trip) => favorites().some((t) => tripKey(t) === tripKey(trip))

export function toggleFavorite(trip: Trip) {
  const others = favorites().filter((t) => tripKey(t) !== tripKey(trip))
  write('favorites', isFavorite(trip) ? others : [...others, trip])
}

export function remember(trip: Trip) {
  write('recents', [trip, ...recents().filter((t) => tripKey(t) !== tripKey(trip))].slice(0, MAX_RECENT))
}

export const loadLines = () => read<SavedLines | null>('lines', null)
export const saveLines = (lines: SavedLines) => write('lines', lines)

export const loadTraffic = () => read<Traffic | null>('traffic', null)
export const saveTraffic = (traffic: Traffic) => write('traffic', traffic)

const offline = () => read<(Saved & { key: string })[]>('offline', [])

export function saveOffline(trip: Trip, data: Saved) {
  const others = offline().filter((entry) => entry.key !== tripKey(trip))
  write('offline', [{ key: tripKey(trip), ...data }, ...others].slice(0, MAX_OFFLINE))
}

export const loadOffline = (trip: Trip): Saved | undefined => offline().find((entry) => entry.key === tripKey(trip))

/** From the trip searched last to the oldest. */
export const savedJourneys = () => offline().flatMap(({ itineraries }) => itineraries)
