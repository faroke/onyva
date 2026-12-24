import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeShape, isMappable, legPath, mergeStops, tripStops, type Station } from '../src/geo.ts'
import type { Itinerary, Ride, Walk } from '../src/types.ts'

const base = { duration: 60, startTime: '2026-12-24T16:00:00Z', endTime: '2026-12-24T16:01:00Z' }
const stop = (name: string, lat?: number, lon?: number) => ({ name, time: base.startTime, lat, lon })
const walk: Walk = { mode: 'WALK', ...base, from: stop('START', 48.1, 2.1), to: stop('Gare', 48.2, 2.2) }
const ride: Ride = {
  mode: 'BUS', ...base, tripId: '1', realTime: false, cancelled: false, line: '1', color: '#a0006e', textColor: null,
  alerts: [], from: stop('Gare', 48.2, 2.2), stops: [stop('Milieu', 48.3, 2.3)], to: stop('Mairie', 48.4, 2.4),
}
const itinerary = (...legs: Itinerary['legs']): Itinerary => ({ ...base, legs })

test('decodes a shape as longitude, latitude', () => {
  // Reference value of the polyline format, read with 6 decimals instead of 5.
  assert.deepEqual(decodeShape('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [[-12.02, 3.85], [-12.095, 4.07], [-12.6453, 4.3252]])
})

test('falls back on the stops when the shape is empty', () => {
  assert.deepEqual(legPath({ ...ride, shape: '' }), [[2.2, 48.2], [2.3, 48.3], [2.4, 48.4]])
})

test('names both ends of the trip after the chosen places', () => {
  const trip = { from: { name: 'Ma position', place: 'here' }, to: { name: 'Mairie', place: 'x' } }
  const { features } = tripStops(itinerary(walk, ride), trip)
  assert.deepEqual(features.map(({ properties }) => `${properties.kind} ${properties.label}`),
    ['end Ma position', 'pass Milieu', 'change Gare\n17:00', 'change Mairie\n17:01'])
})

test('has no map for journeys saved before positions were kept', () => {
  assert.equal(isMappable(itinerary(walk, ride)), true)
  assert.equal(isMappable(itinerary({ ...walk, from: stop('START') })), false)
})

test('makes one station per name, unless the line stops there twice far apart', () => {
  const at = (name: string, lon: number, lat: number): Station => ({ name, position: [lon, lat] })
  const stops = [at('Mairie', 2.65, 48.79), at('Mairie', 2.6502, 48.7901), at('Gare', 2.65, 48.79), at('Mairie', 2.70, 48.79)]
  const { stations, stationOf } = mergeStops(stops)
  assert.deepEqual(stations, [stops[0], stops[2], stops[3]])
  assert.deepEqual(stops.map((stop) => stationOf.get(stop)), [0, 0, 1, 2])
})
