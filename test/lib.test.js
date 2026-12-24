import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, dayKey, dayLabel, duration, merge, parisToDate, simplify, slim, time } from '../lib.js'

const at = (hhmm) => `2026-12-24T${hhmm}:00Z`
const ride = (tripId, start, end, extra = {}) => ({
  mode: 'BUS', tripId, startTime: at(start), endTime: at(end), duration: 60,
  from: { name: 'A' }, to: { name: 'B' }, ...extra,
})
const trip = (start, end, ...legs) => ({ startTime: at(start), endTime: at(end), legs })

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

test('keeps a transfer that saves real time', () => {
  const direct = trip('16:20', '17:02', ride('E1', '16:27', '17:02'))
  const faster = trip('16:30', '17:02', ride('M14', '16:30', '16:38'), ride('E1', '16:45', '17:02'))
  assert.equal(simplify([direct, faster]).length, 2)
})

test('keeps the alternative when the simpler journey is cancelled', () => {
  const direct = trip('16:20', '17:02', ride('E1', '16:27', '17:02', { cancelled: true }))
  const other = trip('16:22', '17:02', ride('bus', '16:22', '16:23'), ride('E2', '16:27', '17:02'))
  assert.equal(simplify([direct, other]).length, 2)
})

test('merges pages without duplicates, in departure order', () => {
  const a = trip('16:20', '17:02', ride('E1', '16:27', '17:02'))
  const b = trip('16:35', '17:17', ride('E2', '16:42', '17:17'))
  assert.deepEqual(merge([b], [a, b]), [a, b])
})

test('only keeps alerts that apply during the ride', () => {
  const leg = ride('E1', '16:27', '17:02', {
    alerts: [
      { headerText: 'Travaux en janvier', impactPeriod: [{ start: '2027-01-04T21:00:00Z', end: '2027-01-05T01:30:00Z' }] },
      { headerText: 'Offre réduite', impactPeriod: [{ start: '2026-12-21T02:00:00Z', end: '2027-01-04T02:00:00Z' }] },
      { headerText: 'Offre réduite', impactPeriod: [{ start: '2026-12-21T02:00:00Z' }] },
    ],
  })
  assert.deepEqual(slim(trip('16:20', '17:02', leg)).legs[0].alerts, ['Offre réduite'])
})
