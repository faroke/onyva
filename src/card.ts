import { h } from './dom.ts'
import { isMappable } from './geo.ts'
import { duration, isWalk, keyOf, lineOf, minutesLate, plural, rides, time, walkSeconds } from './lib.ts'
import type { Itinerary, Leg, Line, Ride } from './types.ts'

interface CardOptions {
  destination: string
  open: Set<string>
  onMap: (itinerary: Itinerary) => void
  onLine: (line: Line) => void
}

let ticks: (() => void)[] = []
export const clearCountdowns = () => { ticks = [] }
export const updateCountdowns = () => ticks.forEach((tick) => tick())

function paint<T extends HTMLElement>(node: T, { color, textColor }: Line) {
  if (color && textColor) {
    node.style.background = color
    node.style.color = textColor
  }
  return node
}

export const badge = (line: Line) => paint(h('span', { class: 'badge' }, h('small', {}, line.kind), line.name), line)

export function lineButton(line: Line, onLine: (line: Line) => void, short = false) {
  return paint(h('button', {
    type: 'button', class: 'badge', 'aria-label': `Plan de la ligne ${line.kind} ${line.name}`,
    onclick: (event) => { event.preventDefault(); onLine(line) },
  }, !short && h('small', {}, line.kind), line.name), line)
}

function clock(actual: string, scheduled?: string) {
  const late = minutesLate(actual, scheduled)
  return [
    h('time', { datetime: actual }, time(actual)),
    late !== 0 && h('span', { class: late > 0 ? 'late' : 'early' }, `${late > 0 ? '+' : '−'}${Math.abs(late)} min`),
  ]
}

function countdown(itinerary: Itinerary) {
  const minutesUntil = (date: string) => Math.floor((Date.parse(date) - Date.now()) / 60000)
  const leaveIn = minutesUntil(itinerary.startTime)
  const boardIn = minutesUntil(rides(itinerary)[0]!.startTime)
  if (boardIn < 0) return 'Parti'
  if (leaveIn < 0) return `Départ dans ${boardIn} min`
  if (leaveIn === 0) return 'Pars maintenant'
  return leaveIn <= 60 ? `Pars dans ${leaveIn} min` : ''
}

function walkText(leg: Leg, itinerary: Itinerary, destination: string) {
  const isFirst = leg === itinerary.legs[0]
  const isLast = leg === itinerary.legs.at(-1)
  if (isFirst || isLast || leg.from.name !== leg.to.name) {
    return `${duration(leg.duration)} à pied jusqu’à ${isLast ? destination : leg.to.name}`
  }
  return `Correspondance à ${leg.to.name}, ${duration(leg.duration)} à pied`
}

function rideDetail(ride: Ride, onLine: CardOptions['onLine']) {
  const direction = ride.terminus || ride.headsign
  const mission = ride.terminus && /^[A-Z]{4}$/.test(ride.headsign ?? '') ? ` (${ride.headsign})` : ''
  const node = h('li', { class: 'ride' },
    h('div', { class: 'stop' },
      h('span', { class: 'at' }, clock(ride.startTime, ride.scheduledStartTime)),
      h('strong', {}, ride.from.name),
      ride.from.track && h('span', { class: 'track' }, `Voie ${ride.from.track}`)),
    h('div', { class: 'through' },
      h('div', { class: 'lines' }, badge(lineOf(ride)),
        ride.lineId && h('button', { type: 'button', class: 'link', onclick: () => onLine(lineOf(ride)) }, 'Voir toute la ligne')),
      direction && h('p', {}, `Direction ${direction}${mission}`),
      h('p', { class: 'quiet' }, `${duration(ride.duration)}, ${ride.realTime ? 'temps réel' : 'horaire théorique'}`),
      ride.stops.length > 0 && h('details', { class: 'stops' },
        h('summary', {}, `${plural(ride.stops.length, 'arrêt')} ${ride.stops.length > 1 ? 'intermédiaires' : 'intermédiaire'}`),
        h('ul', {}, ride.stops.map((stop) => h('li', {}, h('span', { class: 'at' }, time(stop.time)), stop.name)))),
      ride.alerts.map((title) => h('p', { class: 'alert' }, title))),
    h('div', { class: 'stop' },
      h('span', { class: 'at' }, clock(ride.endTime, ride.scheduledEndTime)),
      h('strong', {}, ride.to.name),
      ride.to.track && h('span', { class: 'track' }, `Voie ${ride.to.track}`)))
  node.style.setProperty('--line', ride.color ?? 'currentColor')
  return node
}

export function card(itinerary: Itinerary, { destination, open, onMap, onLine }: CardOptions) {
  const key = keyOf(itinerary)
  const legs = rides(itinerary)
  const first = legs[0]!
  const last = legs.at(-1)!
  const cancelled = legs.some((leg) => leg.cancelled)
  const transfers = legs.length - 1
  const walk = walkSeconds(itinerary)
  const until = h('b', { class: 'until' }, cancelled && 'Supprimé')
  const node = h('details', { class: cancelled ? 'card cancelled' : 'card', open: open.has(key) },
    h('summary', {},
      h('div', { class: 'times' },
        h('div', {}, clock(first.startTime, first.scheduledStartTime)),
        h('div', { class: 'span', 'aria-hidden': 'true' }),
        h('div', { class: 'end' }, clock(last.endTime, last.scheduledEndTime))),
      h('div', { class: 'ends' }, h('span', {}, first.from.name), h('span', {}, last.to.name)),
      h('div', { class: 'lines' },
        legs.map((leg) => (leg.lineId ? lineButton(lineOf(leg), onLine) : badge(lineOf(leg)))),
        legs.some((leg) => leg.alerts.length) && h('span', { class: 'warn' }, 'Info trafic'), until),
      h('p', { class: 'meta' },
        h('span', {}, `${duration(itinerary.duration)} en tout`),
        h('span', {}, transfers ? plural(transfers, 'correspondance') : 'Direct'),
        walk > 0 && h('span', {}, `${duration(walk)} à pied`))),
    h('div', { class: 'detail' },
      isMappable(itinerary) && h('button', { type: 'button', class: 'more', onclick: () => onMap(itinerary) }, 'Voir sur la carte'),
      h('ol', { class: 'legs' },
        itinerary.legs.map((leg) => (isWalk(leg)
          ? h('li', { class: 'walk' }, h('span', { class: 'at' }, time(leg.startTime)),
            h('p', {}, walkText(leg, itinerary, destination)))
          : rideDetail(leg, onLine))),
        isWalk(itinerary.legs.at(-1)!) && h('li', { class: 'walk' },
          h('span', { class: 'at' }, time(itinerary.endTime)), h('p', {}, h('strong', {}, destination))))))
  node.addEventListener('toggle', () => { open[node.open ? 'add' : 'delete'](key) })
  if (!cancelled) {
    const tick = () => {
      until.textContent = countdown(itinerary)
      node.classList.toggle('gone', until.textContent === 'Parti')
    }
    ticks.push(tick)
    tick()
  }
  return node
}
