import {
  addDays, dayKey, dayLabel, duration, hour, isWalk, keyOf, merge, minutesLate, modeName,
  parisToDate, rides, simplify, time, vehicle, walkSeconds,
} from './lib.js'
import { searchPlaces, searchTrips } from './api.js'
import {
  favorites, isFavorite, loadOffline, recents, remember, saveOffline, toggleFavorite,
} from './store.js'

const HERE = { name: 'Ma position', place: 'here' }
const STALE_MS = 60_000
const MOMENTS = [
  ['05:00', 'Tôt · 5 h'], ['08:00', 'Matin · 8 h'], ['11:00', 'Midi · 11 h'],
  ['14:00', 'Après-midi · 14 h'], ['17:00', 'Fin de journée · 17 h'], ['20:00', 'Soir · 20 h'],
]

const $ = (id) => document.getElementById(id)
const content = $('content')

const state = {
  from: HERE, to: null, day: null, moment: 'now', directOnly: false,
  editing: null, suggestions: [], suggestError: false,
  position: null,
  results: null, loading: null, error: null,
  open: new Set(),
}
let searchRequest = null
let suggestRequest = null
let suggestTimer = null
let ticks = []

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (key === 'class') node.className = value
    else node.setAttribute(key, value === true ? '' : value)
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false))
  return node
}

const announce = (text) => { $('live').textContent = text }

/* Places */

function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('position'))
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(`${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`),
      () => reject(new Error('position')),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    )
  })
}

async function resolvePlace(place) {
  if (place.place !== HERE.place) return place.place
  state.position = await locate()
  return state.position
}

function edit(field) {
  if (state.editing === field) return
  state.editing = field
  state.suggestions = []
  state.suggestError = false
  $(field === 'from' ? 'to' : 'from').value = state[field === 'from' ? 'to' : 'from']?.name ?? ''
  $(field).select()
  render()
}

function stopEditing() {
  clearTimeout(suggestTimer)
  suggestRequest?.abort()
  state.editing = null
  $('from').value = state.from?.name ?? ''
  $('to').value = state.to?.name ?? ''
  document.activeElement?.blur()
  render()
}

function choose(place) {
  const field = state.editing
  const { name, city } = place
  state[field] = { name, city, place: place.place }
  stopEditing()
  if (state.from && state.to) startTrip()
  else $(state.from ? 'to' : 'from').focus()
}

function suggest(field) {
  clearTimeout(suggestTimer)
  suggestRequest?.abort()
  const text = $(field).value.trim()
  if (text.length < 2) {
    state.suggestions = []
    state.suggestError = false
    return render()
  }
  suggestTimer = setTimeout(async () => {
    const request = suggestRequest = new AbortController()
    try {
      state.suggestions = await searchPlaces(text, state.position, request.signal)
      state.suggestError = false
    } catch (error) {
      if (request.signal.aborted) return
      state.suggestions = []
      state.suggestError = true
    }
    if (!request.signal.aborted && state.editing === field) render()
  }, 250)
}

/* Search */

const currentTrip = () => ({ from: state.from, to: state.to })

function openTrip({ from, to }) {
  Object.assign(state, { from, to })
  stopEditing()
  startTrip()
}

function startTrip() {
  if (history.state?.trip) history.replaceState({ trip: true }, '')
  else history.pushState({ trip: true }, '')
  remember(currentTrip())
  Object.assign(state, { day: dayKey(Date.now()), moment: 'now' })
  search()
}

function goHome() {
  searchRequest?.abort()
  Object.assign(state, { to: null, results: null, error: null, loading: null })
  stopEditing()
}

async function search() {
  searchRequest?.abort()
  const request = searchRequest = new AbortController()
  const trip = currentTrip()
  const isNow = state.moment === 'now'
  Object.assign(state, { results: null, error: null, loading: 'all' })
  render()
  try {
    const [from, to] = [await resolvePlace(trip.from), await resolvePlace(trip.to)]
    if (request.signal.aborted) return
    const query = {
      from, to, directOnly: state.directOnly,
      time: (isNow ? new Date() : parisToDate(state.day, state.moment)).toISOString(),
    }
    const page = await searchTrips(query, request.signal)
    state.results = { ...page, query, fetchedAt: Date.now(), pages: 1 }
    if (isNow && !state.directOnly) {
      saveOffline(trip, { itineraries: page.itineraries, fetchedAt: state.results.fetchedAt })
    }
    announce(`${simplify(page.itineraries).length} trajets trouvés`)
  } catch (error) {
    if (request.signal.aborted) return
    console.error(error)
    state.error = error.message === 'position' && navigator.onLine ? 'position' : 'network'
    const saved = state.error === 'network' && isNow && !state.directOnly && loadOffline(trip)
    if (saved) state.results = { ...saved, offline: true }
  }
  state.loading = null
  render()
}

async function loadMore(direction) {
  const { results } = state
  const request = searchRequest = new AbortController()
  state.loading = direction
  state.error = null
  render()
  const heightBefore = document.documentElement.scrollHeight
  try {
    const page = await searchTrips({ ...results.query, cursor: results[direction] }, request.signal)
    results.itineraries = merge(results.itineraries, page.itineraries)
    results[direction] = page[direction]
    results.pages += 1
  } catch (error) {
    if (request.signal.aborted) return
    console.error(error)
    state.error = 'network'
  }
  state.loading = null
  render()
  if (direction === 'earlier') scrollBy(0, document.documentElement.scrollHeight - heightBefore)
}

/* Rendering */

function placeButton(place, detail) {
  return h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => choose(place) },
    h('strong', {}, place.name), h('span', {}, detail)))
}

function renderSuggestions() {
  const typed = $(state.editing).value.trim()
  const untouched = typed === (state[state.editing]?.name ?? '')
  const searching = typed.length >= 2 && !untouched
  const rows = []
  if (!searching) {
    rows.push(placeButton(HERE, 'Utiliser la position du téléphone'))
    const known = [...favorites(), ...recents()].flatMap((trip) => [trip.to, trip.from])
    const seen = new Set([HERE.place])
    for (const place of known) {
      if (seen.has(place.place)) continue
      seen.add(place.place)
      rows.push(placeButton(place, place.city !== place.name ? place.city ?? '' : ''))
    }
  } else {
    for (const place of state.suggestions) {
      const modes = [...new Set(place.modes.map(modeName))].join(', ')
      const kind = { STOP: modes || 'Arrêt', ADDRESS: 'Adresse', PLACE: 'Lieu' }[place.kind]
      rows.push(placeButton(place, [place.city !== place.name && place.city, kind].filter(Boolean).join(' · ')))
    }
  }
  return [
    h('div', { class: 'bar' },
      h('h2', {}, state.editing === 'from' ? 'Départ' : 'Arrivée'),
      h('button', { type: 'button', class: 'link', onclick: stopEditing }, 'Annuler')),
    state.suggestError && h('p', { class: 'note' }, 'La recherche de lieux ne répond pas. Vérifie ta connexion et réessaie.'),
    h('ul', { class: 'rows' }, rows),
  ]
}

function tripList(title, trips) {
  if (!trips.length) return null
  return h('section', {},
    h('h2', {}, title),
    h('ul', { class: 'rows' }, trips.map((trip) => h('li', {},
      h('button', { type: 'button', class: 'row', onclick: () => openTrip(trip) },
        h('strong', {}, trip.to.name), h('span', {}, `Depuis ${trip.from.name}`))))))
}

function renderHome() {
  const others = recents().filter((trip) => !isFavorite(trip))
  if (!favorites().length && !others.length) {
    return [h('p', { class: 'empty' }, 'Indique où tu vas : tous les départs à venir s’affichent, les uns après les autres.')]
  }
  return [tripList('Favoris', favorites()), tripList('Trajets récents', others)]
}

function badge(leg) {
  const node = h('span', { class: 'badge' }, h('small', {}, vehicle(leg)), leg.line)
  if (leg.color && leg.textColor) {
    node.style.background = leg.color
    node.style.color = leg.textColor
  }
  return node
}

function clock(actual, scheduled) {
  const late = minutesLate(actual, scheduled)
  return [
    h('time', { datetime: actual }, time(actual)),
    late !== 0 && h('span', { class: late > 0 ? 'late' : 'early' }, `${late > 0 ? '+' : '−'}${Math.abs(late)} min`),
  ]
}

function countdown(itinerary) {
  const leaveIn = Math.floor((Date.parse(itinerary.startTime) - Date.now()) / 60000)
  const boardIn = Math.floor((Date.parse(rides(itinerary)[0].startTime) - Date.now()) / 60000)
  if (boardIn < 0) return 'Parti'
  if (leaveIn < 0) return `Départ dans ${boardIn} min`
  if (leaveIn === 0) return 'Pars maintenant'
  return leaveIn <= 60 ? `Pars dans ${leaveIn} min` : null
}

function legDetail(leg, itinerary) {
  const first = leg === itinerary.legs[0]
  const last = leg === itinerary.legs.at(-1)
  if (isWalk(leg)) {
    const target = last ? state.to.name : leg.to.name
    return h('li', { class: 'walk' },
      h('span', { class: 'at' }, time(leg.startTime)),
      h('p', {}, first || leg.from.name !== leg.to.name || last
        ? `${duration(leg.duration)} à pied jusqu’à ${target}`
        : `Correspondance à ${leg.to.name}, ${duration(leg.duration)} à pied`))
  }
  const direction = leg.terminus || leg.headsign
  const mission = leg.terminus && /^[A-Z]{4}$/.test(leg.headsign ?? '') ? ` (${leg.headsign})` : ''
  const line = h('li', { class: 'ride' },
    h('div', { class: 'stop' }, h('span', { class: 'at' }, clock(leg.startTime, leg.scheduledStartTime)),
      h('strong', {}, leg.from.name), leg.from.track && h('span', { class: 'track' }, `Voie ${leg.from.track}`)),
    h('div', { class: 'through' }, badge(leg),
      direction && h('p', {}, `Direction ${direction}${mission}`),
      h('p', { class: 'quiet' }, `${duration(leg.duration)}${leg.realTime ? ', temps réel' : ', horaire théorique'}`),
      leg.stops.length > 0 && h('details', { class: 'stops' },
        h('summary', {}, `${leg.stops.length} arrêt${leg.stops.length > 1 ? 's' : ''} intermédiaire${leg.stops.length > 1 ? 's' : ''}`),
        h('ul', {}, leg.stops.map((stop) => h('li', {}, h('span', { class: 'at' }, time(stop.time)), stop.name)))),
      leg.alerts.map((title) => h('p', { class: 'alert' }, title))),
    h('div', { class: 'stop' }, h('span', { class: 'at' }, clock(leg.endTime, leg.scheduledEndTime)),
      h('strong', {}, leg.to.name), leg.to.track && h('span', { class: 'track' }, `Voie ${leg.to.track}`)))
  line.style.setProperty('--line', leg.color ?? 'currentColor')
  return line
}

function card(itinerary) {
  const key = keyOf(itinerary)
  const legs = rides(itinerary)
  const first = legs[0]
  const last = legs.at(-1)
  const cancelled = legs.some((leg) => leg.cancelled)
  const transfers = legs.length - 1
  const walk = walkSeconds(itinerary)
  const node = h('details', {
    class: `card${cancelled ? ' cancelled' : ''}`,
    open: state.open.has(key),
  },
  h('summary', {},
    h('div', { class: 'times' },
      h('div', {}, clock(first.startTime, first.scheduledStartTime)),
      h('div', { class: 'span', 'aria-hidden': 'true' }),
      h('div', { class: 'end' }, clock(last.endTime, last.scheduledEndTime))),
    h('div', { class: 'ends' }, h('span', {}, first.from.name), h('span', {}, last.to.name)),
    h('div', { class: 'lines' }, legs.map(badge),
      legs.some((leg) => leg.alerts.length) && h('span', { class: 'warn' }, 'Info trafic'),
      h('b', { class: 'until' }, cancelled ? 'Supprimé' : '')),
    h('p', { class: 'meta' },
      h('span', {}, `${duration(itinerary.duration)} en tout`),
      h('span', {}, transfers ? `${transfers} correspondance${transfers > 1 ? 's' : ''}` : 'Direct'),
      walk > 0 && h('span', {}, `${duration(walk)} à pied`))),
  h('ol', { class: 'legs' }, itinerary.legs.map((leg) => legDetail(leg, itinerary)),
    isWalk(itinerary.legs.at(-1)) && h('li', { class: 'walk' },
      h('span', { class: 'at' }, time(itinerary.endTime)), h('p', {}, h('strong', {}, state.to.name)))))
  node.addEventListener('toggle', () => state.open[node.open ? 'add' : 'delete'](key))
  if (!cancelled) {
    const tick = () => {
      const text = countdown(itinerary)
      node.querySelector('.until').textContent = text ?? ''
      node.classList.toggle('gone', text === 'Parti')
    }
    ticks.push(tick)
    tick()
  }
  return node
}

function moreButton(direction, label) {
  if (!state.results[direction]) return null
  const busy = state.loading === direction
  return h('button', { type: 'button', class: 'more', disabled: Boolean(state.loading), onclick: () => loadMore(direction) },
    busy ? 'Recherche…' : label)
}

function timeline(itineraries) {
  const today = dayKey(Date.now())
  const nodes = []
  let lastDay = today
  let lastHour = null
  for (const itinerary of itineraries) {
    const start = rides(itinerary)[0].startTime
    const day = dayKey(start)
    const slot = `${day} ${hour(start)}`
    if (slot !== lastHour) {
      const prefix = day !== lastDay ? `${dayLabel(day, today, true)}, ` : ''
      nodes.push(h('h3', {}, `${prefix}${Number(hour(start))} h`))
      lastHour = slot
      lastDay = day
    }
    nodes.push(card(itinerary))
  }
  return nodes
}

function renderResults() {
  const { results, error, loading } = state
  const trip = currentTrip()
  const nodes = [h('div', { class: 'bar' },
    h('button', {
      type: 'button', class: 'link', 'aria-pressed': String(isFavorite(trip)),
      onclick: () => { toggleFavorite(trip); render() },
    }, isFavorite(trip) ? '★ Favori' : '☆ Ajouter aux favoris'),
    results && h('button', { type: 'button', class: 'link', onclick: search },
      `Relevé à ${time(results.fetchedAt)} · Actualiser`))]

  if (error === 'position') {
    nodes.push(h('div', { class: 'note' },
      h('p', {}, 'Ta position n’est pas disponible. Autorise la localisation, ou choisis un lieu.'),
      h('button', { type: 'button', class: 'more', onclick: () => $(state.from.place === HERE.place ? 'from' : 'to').focus() }, 'Choisir un lieu')))
  } else if (error && results?.offline) {
    const day = dayLabel(dayKey(results.fetchedAt), dayKey(Date.now()), true).toLowerCase()
    nodes.push(h('p', { class: 'note' }, `Pas de connexion. Voici les horaires relevés ${day} à ${time(results.fetchedAt)}, sans mise à jour depuis.`))
  } else if (error) {
    nodes.push(h('div', { class: 'note' }, h('p', {}, 'Les horaires ne répondent pas. Vérifie ta connexion.'),
      !results && h('button', { type: 'button', class: 'more', onclick: search }, 'Réessayer')))
  }

  if (loading === 'all') nodes.push(...Array.from({ length: 4 }, () => h('div', { class: 'card ghost' })))
  if (!results) return nodes

  const itineraries = simplify(results.itineraries)
  nodes.push(moreButton('earlier', 'Voir les départs plus tôt'))
  if (results.walk) nodes.push(h('p', { class: 'note' }, `À pied, compte ${duration(results.walk)}.`))
  if (itineraries.length) nodes.push(...timeline(itineraries))
  else {
    nodes.push(h('p', { class: 'empty' }, state.directOnly
      ? 'Aucun trajet direct sur cette période. Retire le filtre « Direct » ou regarde plus tard.'
      : 'Aucun trajet sur cette période.'))
  }
  nodes.push(moreButton('later', 'Voir les départs suivants'))
  return nodes
}

function chip(label, pressed, onclick) {
  return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(pressed), onclick }, label)
}

function renderWhen() {
  const visible = Boolean(state.to && state.from && !state.editing)
  $('when').hidden = !visible
  if (!visible) return
  const today = dayKey(Date.now())
  const update = (changes) => () => { Object.assign(state, changes); search() }
  const scroll = [$('days').scrollLeft, $('moments').scrollLeft]
  $('days').replaceChildren(...Array.from({ length: 14 }, (_, i) => addDays(today, i)).map((day) =>
    chip(dayLabel(day, today), day === state.day, update({
      day, moment: day === today ? 'now' : state.moment === 'now' ? '08:00' : state.moment,
    }))))
  $('moments').replaceChildren(
    chip('Direct', state.directOnly, update({ directOnly: !state.directOnly })),
    ...(state.day === today ? [chip('Maintenant', state.moment === 'now', update({ moment: 'now' }))] : []),
    ...MOMENTS.map(([value, label]) => chip(label, state.moment === value, update({ moment: value }))))
  ;[$('days').scrollLeft, $('moments').scrollLeft] = scroll
}

function render() {
  ticks = []
  renderWhen()
  const nodes = state.editing ? renderSuggestions() : state.to && state.from ? renderResults() : renderHome()
  content.replaceChildren(...nodes.filter(Boolean))
  $('swap').disabled = !state.to
}

/* Events */

for (const field of ['from', 'to']) {
  $(field).addEventListener('focus', () => edit(field))
  $(field).addEventListener('input', () => { edit(field); render(); suggest(field) })
  $(field).addEventListener('keydown', (event) => { if (event.key === 'Escape') stopEditing() })
}
$('trip').addEventListener('submit', (event) => {
  event.preventDefault()
  if (state.editing && state.suggestions[0]) choose(state.suggestions[0])
})
$('swap').addEventListener('click', () => openTrip({ from: state.to, to: state.from }))
addEventListener('popstate', goHome)

setInterval(() => ticks.forEach((tick) => tick()), 15_000)
document.addEventListener('visibilitychange', () => {
  const { results } = state
  if (document.hidden) return
  ticks.forEach((tick) => tick())
  if (!results || state.editing || state.loading || state.moment !== 'now') return
  if (results.offline || (results.pages === 1 && Date.now() - results.fetchedAt > STALE_MS)) search()
})
addEventListener('online', () => { if (state.results?.offline) search() })

if (history.state?.trip) history.replaceState(null, '')
$('from').value = state.from.name
render()
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js')
