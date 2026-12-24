export interface Place {
  name: string
  city?: string
  /** Stop id, "lat,lon", or "here" for the device position. */
  place: string
}

export interface FoundPlace extends Place {
  city: string
  kind: 'STOP' | 'ADDRESS' | 'PLACE'
  modes: string[]
}

export interface Trip {
  from: Place
  to: Place
}

export interface Line {
  /** Île-de-France Mobilités id, such as C01729. */
  id: string
  kind: string
  name: string
  color: string | null
  textColor: string | null
}

export interface Stop {
  name: string
  track?: string
  time: string
  /** Missing on journeys saved by the first version of the app. */
  lat?: number
  lon?: number
}

interface BaseLeg {
  duration: number
  startTime: string
  endTime: string
  scheduledStartTime?: string
  scheduledEndTime?: string
  from: Stop
  to: Stop
  shape?: string
}

export interface Walk extends BaseLeg {
  mode: 'WALK'
}

export interface Ride extends BaseLeg {
  mode: Exclude<string, 'WALK'>
  tripId: string
  /** Only for Île-de-France Mobilités lines, and missing on journeys saved by older versions. */
  lineId?: string
  realTime: boolean
  cancelled: boolean
  agency?: string
  line: string
  color: string | null
  textColor: string | null
  headsign?: string
  terminus?: string
  stops: Stop[]
  alerts: string[]
}

export type Leg = Walk | Ride

export interface Itinerary {
  startTime: string
  endTime: string
  duration: number
  legs: Leg[]
}

/** The parts of the MOTIS API responses the app reads. */
export interface ApiStop {
  name: string
  lat: number
  lon: number
  track?: string
  departure?: string
  arrival?: string
  cancelled?: boolean
}

export interface ApiAlert {
  headerText?: string
  impactPeriod?: { start?: string, end?: string }[]
}

export interface ApiLeg {
  mode: string
  duration: number
  startTime: string
  endTime: string
  scheduledStartTime?: string
  scheduledEndTime?: string
  from: ApiStop
  to: ApiStop
  legGeometry?: { points: string }
  tripId?: string
  routeId?: string
  realTime?: boolean
  cancelled?: boolean
  agencyName?: string
  routeShortName?: string
  routeLongName?: string
  displayName?: string
  routeColor?: string
  routeTextColor?: string
  headsign?: string
  tripTo?: { name: string }
  intermediateStops?: ApiStop[]
  alerts?: ApiAlert[]
}

export interface ApiItinerary {
  startTime: string
  endTime: string
  duration: number
  legs: ApiLeg[]
}

export interface ApiPlan {
  itineraries: ApiItinerary[]
  direct?: { duration: number }[]
  previousPageCursor?: string
  nextPageCursor?: string
}

export interface ApiMatch {
  type: FoundPlace['kind']
  id: string
  name: string
  lat: number
  lon: number
  houseNumber?: string
  modes?: string[]
  areas?: { name: string, default?: boolean, matched?: boolean }[]
}
