import type { ApiItinerary, ApiLeg, ApiStop, Itinerary, Leg, Line, Ride, Stop, Walk } from './types.ts'

export const TZ = 'Europe/Paris'

const partsFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const timeFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })

type DateLike = string | number | Date

function parts(date: DateLike) {
  const found = Object.fromEntries(partsFormat.formatToParts(new Date(date)).map((p) => [p.type, p.value]))
  return found as Record<'year' | 'month' | 'day' | 'hour' | 'minute', string>
}

export const time = (date: DateLike) => timeFormat.format(new Date(date))
export const hour = (date: DateLike) => parts(date).hour

export function dayKey(date: DateLike) {
  const p = parts(date)
  return `${p.year}-${p.month}-${p.day}`
}

export function addDays(day: string, count: number) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export function parisToDate(day: string, hhmm: string) {
  const wanted = Date.parse(`${day}T${hhmm}:00Z`)
  const offsetAt = (ms: number) => {
    const p = parts(ms)
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - ms
  }
  const guess = wanted - offsetAt(wanted)
  return new Date(wanted - offsetAt(guess))
}

export function dayLabel(day: string, today: string, long = false) {
  if (day === today) return "Aujourd'hui"
  if (day === addDays(today, 1)) return 'Demain'
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', weekday: long ? 'long' : 'short', day: 'numeric', ...(long && { month: 'long' }),
  }).format(new Date(`${day}T12:00:00Z`))
}

export function duration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
}

export const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`

export const isWalk = (leg: Leg): leg is Walk => leg.mode === 'WALK'
export const isRide = (leg: Leg): leg is Ride => !isWalk(leg)
export const rides = (itinerary: Itinerary) => itinerary.legs.filter(isRide)
export const walkSeconds = (itinerary: Itinerary) =>
  itinerary.legs.filter(isWalk).reduce((sum, leg) => sum + leg.duration, 0)

export const minutesLate = (actual: string, scheduled?: string) =>
  scheduled ? Math.round((Date.parse(actual) - Date.parse(scheduled)) / 60000) : 0

const MODES: Record<string, string> = {
  REGIONAL_RAIL: 'Train', SUBURBAN: 'Train', HIGHSPEED_RAIL: 'TGV', LONG_DISTANCE: 'Train',
  NIGHT_RAIL: 'Train de nuit', SUBWAY: 'Métro', TRAM: 'Tram', BUS: 'Bus', COACH: 'Car',
  FERRY: 'Bateau', FUNICULAR: 'Funiculaire', AERIAL_LIFT: 'Téléphérique',
}
export const modeName = (mode: string) => MODES[mode] ?? 'Transport'

export const lineOf = (ride: Ride): Line => ({
  id: ride.lineId ?? '',
  kind: ride.agency === 'RER' ? 'RER' : modeName(ride.mode),
  name: ride.line,
  color: ride.color,
  textColor: ride.textColor,
})

const hex = (color?: string) => (color && /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : null)

function alertTitles(leg: ApiLeg) {
  const start = Date.parse(leg.startTime)
  const end = Date.parse(leg.endTime)
  const titles = (leg.alerts ?? [])
    .filter(({ impactPeriod: periods }) => !periods?.length || periods.some((p) =>
      (!p.start || Date.parse(p.start) <= end) && (!p.end || Date.parse(p.end) >= start)))
    .map((alert) => alert.headerText?.trim())
  return [...new Set(titles.filter((title) => title !== undefined && title !== ''))] as string[]
}

const slimStop = (stop: ApiStop): Stop => ({
  name: stop.name,
  track: stop.track,
  time: (stop.departure ?? stop.arrival)!,
  lat: stop.lat,
  lon: stop.lon,
})

function slimLeg(leg: ApiLeg): Leg {
  const base = {
    duration: leg.duration,
    startTime: leg.startTime,
    endTime: leg.endTime,
    scheduledStartTime: leg.scheduledStartTime,
    scheduledEndTime: leg.scheduledEndTime,
    from: slimStop(leg.from),
    to: slimStop(leg.to),
    shape: leg.legGeometry?.points,
  }
  if (leg.mode === 'WALK') return { mode: 'WALK', ...base }
  return {
    mode: leg.mode,
    ...base,
    tripId: leg.tripId ?? '',
    lineId: /IDFM:(C\d+)$/.exec(leg.routeId ?? '')?.[1],
    realTime: Boolean(leg.realTime),
    cancelled: Boolean(leg.cancelled || leg.from.cancelled || leg.to.cancelled),
    agency: leg.agencyName,
    line: leg.routeShortName || leg.displayName || leg.routeLongName || '',
    color: hex(leg.routeColor),
    textColor: hex(leg.routeTextColor),
    headsign: leg.headsign,
    terminus: leg.tripTo?.name,
    stops: (leg.intermediateStops ?? []).map(slimStop),
    alerts: alertTitles(leg),
  }
}

export const slim = (itinerary: ApiItinerary): Itinerary => ({
  startTime: itinerary.startTime,
  endTime: itinerary.endTime,
  duration: itinerary.duration,
  legs: itinerary.legs.map(slimLeg),
})

export const keyOf = (itinerary: Itinerary) =>
  rides(itinerary).map((leg) => `${leg.tripId}@${leg.from.name}>${leg.to.name}`).join('|')

export function merge(...lists: Itinerary[][]) {
  const byKey = new Map(lists.flat().map((itinerary) => [keyOf(itinerary), itinerary]))
  return [...byKey.values()].sort((a, b) =>
    Date.parse(a.startTime) - Date.parse(b.startTime) || Date.parse(a.endTime) - Date.parse(b.endTime))
}

export const MINUTES_WORTH_A_TRANSFER = 5

// An extra transfer must save at least 5 minutes, otherwise the simpler journey is enough.
export function simplify(itineraries: Itinerary[]) {
  const start = (i: Itinerary) => Date.parse(i.startTime)
  const end = (i: Itinerary) => Date.parse(i.endTime)
  return itineraries.filter((candidate) => !itineraries.some((other) => {
    const extra = rides(candidate).length - rides(other).length
    if (extra <= 0 || rides(other).some((leg) => leg.cancelled)) return false
    const saved = Math.max(0, start(candidate) - start(other)) + Math.max(0, end(other) - end(candidate))
    return saved < extra * MINUTES_WORTH_A_TRANSFER * 60000
  }))
}
