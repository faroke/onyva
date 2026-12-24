import { badge } from './card.ts'
import { $, h } from './dom.ts'
import { duration, isWalk, rides, time } from './lib.ts'
import type { TripMap } from './map.ts'
import type { Itinerary, Trip } from './types.ts'

const dialog = $<HTMLDialogElement>('map')
const note = $('map-note')
let current: TripMap | null = null
let opening = 0

const say = (text: string) => {
  note.textContent = text
  note.hidden = !text
}

function stepButtons(itinerary: Itinerary) {
  const buttons = [
    h('button', { type: 'button', class: 'chip' }, 'Tout le trajet'),
    ...itinerary.legs.map((leg) => h('button', { type: 'button', class: 'chip' },
      isWalk(leg) ? `À pied ${duration(leg.duration)}` : badge(leg))),
  ]
  const select = (index: number) => {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
    current?.show(index === 0 ? null : index - 1)
  }
  buttons.forEach((button, index) => button.addEventListener('click', () => select(index)))
  buttons[0]!.setAttribute('aria-pressed', 'true')
  return buttons
}

export const isMapOpen = () => dialog.open

export function closeMap() {
  opening += 1
  current?.remove()
  current = null
  dialog.close()
}

export async function openMap(itinerary: Itinerary, trip: Trip) {
  const token = ++opening
  const legs = rides(itinerary)
  $('map-title').textContent = `${time(legs[0]!.startTime)} → ${time(legs.at(-1)!.endTime)}`
  $('map-trip').textContent = `${legs[0]!.from.name} → ${legs.at(-1)!.to.name}`
  $('map-steps').replaceChildren(...stepButtons(itinerary))
  say('Chargement de la carte…')
  dialog.showModal()
  try {
    const { showTrip } = await import('./map.ts')
    if (token !== opening) return
    current = showTrip($('map-canvas'), itinerary, trip, {
      onReady: () => say(''),
      onUnavailable: () => say('Le fond de carte ne répond pas. Vérifie ta connexion.'),
    })
  } catch (error) {
    console.error(error)
    if (token === opening) say('La carte ne s’ouvre pas. Ferme l’app, rouvre-la et réessaie.')
  }
}
