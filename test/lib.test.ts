import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays, assignOthers, dayKey, dayLabel, duration, merge, parisToDate, refreshed, simplify, slim, time,
} from '../src/lib.ts'
import type { ApiAlert, ApiItinerary, ApiLeg, Itinerary, Ride } from '../src/types.ts'

const at = (hhmm: string) => `2026-12-24T${hhmm}:00Z`
const ride = (tripId: string, start: string, end: string, cancelled = false): Ride => ({
  mode: 'BUS', tripId, startTime: at(start), endTime: at(end), duration: 60, cancelled, realTime: true,
  line: '1', color: null, textColor: null, stops: [], alerts: [],
  from: { name: 'A', time: at(start) }, to: { name: 'B', time: at(end) },
})
const trip = (start: string, end: string, ...legs: Ride[]): Itinerary =>
  ({ startTime: at(start), endTime: at(end), duration: 60, legs })

test('converts Paris wall time in winter, in summer and around the clock changes', () => {
  assert.equal(parisToDate('2026-12-24', '17:00').toISOString(), '2026-12-24T16:00:00.000Z')
  assert.equal(parisToDate('2026-07-14', '17:00').toISOString(), '2026-07-14T15:00:00.000Z')
  assert.equal(parisToDate('2027-03-28', '05:00').toISOString(), '2027-03-28T03:00:00.000Z')
  assert.equal(parisToDate('2027-10-31', '05:00').toISOString(), '2027-10-31T04:00:00.000Z')
})

test('uses the Paris day and time, not the device ones', () => {
  assert.equal(dayKey('2026-12-24T23:30:00Z'), '2026-12-25')
  assert.equal(time('2026-12-24T23:30:00Z'), '00:30')
})

test('labels days across a year change', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(dayLabel('2026-12-31', '2026-12-31'), "Aujourd'hui")
  assert.equal(dayLabel('2027-01-01', '2026-12-31'), 'Demain')
})

test('formats durations', () => {
  assert.equal(duration(2520), '42 min')
  assert.equal(duration(3900), '1 h 05')
})

test('hides a one-minute bus hop that catches the same train', () => {
  const direct = trip('16:20', '17:02', ride('E1', '16:27', '17:02'))
  const hop = trip('16:22', '17:02', ride('bus', '16:22', '16:23'), ride('E1', '16:27', '17:02'))
  assert.deepEqual(simplify([direct, hop]), [direct])
})

test('keeps a bus that avoids a long walk to the same train', () => {
  const onFoot = (start: string, end: string, seconds: number) => ({
    mode: 'WALK' as const, startTime: at(start), endTime: at(end), duration: seconds,
    from: { name: 'A', time: at(start) }, to: { name: 'B', time: at(end) },
  })
  const train = ride('E1', '18:22', '18:47')
  const walking = { ...trip('18:07', '18:47'), legs: [onFoot('18:07', '18:22', 900), train] }
  const bus = { ...trip('18:11', '18:47'), legs: [ride('170', '18:11', '18:18'), onFoot('18:18', '18:22', 240), train] }
  assert.equal(simplify([walking, bus]).length, 2)
})

test('keeps a transfer that saves real time', () => {
  const direct = trip('16:20', '17:02', ride('E1', '16:27', '17:02'))
  const faster = trip('16:30', '17:02', ride('M14', '16:30', '16:38'), ride('E1', '16:45', '17:02'))
  assert.equal(simplify([direct, faster]).length, 2)
})

test('keeps the alternative when the simpler journey is cancelled', () => {
  const direct = trip('16:20', '17:02', ride('E1', '16:27', '17:02', true))
  const other = trip('16:22', '17:02', ride('bus', '16:22', '16:23'), ride('E2', '16:27', '17:02'))
  assert.equal(simplify([direct, other]).length, 2)
})

test('merges pages without duplicates, in departure order', () => {
  const a = trip('16:20', '17:02', ride('E1', '16:27', '17:02'))
  const b = trip('16:35', '17:17', ride('E2', '16:42', '17:17'))
  assert.deepEqual(merge([b], [a, b]), [a, b])
})

test('only keeps alerts that apply during the ride', () => {
  const january: ApiAlert = {
    headerText: 'Travaux en janvier', impactPeriod: [{ start: '2027-01-04T21:00:00Z', end: '2027-01-05T01:30:00Z' }],
  }
  const holidays: ApiAlert = {
    headerText: 'Offre réduite', impactPeriod: [{ start: '2026-12-21T02:00:00Z', end: '2027-01-04T02:00:00Z' }],
  }
  const stop = { name: 'A', lat: 48, lon: 2, departure: at('16:27') }
  const itinerary: ApiItinerary = {
    startTime: at('16:20'), endTime: at('17:02'), duration: 60,
    legs: [{
      mode: 'REGIONAL_RAIL', startTime: at('16:27'), endTime: at('17:02'), duration: 60, from: stop, to: stop,
      alerts: [january, holidays, { headerText: 'Offre réduite', impactPeriod: [{ start: '2026-12-21T02:00:00Z' }] }],
    }],
  }
  const [leg] = slim(itinerary).legs
  assert.deepEqual(leg && 'alerts' in leg && leg.alerts, ['Offre réduite'])
})

test('recognises Île-de-France Mobilités lines only', () => {
  const stop = { name: 'A', lat: 48, lon: 2, departure: at('16:27') }
  const lineId = (routeId: string) => {
    const leg = { mode: 'BUS', startTime: at('16:27'), endTime: at('17:02'), duration: 60, from: stop, to: stop, routeId }
    const [ride] = slim({ startTime: at('16:20'), endTime: at('17:02'), duration: 60, legs: [leg] }).legs
    return ride && 'lineId' in ride ? ride.lineId : null
  }
  assert.equal(lineId('fr-reseau-urbain-et-interurbain-dile-de-france-mobilites_IDFM:C01729'), 'C01729')
  assert.equal(lineId('fr-horaires-sncf_FR:Line::ABC'), undefined)
})

const apiLeg = (mode: string, line: string, start: string, end: string, alternatives?: ApiLeg[][]): ApiLeg => {
  const stop = { name: 'Quatre Chemins', lat: 48, lon: 2, departure: at(start) }
  const minutes = (Date.parse(at(end)) - Date.parse(at(start))) / 60000
  return {
    mode, startTime: at(start), endTime: at(end), duration: minutes * 60, from: stop, to: stop,
    tripId: `${line}@${start}`, routeShortName: line, ...(alternatives && { alternatives }),
  }
}
const walk = (start: string, end: string) => apiLeg('WALK', '', start, end)

test('lists the other buses that catch the same train, without long walks', () => {
  const bus = apiLeg('BUS', '249', '17:44', '17:48', [
    [walk('17:41', '17:41'), apiLeg('BUS', '170', '17:41', '17:47'), walk('17:47', '17:49')],
    [walk('17:23', '17:38'), apiLeg('BUS', '330', '17:38', '17:40'), walk('17:40', '17:49')],
    [walk('17:42', '17:42'), { ...apiLeg('TRAM', 'T3b', '17:42', '17:46'), from: { name: 'Loin', lat: 48.01, lon: 2 } }],
    [walk('17:39', '17:39'), { ...apiLeg('BUS', '170', '17:39', '17:45'), cancelled: true }, walk('17:45', '17:47')],
  ])
  const journey = slim({
    startTime: at('17:44'), endTime: at('18:19'), duration: 2100,
    legs: [bus, walk('17:48', '17:50'), apiLeg('REGIONAL_RAIL', 'E', '17:54', '18:19')],
  })
  assert.deepEqual(journey.others?.map(({ line, startTime, arrival }) => [line.name, startTime, arrival]),
    [['170', at('17:41'), undefined]])
})

test('gives the arrival of the other departures when there is no transfer', () => {
  const tram = apiLeg('TRAM', 'T3b', '17:55', '18:08', [[apiLeg('BUS', '170', '17:46', '18:16'), walk('18:16', '18:17')]])
  const journey = slim({ startTime: at('17:55'), endTime: at('18:10'), duration: 900, legs: [tram, walk('18:08', '18:10')] })
  assert.equal(journey.others?.[0]?.arrival, at('18:17'))
})

test('shows each other departure once, before the journey it replaces', () => {
  const other = (tripId: string, start: string) => ({
    tripId, startTime: at(start), line: { id: '', kind: 'Bus', name: '1', color: null, textColor: null },
  })
  const first = { ...trip('17:44', '18:19', ride('249a', '17:44', '17:48')), others: [other('170a', '17:41'), other('170b', '17:47')] }
  const second = {
    ...trip('18:11', '18:47', ride('170c', '18:11', '18:18')),
    others: [other('249b', '18:05'), other('170b', '17:47'), other('170a', '17:41'), other('249a', '17:44')],
  }
  const others = assignOthers([first, second])
  assert.deepEqual(others.get(first)?.map((o) => o.tripId), ['170a'])
  assert.deepEqual(others.get(second)?.map((o) => o.tripId), ['170b', '249b'])
})

test('refreshing replaces upcoming journeys and keeps later pages', () => {
  const now = Date.parse(at('17:40'))
  const past = trip('17:30', '18:00', ride('past', '17:30', '18:00'))
  const vanished = trip('17:44', '18:19', ride('vanished', '17:44', '18:19'))
  const later = trip('19:00', '19:30', ride('later', '19:00', '19:30'))
  const fresh = trip('17:50', '18:20', ride('fresh', '17:50', '18:20'))
  assert.deepEqual(refreshed([past, vanished, later], [fresh], now, () => false), [fresh, later])
  assert.deepEqual(refreshed([past, vanished, later], [fresh], now, () => true), [past, fresh, later])
})
