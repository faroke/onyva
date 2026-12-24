import type { Position } from './geo.ts'
import type { ApiAlert, ApiItinerary, ApiLeg, ApiStop, Departure, Itinerary, Leg, Line, Ride, Stop, Walk } from './types.ts'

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

export const appliesDuring = ({ impactPeriod: periods }: ApiAlert, start: number, end: number) =>
  !periods?.length || periods.some((p) =>
    (!p.start || Date.parse(p.start) <= end) && (!p.end || Date.parse(p.end) >= start))

function alertTitles(leg: ApiLeg) {
  const start = Date.parse(leg.startTime)
  const end = Date.parse(leg.endTime)
  const titles = (leg.alerts ?? [])
    .filter((alert) => appliesDuring(alert, start, end))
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

const SAME_STATION_METERS = 300
const METERS_PER_DEGREE = 111_320
const PARIS_LATITUDE = 48.85

/** Accurate enough across Île-de-France. */
export function metersBetween([lon1, lat1]: Position, [lon2, lat2]: Position) {
  const x = (lon2 - lon1) * Math.cos(PARIS_LATITUDE * Math.PI / 180)
  return Math.hypot(x, lat2 - lat1) * METERS_PER_DEGREE
}

export const isSameStation = (a: Position, b: Position) => metersBetween(a, b) < SAME_STATION_METERS

const EXTRA_WALK_SECONDS = 3 * 60

const walkIn = (legs: (ApiLeg | undefined)[]) =>
  legs.reduce((sum, leg) => sum + (leg?.mode === 'WALK' ? leg.duration : 0), 0)

/** The planner only returns the last vehicle that catches a connection. These are the ones before it. */
function otherDepartures({ legs }: ApiItinerary): Departure[] {
  const index = legs.findIndex((leg) => leg.mode !== 'WALK')
  const boarding = legs[index]?.from
  const isDirect = legs.filter((leg) => leg.mode !== 'WALK').length === 1
  const maxWalk = walkIn([legs[index - 1], legs[index + 1]]) + EXTRA_WALK_SECONDS
  return (legs[index]?.alternatives ?? []).flatMap((option) => {
    const [ride, ...more] = option.map(slimLeg).filter(isRide)
    if (!ride || !boarding || more.length || ride.cancelled || walkIn(option) > maxWalk) return []
    const { lat, lon } = option.find((leg) => leg.mode !== 'WALK')!.from
    if (!isSameStation([lon, lat], [boarding.lon, boarding.lat])) return []
    return [{
      tripId: ride.tripId,
      line: lineOf(ride),
      startTime: ride.startTime,
      ...(isDirect && { arrival: option.at(-1)!.endTime }),
    }]
  })
}

export const slim = (itinerary: ApiItinerary): Itinerary => ({
  id: itinerary.id,
  startTime: itinerary.startTime,
  endTime: itinerary.endTime,
  duration: itinerary.duration,
  legs: itinerary.legs.map(slimLeg),
  others: otherDepartures(itinerary),
})

export const keyOf = (itinerary: Itinerary) =>
  rides(itinerary).map((leg) => `${leg.tripId}@${leg.from.name}>${leg.to.name}`).join('|')

export function merge(...lists: Itinerary[][]) {
  const byKey = new Map(lists.flat().map((itinerary) => [keyOf(itinerary), itinerary]))
  return [...byKey.values()].sort((a, b) =>
    Date.parse(a.startTime) - Date.parse(b.startTime) || Date.parse(a.endTime) - Date.parse(b.endTime))
}

/** Lists each other departure once, with the first journey that leaves after it. */
export function assignOthers(itineraries: Itinerary[]) {
  const seen = new Set(itineraries.map((itinerary) => rides(itinerary)[0]!.tripId))
  return new Map(itineraries.map((itinerary) => {
    const latest = Date.parse(rides(itinerary)[0]!.startTime)
    const others = (itinerary.others ?? [])
      .filter(({ tripId, startTime }) => Date.parse(startTime) <= latest && !seen.has(tripId))
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
    others.forEach(({ tripId }) => seen.add(tripId))
    return [itinerary, others]
  }))
}

/** Replaces what the new search covers. Later pages stay, and past journeys when `keepPast` says so. */
export function refreshed(old: Itinerary[], fresh: Itinerary[], now: number, keepPast: (i: Itinerary) => boolean) {
  const start = (i: Itinerary) => Date.parse(i.startTime)
  const covered = Math.max(now, ...fresh.map(start))
  return merge(old.filter((i) => start(i) > covered || (start(i) < now && keepPast(i))), fresh)
}

export const MINUTES_WORTH_A_TRANSFER = 5

// An extra transfer must save at least 5 minutes, of travel or of walking, otherwise the simpler journey is enough.
export function simplify(itineraries: Itinerary[]) {
  const start = (i: Itinerary) => Date.parse(i.startTime)
  const end = (i: Itinerary) => Date.parse(i.endTime)
  return itineraries.filter((candidate) => !itineraries.some((other) => {
    const extra = rides(candidate).length - rides(other).length
    if (extra <= 0 || rides(other).some((leg) => leg.cancelled)) return false
    const saved = Math.max(0, start(candidate) - start(other)) + Math.max(0, end(other) - end(candidate))
    const walkSaved = (walkSeconds(other) - walkSeconds(candidate)) * 1000
    return Math.max(saved, walkSaved) < extra * MINUTES_WORTH_A_TRANSFER * 60000
  }))
}
