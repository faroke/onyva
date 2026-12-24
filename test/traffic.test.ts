import test from 'node:test'
import assert from 'node:assert/strict'
import { pickHubs, type Position } from '../src/geo.ts'
import { isAbout, levelOf, noticesByLine } from '../src/traffic.ts'
import type { ApiAlert } from '../src/types.ts'

const now = Date.parse('2026-12-24T18:10:00Z')
const during = (start: string, end: string) => [{ start: `${start}T02:00:00Z`, end: `${end}T02:00:00Z` }]
const holidays: ApiAlert = {
  headerText: "RER B : adaptation de l'offre de transport", descriptionText: 'Certains trains sont supprimés.',
  impactPeriod: during('2026-12-21', '2027-01-04'),
}
const fire: ApiAlert = {
  headerText: 'RER B: Interruption Antony <> Le Guichet et perturbations', impactPeriod: during('2026-12-24', '2026-12-26'),
}
const at = (line: string, routeShortName: string, ...alerts: ApiAlert[]) =>
  ({ routeId: `reseau_IDFM:${line}`, routeShortName, place: { alerts } })

test('tells an incident from a planned change by its words', () => {
  assert.equal(levelOf('RER B: Interruption Antony <> Le Guichet', ''), 'disrupted')
  assert.equal(levelOf('Ligne R : Paris Lyon -> Montargis trafic ralenti', ''), 'disrupted')
  assert.equal(levelOf('RER E : Nanterre – Tournan 4/01 – 19/03', 'Le trafic est interrompu.'), 'disrupted')
  assert.equal(levelOf("RER E : adaptation de l'offre de transport", 'Certains trains sont supprimés.'), 'adapted')
  assert.equal(levelOf('Bus 21 : Travaux - Arrêt(s) non desservi(s)', 'La ligne 21 est déviée'), 'adapted')
})

test('ignores the notices of the other lines at the same stop', () => {
  assert.equal(isAbout('Bus N12 : Travaux', '21'), false)
  assert.equal(isAbout('⚠🚍 Ligne 7821 - jeudi', '7821'), true)
  assert.equal(isAbout('RER A- Adaptation', 'A'), true)
  assert.equal(isAbout('Ligne K:du 21/12 au 03/01', 'K'), true)
  assert.equal(isAbout('Métro 7bis : station fermée', '7B'), true)
  assert.equal(isAbout('Tram T3a : travaux', 'T3b'), false)
  assert.equal(isAbout('Ligne déviée', '170'), true)
  assert.equal(isAbout('Territoire Mantois', '7820'), true)
})

test('puts incidents first, then planned changes, then what comes next', () => {
  const soon = { headerText: 'RER B : travaux', impactPeriod: during('2027-01-04', '2027-01-05') }
  const far = { headerText: 'RER B : travaux de mars', impactPeriod: during('2027-03-04', '2027-03-05') }
  const past = { headerText: 'RER B : travaux finis', impactPeriod: during('2026-12-01', '2026-12-02') }
  const over = { headerText: 'RER B : reprise', effect: 'NO_EFFECT' }
  const lines = noticesByLine([at('C01743', 'B', soon, far, past, over, holidays, fire), at('C01743', 'B', fire)], now)
  assert.deepEqual(lines['C01743']?.map(({ level }) => level), ['disrupted', 'adapted', 'upcoming'])
})

test('keeps lines without any notice, to tell them from unknown lines', () => {
  assert.deepEqual(noticesByLine([at('C01377', '7')], now), { C01377: [] })
})

test('finds the fewest stations that see every line regularly', () => {
  const [shared, far, rare]: [Position, Position, Position] = [[2.35, 48.85], [2.5, 48.9], [2.6, 48.7]]
  const station = (position: Position, trips: number) => ({ position, trips })
  const hubs = pickHubs([[station(shared, 100), station(far, 100)], [station(shared, 50)], [station(rare, 100), station(shared, 2)]])
  assert.deepEqual(hubs, [shared, rare])
})
