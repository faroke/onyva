import { withShapes, type TripQuery } from './api.ts'
import { badge } from './card.ts'
import { $, h } from './dom.ts'
import { legPath, lineScene, tripScene, type LineFile, type Position, type Scene } from './geo.ts'
import { fetchPlan } from './idfm.ts'
import { duration, isWalk, lineOf, plural, rides, time } from './lib.ts'
import type { MapHandle } from './map.ts'
import { noticesView } from './traffic-view.ts'
import { fetchNotices } from './traffic.ts'
import type { Itinerary, Line, Notice, Trip } from './types.ts'

interface Step {
  label: string | HTMLElement
  positions: Position[]
}

const dialog = $<HTMLDialogElement>('map')
const note = $('map-note')
let current: MapHandle | null = null
let opening = 0

function say(text: string) {
  note.textContent = text
  note.hidden = !text
}

function describe(title: string, detail: string) {
  $('map-title').textContent = title
  $('map-detail').textContent = detail
}

function showSteps(steps: Step[]) {
  const buttons = steps.map(({ label, positions }, index) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(index === 0),
    onclick: () => {
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
      current?.frame(positions)
    },
  }, label))
  $('map-steps').replaceChildren(...buttons)
  $('map-steps').scrollLeft = 0
}

function showSections({ stations, sections }: LineFile, line: Line, everything: Position[]) {
  const list = $('map-stations')
  const frame = (button: HTMLElement, positions: Position[]) => {
    list.querySelector('[aria-current]')?.removeAttribute('aria-current')
    button.setAttribute('aria-current', 'true')
    current?.frame(positions)
  }
  const whole: HTMLElement = h('button', {
    type: 'button', class: 'link', onclick: () => { frame(whole, everything) },
  }, 'Voir toute la ligne')
  list.replaceChildren(h('div', { id: 'map-traffic' }), whole, ...sections.flatMap(({ title, stops, junctions }) => [
    h('h3', {}, title),
    h('ol', {}, stops.map((index) => {
      const { name, position } = stations[index]!
      const button: HTMLElement = h('button', { type: 'button', onclick: () => { frame(button, [position]) } }, name)
      return h('li', { class: junctions.includes(index) ? 'junction' : '' }, button)
    })),
  ]))
  list.style.setProperty('--line', line.color ?? 'currentColor')
  list.scrollTop = 0
  list.hidden = false
}

function begin() {
  opening += 1
  $('map-steps').replaceChildren()
  $('map-stations').hidden = true
  say('Chargement de la carte…')
  dialog.showModal()
  return opening
}

async function drawScene(scene: Scene, token: number) {
  try {
    const { draw } = await import('./map.ts')
    if (token !== opening) return
    current = draw($('map-canvas'), scene, {
      onReady: () => say(''),
      onUnavailable: () => say('Le fond de carte ne répond pas. Vérifie ta connexion.'),
    })
  } catch (error) {
    console.error(error)
    if (token === opening) say('La carte ne s’ouvre pas. Ferme l’app, rouvre-la et réessaie.')
  }
}

export const isMapOpen = () => dialog.open

export function closeMap() {
  opening += 1
  current?.remove()
  current = null
  dialog.close()
}

export async function openTripMap(chosen: Itinerary, trip: Trip, query: TripQuery | null) {
  const legs = rides(chosen)
  const [first, last] = [legs[0], legs.at(-1)]
  const token = begin()
  if (first && last) describe(`${time(first.startTime)} → ${time(last.endTime)}`, `${first.from.name} → ${last.to.name}`)
  else describe(`À pied, ${duration(chosen.duration)}`, `${trip.from.name} → ${trip.to.name}`)
  const itinerary = query ? await withShapes(chosen, query) : chosen
  if (token !== opening) return
  const scene = tripScene(itinerary, trip)
  if (first) showSteps([
    { label: 'Tout le trajet', positions: scene.positions },
    ...itinerary.legs.map((leg) => ({
      label: isWalk(leg) ? `À pied ${duration(leg.duration)}` : badge(lineOf(leg)),
      positions: legPath(leg),
    })),
  ])
  await drawScene(scene, token)
}

function stopWord(kind: string) {
  if (kind === 'Métro') return 'station'
  return kind === 'RER' || kind === 'Train' ? 'gare' : 'arrêt'
}

async function showNotices(line: Line, plan: LineFile, known: Notice[] | undefined, token: number) {
  const box = $('map-traffic')
  box.replaceChildren(h('p', { class: 'quiet' }, 'Trafic : relevé en cours…'))
  try {
    const notices = known ?? await fetchNotices(line, plan)
    if (token === opening) box.replaceChildren(...noticesView(notices))
  } catch (error) {
    console.error(error)
    if (token === opening) box.replaceChildren(h('p', { class: 'quiet' }, 'L’info trafic ne répond pas.'))
  }
}

export async function openLineMap(line: Line, notices?: Notice[]) {
  const token = begin()
  describe(`${line.kind} ${line.name}`, '')
  try {
    const plan = await fetchPlan(line.id)
    if (token !== opening) return
    const scene = lineScene(line, plan.paths, plan)
    describe(`${line.kind} ${line.name}`, plural(plan.stations.length, stopWord(line.kind)))
    showSections(plan, line, scene.positions)
    void showNotices(line, plan, notices, token)
    await drawScene(scene, token)
  } catch (error) {
    console.error(error)
    if (token === opening) say('Le plan de cette ligne n’est pas disponible pour le moment.')
  }
}
