/**
 * Writes public/lines/<id>.json for every Île-de-France line, from the official timetable (GTFS).
 * Usage: npm run lines [-- path/to/IDFM-gtfs.zip]
 */
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { mergeStops, pickHubs, type LineFile, type ServedStation, type Station } from '../src/geo.ts'
import { sectionsOf } from '../src/sections.ts'

const SOURCE = 'https://eu.ftp.opendatasoft.com/stif/GTFS/IDFM-gtfs.zip'
const OUTPUT = 'public/lines'
const FEWEST_LINES_EXPECTED = 1000
const RAIL_TYPES = ['0', '1', '2', '7']

function splitRow(row: string) {
  if (!row.includes('"')) return row.split(',')
  return [...row.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((cell) => (cell[1] ?? cell[2] ?? '').replaceAll('""', '"'))
}

async function readTable(zip: string, table: string, columns: string[], onRow: (...cells: string[]) => void) {
  const unzip = spawn('unzip', ['-p', zip, `${table}.txt`], { stdio: ['ignore', 'pipe', 'inherit'] })
  let indexes: number[] | undefined
  for await (const row of createInterface({ input: unzip.stdout, crlfDelay: Infinity })) {
    const cells = splitRow(row)
    if (indexes) {
      onRow(...indexes.map((index) => cells[index] ?? ''))
      continue
    }
    const header = cells.map((cell) => cell.replace(/^\uFEFF/, ''))
    indexes = columns.map((column) => header.indexOf(column))
    if (indexes.includes(-1)) throw new Error(`${table}: columns ${columns.join(', ')} expected, found ${header.join(', ')}`)
  }
}

async function buildLines(zip: string) {
  const stops = new Map<string, Station>()
  await readTable(zip, 'stops', ['stop_id', 'stop_name', 'stop_lon', 'stop_lat'], (id, name, lon, lat) => {
    stops.set(id, { name, position: [Number(lon), Number(lat)] })
  })

  const railLines = new Set<string>()
  await readTable(zip, 'routes', ['route_id', 'route_type', 'route_short_name'], (route, type, name) => {
    if (RAIL_TYPES.includes(type) && name !== 'TER') railLines.add(route.replace('IDFM:', ''))
  })

  const lineOfTrip = new Map<string, string>()
  await readTable(zip, 'trips', ['trip_id', 'route_id'], (trip, route) => { lineOfTrip.set(trip, route.replace('IDFM:', '')) })

  const patternsByLine = new Map<string, Map<string, number>>()
  let trip = ''
  let sequence = -1
  let ids: string[] = []
  const endTrip = () => {
    const line = lineOfTrip.get(trip)
    if (!line) return
    const patterns = patternsByLine.get(line) ?? new Map<string, number>()
    const key = ids.join('|')
    patternsByLine.set(line, patterns.set(key, (patterns.get(key) ?? 0) + 1))
  }
  await readTable(zip, 'stop_times', ['trip_id', 'stop_id', 'stop_sequence'], (id, stop, position) => {
    if (id !== trip) {
      endTrip()
      if (id !== '' && !lineOfTrip.has(id)) throw new Error(`Unknown trip ${id}`)
      ;[trip, sequence, ids] = [id, -1, []]
    }
    if (Number(position) <= sequence) throw new Error(`Trip ${id} is not in order`)
    sequence = Number(position)
    ids.push(stop)
  })
  endTrip()

  const lines = new Map([...patternsByLine].map(([line, patterns]) => [line, lineFile(patterns, stops)]))
  const rail = [...patternsByLine].filter(([line]) => railLines.has(line))
  return { lines, hubs: pickHubs(rail.map(([, patterns]) => servedStations(patterns, stops))) }
}

function servedStations(patterns: Map<string, number>, stops: Map<string, Station>) {
  const served = new Map<string, ServedStation>()
  for (const [key, trips] of patterns) {
    for (const id of new Set(key.split('|'))) {
      served.set(id, { position: stops.get(id)!.position, trips: (served.get(id)?.trips ?? 0) + trips })
    }
  }
  return [...served.values()]
}

function lineFile(patterns: Map<string, number>, stops: Map<string, Station>): LineFile {
  const routes = [...patterns].map(([key, trips]) => ({
    trips,
    stops: key.split('|').map((id) => {
      const stop = stops.get(id)
      if (!stop) throw new Error(`Unknown stop ${id}`)
      return stop
    }),
  }))
  const { stations, stationOf } = mergeStops(routes.flatMap((route) => route.stops))
  const sections = sectionsOf(
    routes.map((route) => ({ trips: route.trips, stops: route.stops.map((stop) => stationOf.get(stop)!) })),
    (index) => stations[index]!.name,
  )
  return { stations, sections }
}

async function download(folder: string) {
  const response = await fetch(SOURCE)
  if (!response.ok || !response.body) throw new Error(`${SOURCE}: HTTP ${response.status}`)
  const zip = join(folder, 'gtfs.zip')
  await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(zip))
  return zip
}

const folder = await mkdtemp(join(tmpdir(), 'onyva-'))
try {
  const { lines, hubs } = await buildLines(process.argv[2] ?? await download(folder))
  if (lines.size < FEWEST_LINES_EXPECTED) throw new Error(`Only ${lines.size} lines found`)
  await rm(OUTPUT, { recursive: true, force: true })
  await mkdir(OUTPUT, { recursive: true })
  await Promise.all([...lines].map(([id, file]) => writeFile(join(OUTPUT, `${id}.json`), JSON.stringify(file))))
  await writeFile(join(OUTPUT, 'hubs.json'), JSON.stringify(hubs))
  console.log(`${lines.size} lignes et ${hubs.length} gares repères écrites dans ${OUTPUT}`)
} finally {
  await rm(folder, { recursive: true })
}
