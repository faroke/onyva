import './style.css'
import { searchPlaces, searchTrips, type TripPage, type TripQuery } from './api.ts'
import { card, clearCountdowns, lineButton, updateCountdowns } from './card.ts'
import { $, h } from './dom.ts'
import {
  addDays, assignOthers, dayKey, dayLabel, duration, hour, keyOf, merge, modeName, parisToDate, refreshed, rides, simplify, time,
} from './lib.ts'
import { dropsView } from './drop-view.ts'
import { findDrops, type DropResult } from './drop.ts'
import { fetchLines } from './idfm.ts'
import { closeMap, isMapOpen, openLineMap, openTripMap } from './map-dialog.ts'
import {
  driverPlaces, favorites, isFavorite, loadLines, loadOffline, loadTraffic, recents, remember, rememberDriver, savedJourneys,
  saveLines, saveOffline, saveSession, saveTraffic, takeSession, toggleFavorite,
} from './store.ts'
import { trafficView } from './traffic-view.ts'
import { fetchTraffic } from './traffic.ts'
import type { FoundPlace, Itinerary, Line, Place, Trip } from './types.ts'

declare const __BUILD__: string

type Field = 'from' | 'to' | 'driver'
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

interface DropResults extends DropResult {
  from: string
  to: string
  fetchedAt: number
}

/** Where each page of the browser history was. */
interface Page {
  trip?: Trip
  drop?: Pick<State, 'from' | 'to' | 'driver'>
  traffic?: boolean
  map?: boolean
}

type MapView = { line: Line } | { itinerary: Itinerary, trip: Trip, query: TripQuery | null }

interface State {
  from: Place
  to: Place | null
  /** Looking for a stop where the driver could drop the user off. */
  onDrop: boolean
  driver: Place | null
  drops: DropResults | null
  day: string
  moment: string
  directOnly: boolean
  editing: Field | null
  onTraffic: boolean
  map: MapView | null
  suggestions: FoundPlace[]
  suggestError: boolean
  position: string | null
  results: LiveResults | SavedResults | null
  loading: 'all' | Direction | null
  error: 'position' | 'network' | null
}

const KEPT = ['from', 'to', 'onDrop', 'driver', 'drops', 'day', 'moment', 'directOnly', 'onTraffic', 'map', 'results'] as const

/** The screen as it was left, because phones stop the apps they keep in the background. */
interface Session {
  build: string
  page: Page | null
  kept: Pick<State, typeof KEPT[number]>
  open: string[]
  scroll: number
  savedAt: number
}

class PositionError extends Error {}

const HERE: Place = { name: 'Ma position', place: 'here' }
const NOW = 'now'
const STALE_MS = 60_000
const TRAFFIC_STALE_MS = 10 * 60_000
const TRAFFIC_TOO_OLD_MS = 60 * 60_000
const DROPS_TIMEOUT_MS = 30_000
const SESSION_TOO_OLD_MS = 2 * 3600_000
const DAYS_AHEAD = 14
const LINES_STALE_MS = 7 * 24 * 3600_000
const LINE_KINDS = ['RER', 'Métro', 'Train', 'Tram', 'Navette']
const MOMENTS = [
  ['05:00', 'Tôt · 5 h'], ['08:00', 'Matin · 8 h'], ['11:00', 'Midi · 11 h'],
  ['14:00', 'Après-midi · 14 h'], ['17:00', 'Fin de journée · 17 h'], ['20:00', 'Soir · 20 h'],
] as const

const content = $('content')
const FIELDS = ['from', 'to', 'driver'] as const
const inputs = {
  from: $<HTMLInputElement>('from'), to: $<HTMLInputElement>('to'), driver: $<HTMLInputElement>('driver'),
}
const openCards = new Set<string>()

const state: State = {
  from: HERE, to: null, onDrop: false, driver: null, drops: null, day: dayKey(Date.now()), moment: NOW, directOnly: false,
  editing: null, onTraffic: false, map: null, suggestions: [], suggestError: false, position: null,
  results: null, loading: null, error: null,
}
let searchRequest: AbortController | null = null
let suggestRequest: AbortController | null = null
let suggestTimer: number | undefined
let refreshedAt = 0
const trafficState = { loading: false, failed: false, triedAt: 0 }

const page = () => (history.state ?? {}) as Page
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
  Object.assign(state, { editing: field, suggestions: [], suggestError: false })
  for (const other of FIELDS) if (other !== field) inputs[other].value = state[other]?.name ?? ''
  inputs[field].select()
  render()
}

function stopEditing() {
  clearTimeout(suggestTimer)
  suggestRequest?.abort()
  state.editing = null
  for (const field of FIELDS) inputs[field].value = state[field]?.name ?? ''
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  render()
}

function choose({ name, city, place }: Place) {
  if (!state.editing) return
  state[state.editing] = { name, city, place }
  stopEditing()
  if (!state.to) inputs.to.focus()
  else if (state.onDrop) startDrop()
  else startTrip()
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
  if (page().trip) history.replaceState({ trip }, '')
  else history.pushState({ trip }, '')
  remember(trip)
  Object.assign(state, { day: dayKey(Date.now()), moment: NOW, onTraffic: false, onDrop: false })
  void search()
}

function goHome() {
  searchRequest?.abort()
  const onTraffic = Boolean(page().traffic)
  Object.assign(state, { to: null, onDrop: false, driver: null, results: null, error: null, loading: null, onTraffic })
  stopEditing()
  refreshTrafficIfStale()
}

const departure = () => (state.moment === NOW ? new Date() : parisToDate(state.day, state.moment))

async function fetchTrips(trip: Trip, signal: AbortSignal): Promise<LiveResults> {
  const isNow = state.moment === NOW
  const { directOnly } = state
  const time = departure().toISOString()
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

function openDrop() {
  searchRequest?.abort()
  Object.assign(state, { onDrop: true, drops: null, results: null, error: null, loading: null, day: dayKey(Date.now()), moment: NOW })
  const { from, to, driver } = state
  history.pushState({ drop: { from, to, driver } }, '')
  stopEditing()
  scrollTo(0, 0)
  inputs[to ? 'driver' : 'to'].focus()
}

function startDrop() {
  const { from, to, driver } = state
  history.replaceState({ drop: { from, to, driver } }, '')
  if (!driver) {
    inputs.driver.focus()
    return
  }
  rememberDriver(driver)
  void searchDrops()
}

async function searchDrops() {
  const { from, to, driver } = state
  if (!to || !driver) return
  searchRequest?.abort()
  const request = searchRequest = new AbortController()
  Object.assign(state, { drops: null, error: null, loading: 'all' })
  render()
  try {
    const query = {
      from: await resolvePlace(from), to: await resolvePlace(to), driver: await resolvePlace(driver),
      toName: to.name, driverName: driver.name, time: departure().getTime(),
    }
    const show = (result: DropResult) => {
      if (request.signal.aborted) return
      state.drops = { ...result, from: query.from, to: query.to, fetchedAt: Date.now() }
      if (!state.editing && !isMapOpen()) render()
    }
    const result = await findDrops(query, AbortSignal.any([request.signal, AbortSignal.timeout(DROPS_TIMEOUT_MS)]), show)
    if (request.signal.aborted) return
    show(result)
    $('live').textContent = `${result.drops.length} arrêts trouvés`
  } catch (error) {
    if (request.signal.aborted) return
    console.error(error)
    state.error = error instanceof PositionError && navigator.onLine ? 'position' : 'network'
  }
  state.loading = null
  if (!state.editing && !isMapOpen()) render()
}

const searchAgain = () => { void (state.onDrop ? searchDrops() : search()) }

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
  if (document.hidden || state.onDrop || !results || state.editing || state.loading || state.moment !== NOW || isMapOpen()) return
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
  const places = [...favorites(), ...recents()].flatMap((trip) => [trip.to, trip.from]).concat(driverPlaces())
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
      field !== 'driver' && row(HERE.name, 'Utiliser la position du téléphone', () => choose(HERE)),
      ...knownPlaces().map((place) => row(place.name, cityOf(place), () => choose(place))),
    ]
  return [
    h('div', { class: 'bar' },
      h('h2', {}, { from: 'Départ', to: 'Arrivée', driver: 'Destination du conducteur' }[field]),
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
    h('ul', { class: 'rows entry' },
      row('Où me déposer ?', 'En voiture avec quelqu’un : le meilleur arrêt près de sa route', openDrop),
      row('État du trafic', 'Tes lignes et les perturbations en cours', openTraffic)),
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

function openMap(map: MapView) {
  state.map = map
  if ('itinerary' in map) {
    void openTripMap(map.itinerary, map.trip, map.query)
    return
  }
  const traffic = loadTraffic()
  const isFresh = traffic && Date.now() - traffic.fetchedAt < TRAFFIC_STALE_MS
  void openLineMap(map.line, isFresh ? traffic.lines[map.line.id] : undefined)
}

function showMap(map: MapView) {
  history.pushState({ ...page(), map: true }, '')
  openMap(map)
}

const showLine = (line: Line) => showMap({ line })

function showOnMap(itinerary: Itinerary) {
  const trip = currentTrip()
  if (trip) showMap({ itinerary, trip, query: state.results?.offline === false ? state.results.query : null })
}

function showDropOnMap(itinerary: Itinerary, from: Place) {
  const { to, drops } = state
  if (!to || !drops) return
  const query = { from: from.place, to: drops.to, time: itinerary.startTime, directOnly: false }
  showMap({ itinerary, trip: { from, to }, query })
}

function walkCard(walk: Itinerary) {
  const start = state.moment === NOW ? 'maintenant' : `à ${time(walk.startTime)}`
  return h('button', { type: 'button', class: 'row card', onclick: () => showOnMap(walk) },
    h('strong', {}, `À pied, ${duration(walk.duration)}`),
    h('span', {}, `Arrivée ${time(walk.endTime)} en partant ${start}. Voir sur la carte`))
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
  const { error } = state
  const results = state.onDrop ? state.drops && { ...state.drops, offline: false } : state.results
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
    !results && h('button', { type: 'button', class: 'more', onclick: searchAgain }, 'Réessayer'))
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
    h('button', { type: 'button', class: 'link', onclick: openDrop }, 'En voiture avec quelqu’un ? Trouver où me faire déposer'),
  ]
  if (loading === 'all') return [...top, ...ghosts()]
  if (!results) return top

  const itineraries = simplify(results.itineraries)
  return [
    ...top,
    !results.offline && results.walk && walkCard(results.walk),
    moreButton('earlier', 'Voir les départs plus tôt'),
    ...timeline(itineraries, trip),
    !itineraries.length && h('p', { class: 'empty' }, state.directOnly
      ? 'Aucun trajet direct sur cette période. Retire le filtre « Direct » ou regarde plus tard.'
      : 'Aucun trajet sur cette période.'),
    moreButton('later', 'Voir les départs suivants'),
  ]
}

const ghosts = () => Array.from({ length: 4 }, () => h('div', { class: 'card ghost' }))

function dropPage(): (Node | false | null | '')[] {
  const { to, driver, drops, loading } = state
  if (!to || !driver) {
    return [h('p', { class: 'empty' },
      'Indique où tu vas et où va le conducteur : l’app cherche la gare près de sa route où te déposer pour arriver plus tôt.')]
  }
  return [
    drops && h('div', { class: 'bar' },
      h('span', {}),
      h('button', { type: 'button', class: 'link', onclick: searchDrops }, `Relevé à ${time(drops.fetchedAt)} · Actualiser`)),
    errorNote() || null,
    loading && h('p', { class: 'quiet' }, 'Je compare les gares près de sa route…'),
    ...(loading && !drops ? ghosts() : []),
    ...(drops && (!loading || drops.drops.length) ? dropsView(drops, {
      destination: to.name, open: openCards, onMap: showDropOnMap, onLine: showLine,
      onDepartures: (from) => openTrip({ from, to }),
    }) : []),
  ]
}

function renderWhen() {
  const [when, days, moments] = [$('when'), $('days'), $('moments')]
  when.hidden = !state.to || state.editing !== null || (state.onDrop && !state.driver)
  if (when.hidden) return
  const today = dayKey(Date.now())
  const chip = (label: string, pressed: boolean, changes: Partial<State>) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(pressed),
    onclick: () => { Object.assign(state, changes); searchAgain() },
  }, label)
  const momentFor = (day: string) => {
    if (day === today) return NOW
    return state.moment === NOW ? '08:00' : state.moment
  }
  const [daysScroll, momentsScroll] = [days.scrollLeft, moments.scrollLeft]
  days.replaceChildren(...Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i))
    .map((day) => chip(dayLabel(day, today), day === state.day, { day, moment: momentFor(day) })))
  moments.replaceChildren(
    ...(state.onDrop ? [] : [chip('Direct', state.directOnly, { directOnly: !state.directOnly })]),
    ...(state.day === today ? [chip('Maintenant', state.moment === NOW, { moment: NOW })] : []),
    ...MOMENTS.map(([moment, label]) => chip(label, state.moment === moment, { moment })))
  days.scrollLeft = daysScroll
  moments.scrollLeft = momentsScroll
}

function view() {
  if (state.editing) return suggestionsView(state.editing)
  if (state.onDrop) return dropPage()
  const trip = currentTrip()
  if (trip) return resultsView(trip)
  return state.onTraffic ? trafficPage() : homeView()
}

function render() {
  clearCountdowns()
  renderWhen()
  content.replaceChildren(...view().filter((node) => node instanceof Node))
  $<HTMLButtonElement>('swap').disabled = !state.to || state.onDrop
  $('driver-field').hidden = !state.onDrop
}

/* Leaving and coming back */

function keepSession() {
  const kept = Object.fromEntries(KEPT.map((key) => [key, state[key]])) as Session['kept']
  const session: Session = { build: __BUILD__, page: history.state, kept, open: [...openCards], scroll: scrollY, savedAt: Date.now() }
  saveSession(session)
}

/** A reload keeps the browser history, while an app opened again from its icon starts with an empty one. */
function restoreSession() {
  const session = takeSession<Session>()
  const isReload = history.state !== null
  const isRecent = session !== null && Date.now() - session.savedAt < SESSION_TOO_OLD_MS
    && (!isReload || JSON.stringify(session.page) === JSON.stringify(history.state))
  const { map: _, ...under } = isRecent ? session.page ?? {} : page()
  // Another version may have kept its results in another way, but places stay the same.
  const isComplete = isRecent && session.build === __BUILD__
  if (isComplete) {
    Object.assign(state, session.kept)
    session.open.forEach((key) => openCards.add(key))
  } else {
    const { trip, drop, traffic } = under
    Object.assign(state, { ...trip, ...drop, onDrop: Boolean(drop), onTraffic: Boolean(traffic) })
  }
  if (!isReload && Object.keys(under).length) history.pushState(under, '')
  else if (page().map && !state.map) history.replaceState(under, '')
  const today = dayKey(Date.now())
  if (state.day < today) Object.assign(state, { day: today, moment: NOW, results: null, drops: null })
  for (const field of FIELDS) inputs[field].value = state[field]?.name ?? ''
  render()
  if (isComplete) scrollTo(0, session.scroll)
  // After scrolling, so that the page below finds its position again when the map closes.
  if (state.map) (isReload ? openMap : showMap)(state.map)
  if (state.onDrop ? !state.drops : !state.results) searchAgain()
  refreshIfStale()
  refreshTrafficIfStale()
}

/* Events */

for (const field of FIELDS) {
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
    state.map = null
    render()
    return
  }
  const { trip, drop } = page()
  if (!trip && !drop) {
    goHome()
    return
  }
  searchRequest?.abort()
  Object.assign(state, { driver: null, ...trip, ...drop, onDrop: Boolean(drop), error: null, loading: null })
  stopEditing()
  // The stops found stay valid for a while, but the results of a trip may be those of another one.
  if (trip || !state.drops) searchAgain()
})

setInterval(() => { updateCountdowns(); refreshIfStale(); refreshTrafficIfStale() }, 15_000)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    keepSession()
    return
  }
  updateCountdowns()
  refreshIfStale()
  refreshTrafficIfStale()
})
addEventListener('online', () => { if (!state.onDrop && state.results?.offline) void search() })

restoreSession()
void refreshLines()
if (import.meta.env.PROD) void navigator.serviceWorker?.register('./sw.js')
