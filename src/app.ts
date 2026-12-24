import './style.css'
import { searchPlaces, searchTrips, type TripPage, type TripQuery } from './api.ts'
import { card, clearCountdowns, lineButton, updateCountdowns } from './card.ts'
import { $, h } from './dom.ts'
import {
  addDays, assignOthers, dayKey, dayLabel, duration, hour, keyOf, merge, modeName, parisToDate, refreshed, rides, simplify, time,
} from './lib.ts'
import { fetchLines } from './idfm.ts'
import { closeMap, isMapOpen, openLineMap, openTripMap } from './map-dialog.ts'
import {
  favorites, isFavorite, loadLines, loadOffline, loadTraffic, recents, remember, savedJourneys, saveLines, saveOffline, saveTraffic,
  toggleFavorite,
} from './store.ts'
import { trafficView } from './traffic-view.ts'
import { fetchTraffic } from './traffic.ts'
import type { FoundPlace, Itinerary, Line, Place, Trip } from './types.ts'

type Field = 'from' | 'to'
type Direction = 'earlier' | 'later'

interface LiveResults extends TripPage {
  offline: false
  query: TripQuery
  fetchedAt: number
  pages: number
}

interface SavedResults {
  offline: true
  itineraries: Itinerary[]
  fetchedAt: number
}

interface State {
  from: Place
  to: Place | null
  day: string
  moment: string
  directOnly: boolean
  editing: Field | null
  onTraffic: boolean
  suggestions: FoundPlace[]
  suggestError: boolean
  position: string | null
  results: LiveResults | SavedResults | null
  loading: 'all' | Direction | null
  error: 'position' | 'network' | null
}

class PositionError extends Error {}

const HERE: Place = { name: 'Ma position', place: 'here' }
const NOW = 'now'
const STALE_MS = 60_000
const TRAFFIC_STALE_MS = 10 * 60_000
const TRAFFIC_TOO_OLD_MS = 60 * 60_000
const DAYS_AHEAD = 14
const LINES_STALE_MS = 7 * 24 * 3600_000
const LINE_KINDS = ['RER', 'Métro', 'Train', 'Tram', 'Navette']
const MOMENTS = [
  ['05:00', 'Tôt · 5 h'], ['08:00', 'Matin · 8 h'], ['11:00', 'Midi · 11 h'],
  ['14:00', 'Après-midi · 14 h'], ['17:00', 'Fin de journée · 17 h'], ['20:00', 'Soir · 20 h'],
] as const

const content = $('content')
const inputs = { from: $<HTMLInputElement>('from'), to: $<HTMLInputElement>('to') }
const openCards = new Set<string>()

const state: State = {
  from: HERE, to: null, day: dayKey(Date.now()), moment: NOW, directOnly: false,
  editing: null, onTraffic: false, suggestions: [], suggestError: false, position: null,
  results: null, loading: null, error: null,
}
let searchRequest: AbortController | null = null
let suggestRequest: AbortController | null = null
let suggestTimer: number | undefined
let refreshedAt = 0
const trafficState = { loading: false, failed: false, triedAt: 0 }

const currentTrip = (): Trip | null => state.to && { from: state.from, to: state.to }
const cityOf = (place: Place) => (place.city && place.city !== place.name ? place.city : '')

/* Places */

function locate() {
  return new Promise<string>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(`${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`),
      ({ message }) => reject(new PositionError(message)),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    )
  })
}

async function resolvePlace({ place }: Place) {
  if (place !== HERE.place) return place
  state.position = await locate()
  return state.position
}

function edit(field: Field) {
  if (state.editing === field) return
  const other = field === 'from' ? 'to' : 'from'
  Object.assign(state, { editing: field, suggestions: [], suggestError: false })
  inputs[other].value = state[other]?.name ?? ''
  inputs[field].select()
  render()
}

function stopEditing() {
  clearTimeout(suggestTimer)
  suggestRequest?.abort()
  state.editing = null
  inputs.from.value = state.from.name
  inputs.to.value = state.to?.name ?? ''
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  render()
}

function choose({ name, city, place }: Place) {
  if (!state.editing) return
  state[state.editing] = { name, city, place }
  stopEditing()
  if (state.to) startTrip()
  else inputs.to.focus()
}

function suggest(field: Field) {
  clearTimeout(suggestTimer)
  suggestRequest?.abort()
  const text = inputs[field].value.trim()
  if (text.length < 2) {
    Object.assign(state, { suggestions: [], suggestError: false })
    render()
    return
  }
  suggestTimer = window.setTimeout(async () => {
    const request = suggestRequest = new AbortController()
    try {
      state.suggestions = await searchPlaces(text, state.position, request.signal)
      state.suggestError = false
    } catch (error) {
      if (request.signal.aborted) return
      console.error(error)
      state.suggestions = []
      state.suggestError = true
    }
    if (!request.signal.aborted && state.editing === field) render()
  }, 250)
}

/* Search */

function openTrip({ from, to }: Trip) {
  Object.assign(state, { from, to })
  stopEditing()
  startTrip()
}

function startTrip() {
  const trip = currentTrip()
  if (!trip) return
  if (history.state?.trip) history.replaceState({ trip: true }, '')
  else history.pushState({ trip: true }, '')
  remember(trip)
  Object.assign(state, { day: dayKey(Date.now()), moment: NOW, onTraffic: false })
  void search()
}

function goHome() {
  searchRequest?.abort()
  const onTraffic = Boolean(history.state?.traffic)
  Object.assign(state, { to: null, results: null, error: null, loading: null, onTraffic })
  stopEditing()
  refreshTrafficIfStale()
}

async function fetchTrips(trip: Trip, signal: AbortSignal): Promise<LiveResults> {
  const isNow = state.moment === NOW
  const { directOnly } = state
  const time = (isNow ? new Date() : parisToDate(state.day, state.moment)).toISOString()
  const query: TripQuery = { from: await resolvePlace(trip.from), to: await resolvePlace(trip.to), directOnly, time }
  const page = await searchTrips(query, signal)
  const fetchedAt = Date.now()
  if (isNow && !directOnly) saveOffline(trip, { itineraries: page.itineraries, fetchedAt })
  return { ...page, query, fetchedAt, pages: 1, offline: false }
}

async function search() {
  const trip = currentTrip()
  if (!trip) return
  searchRequest?.abort()
  const request = searchRequest = new AbortController()
  const isNow = state.moment === NOW
  Object.assign(state, { results: null, error: null, loading: 'all' })
  render()
  try {
    const results = await fetchTrips(trip, request.signal)
    if (request.signal.aborted) return
    state.results = results
    $('live').textContent = `${simplify(results.itineraries).length} trajets trouvés`
  } catch (error) {
    if (request.signal.aborted) return
    console.error(error)
    state.error = error instanceof PositionError && navigator.onLine ? 'position' : 'network'
    const saved = state.error === 'network' && isNow && !state.directOnly && loadOffline(trip)
    if (saved) state.results = { ...saved, offline: true }
  }
  state.loading = null
  render()
}

/** Updates the times in place, without clearing the screen. */
async function refresh() {
  const trip = currentTrip()
  const { results: old } = state
  if (!trip || !old) return
  searchRequest?.abort()
  const request = searchRequest = new AbortController()
  refreshedAt = Date.now()
  try {
    const fresh = await fetchTrips(trip, request.signal)
    if (request.signal.aborted) return
    const morePages = !old.offline && old.pages > 1
    state.results = {
      ...fresh,
      itineraries: refreshed(old.itineraries, fresh.itineraries, Date.now(), (i) => morePages || openCards.has(keyOf(i))),
      ...(morePages && { earlier: old.earlier, later: old.later, pages: old.pages }),
    }
    state.error = null
  } catch (error) {
    if (request.signal.aborted) return
    console.error(error)
    if (!(error instanceof PositionError)) state.error = 'network'
  }
  if (!state.editing && !isMapOpen()) render()
}

function refreshIfStale() {
  const { results } = state
  if (document.hidden || !results || state.editing || state.loading || state.moment !== NOW || isMapOpen()) return
  if (Date.now() - Math.max(results.fetchedAt, refreshedAt) > STALE_MS) void refresh()
}

async function loadMore(direction: Direction) {
  const { results } = state
  if (!results || results.offline) return
  searchRequest?.abort()
  const request = searchRequest = new AbortController()
  Object.assign(state, { loading: direction, error: null })
  render()
  const heightBefore = document.documentElement.scrollHeight
  try {
    const page = await searchTrips(results.query, request.signal, results[direction] ?? undefined)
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

/* Views */

function row(title: string, detail: string, onclick: () => void) {
  return h('li', {}, h('button', { type: 'button', class: 'row', onclick }, h('strong', {}, title), h('span', {}, detail)))
}

function knownPlaces() {
  const places = [...favorites(), ...recents()].flatMap((trip) => [trip.to, trip.from])
  return [...new Map(places.filter(({ place }) => place !== HERE.place).map((place) => [place.place, place])).values()]
}

function suggestionsView(field: Field) {
  const typed = inputs[field].value.trim()
  const searching = typed.length >= 2 && typed !== state[field]?.name
  const rows = searching
    ? state.suggestions.map((place) => {
      const modes = [...new Set(place.modes.map(modeName))].join(', ')
      const kind = { STOP: modes || 'Arrêt', ADDRESS: 'Adresse', PLACE: 'Lieu' }[place.kind]
      return row(place.name, [cityOf(place), kind].filter(Boolean).join(' · '), () => choose(place))
    })
    : [
      row(HERE.name, 'Utiliser la position du téléphone', () => choose(HERE)),
      ...knownPlaces().map((place) => row(place.name, cityOf(place), () => choose(place))),
    ]
  return [
    h('div', { class: 'bar' },
      h('h2', {}, field === 'from' ? 'Départ' : 'Arrivée'),
      h('button', { type: 'button', class: 'link', onclick: stopEditing }, 'Annuler')),
    state.suggestError
      && h('p', { class: 'note' }, 'La recherche de lieux ne répond pas. Vérifie ta connexion et réessaie.'),
    h('ul', { class: 'rows' }, rows),
  ]
}

function tripList(title: string, trips: Trip[]) {
  return trips.length > 0 && h('section', {},
    h('h2', {}, title),
    h('ul', { class: 'rows' }, trips.map((trip) => row(trip.to.name, `Depuis ${trip.from.name}`, () => openTrip(trip)))))
}

function homeView() {
  const others = recents().filter((trip) => !isFavorite(trip))
  const isNew = !favorites().length && !others.length
  return [
    isNew && h('p', { class: 'empty' }, 'Indique où tu vas : tous les départs à venir s’affichent, les uns après les autres.'),
    tripList('Favoris', favorites()),
    tripList('Trajets récents', others),
    h('ul', { class: 'rows entry' }, row('État du trafic', 'Tes lignes et les perturbations en cours', openTraffic)),
    linesView(),
  ]
}

function linesView() {
  const lines = loadLines()?.lines ?? []
  return lines.length > 0 && h('section', {},
    h('h2', {}, 'Plans des lignes'),
    h('dl', { class: 'plans' }, LINE_KINDS.map((kind) => h('div', {},
      h('dt', {}, kind),
      h('dd', {}, lines.filter((line) => line.kind === kind).map((line) => lineButton(line, showLine, true)))))))
}

/** Older notices would be misleading. */
function knownTraffic() {
  const traffic = loadTraffic()
  return traffic && Date.now() - traffic.fetchedAt < TRAFFIC_TOO_OLD_MS ? traffic : null
}

function openTraffic() {
  history.pushState({ traffic: true }, '')
  state.onTraffic = true
  render()
  scrollTo(0, 0)
  refreshTrafficIfStale()
}

const trafficPage = () => trafficView({
  ...trafficState,
  traffic: knownTraffic(),
  lines: loadLines()?.lines ?? [],
  journeys: savedJourneys(),
  onLine: showLine,
  onRefresh: () => { void refreshTraffic() },
  onClose: () => history.back(),
})

const isTrafficShown = () => state.onTraffic && !state.editing && !isMapOpen()

async function refreshTraffic() {
  if (trafficState.loading) return
  Object.assign(trafficState, { loading: true, failed: false, triedAt: Date.now() })
  if (isTrafficShown()) render()
  try {
    saveTraffic(await fetchTraffic(savedJourneys()))
  } catch (error) {
    console.error(error)
    trafficState.failed = true
  }
  trafficState.loading = false
  if (isTrafficShown()) render()
}

function refreshTrafficIfStale() {
  if (document.hidden || !isTrafficShown()) return
  if (Date.now() - Math.max(loadTraffic()?.fetchedAt ?? 0, trafficState.triedAt) > TRAFFIC_STALE_MS) void refreshTraffic()
}

async function refreshLines() {
  if (Date.now() - (loadLines()?.fetchedAt ?? 0) < LINES_STALE_MS) return
  try {
    saveLines({ lines: await fetchLines(), fetchedAt: Date.now() })
    if (!state.to && !state.editing) render()
  } catch (error) {
    console.error(error)
  }
}

function showLine(line: Line) {
  history.pushState({ ...history.state, map: true }, '')
  const traffic = loadTraffic()
  const isFresh = traffic && Date.now() - traffic.fetchedAt < TRAFFIC_STALE_MS
  void openLineMap(line, isFresh ? traffic.lines[line.id] : undefined)
}

function showOnMap(itinerary: Itinerary) {
  const trip = currentTrip()
  if (!trip) return
  history.pushState({ trip: true, map: true }, '')
  void openTripMap(itinerary, trip, state.results?.offline === false ? state.results.query : null)
}

function timeline(itineraries: Itinerary[], trip: Trip) {
  const today = dayKey(Date.now())
  const others = assignOthers(itineraries)
  const nodes: HTMLElement[] = []
  let lastDay = today
  let lastSlot = ''
  for (const itinerary of itineraries) {
    const start = rides(itinerary)[0]!.startTime
    const day = dayKey(start)
    const slot = `${day} ${hour(start)}`
    if (slot !== lastSlot) {
      nodes.push(h('h3', {}, `${day === lastDay ? '' : `${dayLabel(day, today, true)}, `}${Number(hour(start))} h`))
      lastSlot = slot
      lastDay = day
    }
    nodes.push(card(itinerary, {
      destination: trip.to.name, open: openCards, others: others.get(itinerary) ?? [], onMap: showOnMap, onLine: showLine,
    }))
  }
  return nodes
}

function errorNote() {
  const { error, results } = state
  if (error === 'position') {
    return h('div', { class: 'note' },
      h('p', {}, 'Ta position n’est pas disponible. Autorise la localisation, ou choisis un lieu.'),
      h('button', {
        type: 'button', class: 'more',
        onclick: () => inputs[state.from.place === HERE.place ? 'from' : 'to'].focus(),
      }, 'Choisir un lieu'))
  }
  if (results?.offline) {
    const day = dayLabel(dayKey(results.fetchedAt), dayKey(Date.now()), true).toLowerCase()
    return h('p', { class: 'note' },
      `Pas de connexion. Voici les horaires relevés ${day} à ${time(results.fetchedAt)}, sans mise à jour depuis.`)
  }
  return error && h('div', { class: 'note' },
    h('p', {}, 'Les horaires ne répondent pas. Vérifie ta connexion.'),
    !results && h('button', { type: 'button', class: 'more', onclick: search }, 'Réessayer'))
}

function moreButton(direction: Direction, label: string) {
  const { results, loading } = state
  return results && !results.offline && results[direction] && h('button', {
    type: 'button', class: 'more', disabled: loading !== null, onclick: () => loadMore(direction),
  }, loading === direction ? 'Recherche…' : label)
}

function resultsView(trip: Trip) {
  const { results, loading } = state
  const starred = isFavorite(trip)
  const top = [
    h('div', { class: 'bar' },
      h('button', {
        type: 'button', class: 'link', 'aria-pressed': String(starred),
        onclick: () => { toggleFavorite(trip); render() },
      }, starred ? '★ Favori' : '☆ Ajouter aux favoris'),
      results && h('button', { type: 'button', class: 'link', onclick: search },
        `Relevé à ${time(results.fetchedAt)} · Actualiser`)),
    errorNote(),
  ]
  if (loading === 'all') return [...top, ...Array.from({ length: 4 }, () => h('div', { class: 'card ghost' }))]
  if (!results) return top

  const itineraries = simplify(results.itineraries)
  return [
    ...top,
    moreButton('earlier', 'Voir les départs plus tôt'),
    !results.offline && results.walk && h('p', { class: 'note' }, `À pied, compte ${duration(results.walk)}.`),
    ...timeline(itineraries, trip),
    !itineraries.length && h('p', { class: 'empty' }, state.directOnly
      ? 'Aucun trajet direct sur cette période. Retire le filtre « Direct » ou regarde plus tard.'
      : 'Aucun trajet sur cette période.'),
    moreButton('later', 'Voir les départs suivants'),
  ]
}

function renderWhen() {
  const [when, days, moments] = [$('when'), $('days'), $('moments')]
  when.hidden = !state.to || state.editing !== null
  if (when.hidden) return
  const today = dayKey(Date.now())
  const chip = (label: string, pressed: boolean, changes: Partial<State>) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(pressed),
    onclick: () => { Object.assign(state, changes); void search() },
  }, label)
  const momentFor = (day: string) => {
    if (day === today) return NOW
    return state.moment === NOW ? '08:00' : state.moment
  }
  const [daysScroll, momentsScroll] = [days.scrollLeft, moments.scrollLeft]
  days.replaceChildren(...Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i))
    .map((day) => chip(dayLabel(day, today), day === state.day, { day, moment: momentFor(day) })))
  moments.replaceChildren(
    chip('Direct', state.directOnly, { directOnly: !state.directOnly }),
    ...(state.day === today ? [chip('Maintenant', state.moment === NOW, { moment: NOW })] : []),
    ...MOMENTS.map(([moment, label]) => chip(label, state.moment === moment, { moment })))
  days.scrollLeft = daysScroll
  moments.scrollLeft = momentsScroll
}

function view() {
  if (state.editing) return suggestionsView(state.editing)
  const trip = currentTrip()
  if (trip) return resultsView(trip)
  return state.onTraffic ? trafficPage() : homeView()
}

function render() {
  clearCountdowns()
  renderWhen()
  content.replaceChildren(...view().filter((node) => node instanceof Node))
  $<HTMLButtonElement>('swap').disabled = !state.to
}

/* Events */

for (const field of ['from', 'to'] as const) {
  inputs[field].addEventListener('focus', () => edit(field))
  inputs[field].addEventListener('input', () => { edit(field); render(); suggest(field) })
  inputs[field].addEventListener('keydown', (event) => { if (event.key === 'Escape') stopEditing() })
}
$('trip').addEventListener('submit', (event) => {
  event.preventDefault()
  if (state.suggestions[0]) choose(state.suggestions[0])
})
$('swap').addEventListener('click', () => { if (state.to) openTrip({ from: state.to, to: state.from }) })

$('map-close').addEventListener('click', () => history.back())
$('map').addEventListener('cancel', (event) => { event.preventDefault(); history.back() })
addEventListener('popstate', () => {
  if (isMapOpen()) {
    closeMap()
    render()
  } else if (!history.state?.trip) goHome()
})

setInterval(() => { updateCountdowns(); refreshIfStale(); refreshTrafficIfStale() }, 15_000)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  updateCountdowns()
  refreshIfStale()
  refreshTrafficIfStale()
})
addEventListener('online', () => { if (state.results?.offline) void search() })

if (history.state) history.replaceState(null, '')
inputs.from.value = state.from.name
render()
void refreshLines()
if (import.meta.env.PROD) void navigator.serviceWorker?.register('./sw.js')
