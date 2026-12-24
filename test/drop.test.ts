import test from 'node:test'
import assert from 'node:assert/strict'
import { slowerWay, stopsNearRoad, usefulDrops, type Drop } from '../src/drop.ts'
import type { Position } from '../src/geo.ts'

const MINUTE = 60_000
const drop = (name: string, arrival: number, detour: number, margin = 5): Drop => ({
  name, position: [2.4, 48.9], detour: detour * 60, dropTime: 0, arrival: arrival * MINUTE, margin: margin * MINUTE,
  itinerary: null, walk: 0,
})
const names = (drops: { name: string }[]) => drops.map(({ name }) => name)

test('keeps the stops near the road, best guess first, each station once', () => {
  const road: Position[] = [[2.3, 48.9], [2.4, 48.9], [2.5, 48.9]]
  const stop = (name: string, lon: number, lat: number, minutes: number) =>
    ({ name, position: [lon, lat] as Position, seconds: minutes * 60 })
  const found = stopsNearRoad([
    stop('Fin', 2.5, 48.9, 30),
    stop('Milieu', 2.4, 48.9, 20),
    stop('Milieu', 2.4, 48.901, 25),
    stop('Sortie du milieu', 2.401, 48.9, 22),
    stop('Trop loin', 2.4, 48.95, 1),
  ], road, 20 * 60)
  assert.deepEqual(names(found), ['Milieu', 'Fin'])
  assert.equal(found[0]?.estimate, 30 * 60)
})

test('only shows stops that beat the journey without the car', () => {
  const drops = [drop('Gagne 10', 50, 2), drop('Gagne 2', 58, 0)]
  assert.deepEqual(names(usefulDrops(drops, 60 * MINUTE)), ['Gagne 10'])
  assert.deepEqual(names(usefulDrops(drops, null)), ['Gagne 10', 'Gagne 2'])
})

test('shows a later stop only for a smaller detour or a safer connection', () => {
  const drops = [
    drop('Rapide', 40, 6), drop('Même arrivée, plus loin', 40, 8), drop('Marge trop chère', 40, 12, 10), drop('Plus de marge', 40, 7, 12),
    drop('Sans détour', 44, 0), drop('Moins bien partout', 46, 6), drop('Marge mais bien plus tard', 52, 5, 14),
  ]
  assert.deepEqual(names(usefulDrops(drops, 60 * MINUTE)), ['Rapide', 'Plus de marge', 'Sans détour'])
})

test('does not drop anyone off on the motorway beside a station', () => {
  const [motorway, street] = [{ drive: 1200, rest: 700 }, { drive: 1300, rest: 750 }]
  assert.deepEqual(slowerWay([motorway, street]), street)
  assert.deepEqual(slowerWay([{ drive: undefined, rest: 700 }, street]), street)
  assert.equal(slowerWay([{ drive: 1200, rest: undefined }]), undefined)
})
