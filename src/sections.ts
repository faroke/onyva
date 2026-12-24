/** Stops in travel order. A branch includes the junctions, where it meets the rest of the line. */
export interface Section<Stop> {
  title: string
  stops: Stop[]
  junctions: Stop[]
}

/** The stops of one kind of trip, and how many trips run that way. */
export interface Pattern<Stop> {
  stops: Stop[]
  trips: number
}

/** The longest run of stops not listed yet, with the known stop on each side of it. */
function newPart<Stop>(route: Stop[], listed: Set<Stop>) {
  let best = { start: 0, end: 0 }
  let start = 0
  route.forEach((stop, index) => {
    if (listed.has(stop)) start = index + 1
    else if (index + 1 - start > best.end - best.start) best = { start, end: index + 1 }
  })
  const stops = route.slice(Math.max(0, best.start - 1), best.end + 1)
  if (best.start === 0 && best.end < route.length) stops.reverse()
  return { stops, added: best.end - best.start }
}

/** Splits a line into its main route, then its branches, out of the trips that really run. */
export function sectionsOf<Stop>(patterns: Pattern<Stop>[], nameOf: (stop: Stop) => string): Section<Stop>[] {
  // With the same new stops, the trip that skips the fewest others has the right junction.
  const ranked = patterns.toSorted((a, b) => b.stops.length - a.stops.length || b.trips - a.trips)
  const listed = new Set<Stop>()
  const sections: Section<Stop>[] = []
  for (;;) {
    const parts = ranked.map(({ stops }) => newPart(stops, listed))
    const { stops, added } = parts.reduce((a, b) => (b.added > a.added ? b : a), { stops: [], added: 0 })
    if (!added) return sections
    const junctions = stops.filter((stop) => listed.has(stop))
    const [first, last] = [nameOf(stops[0]!), nameOf(stops.at(-1)!)]
    sections.push({ title: junctions.length === 1 ? `Branche ${last}` : `${first} – ${last}`, stops, junctions })
    stops.forEach((stop) => listed.add(stop))
  }
}
