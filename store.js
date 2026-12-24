const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(`onyva:${key}`)) ?? fallback
  } catch {
    return fallback
  }
}
const write = (key, value) => {
  try {
    localStorage.setItem(`onyva:${key}`, JSON.stringify(value))
  } catch (error) {
    console.warn('Enregistrement impossible sur cet appareil', error)
  }
}

const MAX_RECENT = 6
const MAX_OFFLINE = 8

export const tripKey = ({ from, to }) => `${from.place}>${to.place}`

export const favorites = () => read('favorites', [])
export const recents = () => read('recents', [])
export const isFavorite = (trip) => favorites().some((t) => tripKey(t) === tripKey(trip))

export function toggleFavorite(trip) {
  const others = favorites().filter((t) => tripKey(t) !== tripKey(trip))
  write('favorites', isFavorite(trip) ? others : [...others, trip])
}

export function remember(trip) {
  write('recents', [trip, ...recents().filter((t) => tripKey(t) !== tripKey(trip))].slice(0, MAX_RECENT))
}

export function saveOffline(trip, data) {
  const kept = read('offline', []).filter((entry) => entry.key !== tripKey(trip))
  write('offline', [{ key: tripKey(trip), ...data }, ...kept].slice(0, MAX_OFFLINE))
}
export const loadOffline = (trip) => read('offline', []).find((entry) => entry.key === tripKey(trip))
