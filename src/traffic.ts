import { departuresNear } from './api.ts'
import type { LineFile, Position } from './geo.ts'
import { appliesDuring, rides } from './lib.ts'
import type { ApiAlert, ApiStopTime, Itinerary, Line, Notice, Traffic } from './types.ts'

const RAIL_MODES = 'REGIONAL_RAIL,SUBURBAN,SUBWAY,TRAM,FUNICULAR'
const PARALLEL_SEARCHES = 2
const UPCOMING_MS = 14 * 24 * 3600_000
const MAX_BUSES = 4

const DISRUPTED = /interr|perturb|ralenti|incident|supprim|suppression|retard|panne|grève|mouvement social/i
const PLANNED = /adaptation|offre de transport|travaux|modifi/i

/** The feed gives the same effect to a holiday timetable and to a fire: only the words tell them apart. */
export function levelOf(title: string, text: string): 'disrupted' | 'adapted' {
  if (DISRUPTED.test(title)) return 'disrupted'
  return !PLANNED.test(title) && DISRUPTED.test(text) ? 'disrupted' : 'adapted'
}

/** A stop also carries the notices of the other lines that call there, such as "Bus N12 : Travaux". */
export function isAbout(title: string, lineName: string) {
  const named = /^\W*(?:bus|métro|tram|rer|ligne|noctilien)\s+([a-z]?\d+(?:\s?bis|[a-z])?|[a-z])(?![\p{L}\d])/iu.exec(title)?.[1]
  const normal = (name: string) => name.toUpperCase().replace(/\s?BIS$/, 'B')
  return !named || normal(named) === normal(lineName)
}

function noticeOf(alert: ApiAlert, now: number): Notice | null {
  const title = alert.headerText?.trim()
  if (!title || alert.effect === 'NO_EFFECT') return null
  const text = alert.descriptionText ?? ''
  if (appliesDuring(alert, now, now)) return { title, text, level: levelOf(title, text) }
  return appliesDuring(alert, now, now + UPCOMING_MS) ? { title, text, level: 'upcoming' } : null
}

const RANK = { disrupted: 0, adapted: 1, upcoming: 2 }

/** Every line that runs here gets an entry, even without any notice: a missing line means nothing is known. */
export function noticesByLine(stopTimes: ApiStopTime[], now: number): Traffic['lines'] {
  const lines: Traffic['lines'] = {}
  for (const { routeId, routeShortName, place } of stopTimes) {
    const id = /IDFM:(C\d+)$/.exec(routeId ?? '')?.[1]
    if (!id) continue
    const notices = lines[id] ??= []
    for (const alert of place.alerts ?? []) {
      const notice = noticeOf(alert, now)
      if (!notice || !isAbout(notice.title, routeShortName ?? '')) continue
      if (!notices.some(({ title, text }) => title === notice.title && text === notice.text)) notices.push(notice)
    }
  }
  for (const notices of Object.values(lines)) notices.sort((a, b) => RANK[a.level] - RANK[b.level])
  return lines
}

/** The buses of the last journeys, with the stop where they were taken. */
function busStops(journeys: Itinerary[]) {
  const stops = new Map<string, Position>()
  for (const { mode, lineId, from } of journeys.flatMap(rides)) {
    if (mode !== 'BUS' || !lineId || stops.has(lineId) || from.lat === undefined || from.lon === undefined) continue
    if (stops.size < MAX_BUSES) stops.set(lineId, [from.lon, from.lat])
  }
  const keys = new Set([...stops.values()].map(String))
  return [...keys].map((key) => key.split(',').map(Number) as Position)
}

export async function fetchTraffic(journeys: Itinerary[]): Promise<Traffic> {
  const response = await fetch('lines/hubs.json')
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const hubs = await response.json() as Position[]
  const searches = [
    ...busStops(journeys).map((position) => () => departuresNear(position, 'BUS')),
    ...hubs.map((position) => () => departuresNear(position, RAIL_MODES)),
  ]
  const found: ApiStopTime[] = []
  let failures = 0
  const pending = searches.values()
  await Promise.all(Array.from({ length: PARALLEL_SEARCHES }, async () => {
    for (const search of pending) {
      try {
        found.push(...await search())
      } catch (error) {
        console.warn('Info trafic incomplète', error)
        failures += 1
      }
    }
  }))
  if (failures === searches.length) throw new Error('Aucune info trafic')
  return { lines: noticesByLine(found, Date.now()), fetchedAt: Date.now() }
}

/** Undefined when the line does not run soon at the stops tried. */
export async function fetchNotices({ id }: Line, { stations, sections }: LineFile): Promise<Notice[] | undefined> {
  const stops = sections[0]?.stops ?? []
  for (const share of [0.5, 0.25, 0.75]) {
    const station = stations[stops[Math.floor(stops.length * share)] ?? -1]
    if (!station) continue
    const notices = noticesByLine(await departuresNear(station.position), Date.now())[id]
    if (notices) return notices
  }
  return undefined
}
