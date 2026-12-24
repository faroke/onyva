import type { Feature, LineString, MultiLineString } from 'geojson'
import type { LineFile, Position } from './geo.ts'
import type { Line } from './types.ts'

const DATASETS = 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets'

type Shape = Feature<LineString | MultiLineString>

interface ApiLine {
  id_line: string
  shortname_line: string
  transportmode: 'rail' | 'metro' | 'tram' | 'funicular'
  transportsubmode: string | null
  networkname: string | null
  colourweb_hexa: string
  textcolourweb_hexa: string
}

export interface LinePlan extends LineFile {
  paths: Position[][]
}

async function records<T>(dataset: string, params: Record<string, string>): Promise<T[]> {
  const response = await fetch(`${DATASETS}/${dataset}/exports/json?${new URLSearchParams(params)}`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json() as Promise<T[]>
}

function kindOf(line: ApiLine) {
  if (line.transportmode === 'metro') return 'Métro'
  if (line.transportmode === 'tram') return 'Tram'
  if (line.networkname === 'RER') return 'RER'
  return line.transportsubmode === 'suburbanRailway' ? 'Train' : 'Navette'
}

const NAMES: Record<string, string> = { FUN: 'Montmartre', ORLYVAL: 'Orlyval' }

export async function fetchLines(): Promise<Line[]> {
  const lines = await records<ApiLine>('referentiel-des-lignes', {
    where: 'transportmode in ("rail","metro","tram","funicular") and status="active"',
    select: 'id_line,shortname_line,transportmode,transportsubmode,networkname,colourweb_hexa,textcolourweb_hexa',
  })
  return lines
    .filter((line) => line.transportsubmode !== 'regionalRail')
    .map((line) => ({
      id: line.id_line,
      kind: kindOf(line),
      name: NAMES[line.shortname_line] ?? line.shortname_line,
      color: `#${line.colourweb_hexa}`,
      textColor: `#${line.textcolourweb_hexa}`,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }))
}

async function fetchLineFile(id: string): Promise<LineFile> {
  const response = await fetch(`lines/${id}.json`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json() as Promise<LineFile>
}

export async function fetchPlan(id: string): Promise<LinePlan> {
  const [file, shapes] = await Promise.all([
    fetchLineFile(id),
    records<{ shape: Shape | null }>('traces-des-lignes-de-transport-en-commun-idfm', {
      where: `route_id="IDFM:${id}"`, select: 'shape',
    }),
  ])
  const paths = shapes.flatMap(({ shape }) => {
    if (!shape) return []
    const { geometry } = shape
    return (geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates) as Position[][]
  })
  return { ...file, paths }
}
