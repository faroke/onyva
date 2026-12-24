export const TZ = 'Europe/Paris'

const partsFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const timeFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })

function parts(date) {
  return Object.fromEntries(partsFormat.formatToParts(date).map((p) => [p.type, p.value]))
}

export const time = (iso) => timeFormat.format(new Date(iso))
export const hour = (iso) => parts(new Date(iso)).hour

export function dayKey(date) {
  const p = parts(new Date(date))
  return `${p.year}-${p.month}-${p.day}`
}

export function addDays(day, count) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export function parisToDate(day, hhmm) {
  const wanted = Date.parse(`${day}T${hhmm}:00Z`)
  const offsetAt = (ms) => {
    const p = parts(new Date(ms))
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - ms
  }
  const guess = wanted - offsetAt(wanted)
  return new Date(wanted - offsetAt(guess))
}

export function dayLabel(day, today, long = false) {
  if (day === today) return "Aujourd'hui"
  if (day === addDays(today, 1)) return 'Demain'
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', weekday: long ? 'long' : 'short', day: 'numeric', ...(long && { month: 'long' }),
  }).format(new Date(`${day}T12:00:00Z`))
}

export function duration(seconds) {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
}

export const isWalk = (leg) => leg.mode === 'WALK'
export const rides = (itinerary) => itinerary.legs.filter((leg) => !isWalk(leg))
export const walkSeconds = (itinerary) =>
  itinerary.legs.filter(isWalk).reduce((sum, leg) => sum + leg.duration, 0)

export const minutesLate = (actual, scheduled) =>
  scheduled ? Math.round((Date.parse(actual) - Date.parse(scheduled)) / 60000) : 0

const MODES = {
  REGIONAL_RAIL: 'Train', SUBURBAN: 'Train', HIGHSPEED_RAIL: 'TGV', LONG_DISTANCE: 'Train',
  NIGHT_RAIL: 'Train de nuit', SUBWAY: 'Métro', TRAM: 'Tram', BUS: 'Bus', COACH: 'Car',
  FERRY: 'Bateau', FUNICULAR: 'Funiculaire', AERIAL_LIFT: 'Téléphérique',
}
export const modeName = (mode) => MODES[mode] ?? 'Transport'
export const vehicle = (leg) => (leg.agency === 'RER' ? 'RER' : modeName(leg.mode))

const hex = (color) => (/^[0-9a-f]{6}$/i.test(color ?? '') ? `#${color}` : null)

function slimAlerts(leg) {
  const start = Date.parse(leg.startTime)
  const end = Date.parse(leg.endTime)
  const titles = (leg.alerts ?? [])
    .filter(({ impactPeriod: periods }) => !periods?.length || periods.some((p) =>
      (!p.start || Date.parse(p.start) <= end) && (!p.end || Date.parse(p.end) >= start)))
    .map((alert) => alert.headerText?.trim())
  return [...new Set(titles.filter(Boolean))]
}

const slimStop = (stop) => ({
  name: stop.name,
  track: stop.track,
  time: stop.departure ?? stop.arrival,
})

export function slim(itinerary) {
  return {
    startTime: itinerary.startTime,
    endTime: itinerary.endTime,
    duration: itinerary.duration,
    legs: itinerary.legs.map((leg) => ({
      mode: leg.mode,
      duration: leg.duration,
      startTime: leg.startTime,
      endTime: leg.endTime,
      scheduledStartTime: leg.scheduledStartTime,
      scheduledEndTime: leg.scheduledEndTime,
      from: slimStop(leg.from),
      to: slimStop(leg.to),
      ...(leg.mode !== 'WALK' && {
        tripId: leg.tripId,
        realTime: leg.realTime,
        cancelled: Boolean(leg.cancelled || leg.from.cancelled || leg.to.cancelled),
        agency: leg.agencyName,
        line: leg.routeShortName || leg.displayName || leg.routeLongName || '',
        color: hex(leg.routeColor),
        textColor: hex(leg.routeTextColor),
        headsign: leg.headsign,
        terminus: leg.tripTo?.name,
        stops: (leg.intermediateStops ?? []).map(slimStop),
        alerts: slimAlerts(leg),
      }),
    })),
  }
}

export const keyOf = (itinerary) =>
  rides(itinerary).map((leg) => `${leg.tripId}@${leg.from.name}>${leg.to.name}`).join('|')

export function merge(...lists) {
  const byKey = new Map(lists.flat().map((itinerary) => [keyOf(itinerary), itinerary]))
  return [...byKey.values()].sort((a, b) =>
    Date.parse(a.startTime) - Date.parse(b.startTime) || Date.parse(a.endTime) - Date.parse(b.endTime))
}

export const MINUTES_WORTH_A_TRANSFER = 5

// An extra transfer must save at least 5 minutes, otherwise the simpler journey is enough.
export function simplify(itineraries) {
  const start = (i) => Date.parse(i.startTime)
  const end = (i) => Date.parse(i.endTime)
  return itineraries.filter((candidate) => !itineraries.some((other) => {
    const extra = rides(candidate).length - rides(other).length
    if (extra <= 0 || rides(other).some((leg) => leg.cancelled)) return false
    const saved = Math.max(0, start(candidate) - start(other)) + Math.max(0, end(other) - end(candidate))
    return saved < extra * MINUTES_WORTH_A_TRANSFER * 60000
  }))
}
