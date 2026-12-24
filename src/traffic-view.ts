import { badge, lineButton } from './card.ts'
import { h } from './dom.ts'
import { lineOf, plural, rides, time } from './lib.ts'
import type { Itinerary, Line, Notice, Traffic } from './types.ts'

interface TrafficOptions {
  traffic: Traffic | null
  loading: boolean
  failed: boolean
  lines: Line[]
  journeys: Itinerary[]
  onLine: (line: Line) => void
  onRefresh: () => void
  onClose: () => void
}

const MAX_OWN_LINES = 8

function plainText(html: string) {
  const spaced = html.replace(/<br\s*\/?>|<\/(?:p|li|div|h\d)>/gi, '\n')
  const text = new DOMParser().parseFromString(spaced, 'text/html').body.textContent
  return text.split('\n').map((line) => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const STATES = { disrupted: 'Perturbé', adapted: 'Travaux ou horaires adaptés', upcoming: 'À venir' }

const current = (notices: Notice[]) => notices.filter(({ level }) => level !== 'upcoming')

function ownLines(journeys: Itinerary[]) {
  const lines = journeys.flatMap(rides).filter((ride) => ride.lineId).map(lineOf)
  return [...new Map(lines.map((line) => [line.id, line])).values()].slice(0, MAX_OWN_LINES)
}

function stateRow(line: Line, notices: Notice[] | undefined, onLine: (line: Line) => void) {
  const now = current(notices ?? [])
  const level = now[0]?.level
  const text = now[0]?.title ?? (notices ? 'Rien à signaler' : 'Pas d’info pour le moment')
  return h('li', {}, h('button', { type: 'button', class: `row state ${level ?? ''}`, onclick: () => onLine(line) },
    badge(line),
    h('span', {},
      level && h('b', {}, STATES[level]),
      text,
      now.length > 1 && ` (+ ${plural(now.length - 1, 'autre')})`)))
}

export function trafficView(options: TrafficOptions) {
  const { traffic, loading, failed, lines, journeys, onLine, onRefresh, onClose } = options
  const own = ownLines(journeys)
  const others = lines.filter((line) => !own.some(({ id }) => id === line.id))
  const levelOf = ({ id }: Line) => {
    const notices = traffic?.lines[id]
    return notices && (current(notices)[0]?.level ?? 'normal')
  }
  const at = (level?: string) => others.filter((line) => levelOf(line) === level)
  const badges = (title: string, group: Line[]) => group.length > 0 && h('div', { class: 'states' },
    h('p', {}, title), h('div', {}, group.map((line) => lineButton(line, onLine))))
  const disrupted = at('disrupted')
  const rows = (title: string, group: Line[]) => group.length > 0 && h('section', {},
    h('h2', {}, title),
    h('ul', { class: 'rows' }, group.map((line) => stateRow(line, traffic?.lines[line.id], onLine))))
  return [
    h('div', { class: 'bar' },
      h('button', { type: 'button', class: 'link', onclick: onClose }, '‹ Accueil'),
      h('button', { type: 'button', class: 'link', disabled: loading, onclick: onRefresh },
        loading ? 'Relevé en cours…' : traffic ? `Relevé à ${time(traffic.fetchedAt)} · Actualiser` : 'Réessayer')),
    !traffic && h('h2', {}, 'État du trafic'),
    loading && !traffic && h('div', { class: 'card ghost' }),
    failed && h('p', { class: 'note' }, 'L’info trafic ne répond pas. Vérifie ta connexion.'),
    ...(traffic ? [
      rows('Tes lignes', own),
      rows('Lignes perturbées', disrupted),
      !disrupted.length && h('p', { class: 'states quiet' }, 'Aucune autre ligne perturbée.'),
      badges(STATES.adapted, at('adapted')),
      badges('Rien à signaler', at('normal')),
      badges('Pas d’info pour le moment', at(undefined)),
    ] : []),
  ]
}

export function noticesView(notices: Notice[] | undefined) {
  if (!notices) return [h('p', { class: 'quiet' }, 'Pas d’info trafic pour cette ligne en ce moment.')]
  return [
    !current(notices).length && h('p', { class: 'quiet' }, 'Trafic : rien à signaler.'),
    ...notices.map(({ title, text, level }) => h('details', { class: `notice ${level}` },
      h('summary', {}, h('b', {}, STATES[level]), h('span', {}, title)),
      h('p', {}, plainText(text)))),
  ].filter((node) => node instanceof Node)
}
