import { card } from './card.ts'
import { h } from './dom.ts'
import { dropPlace, type Drop, type DropResult } from './drop.ts'
import { duration, time } from './lib.ts'
import type { Itinerary, Line, Place } from './types.ts'

interface DropOptions {
  destination: string
  open: Set<string>
  onMap: (itinerary: Itinerary, from: Place) => void
  onLine: (line: Line) => void
  onDepartures: (from: Place) => void
}

const minutes = (ms: number) => duration(ms / 1000)

function dropCard(drop: Drop, alone: number | null, options: DropOptions) {
  const { destination, open, onMap, onLine, onDepartures } = options
  const { name, detour, dropTime, arrival, margin, itinerary, walk } = drop
  const place = dropPlace(drop)
  const isHome = !itinerary && !walk
  return h('section', { class: 'drop' },
    h('h2', {}, isHome ? `Directement à ${name}` : name),
    h('p', {},
      h('b', {}, `Arrivée ${time(arrival)}`),
      alone !== null && `, ${minutes(alone - arrival)} plus tôt que sans la voiture`),
    h('p', { class: 'quiet' },
      detour < 60 ? 'Sans détour pour le conducteur' : `${duration(detour)} de détour pour le conducteur`,
      `. Dépose vers ${time(dropTime)}`,
      itinerary && `, ${minutes(margin)} de marge`, '.'),
    !itinerary && walk > 0 && h('p', {}, `Puis ${duration(walk)} à pied jusqu’à ${destination}.`),
    itinerary && card(itinerary, {
      destination, open, others: [], onLine, countdown: false, onMap: (chosen) => onMap(chosen, place),
    }),
    itinerary && h('button', { type: 'button', class: 'link', onclick: () => onDepartures(place) }, 'Voir tous les départs d’ici'))
}

export function dropsView({ drops, alone }: DropResult, options: DropOptions) {
  return [
    alone !== null && h('p', { class: 'quiet' }, `Sans la voiture, tu arriverais à ${time(alone)}.`),
    ...drops.map((drop) => dropCard(drop, alone, options)),
    drops.length
      ? h('p', { class: 'note' }, 'Les temps de voiture ne tiennent pas compte des bouchons.')
      : h('p', { class: 'empty' }, 'Aucun arrêt près de sa route ne te fait gagner du temps.'),
  ]
}
