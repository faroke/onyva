import test from 'node:test'
import assert from 'node:assert/strict'
import { sectionsOf } from '../src/sections.ts'

const sections = (...routes: string[]) =>
  sectionsOf(routes.map((route) => ({ stops: route.split(' '), trips: 1 })), (stop) => stop)
    .map(({ title, stops, junctions }) => `${title}: ${stops.join(' ')} (${junctions.join(' ')})`)

test('lists the main route, then the branch from its junction', () => {
  assert.deepEqual(sections('Ouest Centre Fourche Est', 'Nord Fourche Centre Ouest'),
    ['Ouest – Est: Ouest Centre Fourche Est ()', 'Branche Nord: Fourche Nord (Fourche)'])
})

test('does not list the opposite direction again', () => {
  assert.equal(sections('A B C', 'C B A').length, 1)
})

test('takes the junction from the train that skips no stop', () => {
  assert.deepEqual(sections('A B C D E F', 'A X Y', 'A B C X Y').at(-1), 'Branche Y: C X Y (C)')
})

test('shows both ends of a loop', () => {
  assert.deepEqual(sections('A B C D', 'D X B A').at(-1), 'D – B: D X B (D B)')
})
